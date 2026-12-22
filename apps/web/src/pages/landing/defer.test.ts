// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// defer.ts keeps one module-level gate, so each test loads a fresh copy.
async function freshDefer() {
  vi.resetModules();
  return import("./defer");
}

describe("afterFirstPaint", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits 1.2 s after load, then an idle callback", async () => {
    const idle = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });
    vi.stubGlobal("requestIdleCallback", idle);
    const { afterFirstPaint } = await freshDefer();
    const opened = vi.fn();
    void afterFirstPaint().then(opened);
    await vi.advanceTimersByTimeAsync(1100);
    expect(opened).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: 400 });
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("opens at once on the first user interaction", async () => {
    const { afterFirstPaint } = await freshDefer();
    const opened = vi.fn();
    void afterFirstPaint().then(opened);
    window.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(10);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("runDeferred skips set-up when stopped before the gate opens", async () => {
    const { runDeferred } = await freshDefer();
    const setup = vi.fn(async () => undefined);
    const stop = runDeferred(setup);
    stop();
    window.dispatchEvent(new Event("keydown"));
    await vi.advanceTimersByTimeAsync(10);
    expect(setup).not.toHaveBeenCalled();
  });

  it("runDeferred cleans up straight away when stopped while set-up is loading", async () => {
    const { runDeferred } = await freshDefer();
    const cleanup = vi.fn();
    let finish: () => void = () => undefined;
    const setup = vi.fn(() => new Promise<() => void>((resolve) => (finish = () => resolve(cleanup))));
    const stop = runDeferred(setup);
    window.dispatchEvent(new Event("keydown"));
    await vi.advanceTimersByTimeAsync(10);
    expect(setup).toHaveBeenCalledTimes(1);
    stop();
    finish();
    await vi.advanceTimersByTimeAsync(10);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
