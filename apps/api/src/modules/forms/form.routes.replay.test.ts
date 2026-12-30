import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

vi.mock("../../db/prisma.js", () => ({ default: {} }));
vi.mock("../../middleware/auth.js", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  optionalAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../../middleware/verifyTurnstile.js", () => ({
  verifyTurnstile: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const serviceMock = vi.hoisted(() => ({ submitFormResponse: vi.fn() }));
vi.mock("./form.service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./form.service.js")>()),
  submitFormResponse: serviceMock.submitFormResponse,
}));

async function makeApp() {
  const { default: formRouter } = await import("./form.routes.js");
  const app = express();
  app.use(express.json());
  app.use("/api/forms", formRouter);
  return app;
}

const answers = { q1: "Asha" };
const KEY = "key-replay-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
});

// Importing the router pulls in most of the API; give a loaded machine time.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

describe("POST /public/:slug/responses status codes", () => {
  it("answers a stored (replayed) response with exactly 200 and the same shape", async () => {
    // Covers a paid replay too: the service marks it replayed after the claim.
    serviceMock.submitFormResponse.mockResolvedValue({
      id: "resp_1",
      submittedAt: "2026-01-01T00:00:00.000Z",
      replayed: true,
    });
    const res = await request(await makeApp())
      .post("/api/forms/public/my-form/responses")
      .send({ answers, submissionKey: KEY });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { response: { id: "resp_1" } } });
    expect(serviceMock.submitFormResponse).toHaveBeenCalledTimes(1);
  });

  it("answers a newly created response with exactly 201", async () => {
    serviceMock.submitFormResponse.mockResolvedValue({
      id: "resp_2",
      submittedAt: "2026-01-01T00:00:00.000Z",
    });
    const res = await request(await makeApp())
      .post("/api/forms/public/my-form/responses")
      .send({ answers, submissionKey: KEY });
    expect(res.status).toBe(201);
  });
});
