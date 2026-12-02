import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  organisation: { findMany: vi.fn(), updateMany: vi.fn() },
  workspaceMember: { findMany: vi.fn() },
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
const createNotification = vi.hoisted(() =>
  vi.fn(async (_input: { userId: string; type: string; title: string; message: string; metadata?: Record<string, unknown> }) => ({})),
);
vi.mock("../notifications/notification.service.js", () => ({
  createNotification,
  notifyFormEvent: vi.fn(),
}));
const sendBillingNoticeEmail = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../services/email.js", () => ({
  sendBillingNoticeEmail,
  sendEmail: vi.fn(async () => undefined),
}));

const { runBillingNoticeSweep } = await import("./billingNotice.service.js");
const { clock } = await import("./entitlements.service.js");

const DAY = 86_400_000;
const NOW = new Date("2026-06-10T00:00:00.000Z");

function org(over: Record<string, unknown> = {}) {
  return {
    id: "o1",
    name: "Springfield College",
    status: "ACTIVE",
    billingStatus: "ACTIVE",
    paidUntil: new Date(NOW.getTime() + 3 * DAY),
    lastBillingNoticeKind: null,
    workspaceId: "w1",
    workspace: { id: "w1", name: "Springfield College" },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clock.now = () => NOW;
  prismaMock.organisation.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.workspaceMember.findMany.mockResolvedValue([
    { user: { id: "u1", email: "owner@it.test", name: "Owner" } },
  ]);
});

describe("runBillingNoticeSweep", () => {
  it("sends one DUE_SOON notice within 7 days of the due date", async () => {
    prismaMock.organisation.findMany.mockResolvedValue([org()]);
    const sent = await runBillingNoticeSweep(NOW);
    expect(sent).toBe(1);
    expect(createNotification).toHaveBeenCalledTimes(1);
    const call = createNotification.mock.calls[0]?.[0] as { type: string; metadata: Record<string, unknown> };
    expect(call.type).toBe("BILLING_NOTICE");
    expect(call.metadata).toMatchObject({ kind: "DUE_SOON", organisationId: "o1" });
    expect(sendBillingNoticeEmail).toHaveBeenCalledTimes(1);
    expect(prismaMock.organisation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { lastBillingNoticeKind: `DUE_SOON:${org().paidUntil.toISOString().slice(0, 10)}` } }),
    );
  });

  it("sends nothing on the immediately following sweep", async () => {
    prismaMock.organisation.findMany.mockResolvedValue([org({ lastBillingNoticeKind: `DUE_SOON:${org().paidUntil.toISOString().slice(0, 10)}` })]);
    const sent = await runBillingNoticeSweep(NOW);
    expect(sent).toBe(0);
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("sends GRACE during the grace window and LAPSED after it", async () => {
    prismaMock.organisation.findMany.mockResolvedValue([org({ paidUntil: new Date(NOW.getTime() - 1 * DAY) })]);
    await runBillingNoticeSweep(NOW);
    expect((createNotification.mock.calls[0]?.[0] as { metadata: Record<string, unknown> }).metadata).toMatchObject({ kind: "GRACE" });

    vi.clearAllMocks();
    prismaMock.organisation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.organisation.findMany.mockResolvedValue([org({ paidUntil: new Date(NOW.getTime() - 4 * DAY) })]);
    await runBillingNoticeSweep(NOW);
    expect((createNotification.mock.calls[0]?.[0] as { metadata: Record<string, unknown> }).metadata).toMatchObject({ kind: "LAPSED" });
  });

  it("restarts the cycle after a renewal (new paidUntil, new key)", async () => {
    const renewed = org({ paidUntil: new Date(NOW.getTime() + 40 * DAY), lastBillingNoticeKind: `DUE_SOON:${new Date(NOW.getTime() + 3 * DAY).toISOString().slice(0, 10)}` });
    prismaMock.organisation.findMany.mockResolvedValue([renewed]);
    const sent = await runBillingNoticeSweep(NOW);
    expect(sent).toBe(0);

    const soonAgain = org({ paidUntil: new Date(NOW.getTime() + 5 * DAY), lastBillingNoticeKind: `DUE_SOON:${new Date(NOW.getTime() + 40 * DAY).toISOString().slice(0, 10)}` });
    prismaMock.organisation.findMany.mockResolvedValue([soonAgain]);
    const sent2 = await runBillingNoticeSweep(NOW);
    expect(sent2).toBe(1);
  });

  it("never notices WAIVED or long-lapsed organisations", async () => {
    prismaMock.organisation.findMany.mockResolvedValue([]);
    await runBillingNoticeSweep(NOW);
    expect(prismaMock.organisation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ billingStatus: { not: "WAIVED" } }),
      }),
    );
  });

  it("rolls the claim back when every notification insert fails", async () => {
    prismaMock.organisation.findMany.mockResolvedValue([org()]);
    createNotification.mockRejectedValue(new Error("db down"));
    const sent = await runBillingNoticeSweep(NOW);
    expect(sent).toBe(0);
    const calls = prismaMock.organisation.updateMany.mock.calls;
    expect(calls[calls.length - 1]?.[0]).toMatchObject({
      where: { id: "o1", lastBillingNoticeKind: expect.any(String) },
      data: { lastBillingNoticeKind: null },
    });
  });
});
