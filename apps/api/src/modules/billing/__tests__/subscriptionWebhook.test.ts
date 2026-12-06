import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import request from "supertest";

// Set env vars BEFORE importing app
process.env.RAZORPAY_KEY_ID = "rzp_test_keyid";
process.env.RAZORPAY_KEY_SECRET = "test_secret";
process.env.RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET = "test_sub_secret";
process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://test:test@localhost:5432/test";

const SUB_SECRET = "test_sub_secret";

function sign(body: string, secret = SUB_SECRET): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

const mockOrgUpdate = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const mockOrgFindUnique = vi.hoisted(() => vi.fn());
const mockUserFindUnique = vi.hoisted(() => vi.fn().mockResolvedValue({ email: "owner@test.com" }));

vi.mock("../../../db/prisma.js", () => ({
  default: {
    organisation: {
      findUnique: mockOrgFindUnique,
      update: mockOrgUpdate,
    },
    user: {
      findUnique: mockUserFindUnique,
    },
    session: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
  },
}));

vi.mock("../../notifications/notification.service.js", () => ({
  createNotification: vi.fn().mockResolvedValue({}),
  notifyFormEvent: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../../services/email.js", () => ({
  sendSubscriptionReceiptEmail: vi.fn().mockResolvedValue(undefined),
  sendPassActivationEmail: vi.fn().mockResolvedValue(undefined),
  sendNewResponseNotificationEmail: vi.fn().mockResolvedValue(undefined),
  sendResponseConfirmationEmail: vi.fn().mockResolvedValue(undefined),
  sendResponseDigestEmail: vi.fn().mockResolvedValue(undefined),
  sendBillingNoticeEmail: vi.fn().mockResolvedValue(undefined),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../audit/audit.service.js", () => ({
  logAction: vi.fn().mockResolvedValue({}),
}));

const { default: app } = await import("../../../app.js");

const WEBHOOK_PATH = "/api/webhooks/razorpay-subscription";

const baseOrg = {
  id: "org_test123",
  name: "Test Org",
  applicantUserId: "user_test123",
  billingStatus: "TRIAL" as const,
  paidUntil: null,
};

function makeBody(event: string, orgId = "org_test123") {
  return JSON.stringify({
    event,
    payload: {
      subscription: {
        entity: {
          id: "sub_test123",
          notes: { orgId },
          charge_at: Math.floor(Date.now() / 1000),
        },
      },
      payment: { entity: { amount: 9900 } },
    },
  });
}

describe("Subscription webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOrgFindUnique.mockResolvedValue({ ...baseOrg });
    mockOrgUpdate.mockResolvedValue({});
    mockUserFindUnique.mockResolvedValue({ email: "owner@test.com" });
  });

  it("returns 400 WEBHOOK_SIGNATURE_INVALID for bad signature", async () => {
    const body = makeBody("subscription.charged");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "0".repeat(64))
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("WEBHOOK_SIGNATURE_INVALID");
  });

  it("subscription.charged: returns 200, sets billingStatus ACTIVE and paidUntil", async () => {
    const body = makeBody("subscription.charged");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockOrgUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "org_test123" },
        data: expect.objectContaining({ billingStatus: "ACTIVE" }),
      }),
    );
    const updateCall = mockOrgUpdate.mock.calls[0]?.[0] as { data: { paidUntil: Date } } | undefined;
    expect(updateCall?.data.paidUntil).toBeInstanceOf(Date);
  });

  it("subscription.charged idempotency: skips update if paidUntil already far in future", async () => {
    // paidUntil > now+29d triggers the spec idempotency guard
    const farFuture = new Date(Date.now() + 30 * 86_400_000);
    mockOrgFindUnique.mockResolvedValue({ ...baseOrg, paidUntil: farFuture });
    const body = makeBody("subscription.charged");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockOrgUpdate).not.toHaveBeenCalled();
  });

  it("subscription.halted: returns 200, sets billingStatus GRACE", async () => {
    const body = makeBody("subscription.halted");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockOrgUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "org_test123" },
        data: expect.objectContaining({ billingStatus: "GRACE" }),
      }),
    );
  });

  it("subscription.cancelled: returns 200, does NOT change billingStatus", async () => {
    const body = makeBody("subscription.cancelled");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockOrgUpdate).not.toHaveBeenCalled();
  });

  it("subscription.completed: returns 200, does NOT change billingStatus", async () => {
    const body = makeBody("subscription.completed");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockOrgUpdate).not.toHaveBeenCalled();
  });

  it("subscription.activated: returns 200, no DB writes", async () => {
    const body = makeBody("subscription.activated");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(mockOrgUpdate).not.toHaveBeenCalled();
  });

  it("unknown event: returns 200", async () => {
    const body = makeBody("subscription.unknown_event");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
  });

  it("unknown orgId: returns 200", async () => {
    mockOrgFindUnique.mockResolvedValue(null);
    const body = makeBody("subscription.charged", "org_nonexistent");
    const res = await request(app)
      .post(WEBHOOK_PATH)
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
  });
});
