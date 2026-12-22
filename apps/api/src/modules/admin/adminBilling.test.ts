import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  organisation: { findMany: vi.fn() },
  user: { count: vi.fn(), findMany: vi.fn() },
  notification: { findMany: vi.fn() },
  session: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn(async () => ({})) }));
vi.mock("../notifications/notification.service.js", () => ({
  createNotification: vi.fn(async () => ({})),
  notifyFormEvent: vi.fn(),
}));
vi.mock("../../services/email.js", () => ({
  sendEmail: vi.fn(async () => undefined),
  sendBillingNoticeEmail: vi.fn(async () => undefined),
  sendAdminBillingDigestEmail: vi.fn(async () => undefined),
}));

const { default: adminRouter } = await import("./admin.routes.js");
const { getBillingOverview } = await import("./adminBilling.service.js");

const DAY = 86_400_000;
const NOW = new Date("2026-06-10T00:00:00.000Z");
const ADMIN = { id: "admin1", name: "Admin", email: "admin@it.test" };
const USER = { id: "u1", name: "User", email: "user@it.test" };
const FUTURE = new Date(Date.now() + 90 * DAY);

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/admin", adminRouter);
  app.use(((error, _req, res, _next) => {
    res.status(500).json({ success: false, error: { message: error?.message } });
  }) as express.ErrorRequestHandler);
  return app;
}
const AUTH = { Authorization: "Bearer test-token" };

function org(over: Record<string, unknown>) {
  return {
    id: "o1",
    name: "Springfield College",
    status: "ACTIVE",
    billingStatus: "ACTIVE",
    paidUntil: new Date(NOW.getTime() + 3 * DAY),
    applicant: { email: "owner@it.test" },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PLATFORM_ADMIN_EMAILS = "admin@it.test";
  prismaMock.$queryRaw.mockResolvedValue([]);
  prismaMock.user.count.mockResolvedValue(0);
  prismaMock.organisation.findMany.mockResolvedValue([]);
});
afterEach(() => {
  delete process.env.PLATFORM_ADMIN_EMAILS;
});

describe("GET /api/admin/billing guard", () => {
  it("answers 401 without a session", async () => {
    prismaMock.session.findUnique.mockResolvedValue(null);
    expect((await request(makeApp()).get("/api/admin/billing")).status).toBe(401);
  });

  it("answers 403 for a non-admin and never queries billing data", async () => {
    prismaMock.session.findUnique.mockResolvedValue({ user: USER, expiresAt: FUTURE });
    const res = await request(makeApp()).get("/api/admin/billing").set(AUTH);
    expect(res.status).toBe(403);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    expect(prismaMock.organisation.findMany).not.toHaveBeenCalled();
  });

  it("fails closed when PLATFORM_ADMIN_EMAILS is empty", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "";
    prismaMock.session.findUnique.mockResolvedValue({ user: ADMIN, expiresAt: FUTURE });
    expect((await request(makeApp()).get("/api/admin/billing").set(AUTH)).status).toBe(403);
  });

  it("answers 200 with the overview for an admin", async () => {
    prismaMock.session.findUnique.mockResolvedValue({ user: ADMIN, expiresAt: FUTURE });
    const res = await request(makeApp()).get("/api/admin/billing").set(AUTH);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.summary.states).toEqual({ TRIAL: 0, ACTIVE: 0, GRACE: 0, LAPSED: 0, WAIVED: 0 });
    expect(res.body.data.renewals).toEqual([]);
  });
});

describe("getBillingOverview", () => {
  it("maps grouped states, estimates MRR from ACTIVE only and counts Pass purchases", async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      { state: "ACTIVE", n: 4 },
      { state: "TRIAL", n: 2 },
      { state: "GRACE", n: 1 },
      { state: "LAPSED", n: 3 },
      { state: "WAIVED", n: 5 },
      { state: "SUSPENDED", n: 1 },
    ]);
    prismaMock.user.count.mockResolvedValueOnce(9).mockResolvedValueOnce(2);
    const out = await getBillingOverview(NOW);
    expect(out.summary.states).toEqual({ TRIAL: 2, ACTIVE: 4, GRACE: 1, LAPSED: 3, WAIVED: 5 });
    expect(out.summary.suspended).toBe(1);
    expect(out.summary.estimatedMrrInr).toBe(4 * 99);
    expect(out.summary.passHolders).toBe(9);
    expect(out.summary.newPassPurchases30d).toBe(2);
    // One state query, two count queries, two table queries: no per-organisation queries.
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.user.count).toHaveBeenCalledTimes(2);
    expect(prismaMock.organisation.findMany).toHaveBeenCalledTimes(2);
  });

  it("builds renewal and lapsed rows with days left, days overdue and derived state", async () => {
    prismaMock.organisation.findMany
      .mockResolvedValueOnce([org({ paidUntil: new Date(NOW.getTime() + 2.2 * DAY) })])
      .mockResolvedValueOnce([
        org({ id: "o2", name: "Old Club", paidUntil: new Date(NOW.getTime() - 2 * DAY) }),
        org({ id: "o3", name: "Gone Club", paidUntil: new Date(NOW.getTime() - 10 * DAY) }),
      ]);
    const out = await getBillingOverview(NOW);
    expect(out.renewals).toEqual([
      expect.objectContaining({ organisation: "Springfield College", ownerEmail: "owner@it.test", days: 3, billingState: "ACTIVE" }),
    ]);
    expect(out.lapsed.map((r) => [r.organisation, r.days, r.billingState])).toEqual([
      ["Old Club", 2, "GRACE"],
      ["Gone Club", 10, "LAPSED"],
    ]);
    const renewalWhere = prismaMock.organisation.findMany.mock.calls[0]![0].where;
    expect(renewalWhere.paidUntil.lte.getTime() - NOW.getTime()).toBe(14 * DAY);
    expect(renewalWhere.billingStatus).toEqual({ not: "WAIVED" });
  });
});
