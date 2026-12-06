import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { HttpError } from "../../utils/httpError.js";
import { createPassOrder, getPublicKeyId } from "../../services/razorpay.js";
import { logAction } from "../audit/audit.service.js";
import { PLATFORM_AUDIT_WORKSPACE_ID } from "../entitlements/entitlements.constants.js";
import prisma from "../../db/prisma.js";

const passRouter: ExpressRouter = Router();

const passLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  keyGenerator: (req: AuthenticatedRequest) => `pass:${req.user?.id ?? req.ip ?? "unknown"}`,
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests." } },
});

passRouter.post(
  "/purchase",
  requireAuth,
  passLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }

      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { passGrantedAt: true },
      });

      if (user?.passGrantedAt !== null && user?.passGrantedAt !== undefined) {
        res.status(400).json({ success: false, error: { code: "PASS_ALREADY_ACTIVATED", message: "Pass already activated." } });
        return;
      }

      if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
        throw new HttpError(503, "PAYMENTS_NOT_CONFIGURED", "Payments are not configured.");
      }

      if (!process.env.RAZORPAY_PASS_AMOUNT) {
        throw new HttpError(503, "PAYMENTS_NOT_CONFIGURED", "Pass payments are not configured.");
      }

      const order = await createPassOrder({ userId: req.user.id });

      void logAction({
        workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
        userId: req.user.id,
        action: "PASS_ORDER_CREATED",
        entityType: "user",
        entityId: req.user.id,
        metadata: { orderId: order.id },
      }).catch((err: unknown) => console.error("[pass] audit log failed:", err));

      res.status(200).json({
        success: true,
        data: {
          orderId: order.id,
          amount: order.amount,
          currency: order.currency,
          keyId: getPublicKeyId(),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

export default passRouter;
