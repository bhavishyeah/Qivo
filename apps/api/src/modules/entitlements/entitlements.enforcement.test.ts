import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// Workspace creation, webhooks and member invites against the real entitlement
// rules. The workspace route test goes through the real app and error handler.
const prismaMock = vi.hoisted(() => ({
  session: { findUnique: vi.fn() },
  workspace: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() },
  workspaceMember: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  webhook: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../forms/form.service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../forms/form.service.js")>()),
  getEditableForm: vi.fn(async () => ({ id: "form_1", workspaceId: "ws_1" })),
}));
vi.mock("../../services/webhookDelivery.js", () => ({
  assertSafeWebhookUrl: vi.fn(async () => undefined),
  MAX_WEBHOOKS_PER_FORM: 5,
  WEBHOOK_EVENTS: ["response.created", "form.published", "form.closed"],
  sendWebhooksForResponse: vi.fn(),
  buildResponseCreatedPayload: vi.fn(),
  sendFormEventWebhooks: vi.fn(),
}));
vi.mock("../notifications/notification.service.js", () => ({
  createNotification: vi.fn(async () => ({})),
  notifyFormEvent: vi.fn(),
}));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn(async () => undefined) }));

process.env.DATABASE_URL = "postgresql://invalid:invalid@127.0.0.1:1/none";
const { default: app } = await import("../../app.js");
const { createWorkspace } = await import("../workspaces/workspace.service.js");
const { createWebhook, updateWebhook } = await import("../webhooks/webhook.service.js");
const { inviteMember } = await import("../members/member.service.js");

const NOW = new Date("2026-06-10T00:00:00.000Z");
const { clock } = await import("./entitlements.service.js");
const DAY = 86_400_000;
const lapsedOrg = {
  id: "o1",
  name: "Org",
  status: "ACTIVE",
  billingStatus: "ACTIVE",
  paidUntil: new Date(NOW.getTime() - 10 * DAY),
  verifiedBadge: true,
};

function ws(pass: boolean, organisation: Record<string, unknown> | null = null) {
  return {
    id: "ws_1",
    name: "W",
    kind: organisation ? "ORGANISATION" : "PERSONAL",
    ownerId: "u1",
    owner: { email: "owner@example.com", passGrantedAt: pass ? new Date() : null },
    organisation,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  clock.now = () => NOW;
  delete process.env.PLATFORM_ADMIN_EMAILS;
  prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
  prismaMock.$executeRaw.mockResolvedValue(1);
  prismaMock.workspace.findUnique.mockResolvedValue(ws(false));
  prismaMock.user.findUnique.mockResolvedValue({ email: "owner@example.com", passGrantedAt: null });
  prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER" });
  prismaMock.workspace.count.mockResolvedValue(1);
  prismaMock.workspace.create.mockImplementation(async (a: { data: Record<string, unknown> }) => ({ id: "new", ...a.data }));
  prismaMock.webhook.count.mockResolvedValue(0);
  prismaMock.webhook.create.mockImplementation(async (a: { data: Record<string, unknown> }) => ({
    id: "wh1",
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastDeliveryAt: null,
    ...a.data,
  }));
});

