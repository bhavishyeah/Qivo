import { describe, it, expect, vi } from "vitest";

vi.mock("@sentry/react", () => {
  throw new Error("@sentry/react must not be imported without a DSN");
});

import { scrubEvent, initMonitoring, captureError } from "./monitoring";

describe("web scrubEvent", () => {
  it("removes bodies, headers, cookies, user, emails, tokens and slug tails", () => {
    const out = scrubEvent({
      request: {
        url: "https://qivo.app/f/my-slug/extra?token=abc123&email=a@b.com",
        data: { answers: ["private"] },
        cookies: { s: "1" },
        headers: { authorization: "Bearer xyz" },
        query_string: "token=abc123",
      },
      user: { id: "u1", email: "a@b.com" },
      message: "failed for jane@example.com with eyJhbGciOiJIUzI1.payload.sig",
      breadcrumbs: [{ message: "GET /f/other-slug/more?x=1" }],
    });
    expect(out.request).not.toHaveProperty("data");
    expect(out.request).not.toHaveProperty("cookies");
    expect(out.request).not.toHaveProperty("headers");
    expect(out.user).toBeUndefined();
    expect(out.request.url).toBe("https://qivo.app/f/my-slug?[redacted]");
    expect(out.breadcrumbs[0].message).toBe("GET /f/other-slug?[redacted]");
    expect(JSON.stringify(out)).not.toMatch(/example\.com|abc123|a@b\.com|eyJhbGci/);
  });
});

describe("web initMonitoring", () => {
  it("does nothing and never imports Sentry without a DSN", async () => {
    await expect(initMonitoring()).resolves.toBeUndefined();
    expect(() => captureError(new Error("x"))).not.toThrow();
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
    expect(out.spans[0].op).toBe("http");
    expect(JSON.stringify(out)).not.toMatch(/abc123|secrettoken|abcdef123456|jane@example\.com|a@b\.com|private|extra/);
  });
});