import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  organisation: { findMany: vi.fn() },
  user: { count: vi.fn(), findMany: vi.fn() },
  notification: { findMany: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
const createNotification = vi.hoisted(() => vi.fn(async (_i: Record<string, unknown>) => ({})));
vi.mock("../notifications/notification.service.js", () => ({ createNotification, notifyFormEvent: vi.fn() }));
const sendDigestEmail = vi.hoisted(() => vi.fn(async (_to: string, _c: unknown) => undefined));
vi.mock("../../services/email.js", () => ({
  sendAdminBillingDigestEmail: sendDigestEmail,
  sendBillingNoticeEmail: vi.fn(),
  sendEmail: vi.fn(),
}));

const { runWeeklyAdminDigest, isoWeekKey } = await import("./adminDigest.service.js");

const MONDAY = new Date("2026-06-08T03:00:00.000Z"); // ISO week 24
const SAME_WEEK_LATER = new Date("2026-06-14T22:00:00.000Z");
const NEXT_WEEK = new Date("2026-06-15T03:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PLATFORM_ADMIN_EMAILS = "a@it.test,b@it.test";
  prismaMock.user.findMany.mockResolvedValue([
    { id: "ua", email: "a@it.test" },
    { id: "ub", email: "b@it.test" },
  ]);
  prismaMock.notification.findMany.mockResolvedValue([]);
  prismaMock.$queryRaw.mockResolvedValue([{ state: "ACTIVE", n: 2 }]);
  prismaMock.user.count.mockResolvedValue(1);
  prismaMock.organisation.findMany.mockResolvedValue([]);
});
afterEach(() => {
  delete process.env.PLATFORM_ADMIN_EMAILS;
});

describe("isoWeekKey", () => {
  it("uses ISO weeks in UTC", () => {
    expect(isoWeekKey(MONDAY)).toBe("2026-W24");
    expect(isoWeekKey(SAME_WEEK_LATER)).toBe("2026-W24");
    expect(isoWeekKey(NEXT_WEEK)).toBe("2026-W25");
    expect(isoWeekKey(new Date("2026-01-01T00:00:00Z"))).toBe("2026-W01");
    expect(isoWeekKey(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
  });
});

describe("runWeeklyAdminDigest", () => {
  it("notifies every admin once with the week key and sends the email", async () => {
    expect(await runWeeklyAdminDigest(MONDAY)).toBe(2);
    expect(createNotification).toHaveBeenCalledTimes(2);
    expect(createNotification.mock.calls[0]![0]).toMatchObject({
      userId: "ua",
      type: "ADMIN_DIGEST",
      metadata: expect.objectContaining({ digestKey: "2026-W24" }),
    });
    expect(sendDigestEmail).toHaveBeenCalledTimes(2);
    const lookup = prismaMock.notification.findMany.mock.calls[0]![0];
    expect(lookup.where.metadata).toEqual({ path: ["digestKey"], equals: "2026-W24" });
  });

  it("is idempotent within a week: recipients that already have the key are skipped", async () => {
    prismaMock.notification.findMany.mockResolvedValue([{ userId: "ua" }, { userId: "ub" }]);
    expect(await runWeeklyAdminDigest(SAME_WEEK_LATER)).toBe(0);
    expect(createNotification).not.toHaveBeenCalled();
    expect(sendDigestEmail).not.toHaveBeenCalled();
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("only sends to the admin who is missing the digest", async () => {
    prismaMock.notification.findMany.mockResolvedValue([{ userId: "ua" }]);
    expect(await runWeeklyAdminDigest(MONDAY)).toBe(1);
    expect(createNotification.mock.calls[0]![0]).toMatchObject({ userId: "ub" });
  });

  it("uses a new key the next week", async () => {
    await runWeeklyAdminDigest(NEXT_WEEK);
    expect(createNotification.mock.calls[0]![0]).toMatchObject({ metadata: expect.objectContaining({ digestKey: "2026-W25" }) });
  });

  it("does nothing when no platform admin is configured", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "";
    expect(await runWeeklyAdminDigest(MONDAY)).toBe(0);
    expect(prismaMock.user.findMany).not.toHaveBeenCalled();
  });

  it("an email failure never affects the notification or the result", async () => {
    sendDigestEmail.mockRejectedValue(new Error("resend down"));
    expect(await runWeeklyAdminDigest(MONDAY)).toBe(2);
  });

  it("a notification failure for one admin does not stop the others", async () => {
    createNotification.mockRejectedValueOnce(new Error("db"));
    expect(await runWeeklyAdminDigest(MONDAY)).toBe(1);
    expect(sendDigestEmail).toHaveBeenCalledTimes(1);
  });
});