describe("createWorkspace", () => {
  it("takes the per-user lock then blocks a Free user who owns 1 workspace", async () => {
    await expect(createWorkspace({ name: "Club", ownerId: "u1" })).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
      details: { feature: "createWorkspace", requiredPlan: "PASS", limit: 1, usage: 1 },
    });
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.workspace.create).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 10_000, maxWait: 5_000 });
  });

  it("lets a Pass user with 1 create, and blocks at 3", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ email: "owner@example.com", passGrantedAt: new Date() });
    await expect(createWorkspace({ name: "Club", ownerId: "u1" })).resolves.toBeDefined();
    prismaMock.workspace.count.mockResolvedValue(3);
    await expect(createWorkspace({ name: "Club", ownerId: "u1" })).rejects.toMatchObject({
      code: "PLAN_LIMIT_REACHED",
    });
  });

  it("platform admins are unlimited", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "owner@example.com";
    prismaMock.workspace.count.mockResolvedValue(20);
    await expect(createWorkspace({ name: "Club", ownerId: "u1" })).resolves.toBeDefined();
  });

  it("POST /api/workspaces returns a typed 403 JSON error through the central handler", async () => {
    prismaMock.session.findUnique.mockResolvedValue({
      id: "s1",
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: "u1", name: "Asha", email: "owner@example.com" },
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await request(app)
      .post("/api/workspaces")
      .set("Authorization", "Bearer t")
      .send({ name: "Second space" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("PLAN_LIMIT_REACHED");
    expect(res.body.error.details).toMatchObject({ feature: "createWorkspace", limit: 1, usage: 1 });
    expect(res.body.error.message).toMatch(/Free accounts include 1 workspace/);
    expect(err).not.toHaveBeenCalled();
  });
});

describe("webhooks", () => {
  const input = { url: "https://example.com/hook" };

  it("creating a webhook on Free is FEATURE_NOT_IN_PLAN", async () => {
    await expect(createWebhook("form_1", "u1", input)).rejects.toMatchObject({
      status: 403,
      code: "FEATURE_NOT_IN_PLAN",
      details: { feature: "webhooks", requiredPlan: "PASS" },
    });
    expect(prismaMock.webhook.create).not.toHaveBeenCalled();
  });

  it("creating a webhook on Pass works", async () => {
    prismaMock.workspace.findUnique.mockResolvedValue(ws(true));
    await expect(createWebhook("form_1", "u1", input)).resolves.toBeDefined();
  });

  it("creating a webhook in a LAPSED organisation is ORG_LAPSED", async () => {
    prismaMock.workspace.findUnique.mockResolvedValue(ws(false, lapsedOrg));
    await expect(createWebhook("form_1", "u1", input)).rejects.toMatchObject({ code: "ORG_LAPSED" });
  });

  it("re-enabling is gated, disabling and already-enabled saves are not", async () => {
    prismaMock.webhook.findUnique.mockResolvedValue({ id: "wh1", formId: "form_1", enabled: false, events: [] });
    prismaMock.webhook.update.mockImplementation(async (a: { data: Record<string, unknown> }) => ({
      id: "wh1",
      formId: "form_1",
      url: "https://example.com",
      events: [],
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastDeliveryAt: null,
      description: null,
      ...a.data,
    }));
    await expect(updateWebhook("form_1", "wh1", "u1", { enabled: true })).rejects.toMatchObject({
      code: "FEATURE_NOT_IN_PLAN",
    });
    // Disabling: allowed.
    await expect(updateWebhook("form_1", "wh1", "u1", { enabled: false })).resolves.toBeDefined();
    // Already enabled (grandfathered) webhook keeps saving.
    prismaMock.webhook.findUnique.mockResolvedValue({ id: "wh1", formId: "form_1", enabled: true, events: [] });
    await expect(updateWebhook("form_1", "wh1", "u1", { enabled: true })).resolves.toBeDefined();
  });
});

describe("inviteMember", () => {
  it("is blocked in a LAPSED organisation and a SUSPENDED one", async () => {
    prismaMock.workspace.findUnique.mockResolvedValue(ws(false, lapsedOrg));
    await expect(inviteMember("ws_1", "u1", { email: "x@example.com", role: "EDITOR" })).rejects.toMatchObject({
      status: 403,
      code: "ORG_LAPSED",
      details: { feature: "inviteMember" },
    });
    prismaMock.workspace.findUnique.mockResolvedValue(ws(false, { ...lapsedOrg, status: "SUSPENDED" }));
    await expect(inviteMember("ws_1", "u1", { email: "x@example.com", role: "EDITOR" })).rejects.toMatchObject({
      code: "ORG_SUSPENDED",
    });
  });

  it("is not blocked on Free (the entitlement check passes; next error is the unknown user)", async () => {
    (prismaMock as Record<string, unknown>).user = {
      findUnique: vi.fn(async (a: { where: { email?: string } }) =>
        a.where.email ? null : { email: "owner@example.com", passGrantedAt: null },
      ),
    };
    await expect(inviteMember("ws_1", "u1", { email: "x@example.com", role: "EDITOR" })).rejects.toMatchObject({
      name: "USER_NOT_FOUND",
    });
  });
});
