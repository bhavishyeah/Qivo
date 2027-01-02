import compression from "compression";
import cors from "cors";
import cookieParser from "cookie-parser";
import express, {
  type ErrorRequestHandler,
  type Express,
} from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import morgan from "morgan";
import { z } from "zod";

import prisma from "./db/prisma.js";
import { createHash } from "node:crypto";
import { env } from "./config/env.js";
import {
  createAuthFailLimiter,
  createAuthIpBackstop,
  createPublicFormLimiters,
  createSignupLimiter,
} from "./middleware/authRateLimits.js";
import { csrfProtection } from "./middleware/csrf.js";
import { isRazorpayConfigured } from "./services/razorpay.js";
import { isAllowListConfigured } from "./services/paymentsAccess.js";
import { captureServerError } from "./services/monitoring.js";
import { zodErrorMessage, zodIssueDetails } from "./utils/zodMessage.js";
import authRouter from "./modules/auth/auth.routes.js";
import formRouter from "./modules/forms/form.routes.js";
import templatesRouter from "./modules/forms/templates.routes.js";
import formShareRouter from "./modules/formShares/formShare.routes.js";
import inviteRouter from "./modules/formShares/invite.routes.js";
import folderRouter from "./modules/folders/folder.routes.js";
import memberRouter from "./modules/members/member.routes.js";
import approvalRouter from "./modules/approvals/approval.routes.js";
import notificationRouter from "./modules/notifications/notification.routes.js";
import auditRouter from "./modules/audit/audit.routes.js";
import eventRouter from "./modules/events/event.routes.js";
import workspaceRouter from "./modules/workspaces/workspace.routes.js";
import { adminReportRouter, createPublicReportRouter } from "./modules/reports/report.routes.js";
import { meRouter, publicPlansRouter } from "./modules/entitlements/entitlements.routes.js";
import organisationRouter from "./modules/organisations/organisation.routes.js";
import organisationBillingRouter from "./modules/organisations/organisation.billing.routes.js";
import passRouter from "./modules/pass/pass.routes.js";
import subscriptionWebhookRouter from "./modules/billing/subscriptionWebhook.routes.js";
import adminRouter from "./modules/admin/admin.routes.js";
import { HttpError } from "./utils/httpError.js";

const app: Express = express();

// Trust proxy in production (Railway, Render, etc. sit behind a reverse proxy).
// TRUST_PROXY_HOPS is the number of proxies in front of the app (Railway edge
// = 1) so req.ip is the real client IP taken from X-Forwarded-For.
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
}

// Rate-limit key for the general API limiter: the session token (hashed) when
// the request carries one, so users behind a shared college/office IP get their
// own bucket; otherwise the client IP. An IP-level backstop (below) still caps
// requests that rotate fake tokens.
function sessionOrIpKey(req: express.Request): string {
  let token: string | undefined = req.cookies?.[env.SESSION_COOKIE_NAME];
  if (!token) {
    const header = req.get("Authorization");
    if (header?.startsWith("Bearer ")) token = header.slice(7);
  }
  if (token) {
    return `s:${createHash("sha256").update(token).digest("hex").slice(0, 32)}`;
  }
  return `ip:${req.ip ?? "unknown"}`;
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.RATE_LIMIT_MAX,
  keyGenerator: sessionOrIpKey,
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message:
        "Too many requests. Please try again later.",
    },
  },
});

// Per-IP backstop for the general limiter (a shared campus IP serves many
// users, so this is much higher than the per-session limit).
const apiIpBackstopLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.RATE_LIMIT_IP_MAX,
  standardHeaders: false,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many requests. Please try again later.",
    },
  },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    success: false,
    error: {
      code: "AUTH_RATE_LIMITED",
      message: "Too many authentication attempts.",
    },
  },
});

app.use(helmet());
app.use(compression());

// Allowed browser origins. WEB_URL may be a comma-separated list so Vercel
// preview URLs can be added alongside the production URL. Trailing slashes are
// stripped so "https://x.vercel.app/" and "https://x.vercel.app" both match.
const allowedOrigins = (process.env.WEB_URL || "http://localhost:5173")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Non-browser clients (curl, health checks) send no Origin — allow them.
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.replace(/\/$/, "");
      callback(null, allowedOrigins.includes(normalized));
    },
    credentials: true,
  }),
);

