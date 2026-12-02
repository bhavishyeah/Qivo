import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import {
  requireAuth,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import {
  changePassword,
  forgotPassword,
  login,
  logout,
  requestEmailVerification,
  resetPassword,
  signup,
  verifyEmail,
} from "./auth.service.js";
import { googleSignIn } from "./google.service.js";
import { deleteAccount, exportAccountData } from "./account.service.js";
import { hasNoPassword } from "./auth.service.js";
import prisma from "../../db/prisma.js";
const authRouter: ExpressRouter = Router();
// SESSION_COOKIE_NAME retained for reference; cookie delivery was removed in
// favour of the Bearer token returned in the JSON response body. See env.ts.

const signupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
});

authRouter.post(
  "/logout",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (req.sessionId) {
        await logout(req.sessionId);
      }

      res.json({
        success: true,
        data: {
          message: "Logged out successfully.",
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

authRouter.post("/signup", async (req, res, next) => {
  try {
    const input = signupSchema.parse(req.body);
    const result = await signup(input);

    res.status(201).json({
      success: true,
      data: {
        token: result.sessionToken,
        user: result.user,
        workspace: result.workspace,
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const result = await login(input);

    res.json({
      success: true,
      data: {
        token: result.sessionToken,
        user: result.user,
        workspace: result.workspace,
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.get(
  "/me",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const row = req.user
        ? await prisma.user.findUnique({
            where: { id: req.user.id },
            select: { passwordHash: true },
          })
        : null;
      res.json({
        success: true,
        data: {
          user: req.user
            ? { ...req.user, hasPassword: row ? !hasNoPassword(row.passwordHash) : false }
            : req.user,
          sessionId: req.sessionId,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

function perUserLimiter(windowMs: number, limit: number, message: string) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // Runs after requireAuth, so req.user is set.
    keyGenerator: (req) => (req as AuthenticatedRequest).user?.id ?? "anonymous",
    message: { success: false, error: { code: "RATE_LIMITED", message } },
  });
}

const deleteAccountLimiter = perUserLimiter(
  60 * 60 * 1000,
  3,
  "Too many attempts. Please try again later.",
);
const exportLimiter = perUserLimiter(
  10 * 60 * 1000,
  1,
  "You can download your data once every 10 minutes. Please try again later.",
);

const ACCOUNT_ERROR_STATUS: Record<string, number> = {
  EMAIL_MISMATCH: 400,
  PASSWORD_REQUIRED: 400,
  PASSWORD_INVALID: 403,
  SOLE_OWNER_BLOCKED: 409,
};

authRouter.delete(
  "/me",
  requireAuth,
  deleteAccountLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
        });
        return;
      }
      const input = z
        .object({
          email: z.string().trim().email(),
          password: z.string().max(128).optional(),
        })
        .parse(req.body);

      await deleteAccount(req.user.id, input);
      res.json({ success: true, data: { message: "Your account has been deleted." } });
    } catch (error) {
      const status = error instanceof Error ? ACCOUNT_ERROR_STATUS[error.name] : undefined;
      if (status && error instanceof Error) {
        res.status(status).json({
          success: false,
          error: { code: error.name, message: error.message },
        });
        return;
      }
      next(error);
    }
  },
);

authRouter.get(
  "/me/export",
  requireAuth,
  exportLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
        });
        return;
      }
      const data = await exportAccountData(req.user.id);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

// Forgot password
authRouter.post("/forgot-password", async (req, res, next) => {
  try {
    const input = z.object({ email: z.string().trim().email() }).parse(req.body);
    await forgotPassword(input.email);

    // Always return success to prevent email enumeration
    res.json({
      success: true,
      data: { message: "If an account exists, a reset link has been sent." },
    });
  } catch (error) {
    next(error);
  }
});

// Reset password with token
authRouter.post("/reset-password", async (req, res, next) => {
  try {
    const input = z
      .object({
        token: z.string().min(1),
        newPassword: z.string().min(8).max(128),
      })
      .parse(req.body);

    await resetPassword(input);

    res.json({
      success: true,
      data: { message: "Password has been reset. Please log in." },
    });
  } catch (error) {
    next(error);
  }
});

// Change password (authenticated)
authRouter.post(
  "/change-password",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
        });
        return;
      }

      const input = z
        .object({
          currentPassword: z.string().min(1),
          newPassword: z.string().min(8).max(128),
        })
        .parse(req.body);

      await changePassword(req.user.id, input, req.sessionId);

      res.json({
        success: true,
        data: { message: "Password changed successfully." },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Request email verification
authRouter.post(
  "/request-verification",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
        });
        return;
      }

      const result = await requestEmailVerification(req.user.id);

      res.json({
        success: true,
        data: result.alreadyVerified
          ? { message: "Email is already verified." }
          : { message: "Verification email sent." },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Verify email with token
authRouter.post("/verify-email", async (req, res, next) => {
  try {
    const input = z.object({ token: z.string().min(1) }).parse(req.body);

    await verifyEmail(input.token);

    res.json({
      success: true,
      data: { message: "Email verified successfully." },
    });
  } catch (error) {
    next(error);
  }
});

// Google OAuth
authRouter.post("/google", async (req, res, next) => {
  try {
    const input = z.object({ idToken: z.string().min(1) }).parse(req.body);

    const result = await googleSignIn(input.idToken);

    res.json({
      success: true,
      data: {
        token: result.sessionToken,
        user: result.user,
        workspace: result.workspace,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default authRouter;