import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  formAccess: { findUnique: vi.fn(), upsert: vi.fn() },
  formAccessEntry: { count: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));
const serviceMock = vi.hoisted(() => ({ getEditableForm: vi.fn() }));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("./form.service.js", () => serviceMock);
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn() }));

const access = await import("./formAccess.js");
const admin = await import("./formAccess.admin.js");
const { logAction } = await import("../audit/audit.service.js");

describe("normalisation", () => {
  it("roll keys ignore case, whitespace and dash style but keep punctuation and zeros", () => {
    expect(access.normalizeRollKey(" 2021 - cs\u2013014 ")).toBe("2021-CS-014");
    expect(access.normalizeRollKey("2021CS014")).not.toBe(access.normalizeRollKey("2021-CS-014"));
    expect(access.normalizeRollKey("007")).not.toBe(access.normalizeRollKey("7"));
    expect(access.normalizeRollKey("\uFF11\uFF12")).toBe("12");
  });
  it("normalizes emails and domains", () => {
    expect(access.normalizeEmail("  A@B.Com ")).toBe("a@b.com");
    expect(access.normalizeDomain("@College.EDU.in")).toBe("college.edu.in");
    expect(access.normalizeDomain("*.college.edu.in")).toBe("college.edu.in");
    expect(access.normalizeDomain("localhost")).toBeNull();
    expect(access.normalizeDomain("a b.com")).toBeNull();
    expect(access.normalizeDomain("")).toBeNull();
  });
  it("domain match is exact or a true subdomain, never a substring", () => {
    const d = ["college.edu.in"];
    expect(access.emailMatchesDomains("a@college.edu.in", d)).toBe(true);
    expect(access.emailMatchesDomains("A@Student.College.edu.in", d)).toBe(true);
    expect(access.emailMatchesDomains("a@evilcollege.edu.in", d)).toBe(false);
    expect(access.emailMatchesDomains("a@college.edu.in.evil.com", d)).toBe(false);
    expect(access.emailMatchesDomains("college.edu.in", d)).toBe(false);
    expect(access.emailMatchesDomains("a@b@college.edu.in", d)).toBe(true);
  });
});

describe("access code hashing", () => {
  it("verifies case- and whitespace-insensitively, salts every hash, and stores no plain text", async () => {
    const one = await access.hashCode("Spring 24");
    const two = await access.hashCode("Spring 24");
    expect(one.hash).not.toBe(two.hash);
    expect(one.salt).not.toBe(two.salt);
    expect(one.hash).not.toMatch(/spring/i);
    expect(await access.verifyCode("  spring24 ", one.hash, one.salt)).toBe(true);
    expect(await access.verifyCode("spring25", one.hash, one.salt)).toBe(false);
    expect(await access.verifyCode("x", null, null)).toBe(false);
  });
});

