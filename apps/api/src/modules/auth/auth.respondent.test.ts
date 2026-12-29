import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => {
  const tx = {
    user: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    workspace: { create: vi.fn() },
    workspaceMember: { count: vi.fn() },
    session: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };
  return {
    // Outside the transaction (separate fns from the tx ones on purpose).
    user: { findUnique: vi.fn() },
    workspaceMember: { count: vi.fn() },
    workspace: { findFirst: vi.fn() },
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

const { signup, login } = await import("./auth.service.js");
const { CURRENT_CONSENT_VERSION, assertCurrentConsent, hasCurrentConsent } = await import("./consent.js");

const consent = { accepted: true, version: CURRENT_CONSENT_VERSION };
const DAY = 24 * 60 * 60 * 1000;

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "user_1",
    name: "Asha",
    email: "asha@example.com",
    emailVerified: false,
    consentVersion: null,
    signupSource: null,
    passwordHash: "hash:password123",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.PLATFORM_ADMIN_EMAILS;
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.tx.user.create.mockImplementation(async (args: { data: Record<string, unknown> }) =>
    userRow({ ...args.data, id: "user_new", consentVersion: args.data.consentVersion ?? null }),
  );
  prismaMock.tx.workspace.create.mockImplementation(async () => ({ id: "ws_1", name: "W", slug: "w" }));
  prismaMock.tx.session.create.mockResolvedValue({});
  prismaMock.tx.workspaceMember.count.mockResolvedValue(0);
  prismaMock.tx.$queryRaw.mockResolvedValue([]);
  prismaMock.workspace.findFirst.mockResolvedValue(null);
  prismaMock.workspaceMember.count.mockResolvedValue(0);
});

describe("consent module", () => {
  it("accepts only the current version", () => {
    expect(() => assertCurrentConsent(consent)).not.toThrow();
    expect(() => assertCurrentConsent(undefined)).toThrow(/accept/i);
    expect(() => assertCurrentConsent({ accepted: false, version: CURRENT_CONSENT_VERSION })).toThrow();
    expect(() => assertCurrentConsent({ accepted: true, version: "2020-old" })).toThrow(/out of date/i);
    expect(hasCurrentConsent(CURRENT_CONSENT_VERSION)).toBe(true);
    expect(hasCurrentConsent("2020-old")).toBe(false);
    expect(hasCurrentConsent(null)).toBe(false);
  });
});

describe("signup from the form prompt", () => {
  const base = { name: "Asha", email: "Asha@Example.com", password: "password123" };

  it("requires accepted consent for the current version", async () => {
    await expect(signup({ ...base, source: "form" })).rejects.toMatchObject({ code: "CONSENT_NOT_ACCEPTED" });
    await expect(
      signup({ ...base, source: "form", consent: { accepted: true, version: "old" } }),
    ).rejects.toMatchObject({ code: "CONSENT_VERSION_UNSUPPORTED" });
    expect(prismaMock.tx.user.create).not.toHaveBeenCalled();
  });

  it("creates a workspace-less account with the server-set consent and a sliding session", async () => {
    const before = Date.now();
    const result = await signup({ ...base, source: "form", consent });
    const data = prismaMock.tx.user.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      email: "asha@example.com",
      signupSource: "form",
      consentVersion: CURRENT_CONSENT_VERSION,
    });
    expect(data.consentAt).toBeInstanceOf(Date);
    expect(prismaMock.tx.workspace.create).not.toHaveBeenCalled();
    expect(result.workspace).toBeNull();
    expect(result.user.hasWorkspace).toBe(false);
    const session = prismaMock.tx.session.create.mock.calls[0]![0].data;
    expect(session.sliding).toBe(true);
    expect(session.expiresAt.getTime() - before).toBeGreaterThan(364 * DAY);
    expect(session.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(session.tokenHash).not.toBe(result.sessionToken);
    // Password sign-ups start unverified; verification can be required later.
    expect(result.user.emailVerified).toBe(false);
  });

  it("rejects platform admin addresses with EMAIL_RESERVED", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "boss@example.com";
    await expect(
      signup({ ...base, email: "Boss@Example.com", source: "form", consent }),
    ).rejects.toMatchObject({ code: "EMAIL_RESERVED", status: 409 });
  });

  it("rejects platform admin addresses without source and creates nothing", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "boss@example.com";
    await expect(signup({ ...base, email: "Boss@Example.com" })).rejects.toMatchObject({
      code: "EMAIL_RESERVED",
      status: 409,
    });
    expect(prismaMock.tx.user.create).not.toHaveBeenCalled();
    expect(prismaMock.tx.workspace.create).not.toHaveBeenCalled();
    expect(prismaMock.tx.session.create).not.toHaveBeenCalled();
  });
  it("maps a unique violation on email to the existing conflict", async () => {
    prismaMock.tx.user.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    await expect(signup({ ...base, source: "form", consent })).rejects.toMatchObject({ name: "CONFLICT" });
  });

  it("without source behaves as before: workspace created, 30-day non-sliding session", async () => {
    const before = Date.now();
    const result = await signup(base);
    expect(prismaMock.tx.workspace.create).toHaveBeenCalledTimes(1);
    expect(result.workspace).not.toBeNull();
    const data = prismaMock.tx.user.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("signupSource");
    const session = prismaMock.tx.session.create.mock.calls[0]![0].data;
    expect(session.sliding).toBe(false);
    expect(session.expiresAt.getTime() - before).toBeLessThan(31 * DAY);
  });
});

