import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    platformSetting: { findUnique: vi.fn(), upsert: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  return {
    platformSetting: { findUnique: vi.fn() },
    user: { findUnique: vi.fn(), count: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    tx,
  };
});
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));

const { updateRespondentSigninAdmin, respondentSigninPatchSchema } = await import("./adminSettings.service.js");
const { getPlatformRespondentSignin, parsePlatformRespondentSignin } = await import("../forms/respondentSignin.js");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tx.platformSetting.findUnique.mockResolvedValue(null);
  prismaMock.tx.platformSetting.upsert.mockResolvedValue({});
  prismaMock.tx.auditLog.create.mockResolvedValue({});
  prismaMock.platformSetting.findUnique.mockResolvedValue(null);
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.count.mockResolvedValue(0);
  prismaMock.$queryRaw.mockResolvedValue([]);
});

describe("platform setting defaults", () => {
  it("is ON with verification not required when the row is missing", async () => {
    expect(await getPlatformRespondentSignin()).toEqual({ enabled: true, requireVerifiedEmail: false });
  });

  it("falls back to the defaults on malformed JSON instead of failing open to anonymous", () => {
    for (const bad of [null, "yes", 7, [], { enabled: "no" }]) {
      expect(parsePlatformRespondentSignin(bad).enabled).toBe(true);
    }
  });

  it("propagates a database error (fail closed)", async () => {
    prismaMock.platformSetting.findUnique.mockRejectedValue(new Error("db down"));
    await expect(getPlatformRespondentSignin()).rejects.toThrow("db down");
  });
});

describe("PATCH body", () => {
  it("is strict and needs at least one field", () => {
    expect(respondentSigninPatchSchema.safeParse({}).success).toBe(false);
    expect(respondentSigninPatchSchema.safeParse({ enabled: false, extra: 1 }).success).toBe(false);
    expect(respondentSigninPatchSchema.safeParse({ enabled: "false" }).success).toBe(false);
    expect(respondentSigninPatchSchema.safeParse({ enabled: false }).success).toBe(true);
    expect(respondentSigninPatchSchema.safeParse({ requireVerifiedEmail: true }).success).toBe(true);
  });
});

describe("updateRespondentSigninAdmin", () => {
  it("locks, reads the real before, upserts and audits in one transaction", async () => {
    prismaMock.tx.platformSetting.findUnique.mockResolvedValue({
      value: { enabled: true, requireVerifiedEmail: false },
    });
    await updateRespondentSigninAdmin("admin_1", { enabled: false });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    const order = [
      prismaMock.tx.$executeRaw.mock.invocationCallOrder[0]!,
      prismaMock.tx.platformSetting.findUnique.mock.invocationCallOrder[0]!,
      prismaMock.tx.platformSetting.upsert.mock.invocationCallOrder[0]!,
      prismaMock.tx.auditLog.create.mock.invocationCallOrder[0]!,
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(prismaMock.tx.platformSetting.upsert.mock.calls[0]![0].update.value).toEqual({
      enabled: false,
      requireVerifiedEmail: false,
    });
    expect(prismaMock.tx.auditLog.create.mock.calls[0]![0].data).toMatchObject({
      workspaceId: "platform",
      userId: "admin_1",
      action: "PLATFORM_RESPONDENT_SIGNIN_UPDATED",
      entityType: "PlatformSetting",
      entityId: "respondentSignin",
      metadata: {
        before: { enabled: true, requireVerifiedEmail: false },
        after: { enabled: false, requireVerifiedEmail: false },
      },
    });
  });

  it("uses the defaults as `before` when the row is absent and keeps unspecified fields", async () => {
    await updateRespondentSigninAdmin("admin_1", { requireVerifiedEmail: true });
    expect(prismaMock.tx.auditLog.create.mock.calls[0]![0].data.metadata).toEqual({
      before: { enabled: true, requireVerifiedEmail: false },
      after: { enabled: true, requireVerifiedEmail: true },
    });
  });

  it("a failed audit write fails the change (the switch never changes unlogged)", async () => {
    prismaMock.tx.auditLog.create.mockRejectedValue(new Error("audit down"));
    await expect(updateRespondentSigninAdmin("admin_1", { enabled: false })).rejects.toThrow("audit down");
  });
});
