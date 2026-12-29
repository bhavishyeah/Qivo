import { beforeEach, describe, expect, it, vi } from "vitest";

const tokenPayload = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    async verifyIdToken() {
      return { getPayload: () => tokenPayload.value };
    }
  },
}));

const prismaMock = vi.hoisted(() => {
  const tx = {
    user: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    workspace: { create: vi.fn() },
    workspaceMember: { count: vi.fn() },
    session: { create: vi.fn(), deleteMany: vi.fn() },
    $queryRaw: vi.fn(),
  };
  return {
    workspace: { findFirst: vi.fn() },
    workspaceMember: { count: vi.fn() },
    $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    tx,
  };
});
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../../services/email.js", () => ({
  sendPasswordResetEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
}));

const { googleSignIn } = await import("./google.service.js");
const { CURRENT_CONSENT_VERSION } = await import("./consent.js");

const consent = { accepted: true, version: CURRENT_CONSENT_VERSION };
const NONCE = "n".repeat(24);

function user(overrides: Record<string, unknown> = {}) {
  return {
    id: "user_1",
    name: "Asha",
    email: "asha@example.com",
    googleId: null,
    emailVerified: false,
    passwordHash: "hash:password123",
    avatarUrl: null,
    consentVersion: null,
    signupSource: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.GOOGLE_CLIENT_ID = "client";
  delete process.env.PLATFORM_ADMIN_EMAILS;
  tokenPayload.value = { sub: "sub_1", email: "Asha@Example.com", email_verified: true, name: "Asha" };
  prismaMock.tx.user.findUnique.mockResolvedValue(null);
  prismaMock.tx.user.create.mockImplementation(async (args: { data: Record<string, unknown> }) =>
    user({ ...args.data, id: "user_new", passwordHash: null }),
  );
  prismaMock.tx.user.update.mockImplementation(async (args: { data: Record<string, unknown> }) =>
    user({ ...args.data }),
  );
  prismaMock.tx.workspace.create.mockResolvedValue({});
  prismaMock.tx.session.create.mockResolvedValue({});
  prismaMock.tx.session.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.tx.workspaceMember.count.mockResolvedValue(0);
  prismaMock.tx.$queryRaw.mockResolvedValue([]);
  prismaMock.workspace.findFirst.mockResolvedValue(null);
  prismaMock.workspaceMember.count.mockResolvedValue(0);
});

function lookups(bySubject: unknown, byEmail: unknown) {
  prismaMock.tx.user.findUnique.mockImplementation(async (args: { where: Record<string, unknown> }) => {
    if ("googleId" in args.where) return bySubject;
    if ("email" in args.where) return byEmail;
    // Re-read under the row lock (by id).
    return bySubject ?? byEmail;
  });
}

describe("nonce handling", () => {
  it("requires a nonce for the redirect flow", async () => {
    await expect(googleSignIn({ idToken: "t", flow: "redirect" })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
  });

  it("requires an equal nonce whenever the token carries one, whatever the declared flow", async () => {
    tokenPayload.value = { ...tokenPayload.value, nonce: NONCE };
    await expect(googleSignIn({ idToken: "t", flow: "popup" })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    await expect(googleSignIn({ idToken: "t", nonce: "x".repeat(24) })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    await expect(googleSignIn({ idToken: "t", nonce: NONCE, flow: "redirect" })).resolves.toMatchObject({
      newAccount: true,
    });
  });

  it("rejects an unverified Google email", async () => {
    tokenPayload.value = { ...tokenPayload.value, email_verified: false };
    await expect(googleSignIn({ idToken: "t" })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
  });
});

describe("identity rules", () => {
  it("creates a respondent account with consent, verified email, no workspace, sliding session", async () => {
    const result = await googleSignIn({ idToken: "t", source: "form", consent });
    const data = prismaMock.tx.user.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ emailVerified: true, signupSource: "form", consentVersion: CURRENT_CONSENT_VERSION });
    expect(prismaMock.tx.workspace.create).not.toHaveBeenCalled();
    expect(prismaMock.tx.session.create.mock.calls[0]![0].data.sliding).toBe(true);
    expect(result.newAccount).toBe(true);
  });

  it("requires accepted consent when source is form", async () => {
    await expect(googleSignIn({ idToken: "t", source: "form" })).rejects.toMatchObject({
      code: "CONSENT_NOT_ACCEPTED",
    });
  });

  it("links a never-linked email user and removes an unverified squatter password and sessions", async () => {
    const squatted = user();
    lookups(null, squatted);
    const result = await googleSignIn({ idToken: "t" });
    const update = prismaMock.tx.user.update.mock.calls[0]![0].data;
    expect(update).toMatchObject({ googleId: "sub_1", emailVerified: true, passwordHash: "oauth:no-password" });
    expect(prismaMock.tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "user_1" } });
    expect(result.passwordRemoved).toBe(true);
    // The row was locked before linking.
    expect(prismaMock.tx.$queryRaw).toHaveBeenCalled();
  });

  it("keeps the password of an already verified account when linking", async () => {
    lookups(null, user({ emailVerified: true }));
    const result = await googleSignIn({ idToken: "t" });
    expect(prismaMock.tx.user.update.mock.calls[0]![0].data).not.toHaveProperty("passwordHash");
    expect(prismaMock.tx.session.deleteMany).not.toHaveBeenCalled();
    expect(result.passwordRemoved).toBe(false);
  });

  it("signs in when the stored googleId equals the token subject", async () => {
    lookups(user({ googleId: "sub_1", emailVerified: true }), user({ googleId: "sub_1", emailVerified: true }));
    await expect(googleSignIn({ idToken: "t" })).resolves.toMatchObject({ newAccount: false });
  });

  it("rejects a different non-null googleId and never overwrites it (identity swap)", async () => {
    lookups(null, user({ googleId: "sub_OLD", emailVerified: true }));
    await expect(googleSignIn({ idToken: "t" })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    expect(prismaMock.tx.user.update).not.toHaveBeenCalled();
    expect(prismaMock.tx.session.create).not.toHaveBeenCalled();
  });

  it("rejects when the subject lookup and the email lookup are different people", async () => {
    lookups(user({ id: "user_a", googleId: "sub_1" }), user({ id: "user_b" }));
    await expect(googleSignIn({ idToken: "t" })).rejects.toMatchObject({ name: "UNAUTHORIZED" });
    expect(prismaMock.tx.user.update).not.toHaveBeenCalled();
    expect(prismaMock.tx.session.create).not.toHaveBeenCalled();
  });

  it("retries once as a link after a unique violation on first-time create", async () => {
    let creates = 0;
    prismaMock.tx.user.create.mockImplementation(async () => {
      creates += 1;
      throw Object.assign(new Error("dup"), { code: "P2002" });
    });
    // First attempt finds nothing; the second attempt finds the user created by the other request.
    let attempt = 0;
    prismaMock.$transaction.mockImplementation(async (cb: (t: typeof prismaMock.tx) => unknown) => {
      attempt += 1;
      if (attempt === 2) lookups(user({ googleId: "sub_1", emailVerified: true }), user({ googleId: "sub_1", emailVerified: true }));
      return cb(prismaMock.tx);
    });
    await expect(googleSignIn({ idToken: "t" })).resolves.toMatchObject({ newAccount: false });
    expect(creates).toBe(1);
    expect(attempt).toBe(2);
  });
});