app.use(
  express.json({
    limit: "1mb",
    // Capture the exact pre-parse bytes so the Razorpay webhook can verify the
    // HMAC against the raw body (a re-serialized parsed body changes the bytes).
    // Set for every request but only read by the webhook handler; the buffer is
    // a few KB retained only for the request lifetime.
    verify: (req, _res, buf) => {
      (req as Express.Request).rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(cookieParser());
app.use(morgan("dev"));

// Higher limit for public form endpoints (events with many attendees).
// This MUST be mounted before the global /api limiter, and the global limiter
// skips /api/forms/public — otherwise the stricter 100/15min bucket would
// reject public submissions long before this limit is reached.
const { primary: publicFormLimiter, backstop: publicFormIpBackstop } = createPublicFormLimiters();
app.use("/api/forms/public", publicFormIpBackstop, publicFormLimiter);

// Subscription webhook: mounted before CSRF protection (no session, HMAC-signed).
app.use("/api/webhooks", subscriptionWebhookRouter);

// Global API limiter, but skip the public form paths (handled above).
app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/forms/public")) {
    next();
    return;
  }
  apiIpBackstopLimiter(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    apiLimiter(req, res, next);
  });
});
// Auth limiters. Login and signup count only failed credentials (401) per IP and
// email, Google only has the per-IP backstop, signup has an hourly success cap;
// /me and /consent are authenticated and unlimited here. Every other auth
// route keeps the strict legacy limiter.
const authFailLimiter = createAuthFailLimiter();
const authIpBackstop = createAuthIpBackstop();
const signupLimiter = createSignupLimiter();
app.use("/api/auth", (req, res, next) => {
  const path = req.path;
  if ((path === "/me" && req.method === "GET") || path === "/consent" || path === "/logout") {
    next();
    return;
  }
  if (path === "/google") {
    authIpBackstop(req, res, next);
    return;
  }
  if (path === "/login") {
    authIpBackstop(req, res, (err?: unknown) => (err ? next(err) : authFailLimiter(req, res, next)));
    return;
  }
  if (path === "/signup") {
    authIpBackstop(req, res, (err?: unknown) =>
      err ? next(err) : authFailLimiter(req, res, (err2?: unknown) => (err2 ? next(err2) : signupLimiter(req, res, next))),
    );
    return;
  }
  authLimiter(req, res, next);
});

app.use("/api", csrfProtection(allowedOrigins));

// formShareRouter MUST be mounted before formRouter so its literal
// GET /shared-with-me resolves before formRouter's parameterized GET /:formId.
app.use("/api/forms", formShareRouter);
app.use("/api/forms", formRouter);
// Public read-only built-in templates gallery (same limiters as public forms).
app.use("/api/templates", publicFormIpBackstop, publicFormLimiter, templatesRouter);
app.use("/api/invites", inviteRouter);
app.use("/api/folders", folderRouter);
app.use("/api/members", memberRouter);
app.use("/api/approvals", approvalRouter);
app.use("/api/notifications", notificationRouter);
app.use("/api/audit", auditRouter);
app.use("/api/events", eventRouter);
app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspaceRouter);
app.use("/api/public", createPublicReportRouter());
app.use("/api/public", publicPlansRouter);
app.use("/api/me", meRouter);
app.use("/api/admin", adminReportRouter);
app.use("/api/admin", adminRouter);
app.use("/api/organisations", organisationRouter);
app.use("/api/organisations", organisationBillingRouter);
app.use("/api/pass", passRouter);

app.get("/api/health", async (_req, res) => {
  // Never cache this endpoint — it reflects live runtime state.
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  let db = false;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("db ping timed out")), 2000);
      }),
    ]);
    db = true;
  } catch (error) {
    console.error("[health] database ping failed:", error instanceof Error ? error.name : "unknown error");
  } finally {
    clearTimeout(timer);
  }
  res.status(db ? 200 : 503).json({
    success: db,
    data: {
      service: "qivo-api",
      status: db ? "ok" : "degraded",
      db,
      ts: Date.now(),
      // Booleans only (never the key values) so this stays safe on the public
      // health endpoint. Lets ops confirm keys/webhook secret post-deploy.
      payments: {
        configured: isRazorpayConfigured(),
        webhookConfigured: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
        allowListConfigured: isAllowListConfigured(),
      },
    },
  });
});

app.get("/api/db-health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.json({
      success: true,
      data: {
        database: "connected",
      },
    });
  } catch (error) {
    console.error(
      "Database health check failed:",
      error,
    );

    res.status(500).json({
      success: false,
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "Database connection failed.",
      },
    });
  }
});

