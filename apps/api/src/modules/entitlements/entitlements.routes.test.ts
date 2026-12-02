import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const prismaMock = vi.hoisted(() => ({
  session: { findUnique: vi.fn() },
  workspaceMember: { findUnique: vi.fn() },
  workspace: { findUnique: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  user: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));

// Dummy URL: prisma is mocked, and this keeps any real .env from being loaded.
process.env.DATABASE_URL = "postgresql://invalid:invalid@127.0.0.1:1/none";
const { default: app } = await import("../../app.js");
const { clock } = await import("./entitlements.service.js");

const NOW = new Date("2026-06-10T00:00:00.000Z");
const DAY = 86_400_000;
const realNow = clock.now;
const realAdmins = process.env.PLATFORM_ADMIN_EMAILS;
const realPay = process.env.PAYMENTS_ALLOWED_OWNER_EMAILS;

function workspaceRow(over: Record<string, unknown> = {}) {
  return {
    id: "ws1",
    name: "My Space",
    kind: "PERSONAL",
    ownerId: "u1",
    owner: { email: "asha@example.com", passGrantedAt: null },
    organisation: null,
    ...over,
  };
}
function orgRow(over: Record<string, unknown> = {}) {
  return {
    id: "org1",
    name: "Tech College",
    status: "ACTIVE",
    billingStatus: "ACTIVE",
    paidUntil: new Date(NOW.getTime() + 20 * DAY),
    verifiedBadge: true,
    ...over,
  };
}

function setup(opts: { ws?: unknown; userPass?: Date | null; owned?: number; active?: number; email?: string } = {}) {
  prismaMock.session.findUnique.mockResolvedValue({
    id: "s1",
    expiresAt: new Date(Date.now() + 60_000),
    user: { id: "u1", name: "Asha", email: opts.email ?? "asha@example.com" },
  });
  prismaMock.workspaceMember.findUnique.mockResolvedValue({ id: "m1" });
  prismaMock.workspace.findFirst.mockResolvedValue({ id: "ws1" });
  prismaMock.workspace.findUnique.mockResolvedValue(opts.ws ?? workspaceRow());
  prismaMock.workspace.count.mockResolvedValue(opts.owned ?? 1);
  prismaMock.user.findUnique.mockResolvedValue({ passGrantedAt: opts.userPass ?? null });
  prismaMock.$queryRaw.mockResolvedValue([{ count: opts.active ?? 2 }]);
}

const get = (q = "") => request(app).get(`/api/me/entitlements${q}`).set("Authorization", "Bearer t");

beforeEach(() => {
  vi.clearAllMocks();
  clock.now = () => NOW;
  delete process.env.PLATFORM_ADMIN_EMAILS;
  delete process.env.PAYMENTS_ALLOWED_OWNER_EMAILS;
});
afterEach(() => {
  clock.now = realNow;
  vi.restoreAllMocks();
  if (realAdmins === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
  else process.env.PLATFORM_ADMIN_EMAILS = realAdmins;
  if (realPay === undefined) delete process.env.PAYMENTS_ALLOWED_OWNER_EMAILS;
  else process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = realPay;
});

describe("GET /api/me/entitlements", () => {
  it("requires authentication", async () => {
    const res = await request(app).get("/api/me/entitlements");
    expect(res.status).toBe(401);
  });

  it("FREE shape: limits, usage and locked features, never cached", async () => {
    setup({ owned: 1, active: 2 });
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const d = res.body.data;
    expect(d.plan).toBe("FREE");
    expect(d.planName).toBe("Qivo Free");
    expect(d.bypass).toBe(false);
    expect(d.limits).toEqual({ ownedWorkspaces: 1, activeForms: 4 });
    expect(d.usage).toEqual({ ownedWorkspaces: 1, activeForms: 2 });
    expect(d.billing).toBeNull();
    expect(d.features.publishForm).toEqual({ allowed: true });
    expect(d.features.manualUpi).toMatchObject({ allowed: false, code: "FEATURE_NOT_IN_PLAN", requiredPlan: "PASS" });
    expect(d.features.createWorkspace).toMatchObject({ allowed: false, code: "PLAN_LIMIT_REACHED" });
  });

  it("uses the signup workspace when no workspaceId is sent", async () => {
    setup();
    await get();
    expect(prismaMock.workspace.findFirst).toHaveBeenCalled();
    expect(prismaMock.workspaceMember.findUnique).not.toHaveBeenCalled();
  });

  it("returns 404 for a workspace the caller is not in, without console.error", async () => {
    setup();
    prismaMock.workspaceMember.findUnique.mockResolvedValue(null);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await get("?workspaceId=other");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("WORKSPACE_NOT_FOUND");
    expect(err).not.toHaveBeenCalled();
  });

  it("PASS: gated features open", async () => {
    setup({ userPass: new Date(), ws: workspaceRow({ owner: { email: "asha@example.com", passGrantedAt: new Date() } }) });
    const d = (await get("?workspaceId=ws1")).body.data;
    expect(d.plan).toBe("PASS");
    expect(d.accountPlan).toBe("PASS");
    expect(d.limits).toEqual({ ownedWorkspaces: 3, activeForms: 200 });
    expect(d.features.manualUpi).toEqual({ allowed: true });
    expect(d.features.webhooks).toEqual({ allowed: true });
    // Razorpay still needs the owner allow-list (unset here).
    expect(d.features.razorpay).toMatchObject({ allowed: false, code: "PAYMENTS_NOT_ALLOWED", requiredPlan: null });
  });

  it("PASS with the owner on the allow-list: Razorpay allowed", async () => {
    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "asha@example.com";
    setup({ userPass: new Date(), ws: workspaceRow({ owner: { email: "asha@example.com", passGrantedAt: new Date() } }) });
    const d = (await get("?workspaceId=ws1")).body.data;
    expect(d.features.razorpay).toEqual({ allowed: true });
  });

  it.each([
    ["TRIAL", { billingStatus: "TRIAL" }, true],
    ["ACTIVE", {}, true],
    ["GRACE", { paidUntil: new Date(NOW.getTime() - DAY) }, true],
    ["LAPSED", { paidUntil: new Date(NOW.getTime() - 10 * DAY) }, false],
    ["SUSPENDED", { status: "SUSPENDED" }, false],
  ])("organisation %s", async (state, over, canPublish) => {
    setup({
      ws: workspaceRow({ kind: "ORGANISATION", organisation: orgRow(over as Record<string, unknown>) }),
    });
    const d = (await get("?workspaceId=ws1")).body.data;
    expect(d.plan).toBe("ORGANISATION");
    expect(d.planName).toBe("Qivo for Institutions");
    expect(d.billing.state).toBe(state);
    expect(d.organisation).toMatchObject({ id: "org1", verified: state !== "SUSPENDED" });
    expect(d.features.publishForm.allowed).toBe(canPublish);
    if (state === "LAPSED") expect(d.features.publishForm.code).toBe("ORG_LAPSED");
    if (state === "SUSPENDED") expect(d.features.inviteMember.code).toBe("ORG_SUSPENDED");
  });

  it("GRACE reports the grace end and days until due", async () => {
    setup({
      ws: workspaceRow({ kind: "ORGANISATION", organisation: orgRow({ paidUntil: new Date(NOW.getTime() - DAY) }) }),
    });
    const d = (await get("?workspaceId=ws1")).body.data;
    expect(d.billing.graceEndsAt).toBe(new Date(NOW.getTime() + 2 * DAY).toISOString());
    expect(d.billing.daysUntilDue).toBe(-1);
  });

  it("platform admin: bypass, no limits, isPlatformAdmin", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "boss@example.com";
    setup({ email: "boss@example.com", owned: 9, active: 50 });
    const d = (await get("?workspaceId=ws1")).body.data;
    expect(d.bypass).toBe(true);
    expect(d.isPlatformAdmin).toBe(true);
    expect(d.limits).toEqual({ ownedWorkspaces: null, activeForms: null });
    expect(d.features.manualUpi).toEqual({ allowed: true });
    expect(d.features.createWorkspace).toEqual({ allowed: true });
  });

  it("a non-admin gets isPlatformAdmin false", async () => {
    setup();
    expect((await get()).body.data.isPlatformAdmin).toBe(false);
  });
});

describe("GET /api/public/plans", () => {
  it("serves the catalogue from the constants without auth", async () => {
    const res = await request(app).get("/api/public/plans");
    expect(res.status).toBe(200);
    expect(res.body.data.billingNote).toMatch(/Billing opens soon/);
    const ids = res.body.data.plans.map((p: { id: string }) => p.id);
    expect(ids).toEqual(["FREE", "PASS", "ORGANISATION"]);
    expect(res.body.data.plans[0].limits.activeForms).toBe(4);
  });
});

describe("central error handler", () => {
  it("renders an HttpError as JSON without console.error", async () => {
    setup();
    prismaMock.workspaceMember.findUnique.mockResolvedValue(null);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await get("?workspaceId=x");
    expect(res.body).toMatchObject({ success: false, error: { code: "WORKSPACE_NOT_FOUND" } });
    expect(err).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("WORKSPACE_NOT_FOUND"));
  });
});
