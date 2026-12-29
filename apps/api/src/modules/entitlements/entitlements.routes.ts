import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import prisma from "../../db/prisma.js";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { HttpError } from "../../utils/httpError.js";
import {
  LIMITS,
  ORG_MONTHLY_PRICE_INR,
  PASS_PRICE_INR,
  PLAN_NAMES,
} from "./entitlements.constants.js";
import { isPassConfigured } from "../../services/razorpay.js";
import { getEntitlements } from "./entitlements.service.js";
import { getMyRegistration, listMyRegistrations } from "./registrations.service.js";
import { getPlatformRespondentSignin } from "../forms/respondentSignin.js";

const querySchema = z.object({ workspaceId: z.string().min(1).max(64).optional() });

export const meRouter: ExpressRouter = Router();

meRouter.get("/entitlements", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.user) {
      throw new HttpError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    const { workspaceId } = querySchema.parse(req.query);

    if (workspaceId) {
      const membership = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: req.user.id } },
        select: { id: true },
      });
      if (!membership) {
        throw new HttpError(404, "WORKSPACE_NOT_FOUND", "Workspace not found.");
      }
    }

    const data = await getEntitlements({
      user: { id: req.user.id, email: req.user.email },
      workspaceId,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

const registrationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().min(1).max(200).optional(),
});

meRouter.get("/registrations", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.user) {
      throw new HttpError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    const query = registrationsQuerySchema.parse(req.query);
    const data = await listMyRegistrations(req.user.id, {
      limit: query.limit,
      ...(query.cursor ? { cursor: query.cursor } : {}),
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

meRouter.get("/registrations/:responseId", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.user) {
      throw new HttpError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    const responseId = z.string().min(1).max(64).parse(req.params.responseId);
    const data = await getMyRegistration(req.user.id, responseId);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export const publicPlansRouter: ExpressRouter = Router();

/** Platform switch state for the editor hint ("paused platform-wide"). */
publicPlansRouter.get("/respondent-signin", async (_req, res, next) => {
  try {
    const platform = await getPlatformRespondentSignin();
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: { platformEnabled: platform.enabled } });
  } catch (error) {
    next(error);
  }
});

/** Plan catalogue straight from the constants; the only source for the /plans page. */
publicPlansRouter.get("/plans", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({
    success: true,
    data: {
      billingNote: "Billing opens soon. Nothing is charged yet.",
      // True when the Razorpay key id and secret are both set; the Pass button needs nothing else.
      passAvailable: isPassConfigured(),
      plans: [
        {
          id: "FREE",
          name: PLAN_NAMES.FREE,
          price: { amountInr: 0, period: null },
          limits: LIMITS.FREE,
        },
        {
          id: "PASS",
          name: PLAN_NAMES.PASS,
          price: { amountInr: PASS_PRICE_INR, period: "one-time" },
          limits: LIMITS.PASS,
        },
        {
          id: "ORGANISATION",
          name: PLAN_NAMES.ORGANISATION,
          price: { amountInr: ORG_MONTHLY_PRICE_INR, period: "month" },
          registrationFree: true,
          limits: LIMITS.ORGANISATION,
        },
      ],
    },
  });
});
