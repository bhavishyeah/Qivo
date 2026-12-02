import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { verifyTurnstile } from "./verifyTurnstile.js";

function makeRes() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return res;
}

function run(body: Record<string, unknown> = { turnstileToken: "tok", a: 1 }) {
  const req = { body, ip: "1.2.3.4" } as unknown as Request;
  const res = makeRes();
  const next = vi.fn() as unknown as NextFunction;
  const done = verifyTurnstile(req, res as unknown as Response, next);
  return { req, res, next, done };
}

describe("verifyTurnstile", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("passes through without a secret and strips the token", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    const { req, next, done } = run();
    await done;
    expect(next).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(req.body).toEqual({ a: 1 });
  });

  it("calls next when Cloudflare says success", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ success: true })));
    const { req, next, done } = run();
    await done;
    expect(next).toHaveBeenCalledOnce();
    expect(req.body).toEqual({ a: 1 });
    const sent = vi.mocked(fetch).mock.calls[0]?.[1]?.body as URLSearchParams;
    expect(sent.get("secret")).toBe("secret");
    expect(sent.get("response")).toBe("tok");
  });

  it("returns 400 TURNSTILE_FAILED when verification fails", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ success: false })));
    const { res, next, done } = run();
    await done;
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0]?.[0].error.code).toBe("TURNSTILE_FAILED");
  });

  it("returns 400 when the token is missing", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    const { res, next, done } = run({ a: 1 });
    await done;
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fails open on a network error", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.mocked(fetch).mockRejectedValue(new Error("down"));
    const { next, done } = run();
    await done;
    expect(next).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalled();
  });

  it("fails open on a non-2xx response", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.mocked(fetch).mockResolvedValue(new Response("oops", { status: 503 }));
    const { next, done } = run();
    await done;
    expect(next).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalled();
  });

  it("fails open after the 4s timeout", async () => {
    vi.useFakeTimers();
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const { next, done } = run();
    await vi.advanceTimersByTimeAsync(4001);
    await done;
    expect(next).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalled();
  });
});