describe("login from the form prompt", () => {
  const creds = { email: "asha@example.com", password: "password123" };

  it("keeps the generic error for a wrong password and creates no session", async () => {
    prismaMock.user.findUnique.mockResolvedValue(userRow());
    await expect(login({ ...creds, password: "wrong-password" })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    expect(prismaMock.tx.session.create).not.toHaveBeenCalled();
  });

  it("fails when the password changed between the check and the row lock (T5b)", async () => {
    prismaMock.user.findUnique.mockResolvedValue(userRow());
    prismaMock.tx.user.findUnique.mockResolvedValue(userRow({ passwordHash: "hash:changed" }));
    await expect(login(creds)).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    expect(prismaMock.tx.session.create).not.toHaveBeenCalled();
    // The row was locked before the re-read.
    expect(prismaMock.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("records consent on the account and issues a sliding session for a respondent account", async () => {
    const row = userRow({ signupSource: "form" });
    prismaMock.user.findUnique.mockResolvedValue(row);
    prismaMock.tx.user.findUnique.mockResolvedValue(row);
    prismaMock.tx.user.update.mockResolvedValue({ ...row, consentVersion: CURRENT_CONSENT_VERSION });
    await login({ ...creds, source: "form", consent });
    expect(prismaMock.tx.user.update.mock.calls[0]![0].data.consentVersion).toBe(CURRENT_CONSENT_VERSION);
    expect(prismaMock.tx.session.create.mock.calls[0]![0].data.sliding).toBe(true);
  });

  it("an organiser logging in through the prompt keeps the 30-day session", async () => {
    const row = userRow({ signupSource: null });
    prismaMock.user.findUnique.mockResolvedValue(row);
    prismaMock.tx.user.findUnique.mockResolvedValue(row);
    prismaMock.tx.user.update.mockResolvedValue(row);
    await login({ ...creds, source: "form", consent });
    expect(prismaMock.tx.session.create.mock.calls[0]![0].data.sliding).toBe(false);
  });

  it("a respondent with a workspace membership or admin email is not sliding", async () => {
    const row = userRow({ signupSource: "form", consentVersion: CURRENT_CONSENT_VERSION });
    prismaMock.user.findUnique.mockResolvedValue(row);
    prismaMock.tx.user.findUnique.mockResolvedValue(row);
    prismaMock.tx.workspaceMember.count.mockResolvedValue(1);
    await login({ ...creds, source: "form", consent });
    expect(prismaMock.tx.session.create.mock.calls[0]![0].data.sliding).toBe(false);

    prismaMock.tx.workspaceMember.count.mockResolvedValue(0);
    prismaMock.tx.session.create.mockClear();
    process.env.PLATFORM_ADMIN_EMAILS = "asha@example.com";
    await login({ ...creds, source: "form", consent });
    expect(prismaMock.tx.session.create.mock.calls[0]![0].data.sliding).toBe(false);
  });

  it("requires consent when source is form", async () => {
    await expect(login({ ...creds, source: "form" })).rejects.toMatchObject({ code: "CONSENT_NOT_ACCEPTED" });
  });
});
