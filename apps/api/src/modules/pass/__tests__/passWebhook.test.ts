import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import request from "supertest";

// Set env vars BEFORE importing app
process.env.RAZORPAY_KEY_ID = "rzp_test_keyid";
process.env.RAZORPAY_KEY_SECRET = "test_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret_pass";
process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://test:test@localhost:5432/test";

const SECRET = "test_webhook_secret_pass";

function sign(body: string): string {
  return createHmac("sha256", SECRET).update(body).digest("hex");
}

// Mock prisma BEFORE importing app
const mockUserFindUnique = vi.hoisted(() => vi.fn());
const mockUserUpdate = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const mockPaymentFindUnique = vi.hoisted(() => vi.fn().mockResolvedValue(null));

vi.mock("../../../db/prisma.js", () => ({
  default: {
    session: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    user: {
      findUnique: mockUserFindUnique,
      update: mockUserUpdate,
    },
    payment: {
      findUnique: mockPaymentFindUnique,
    },
    organisation: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
  },
}));

vi.mock("../../../services/email.js", () => ({
  sendPassActivationEmail: vi.fn().mockResolvedValue(undefined),
  sendSubscriptionReceiptEmail: vi.fn().mockResolvedValue(undefined),
  sendNewResponseNotificationEmail: vi.fn().mockResolvedValue(undefined),
  sendResponseConfirmationEmail: vi.fn().mockResolvedValue(undefined),
  sendResponseDigestEmail: vi.fn().mockResolvedValue(undefined),
  sendBillingNoticeEmail: vi.fn().mockResolvedValue(undefined),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../modules/notifications/notification.service.js", () => ({
  createNotification: vi.fn().mockResolvedValue({}),
  notifyFormEvent: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../../modules/audit/audit.service.js", () => ({
  logAction: vi.fn().mockResolvedValue({}),
}));

const { default: app } = await import("../../../app.js");

const WEBHOOK_PATH = "/api/forms/public/razorpay/webhook";

describe("Razorpay webhook — payment.captured with passUserId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPaymentFindUnique.mockResolvedValue(null);
  });

  it("sets passGrantedAt when payment.captured has passUserId", async () => {
    mockUserFindUnique.mockResolvedValue({ passGrantedAt: null, email: "u@test.com" });
    mockUserUpdate.mockResolvedValue({});
    const body = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_test123",
            order_id: null,
            amount: 9900,
            notes: { passUserId: "user_pass_abc" },
          },
        },
      },
    });
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "user_pass_abc" },
        data: expect.objectContaining({ passSource: "PURCHASE" }),
      }),
    );
  });

  it("skips passGrantedAt update when already activated (idempotency)", async () => {
    mockUserFindUnique.mockResolvedValue({ passGrantedAt: new Date(), email: "u@test.com" });
    const body = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_test456",
            order_id: null,
            amount: 9900,
            notes: { passUserId: "user_pass_abc" },
          },
        },
      },
    });
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockUserUpdate).not.toHaveBeenCalled();
  });
});
