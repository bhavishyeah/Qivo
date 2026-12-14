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
import { isRazorpayConfigured } from "../../services/razorpay.js";
import { getEntitlements } from "./entitlements.service.js";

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

export const publicPlansRouter: ExpressRouter = Router();

/** Plan catalogue straight from the constants; the only source for the /plans page. */
publicPlansRouter.get("/plans", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({
    success: true,
    data: {
      billingNote: "Billing opens soon. Nothing is charged yet.",
      // True when the Razorpay key id and secret are both set; the Pass button needs nothing else.
      passAvailable: isRazorpayConfigured(),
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
