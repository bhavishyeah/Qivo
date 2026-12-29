import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const calls = vi.hoisted(() => [] as string[]);

function track<T>(name: string, impl: () => T) {
  return vi.fn(async () => {
    calls.push(name);
    return impl();
  });
}

const txMock = vi.hoisted(() => ({
  workspace: { findMany: vi.fn(), deleteMany: vi.fn() },
  workspaceMember: { count: vi.fn() },
  form: { findMany: vi.fn(), updateMany: vi.fn() },
  formResponse: { findMany: vi.fn(), updateMany: vi.fn() },
  formTemplate: { findMany: vi.fn(), updateMany: vi.fn() },
  webhook: { findMany: vi.fn(), updateMany: vi.fn() },
  formShare: { findMany: vi.fn(), updateMany: vi.fn() },
  user: { delete: vi.fn() },
}));

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  workspaceMember: { findMany: vi.fn() },
  form: { findMany: vi.fn() },
  formResponse: { findMany: vi.fn() },
  organisation: { findFirst: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));

const logActionMock = vi.hoisted(() => vi.fn());
vi.mock("../audit/audit.service.js", () => ({ logAction: logActionMock }));

const destroyAssetsMock = vi.hoisted(() => vi.fn());
vi.mock("../../services/cloudinary.js", () => ({
  destroyAssets: destroyAssetsMock,
  extractCloudinaryAssets: (value: unknown) =>
    JSON.stringify(value ?? null).includes("res.cloudinary.com")
      ? [{ resourceType: "image", publicId: "folder/pic" }]
      : [],
}));

const sendDeletedEmailMock = vi.hoisted(() => vi.fn());
vi.mock("../../services/email.js", () => ({
  sendAccountDeletedEmail: sendDeletedEmailMock,
  sendPasswordResetEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
}));

const { deleteAccount, exportAccountData } = await import("./account.service.js");

const USER_ID = "user_1";
const EMAIL = "Owner@Example.com";

function resetTx() {
  calls.length = 0;
  txMock.workspace.findMany.mockImplementation(async (args: { where: { ownerId?: string; id?: unknown } }) => {
    if (args.where.ownerId) return [{ id: "ws_own", logoUrl: null }];
    return [{ id: "ws_other", ownerId: "other_owner" }];
  });
  txMock.workspaceMember.count.mockResolvedValue(0);
  txMock.form.findMany.mockImplementation(async (args: { where: { workspaceId: unknown } }) => {
    const w = args.where.workspaceId as { in?: string[]; notIn?: string[] };
    if (w.in) return [{ schema: { sections: [{ questions: [{ imageUrl: "https://res.cloudinary.com/c/image/upload/v1/folder/pic.png" }] }] } }];
    return [{ workspaceId: "ws_other" }];
  });
  txMock.formResponse.findMany.mockResolvedValue([]);
  txMock.formTemplate.findMany.mockResolvedValue([]);
  txMock.webhook.findMany.mockResolvedValue([]);
  txMock.formShare.findMany.mockResolvedValue([]);
  txMock.form.updateMany.mockImplementation(track("form.updateMany", () => ({ count: 1 })));
  txMock.formTemplate.updateMany.mockImplementation(track("template.updateMany", () => ({ count: 0 })));
  txMock.webhook.updateMany.mockImplementation(track("webhook.updateMany", () => ({ count: 0 })));
  txMock.formShare.updateMany.mockImplementation(track("share.updateMany", () => ({ count: 0 })));
  txMock.workspace.deleteMany.mockImplementation(track("workspace.deleteMany", () => ({ count: 1 })));
  txMock.user.delete.mockImplementation(track("user.delete", () => ({})));
}

beforeEach(() => {
  vi.resetAllMocks();
  resetTx();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof txMock) => unknown) => fn(txMock));
  prismaMock.user.findUnique.mockResolvedValue({
    id: USER_ID,
    email: EMAIL,
    passwordHash: bcrypt.hashSync("correct-horse", 4),
  });
  prismaMock.organisation.findFirst.mockResolvedValue(null);
  prismaMock.organisation.findMany.mockResolvedValue([]);
  logActionMock.mockResolvedValue(undefined);
  destroyAssetsMock.mockResolvedValue(undefined);
  sendDeletedEmailMock.mockResolvedValue(undefined);
});

describe("deleteAccount with an institution", () => {
  it("is blocked with 409 ORG_OWNER_BLOCKED while the user's organisation is ACTIVE or SUSPENDED", async () => {
    prismaMock.organisation.findFirst.mockResolvedValue({ id: "org_1" });
    await expect(
      deleteAccount(USER_ID, { email: EMAIL, password: "correct-horse" }),
    ).rejects.toMatchObject({ status: 409, code: "ORG_OWNER_BLOCKED" });
    expect(prismaMock.organisation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { applicantUserId: USER_ID, status: { in: ["ACTIVE", "SUSPENDED"] } },
      }),
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("is not blocked by a PENDING or REJECTED application (they cascade away)", async () => {
    await deleteAccount(USER_ID, { email: EMAIL, password: "correct-horse" });
    expect(prismaMock.$transaction).toHaveBeenCalled();
  });
});

describe("exportAccountData organisations", () => {
  it("includes the user's own applications and never selects adminNotes", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID, name: "A", email: EMAIL });
    prismaMock.workspaceMember.findMany.mockResolvedValue([]);
    prismaMock.form.findMany.mockResolvedValue([]);
    prismaMock.formResponse.findMany.mockResolvedValue([]);
    prismaMock.organisation.findMany.mockResolvedValue([{ name: "Tech College", status: "ACTIVE" }]);
    const data = await exportAccountData(USER_ID);
    expect(data.organisations).toEqual([{ name: "Tech College", status: "ACTIVE" }]);
    const select = (prismaMock.organisation.findMany.mock.calls[0]?.[0] as { select: Record<string, boolean> }).select;
    expect(select).not.toHaveProperty("adminNotes");
  });
});

