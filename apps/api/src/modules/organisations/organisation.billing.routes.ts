import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { HttpError } from "../../utils/httpError.js";
import { createRazorpaySubscription } from "../../services/razorpay.js";
import { logAction } from "../audit/audit.service.js";
import { PLATFORM_AUDIT_WORKSPACE_ID } from "../entitlements/entitlements.constants.js";
import prisma from "../../db/prisma.js";

const organisationBillingRouter: ExpressRouter = Router();

const subscribeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req: AuthenticatedRequest) => `sub:${req.user?.id ?? req.ip ?? "unknown"}`,
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests." } },
});

organisationBillingRouter.post(
  "/:orgId/subscribe",
  requireAuth,
  subscribeLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }

      const { orgId } = req.params;
      if (!orgId || typeof orgId !== "string") {
        throw new HttpError(400, "VALIDATION_ERROR", "orgId is required.");
      }

      const org = await prisma.organisation.findFirst({
        where: { id: orgId, applicantUserId: req.user.id },
      });
      if (!org) {
        throw new HttpError(403, "FORBIDDEN", "Organisation not found or you are not the owner.");
      }

      if (org.status !== "ACTIVE") {
        throw new HttpError(400, "ORG_NOT_ACTIVE", "Organisation must be ACTIVE to subscribe.");
      }

      if (
        org.billingStatus === "ACTIVE" &&
        org.paidUntil &&
        org.paidUntil > new Date(Date.now() + 7 * 86_400_000)
      ) {
        throw new HttpError(409, "ALREADY_SUBSCRIBED", "Subscription already active.");
      }

      if (!process.env.RAZORPAY_SUBSCRIPTION_PLAN_ID) {
        throw new HttpError(503, "PAYMENTS_NOT_CONFIGURED", "Subscription payments are not configured.");
      }

      const sub = await createRazorpaySubscription({ orgId, userId: req.user.id });

      await prisma.organisation.update({
        where: { id: orgId },
        data: { razorpaySubscriptionId: sub.id },
      });

      void logAction({
        workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
        userId: req.user.id,
        action: "ORG_SUBSCRIBE_INITIATED",
        entityType: "organisation",
        entityId: orgId,
        metadata: { subscriptionId: sub.id },
      }).catch((err: unknown) => console.error("[subscribe] audit log failed:", err));

      res.status(200).json({
        success: true,
        data: { subscriptionId: sub.id, shortUrl: sub.short_url },
      });
    } catch (error) {
      next(error);
    }
  },
);

export default organisationBillingRouter;
