import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => {
  const tx = {
    user: { findUnique: vi.fn(), update: vi.fn() },
    $queryRaw: vi.fn(),
  };
  return {
    user: { findUnique: vi.fn() },
    session: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    tx,
  };
});

vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("bcryptjs", () => ({
  default: {
    hash: vi.fn(async (value: string) => `hash:${value}`),
    compare: vi.fn(async (value: string, hash: string) => hash === `hash:${value}`),
  },
}));
vi.mock("../../services/email.js", () => ({
  sendPasswordResetEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
}));

const { changePassword } = await import("./auth.service.js");

const input = { currentPassword: "oldpassword1", newPassword: "newpassword1" };

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue({ id: "u1", passwordHash: "hash:oldpassword1" });
  prismaMock.tx.$queryRaw.mockResolvedValue([]);
  prismaMock.tx.user.findUnique.mockResolvedValue({ passwordHash: "hash:oldpassword1" });
  prismaMock.tx.user.update.mockResolvedValue({});
  prismaMock.session.deleteMany.mockResolvedValue({ count: 0 });
});

describe("changePassword", () => {
  it("locks the user row, re-checks the verified hash, then writes the new hash", async () => {
    await expect(changePassword("u1", input, "s1")).resolves.toEqual({ success: true });
    expect(prismaMock.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.tx.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { passwordHash: "hash:newpassword1" },
    });
    expect(prismaMock.session.deleteMany).toHaveBeenCalledWith({
      where: { userId: "u1", id: { not: "s1" } },
    });
  });

  it("does not restore a password when Google recovery removed it after verification", async () => {
    // Deterministic interleaving: the old hash verified outside the lock, then a
    // Google link replaced it with the no-password sentinel before we got the lock.
    prismaMock.tx.user.findUnique.mockResolvedValue({ passwordHash: "!no-password!" });
    await expect(changePassword("u1", input, "s1")).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    expect(prismaMock.tx.user.update).not.toHaveBeenCalled();
    expect(prismaMock.session.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects when the account disappeared before the lock", async () => {
    prismaMock.tx.user.findUnique.mockResolvedValue(null);
    await expect(changePassword("u1", input)).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    expect(prismaMock.tx.user.update).not.toHaveBeenCalled();
  });
});