describe("deleteAccount", () => {
  it("rejects a wrong typed email without touching data", async () => {
    await expect(
      deleteAccount(USER_ID, { email: "someone@else.com", password: "correct-horse" }),
    ).rejects.toMatchObject({ name: "EMAIL_MISMATCH" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("requires the password when the account has one", async () => {
    await expect(deleteAccount(USER_ID, { email: EMAIL })).rejects.toMatchObject({
      name: "PASSWORD_REQUIRED",
    });
    await expect(
      deleteAccount(USER_ID, { email: EMAIL, password: "wrong-password" }),
    ).rejects.toMatchObject({ name: "PASSWORD_INVALID" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("does not ask for a password on accounts without one", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: USER_ID,
      email: EMAIL,
      passwordHash: "oauth:no-password",
    });
    await expect(deleteAccount(USER_ID, { email: EMAIL.toLowerCase() })).resolves.toEqual({
      deleted: true,
    });
  });

  it("blocks the sole owner of a workspace that still has other members", async () => {
    txMock.workspaceMember.count.mockResolvedValue(2);

    await expect(
      deleteAccount(USER_ID, { email: EMAIL, password: "correct-horse" }),
    ).rejects.toMatchObject({ name: "SOLE_OWNER_BLOCKED" });
    expect(txMock.workspace.deleteMany).not.toHaveBeenCalled();
    expect(txMock.user.delete).not.toHaveBeenCalled();
    expect(logActionMock).not.toHaveBeenCalled();
    expect(sendDeletedEmailMock).not.toHaveBeenCalled();
  });

  it("reassigns, deletes owned workspaces, then the user, in that order", async () => {
    await deleteAccount(USER_ID, { email: EMAIL, password: "correct-horse" });

    expect(txMock.form.updateMany).toHaveBeenCalledWith({
      where: { ownerId: USER_ID, workspaceId: "ws_other" },
      data: { ownerId: "other_owner" },
    });
    const reassignEnd = Math.max(
      calls.lastIndexOf("form.updateMany"),
      calls.lastIndexOf("template.updateMany"),
      calls.lastIndexOf("webhook.updateMany"),
      calls.lastIndexOf("share.updateMany"),
    );
    expect(reassignEnd).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("workspace.deleteMany")).toBeGreaterThan(reassignEnd);
    expect(calls.indexOf("user.delete")).toBeGreaterThan(calls.indexOf("workspace.deleteMany"));
    expect(txMock.workspace.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["ws_own"] } } });
    expect(txMock.user.delete).toHaveBeenCalledWith({ where: { id: USER_ID } });
  });

  it("writes an audit entry without PII and runs post-commit cleanup", async () => {
    await deleteAccount(USER_ID, { email: EMAIL, password: "correct-horse" });

    expect(logActionMock).toHaveBeenCalledTimes(1);
    const entry = logActionMock.mock.calls[0]![0];
    expect(entry.action).toBe("account.delete");
    const serialized = JSON.stringify(entry).toLowerCase();
    expect(serialized).not.toContain("example.com");
    expect(serialized).not.toContain("owner@");
    expect(destroyAssetsMock).toHaveBeenCalledWith([
      { resourceType: "image", publicId: "folder/pic" },
    ]);
    expect(sendDeletedEmailMock).toHaveBeenCalledWith(EMAIL);
  });
});

describe("exportAccountData", () => {
  it("returns schemaVersion 1, labelled answers and no secret fields", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: USER_ID,
      name: "Owner",
      email: EMAIL,
      emailVerified: true,
      avatarUrl: null,
      createdAt: new Date("2024-01-01"),
    });
    prismaMock.workspaceMember.findMany.mockResolvedValue([
      { role: "OWNER", joinedAt: new Date("2024-01-01"), workspace: { id: "ws_own", name: "Mine", slug: "mine", type: "PERSONAL" } },
    ]);
    prismaMock.form.findMany.mockResolvedValue([
      {
        id: "f1",
        workspaceId: "ws_own",
        title: "Survey",
        description: null,
        slug: "survey",
        status: "PUBLISHED",
        schema: { sections: [{ questions: [{ id: "q1", label: "Your name" }] }] },
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    prismaMock.formResponse.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "r1", formId: "f1", respondentEmail: null, answers: { q1: "Asha" }, submittedAt: new Date() },
      ]);

    const data = await exportAccountData(USER_ID);

    expect(data.schemaVersion).toBe(1);
    expect(data.responses[0]!.answers).toEqual([
      { questionId: "q1", question: "Your name", value: "Asha" },
    ]);
    const json = JSON.stringify(data);
    for (const key of ["passwordHash", "verifyToken", "resetToken", "googleId", "tokenHash"]) {
      expect(json).not.toContain(key);
    }
    // Explicit field selection on the user query.
    const userSelect = prismaMock.user.findUnique.mock.calls[0]![0].select;
    expect(userSelect.passwordHash).toBeUndefined();
    expect(userSelect.email).toBe(true);
  });
});
