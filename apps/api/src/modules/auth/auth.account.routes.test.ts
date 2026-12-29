import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  session: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  workspaceMember: { count: vi.fn().mockResolvedValue(1) },
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));

const accountMock = vi.hoisted(() => ({
  deleteAccount: vi.fn(),
  exportAccountData: vi.fn(),
}));
vi.mock("./account.service.js", () => accountMock);
vi.mock("./auth.service.js", () => ({
  changePassword: vi.fn(),
  forgotPassword: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  requestEmailVerification: vi.fn(),
  resetPassword: vi.fn(),
  signup: vi.fn(),
  verifyEmail: vi.fn(),
  hasNoPassword: (hash: string | null | undefined) => !hash || hash === "oauth:no-password",
}));
vi.mock("./google.service.js", () => ({ googleSignIn: vi.fn() }));

async function makeApp() {
  // Fresh module instance so the per-user limiters start empty in each test.
  vi.resetModules();
  const { default: authRouter } = await import("./auth.routes.js");
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRouter);
  app.use(
    (
      error: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(error.name === "ZodError" ? 400 : 500).json({ success: false });
    },
  );
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.session.findUnique.mockResolvedValue({
    id: "s1",
    expiresAt: new Date(Date.now() + 60_000),
    user: { id: "u1", name: "Asha", email: "asha@example.com" },
  });
  prismaMock.user.findUnique.mockResolvedValue({ passwordHash: "hash" });
});

describe("GET /api/auth/me", () => {
  it("includes hasPassword", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/auth/me").set("Authorization", "Bearer t");
    expect(res.status).toBe(200);
    expect(res.body.data.user.hasPassword).toBe(true);
  });
});

describe("GET /api/auth/me/export", () => {
  it("returns the export once and rate limits a second call within 10 minutes", async () => {
    accountMock.exportAccountData.mockResolvedValue({ schemaVersion: 1 });
    const app = await makeApp();

    const first = await request(app).get("/api/auth/me/export").set("Authorization", "Bearer t");
    expect(first.status).toBe(200);
    expect(first.body.data.schemaVersion).toBe(1);

    const second = await request(app).get("/api/auth/me/export").set("Authorization", "Bearer t");
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe("RATE_LIMITED");
  });
});

describe("DELETE /api/auth/me", () => {
  it("returns 409 with a clear message when the user is a sole owner", async () => {
    const err = new Error("You are the owner of a workspace that has other members.");
    err.name = "SOLE_OWNER_BLOCKED";
    accountMock.deleteAccount.mockRejectedValue(err);
    const app = await makeApp();

    const res = await request(app)
      .delete("/api/auth/me")
      .set("Authorization", "Bearer t")
      .send({ email: "asha@example.com", password: "pw" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SOLE_OWNER_BLOCKED");
    expect(res.body.error.message).toContain("other members");
  });

  it("deletes the account for a valid request", async () => {
    accountMock.deleteAccount.mockResolvedValue({ deleted: true });
    const app = await makeApp();

    const res = await request(app)
      .delete("/api/auth/me")
      .set("Authorization", "Bearer t")
      .send({ email: "asha@example.com", password: "pw" });

    expect(res.status).toBe(200);
    expect(accountMock.deleteAccount).toHaveBeenCalledWith("u1", {
      email: "asha@example.com",
      password: "pw",
    });
  });
});
