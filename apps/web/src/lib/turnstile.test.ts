// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

async function load(siteKey: string | undefined) {
  vi.resetModules();
  vi.stubEnv("VITE_TURNSTILE_SITE_KEY", siteKey ?? "");
  const turnstile = await import("./turnstile");
  const { ApiRequestError } = await import("./api");
  return { ...turnstile, ApiRequestError };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("takeTurnstileToken", () => {
  it("returns an available token immediately and clears it", async () => {
    const t = await load("site");
    const reset = vi.fn();
    t.registerTurnstileReset(reset);
    t.setTurnstileToken("tok-1");
    await expect(t.takeTurnstileToken()).resolves.toBe("tok-1");
    expect(reset).toHaveBeenCalledTimes(1);
    const pending = t.takeTurnstileToken({ waitMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    await expect(pending).resolves.toBeUndefined();
  });

  it("waits for a fresh token that arrives within the window", async () => {
    const t = await load("site");
    const pending = t.takeTurnstileToken({ waitMs: 3000 });
    await vi.advanceTimersByTimeAsync(1200);
    t.setTurnstileToken("fresh");
    await expect(pending).resolves.toBe("fresh");
    // the token was consumed by the waiter
    const again = t.takeTurnstileToken({ waitMs: 10 });
    await vi.advanceTimersByTimeAsync(10);
    await expect(again).resolves.toBeUndefined();
  });

  it("resolves undefined after the timeout", async () => {
    const t = await load("site");
    const pending = t.takeTurnstileToken();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toBeUndefined();
  });

  it("does not wait when no site key is configured", async () => {
    const t = await load(undefined);
    await expect(t.takeTurnstileToken()).resolves.toBeUndefined();
  });
});

describe("sendWithTurnstileRetry", () => {
  it("retries once with a fresh token on TURNSTILE_FAILED", async () => {
    const t = await load("site");
    const send = vi
      .fn()
      .mockRejectedValueOnce(new t.ApiRequestError("TURNSTILE_FAILED", "bad"))
      .mockResolvedValueOnce("done");
    const p = t.sendWithTurnstileRetry(send, "old");
    await vi.advanceTimersByTimeAsync(0);
    t.setTurnstileToken("new");
    await expect(p).resolves.toBe("done");
    expect(send).toHaveBeenNthCalledWith(1, "old");
    expect(send).toHaveBeenNthCalledWith(2, "new");
  });

  it("does not retry other errors and retries only once", async () => {
    const t = await load("site");
    const other = vi.fn().mockRejectedValue(new t.ApiRequestError("OTHER", "x"));
    await expect(t.sendWithTurnstileRetry(other, "a")).rejects.toThrow("x");
    expect(other).toHaveBeenCalledTimes(1);

    const failing = vi.fn().mockRejectedValue(new t.ApiRequestError("TURNSTILE_FAILED", "bad"));
    const p = t.sendWithTurnstileRetry(failing, "a");
    const assertion = expect(p).rejects.toThrow("bad");
    await vi.advanceTimersByTimeAsync(0);
    t.setTurnstileToken("b");
    await assertion;
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("fails with the loading message when no fresh token arrives", async () => {
    const t = await load("site");
    const send = vi.fn().mockRejectedValue(new t.ApiRequestError("TURNSTILE_FAILED", "bad"));
    const p = t.sendWithTurnstileRetry(send, "a");
    const assertion = expect(p).rejects.toThrow(t.TURNSTILE_LOADING_MESSAGE);
    await vi.advanceTimersByTimeAsync(3000);
    await assertion;
    expect(send).toHaveBeenCalledTimes(1);
  });
});