describe("organiser API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMock.getEditableForm.mockResolvedValue({ id: "f1", workspaceId: "ws1" });
    prismaMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prismaMock));
    prismaMock.$queryRaw.mockResolvedValue([{ n: 0 }]);
    prismaMock.formAccess.findUnique.mockResolvedValue(null);
    prismaMock.formAccessEntry.count.mockResolvedValue(0);
  });

  it("a viewer or non-member gets the form-not-found error and nothing is written", async () => {
    serviceMock.getEditableForm.mockRejectedValue(Object.assign(new Error("nope"), { name: "FORM_NOT_FOUND" }));
    await expect(admin.getAccessConfig("f1", "viewer")).rejects.toMatchObject({ name: "FORM_NOT_FOUND" });
    await expect(admin.setAccessConfig("f1", "viewer", { mode: "anyone" })).rejects.toMatchObject({ name: "FORM_NOT_FOUND" });
    await expect(admin.replaceAccessEntries("f1", "viewer", { kind: "roll", entries: ["1"] })).rejects.toMatchObject({
      name: "FORM_NOT_FOUND",
    });
    await expect(admin.getRollAttendance("f1", "viewer")).rejects.toMatchObject({ name: "FORM_NOT_FOUND" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a list mode with no entries of that kind", async () => {
    await expect(admin.setAccessConfig("f1", "u1", { mode: "roll_list" })).rejects.toMatchObject({
      code: "ACCESS_LIST_EMPTY",
      status: 400,
    });
    await expect(admin.setAccessConfig("f1", "u1", { mode: "email_list" })).rejects.toMatchObject({
      code: "ACCESS_LIST_EMPTY",
    });
    expect(prismaMock.formAccess.upsert).not.toHaveBeenCalled();
  });

  it("requires a code when none is set, stores only a hash, and never logs or returns it", async () => {
    await expect(admin.setAccessConfig("f1", "u1", { mode: "code" })).rejects.toMatchObject({ code: "ACCESS_CODE_REQUIRED" });
    prismaMock.formAccess.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ mode: "code", domains: null, codeHash: "H", codeSalt: "S" });
    const result = await admin.setAccessConfig("f1", "u1", { mode: "code", code: "Spring 24" });
    const written = prismaMock.formAccess.upsert.mock.calls[0]![0];
    expect(written.create.codeHash).toEqual(expect.any(String));
    expect(written.create.codeSalt).toEqual(expect.any(String));
    expect(JSON.stringify(written)).not.toMatch(/spring/i);
    expect(result.codeSet).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/"H"|"S"|hash|salt/i);
    expect(JSON.stringify(vi.mocked(logAction).mock.calls)).not.toMatch(/spring/i);
    expect(vi.mocked(logAction).mock.calls[0]![0]).toMatchObject({ action: "FORM_ACCESS_CHANGED", metadata: { mode: "code" } });
  });

  it("an existing code is kept when the mode is set again without a code", async () => {
    prismaMock.formAccess.findUnique.mockResolvedValue({ mode: "anyone", domains: null, codeHash: "H", codeSalt: "S" });
    await admin.setAccessConfig("f1", "u1", { mode: "code" });
    expect(prismaMock.formAccess.upsert.mock.calls[0]![0].update).not.toHaveProperty("codeHash");
  });

  it("normalises and dedupes domains and rejects an invalid one", async () => {
    await admin.setAccessConfig("f1", "u1", { mode: "domain", domains: ["@College.edu.in", "college.edu.in", "*.other.ac.in"] });
    expect(prismaMock.formAccess.upsert.mock.calls[0]![0].create.domains).toEqual(["college.edu.in", "other.ac.in"]);
    await expect(admin.setAccessConfig("f1", "u1", { mode: "domain", domains: ["not a domain"] })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("the entries body is capped at 5000", () => {
    const big = Array.from({ length: 5001 }, (_, i) => `R${i}`);
    expect(admin.replaceEntriesSchema.safeParse({ kind: "roll", entries: big }).success).toBe(false);
    expect(admin.replaceEntriesSchema.safeParse({ kind: "roll", entries: big.slice(0, 5000) }).success).toBe(true);
    expect(admin.replaceEntriesSchema.safeParse({ kind: "roll", entries: ["x".repeat(121)] }).success).toBe(false);
  });

  it("replaces entries: normalises, counts duplicates and invalid emails", async () => {
    const out = await admin.replaceAccessEntries("f1", "u1", {
      kind: "email",
      entries: ["A@x.com", "a@X.com ", "bad", "", "b@x.com"],
    });
    expect(out).toMatchObject({ total: 2, duplicates: 1, invalidCount: 1, invalid: ["bad"] });
    expect(prismaMock.formAccessEntry.deleteMany).toHaveBeenCalledWith({ where: { formId: "f1", kind: "email" } });
    expect(prismaMock.formAccessEntry.createMany.mock.calls[0]![0].data).toEqual([
      { formId: "f1", kind: "email", key: "a@x.com", label: "a@x.com" },
      { formId: "f1", kind: "email", key: "b@x.com", label: "b@x.com" },
    ]);
  });

  it("roll entries that normalise to the same key are duplicates (first wins)", async () => {
    const out = await admin.replaceAccessEntries("f1", "u1", { kind: "roll", entries: ["2021-cs-1", "2021 - CS - 1", "2021-CS-2"] });
    expect(out).toMatchObject({ total: 2, duplicates: 1 });
    expect(prismaMock.formAccessEntry.createMany.mock.calls[0]![0].data[0]).toMatchObject({ key: "2021-CS-1", label: "2021-cs-1" });
  });

  it("will not empty the list that is currently in use", async () => {
    prismaMock.formAccess.findUnique.mockResolvedValue({ mode: "roll_list" });
    await expect(admin.replaceAccessEntries("f1", "u1", { kind: "roll", entries: [] })).rejects.toMatchObject({
      code: "ACCESS_LIST_EMPTY",
    });
    expect(prismaMock.formAccessEntry.deleteMany).not.toHaveBeenCalled();
  });

  it("attendance math: responded = total - not responded", async () => {
    prismaMock.formAccessEntry.count.mockResolvedValue(5);
    prismaMock.$queryRaw.mockResolvedValue([{ label: "R4" }, { label: "R5" }]);
    await expect(admin.getRollAttendance("f1", "u1")).resolves.toEqual({
      total: 5,
      responded: 3,
      notResponded: [{ label: "R4" }, { label: "R5" }],
    });
  });

  it("GET config never contains the code or hash", async () => {
    prismaMock.formAccess.findUnique.mockResolvedValue({ mode: "code", domains: null, codeHash: "SECRETHASH", codeSalt: "SECRETSALT" });
    const config = await admin.getAccessConfig("f1", "u1");
    expect(config.codeSet).toBe(true);
    expect(JSON.stringify(config)).not.toContain("SECRET");
  });
});
