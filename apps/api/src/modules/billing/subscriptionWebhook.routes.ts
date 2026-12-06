import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import { verifySubscriptionWebhookSignature } from "../../services/razorpay.js";
import { createNotification } from "../notifications/notification.service.js";
import { logAction } from "../audit/audit.service.js";
import { PLATFORM_AUDIT_WORKSPACE_ID } from "../entitlements/entitlements.constants.js";
import { sendSubscriptionReceiptEmail } from "../../services/email.js";
import prisma from "../../db/prisma.js";
import type { Request } from "express";

const subscriptionWebhookRouter: ExpressRouter = Router();

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 200,
  standardHeaders: false,
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests." } },
});

subscriptionWebhookRouter.post(
  "/razorpay-subscription",
  webhookLimiter,
  async (req: Request, res) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signature = req.get("x-razorpay-signature") ?? "";

    // Unconfigured: ack with no-op
    if (!process.env.RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET) {
      console.log("[subscription-webhook] SECRET_UNSET — dropping webhook");
      res.status(200).json({ success: true });
      return;
    }

    // Signature verification
    if (!verifySubscriptionWebhookSignature(rawBody, signature)) {
      console.warn("[subscription-webhook] invalid signature");
      res.status(400).json({ success: false, error: { code: "WEBHOOK_SIGNATURE_INVALID" } });
      return;
    }

    // Parse event
    const body = req.body as {
      event?: string;
      payload?: {
        subscription?: {
          entity?: {
            id?: string;
            notes?: Record<string, string>;
            charge_at?: number;
          };
        };
        payment?: {
          entity?: {
            amount?: number;
          };
        };
      };
    };

    const event = body.event ?? "";
    const subEntity = body.payload?.subscription?.entity;
    const orgId = subEntity?.notes?.orgId ?? "";
    const subscriptionId = subEntity?.id ?? "";
    const amount = body.payload?.payment?.entity?.amount;

    // Log only: event id, type, orgId, amount (never log full payload)
    console.log(
      `[subscription-webhook] event=${event} subscriptionId=${subscriptionId} orgId=${orgId} amount=${amount ?? "n/a"}`,
    );

    if (!orgId) {
      console.log("[subscription-webhook] Unknown org in subscription webhook (no orgId in notes)");
      res.status(200).json({ success: true });
      return;
    }

    const org = await prisma.organisation.findUnique({ where: { id: orgId } }).catch(() => null);
    if (!org) {
      console.log(`[subscription-webhook] Unknown org in subscription webhook orgId=${orgId}`);
      res.status(200).json({ success: true });
      return;
    }

    // Dispatch on event — catch all to always return 200
    try {
      if (event === "subscription.charged") {
        const newPaidUntil = new Date(Date.now() + 31 * 86_400_000);

        // Idempotency: skip if paidUntil is already more than 29 days out (spec threshold)
        if (org.paidUntil && org.paidUntil > new Date(Date.now() + 29 * 86_400_000)) {
          console.log(`[subscription-webhook] subscription.charged idempotency skip orgId=${orgId}`);
          res.status(200).json({ success: true });
          return;
        }

        await prisma.organisation.update({
          where: { id: orgId },
          data: { billingStatus: "ACTIVE", paidUntil: newPaidUntil },
        });

        const owner = await prisma.user
          .findUnique({ where: { id: org.applicantUserId }, select: { email: true } })
          .catch(() => null);

        const amountRs = amount != null ? Math.round(amount / 100) : 99;
        const paidUntilStr = newPaidUntil.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });

        void createNotification({
          userId: org.applicantUserId,
          type: "BILLING_NOTICE",
          title: "Payment received",
          message: `Your \u20B9${amountRs} subscription payment was received. Paid until ${paidUntilStr}.`,
        }).catch((err: unknown) => console.error("[subscription-webhook] notification failed:", err));

        if (owner?.email) {
          void sendSubscriptionReceiptEmail(owner.email, {
            orgName: org.name,
            amount: amountRs,
            nextBillingDate: newPaidUntil,
          }).catch((err: unknown) =>
            console.error("[subscription-webhook] receipt email failed:", err),
          );
        }

        void logAction({
          workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
          userId: org.applicantUserId,
          action: "SUBSCRIPTION_CHARGED",
          entityType: "organisation",
          entityId: orgId,
          metadata: { subscriptionId, amount },
        }).catch((err: unknown) => console.error("[subscription-webhook] audit log failed:", err));

      } else if (event === "subscription.halted") {
        await prisma.organisation.update({
          where: { id: orgId },
          data: { billingStatus: "GRACE" },
        });

        void createNotification({
          userId: org.applicantUserId,
          type: "BILLING_NOTICE",
          title: "Subscription payment failed",
          message: "Your institution plan subscription payment failed. Please update your payment method to avoid service interruption.",
        }).catch((err: unknown) => console.error("[subscription-webhook] notification failed:", err));

        void logAction({
          workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
          userId: org.applicantUserId,
          action: "SUBSCRIPTION_HALTED",
          entityType: "organisation",
          entityId: orgId,
          metadata: { subscriptionId },
        }).catch((err: unknown) => console.error("[subscription-webhook] audit log failed:", err));

      } else if (event === "subscription.cancelled") {
        // Do NOT change billingStatus — let grace period expire naturally
        void createNotification({
          userId: org.applicantUserId,
          type: "BILLING_NOTICE",
          title: "Subscription cancelled",
          message: "Your institution plan subscription has been cancelled. Your plan will remain active until the end of the current billing period.",
        }).catch((err: unknown) => console.error("[subscription-webhook] notification failed:", err));

        void logAction({
          workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
          userId: org.applicantUserId,
          action: "SUBSCRIPTION_CANCELLED",
          entityType: "organisation",
          entityId: orgId,
          metadata: { subscriptionId },
        }).catch((err: unknown) => console.error("[subscription-webhook] audit log failed:", err));

      } else if (event === "subscription.completed") {
        // Do NOT change billingStatus
        void createNotification({
          userId: org.applicantUserId,
          type: "BILLING_NOTICE",
          title: "Subscription completed",
          message: "Your institution plan subscription has completed. Contact support to renew.",
        }).catch((err: unknown) => console.error("[subscription-webhook] notification failed:", err));

        void logAction({
          workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
          userId: org.applicantUserId,
          action: "SUBSCRIPTION_COMPLETED",
          entityType: "organisation",
          entityId: orgId,
          metadata: { subscriptionId },
        }).catch((err: unknown) => console.error("[subscription-webhook] audit log failed:", err));

      } else if (event === "subscription.activated") {
        console.log(`[subscription-webhook] activated subscriptionId=${subscriptionId}`);
      } else {
        console.log(`[subscription-webhook] unhandled event=${event}`);
      }
    } catch (err) {
      console.error(`[subscription-webhook] error handling event=${event} orgId=${orgId}:`, err);
    }

    res.status(200).json({ success: true });
  },
);

export default subscriptionWebhookRouter;
