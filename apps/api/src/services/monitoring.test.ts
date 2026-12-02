import { describe, it, expect, vi, afterEach } from "vitest";
import type { Request } from "express";
import {
  scrubEvent,
  initMonitoring,
  captureServerError,
  hashUserId,
  __setSentryForTest,
} from "./monitoring.js";

afterEach(() => {
  __setSentryForTest(null);
  delete process.env.SENTRY_DSN;
});

describe("api scrubEvent", () => {
  it("drops bodies, cookies, headers and hashes the user id", () => {
    const out = scrubEvent({
      request: {
        url: "https://api.x/f/my-slug/extra?token=abc123",
        data: { answers: ["secret"] },
        cookies: { a: "b" },
        headers: { authorization: "Bearer abc", cookie: "s=1", "x-csrf-token": "t" },
        query_string: "token=abc123",
      },
      user: { id: "user-1", email: "a@b.com", ip_address: "1.2.3.4" },
      message: "failed for jane@example.com",
      exception: { values: [{ value: "bad mail bob@corp.io" }] },
    });
    expect(out.request).not.toHaveProperty("data");
    expect(out.request).not.toHaveProperty("cookies");
    expect(out.request).not.toHaveProperty("headers");
    expect(out.request.url).toBe("https://api.x/f/my-slug?[redacted]");
    expect(out.user).toEqual({ id: hashUserId("user-1") });
    expect(JSON.stringify(out)).not.toMatch(/@example\.com|@corp\.io|abc123|a@b\.com/);
  });
});

describe("api monitoring init and capture", () => {
  it("init is a no-op without a DSN", async () => {
    await initMonitoring();
    const fake = { withScope: vi.fn(), captureException: vi.fn() };
    // Not installed: capture does nothing.
    captureServerError(new Error("x"), {} as Request, 500);
    expect(fake.withScope).not.toHaveBeenCalled();
  });

  it("captures 5xx but not 4xx", () => {
    const scope = { setTag: vi.fn(), setUser: vi.fn() };
    const fake = {
      withScope: vi.fn((cb: (s: typeof scope) => void) => cb(scope)),
      captureException: vi.fn(),
    };
    __setSentryForTest(fake as never);
    const req = { method: "GET", route: { path: "/x" } } as unknown as Request;
    captureServerError(new Error("boom"), req, 500);
    captureServerError(new Error("bad"), req, 400);
    expect(fake.captureException).toHaveBeenCalledTimes(1);
  });
});

describe("scrubEvent on transaction events", () => {
  it("masks transaction name, span descriptions/data and trace context", () => {
    const out = scrubEvent({
      type: "transaction",
      transaction: "GET /f/my-slug/extra?token=abc123",
      request: {
        url: "https://x.test/f/my-slug?token=abc123",
        headers: { authorization: "Bearer secrettoken" },
        data: { answers: ["private"] },
      },
      contexts: { trace: { data: { "http.url": "https://x.test/f/s?email=a@b.com" } } },
      spans: [
        { description: "GET https://x.test/f/slug-1/more?t=abc123 for jane@example.com", op: "http" },
        { description: "ok", data: { auth: "Bearer abcdef123456", url: "/f/s2/a?x=1" } },
      ],
    });
    expect(out.transaction).toBe("GET /f/my-slug?[redacted]");
    expect(out.request).not.toHaveProperty("headers");
    expect(out.request).not.toHaveProperty("data");
    expect(out.spans?.[0]?.op).toBe("http");
    expect(JSON.stringify(out)).not.toMatch(/abc123|secrettoken|abcdef123456|jane@example\.com|a@b\.com|private|extra/);
  });
});