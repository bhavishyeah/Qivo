import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

// Set env vars BEFORE importing app
process.env.RAZORPAY_KEY_ID = "rzp_test_keyid";
process.env.RAZORPAY_KEY_SECRET = "test_secret";
process.env.RAZORPAY_PASS_AMOUNT = "9900";
process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://test:test@localhost:5432/test";

const mockUserFindUnique = vi.hoisted(() => vi.fn());
const mockSessionFindUnique = vi.hoisted(() => vi.fn());
const mockCreatePassOrder = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ id: "order_X", amount: 9900, currency: "INR" }),
);

vi.mock("../../../db/prisma.js", () => ({
  default: {
    user: {
      findUnique: mockUserFindUnique,
    },
    session: {
      findUnique: mockSessionFindUnique,
    },
    organisation: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
  },
}));

vi.mock("../../../services/razorpay.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/razorpay.js")>();
  return {
    ...actual,
    createPassOrder: mockCreatePassOrder,
  };
});

vi.mock("../../audit/audit.service.js", () => ({
  logAction: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../notifications/notification.service.js", () => ({
  createNotification: vi.fn().mockResolvedValue({}),
  notifyFormEvent: vi.fn().mockResolvedValue({}),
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

const { default: app } = await import("../../../app.js");

const PASS_PATH = "/api/pass/purchase";

// Fake session for authenticated requests
const FAKE_TOKEN = "fake_session_token_pass_test";
const FAKE_SESSION = {
  id: "sess_pass_test",
  tokenHash: "dummy",
  expiresAt: new Date(Date.now() + 86_400_000),
  user: { id: "user_pass_test", name: "Test User", email: "test@example.com" },
};

describe("Pass purchase endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionFindUnique.mockResolvedValue(FAKE_SESSION);
    mockUserFindUnique.mockResolvedValue({ passGrantedAt: null });
    mockCreatePassOrder.mockResolvedValue({ id: "order_X", amount: 9900, currency: "INR" });
  });

  it("POST /api/pass/purchase — not authenticated → 401", async () => {
    // With a Bearer token but no session, requireAuth returns 401.
    // Without any auth (no Origin, no Bearer), CSRF returns 403.
    // Test with Bearer + no valid session:
    mockSessionFindUnique.mockResolvedValue(null);
    const res = await request(app)
      .post(PASS_PATH)
      .set("Authorization", "Bearer invalid_token")
      .send({});
    expect(res.status).toBe(401);
  });

  it("POST /api/pass/purchase — user has no pass, Razorpay configured → 200 with orderId", async () => {
    mockUserFindUnique.mockResolvedValue({ passGrantedAt: null });
    const res = await request(app)
      .post(PASS_PATH)
      .set("Authorization", `Bearer ${FAKE_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.orderId).toBe("order_X");
    expect(res.body.data.amount).toBe(9900);
  });

  it("POST /api/pass/purchase — user already has pass → 400 PASS_ALREADY_ACTIVATED", async () => {
    mockUserFindUnique.mockResolvedValue({ passGrantedAt: new Date() });
    const res = await request(app)
      .post(PASS_PATH)
      .set("Authorization", `Bearer ${FAKE_TOKEN}`)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("PASS_ALREADY_ACTIVATED");
  });

  it("POST /api/pass/purchase — Razorpay unconfigured → 503", async () => {
    const savedKeyId = process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_ID;
    mockUserFindUnique.mockResolvedValue({ passGrantedAt: null });
    const res = await request(app)
      .post(PASS_PATH)
      .set("Authorization", `Bearer ${FAKE_TOKEN}`)
      .send({});
    process.env.RAZORPAY_KEY_ID = savedKeyId;
    expect(res.status).toBe(503);
  });
  it("POST /api/pass/purchase works without RAZORPAY_PASS_AMOUNT (keys only)", async () => {
    const saved = process.env.RAZORPAY_PASS_AMOUNT;
    delete process.env.RAZORPAY_PASS_AMOUNT;
    // A different user, so the 3-per-15-minutes purchase limiter does not apply.
    mockSessionFindUnique.mockResolvedValue({ ...FAKE_SESSION, user: { ...FAKE_SESSION.user, id: "user_pass_default_amount" } });
    const res = await request(app).post(PASS_PATH).set("Authorization", `Bearer ${FAKE_TOKEN}`).send({});
    process.env.RAZORPAY_PASS_AMOUNT = saved;
    expect(res.status).toBe(200);
    expect(res.body.data.orderId).toBe("order_X");
  });

  it("GET /api/public/plans reports passAvailable from the Razorpay keys", async () => {
    expect((await request(app).get("/api/public/plans")).body.data.passAvailable).toBe(true);
    const saved = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_SECRET;
    const res = await request(app).get("/api/public/plans");
    process.env.RAZORPAY_KEY_SECRET = saved;
    expect(res.body.data.passAvailable).toBe(false);
  });
});
