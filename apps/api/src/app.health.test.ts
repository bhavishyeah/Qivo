import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("./db/prisma.js", () => ({ default: { $queryRaw: queryRaw } }));

// Dummy URL: prisma is mocked, and this keeps any real .env from being loaded.
process.env.DATABASE_URL = "postgresql://invalid:invalid@127.0.0.1:1/none";
const { default: app } = await import("./app.js");

beforeEach(() => {
  queryRaw.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/health database ping", () => {
  it("returns 200 with db:true when the ping succeeds", async () => {
    queryRaw.mockResolvedValue([{ "?column?": 1 }]);
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.data.db).toBe(true);
    expect(res.body.data.status).toBe("ok");
    expect(res.body.data.payments).toHaveProperty("configured");
  });

  it("returns 503 degraded with db:false when the ping rejects", async () => {
    queryRaw.mockRejectedValue(new Error("postgres://user:pw@host/db unreachable"));
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(503);
    expect(res.body.data.db).toBe(false);
    expect(res.body.data.status).toBe("degraded");
    expect(res.body.data.payments).toHaveProperty("webhookConfigured");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/postgres:\/\//);
  });

  it("returns 503 within about 2s when the ping hangs", async () => {
    queryRaw.mockReturnValue(new Promise(() => undefined));
    const started = Date.now();
    const res = await request(app).get("/api/health");
    const elapsed = Date.now() - started;
    expect(res.status).toBe(503);
    expect(res.body.data.db).toBe(false);
    expect(elapsed).toBeGreaterThanOrEqual(1900);
    expect(elapsed).toBeLessThan(3500);
  }, 8000);
});