const errorHandler: ErrorRequestHandler = (
  error,
  _req,
  res,
  _next,
) => {
  if (error instanceof HttpError) {
    // Expected outcome (plan limit, unavailable form): warn only, no stack, no Sentry.
    console.warn(`[http] ${error.status} ${error.code}`);
    res.status(error.status).json({
      success: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
    return;
  }

  console.error(error);
  res.once("finish", () => captureServerError(error, _req, res.statusCode));

  if (error instanceof z.ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: zodErrorMessage(error),
        details: { ...error.flatten(), issues: zodIssueDetails(error) },
      },
    });
    return;
  }

  if (!(error instanceof Error)) {
    res.status(500).json({
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong.",
      },
    });
    return;
  }

  switch (error.name) {
    case "CONFLICT":
      res.status(409).json({
        success: false,
        error: {
          code: "EMAIL_ALREADY_EXISTS",
          message: error.message,
        },
      });
      return;

    case "UNAUTHORIZED":
      res.status(401).json({
        success: false,
        error: {
          code: "INVALID_CREDENTIALS",
          message: error.message,
        },
      });
      return;

    case "UNAUTHENTICATED":
      res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHENTICATED",
          message: error.message,
        },
      });
      return;

    case "WORKSPACE_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "WORKSPACE_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "FORM_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "FORM_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "SHARE_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "SHARE_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "FORBIDDEN":
      res.status(403).json({
        success: false,
        error: {
          code: "FORBIDDEN",
          message: error.message,
        },
      });
      return;

    case "QUESTION_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "QUESTION_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "TEMPLATE_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "TEMPLATE_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "INVALID_QUESTION_ORDER":
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_QUESTION_ORDER",
          message: error.message,
        },
      });
      return;

    case "FORM_NOT_READY":
      res.status(400).json({
        success: false,
        error: {
          code: "FORM_NOT_READY",
          message: error.message,
        },
      });
      return;

    case "FORM_SCHEMA_INVALID":
      res.status(400).json({
        success: false,
        error: {
          code: "FORM_SCHEMA_INVALID",
          message: error.message,
        },
      });
      return;

    case "PUBLIC_FORM_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "PUBLIC_FORM_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    // Partial-save draft "not allowed / not found" cases collapse to the same
    // generic 404 as a missing form, so an anonymous caller cannot distinguish
    // "no such form" from "feature off" from "unknown/expired/wrong-form token".
    case "PARTIAL_SAVE_DISABLED":
    case "DRAFT_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "PUBLIC_FORM_NOT_FOUND",
          message: "Published form not found.",
        },
      });
      return;

    case "INVALID_RESPONSE":
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_RESPONSE",
          message: error.message,
        },
      });
      return;

    case "INVALID_EDIT_TOKEN":
      res.status(403).json({
        success: false,
        error: {
          code: "INVALID_EDIT_TOKEN",
          message: error.message,
        },
      });
      return;

    case "EDITING_DISABLED":
      res.status(403).json({
        success: false,
        error: {
          code: "EDITING_DISABLED",
          message: error.message,
        },
      });
      return;

    case "EDIT_WINDOW_EXPIRED":
      res.status(403).json({
        success: false,
        error: {
          code: "EDIT_WINDOW_EXPIRED",
          message: error.message,
        },
      });
      return;

    case "EMAIL_REQUIRED":
      res.status(400).json({
        success: false,
        error: {
          code: "EMAIL_REQUIRED",
          message: error.message,
        },
      });
      return;

    case "DUPLICATE_RESPONSE":
      res.status(400).json({
        success: false,
        error: {
          code: "DUPLICATE_RESPONSE",
          message: error.message,
        },
      });
      return;

    case "RESPONSE_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "RESPONSE_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "FOLDER_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "FOLDER_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "INVALID_FOLDER_PARENT":
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_FOLDER_PARENT",
          message: error.message,
        },
      });
      return;

    case "USER_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "USER_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "MEMBER_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "MEMBER_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "INVALID_REVIEWER":
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_REVIEWER",
          message: error.message,
        },
      });
      return;

    case "INVALID_TOKEN":
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_TOKEN",
          message: error.message,
        },
      });
      return;

    case "FORM_CLOSED":
      res.status(410).json({
        success: false,
        error: {
          code: "FORM_CLOSED",
          message: error.message,
        },
      });
      return;

    // Capacity reached ("fully booked"). 409 Conflict: the request is well-formed
    // and authorized but conflicts with the resource's current state (no seats).
    // Deliberately distinct from FORM_CLOSED (410): fully-booked is a reopenable
    // soft state (raise the limit) and the client must tell them apart.
    case "FORM_FULL":
      res.status(409).json({
        success: false,
        error: {
          code: "FORM_FULL",
          message: error.message,
        },
      });
      return;

    case "EVENT_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "EVENT_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "NOTIFICATION_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "NOTIFICATION_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "GOOGLE_NOT_CONFIGURED":
      res.status(501).json({
        success: false,
        error: {
          code: "GOOGLE_NOT_CONFIGURED",
          message: error.message,
        },
      });
      return;

    case "UPLOAD_NOT_CONFIGURED":
      res.status(503).json({
        success: false,
        error: {
          code: "UPLOAD_NOT_CONFIGURED",
          message: error.message,
        },
      });
      return;

    case "WEBHOOK_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "WEBHOOK_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "WEBHOOK_URL_INVALID":
      res.status(400).json({
        success: false,
        error: {
          code: "WEBHOOK_URL_INVALID",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_METHODS_CONFLICT":
      res.status(400).json({
        success: false,
        error: {
          code: "PAYMENT_METHODS_CONFLICT",
          message: error.message,
        },
      });
      return;

    case "MANUAL_PAYMENT_REQUIRED":
      res.status(400).json({
        success: false,
        error: {
          code: "MANUAL_PAYMENT_REQUIRED",
          message: error.message,
        },
      });
      return;

    case "MANUAL_PAYMENT_INVALID":
      res.status(400).json({
        success: false,
        error: {
          code: "MANUAL_PAYMENT_INVALID",
          message: error.message,
        },
      });
      return;

    case "MANUAL_PAYMENT_NOT_ENABLED":
      res.status(400).json({
        success: false,
        error: {
          code: "MANUAL_PAYMENT_NOT_ENABLED",
          message: error.message,
        },
      });
      return;

    case "MANUAL_PAYMENT_DUPLICATE_UTR":
      res.status(409).json({
        success: false,
        error: {
          code: "MANUAL_PAYMENT_DUPLICATE_UTR",
          message: error.message,
        },
      });
      return;

    case "MANUAL_PAYMENT_UNAVAILABLE":
      res.status(503).json({
        success: false,
        error: {
          code: "MANUAL_PAYMENT_UNAVAILABLE",
          message: error.message,
        },
      });
      return;

    case "MANUAL_PAYMENT_NOT_FOUND":
      res.status(404).json({
        success: false,
        error: {
          code: "MANUAL_PAYMENT_NOT_FOUND",
          message: error.message,
        },
      });
      return;

    case "PAYMENTS_NOT_ALLOWED":
      res.status(403).json({
        success: false,
        error: {
          code: "PAYMENTS_NOT_ALLOWED",
          message: error.message,
        },
      });
      return;

    case "PAYMENTS_NOT_CONFIGURED":
      res.status(503).json({
        success: false,
        error: {
          code: "PAYMENTS_NOT_CONFIGURED",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_NOT_REQUIRED":
      res.status(400).json({
        success: false,
        error: {
          code: "PAYMENT_NOT_REQUIRED",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_AMOUNT_INVALID":
      res.status(400).json({
        success: false,
        error: {
          code: "PAYMENT_AMOUNT_INVALID",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_ORDER_FAILED":
      res.status(502).json({
        success: false,
        error: {
          code: "PAYMENT_ORDER_FAILED",
          message: error.message,
        },
      });
      return;

    case "SUBSCRIPTION_CREATE_FAILED":
      res.status(502).json({
        success: false,
        error: {
          code: "SUBSCRIPTION_CREATE_FAILED",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_REQUIRED":
      res.status(402).json({
        success: false,
        error: {
          code: "PAYMENT_REQUIRED",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_ORDER_MISMATCH":
      res.status(400).json({
        success: false,
        error: {
          code: "PAYMENT_ORDER_MISMATCH",
          message: error.message,
        },
      });
      return;

    case "PAYMENT_VERIFICATION_FAILED":
      res.status(402).json({
        success: false,
        error: {
          code: "PAYMENT_VERIFICATION_FAILED",
          message: error.message,
        },
      });
      return;

    case "WEBHOOK_SIGNATURE_INVALID":
      res.status(400).json({
        success: false,
        error: {
          code: "WEBHOOK_SIGNATURE_INVALID",
          message: error.message,
        },
      });
      return;

    default:
      res.status(500).json({
        success: false,
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Something went wrong.",
        },
      });
      return;
  }
};

app.use(errorHandler);

export default app;