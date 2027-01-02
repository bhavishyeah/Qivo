import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  session: { findUnique: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("../db/prisma.js", () => ({ default: prismaMock }));

const { resolveSession, optionalAuth } = await import("./auth.js");
const { env } = await import("../config/env.js");

const DAY = 24 * 60 * 60 * 1000;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

function row(overrides: Record<string, unknown>) {
  return {
    id: "s1",
    sliding: true,
    expiresAt: new Date(Date.now() + env.SESSION_SLIDING_DAYS * DAY),
    user: { id: "u1", name: "Asha", email: "a@x.com", emailVerified: false, googleId: "g1", consentVersion: null },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.session.updateMany.mockResolvedValue({ count: 1 });
});

describe("resolveSession", () => {
  it("carries email and googleLinked for the access gate, and never the google id itself", async () => {
    prismaMock.session.findUnique.mockResolvedValue(row({}));
    const session = await resolveSession("raw-token");
    expect(session!.user).toMatchObject({ email: "a@x.com", googleLinked: true });
    expect(JSON.stringify(session)).not.toContain("g1");
    prismaMock.session.findUnique.mockResolvedValue(row({ user: { id: "u1", name: "A", email: "a@x.com", emailVerified: true, googleId: null, consentVersion: null } }));
    expect((await resolveSession("raw-token"))!.user.googleLinked).toBe(false);
  });
  it("looks the session up by the SHA-256 hash of the token, never the raw token", async () => {
    prismaMock.session.findUnique.mockResolvedValue(row({}));
    await resolveSession("raw-token");
    expect(prismaMock.session.findUnique.mock.calls[0]![0].where).toEqual({ tokenHash: hash("raw-token") });
  });

  it("returns null for an unknown or expired session and never revives an expired row", async () => {
    prismaMock.session.findUnique.mockResolvedValue(null);
    expect(await resolveSession("x")).toBeNull();
    prismaMock.session.findUnique.mockResolvedValue(row({ expiresAt: new Date(Date.now() - 1000) }));
    expect(await resolveSession("x")).toBeNull();
    expect(prismaMock.session.updateMany).not.toHaveBeenCalled();
  });

  it("renews a sliding session close to expiry, guarded by sliding and unexpired", async () => {
    prismaMock.session.findUnique.mockResolvedValue(row({ expiresAt: new Date(Date.now() + 100 * DAY) }));
    await resolveSession("x");
    const call = prismaMock.session.updateMany.mock.calls[0]![0];
    expect(call.where).toMatchObject({ id: "s1", sliding: true });
    expect(call.where.expiresAt.gt).toBeInstanceOf(Date);
    expect(call.data.expiresAt.getTime() - Date.now()).toBeGreaterThan((env.SESSION_SLIDING_DAYS - 1) * DAY);
  });

  it("writes at most once a day: a freshly renewed session is left alone", async () => {
    prismaMock.session.findUnique.mockResolvedValue(row({}));
    await resolveSession("x");
    expect(prismaMock.session.updateMany).not.toHaveBeenCalled();
  });

  it("never touches a normal 30-day session", async () => {
    prismaMock.session.findUnique.mockResolvedValue(
      row({ sliding: false, expiresAt: new Date(Date.now() + 2 * DAY) }),
    );
    await resolveSession("x");
    expect(prismaMock.session.updateMany).not.toHaveBeenCalled();
  });
});

describe("optionalAuth", () => {
  const run = async (headers: Record<string, string>) => {
    const req = { get: (name: string) => headers[name], cookies: { qivo_session: "cookie-token" } } as never;
    const next = vi.fn();
    await optionalAuth(req, {} as never, next);
    return { req: req as { user?: { id: string } }, next };
  };

  it("sets the user for a valid Bearer token", async () => {
    prismaMock.session.findUnique.mockResolvedValue(row({}));
    const { req, next } = await run({ Authorization: "Bearer good" });
    expect(req.user?.id).toBe("u1");
    expect(next).toHaveBeenCalledWith();
  });

  it("continues anonymously for no token, a bad token and an expired token", async () => {
    prismaMock.session.findUnique.mockResolvedValue(null);
    for (const headers of [{}, { Authorization: "Bearer nope" }, { Authorization: "Basic abc" }]) {
      const { req, next } = await run(headers);
      expect(req.user).toBeUndefined();
      expect(next).toHaveBeenCalledWith();
    }
  });

  it("ignores the ambient session cookie (public routes are CSRF-exempt)", async () => {
    prismaMock.session.findUnique.mockResolvedValue(row({}));
    const { req } = await run({});
    expect(req.user).toBeUndefined();
    expect(prismaMock.session.findUnique).not.toHaveBeenCalled();
  });

  it("passes a database error on (500) instead of treating the caller as anonymous", async () => {
    prismaMock.session.findUnique.mockRejectedValue(new Error("db down"));
    const { next } = await run({ Authorization: "Bearer good" });
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
