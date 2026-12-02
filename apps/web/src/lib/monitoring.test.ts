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
