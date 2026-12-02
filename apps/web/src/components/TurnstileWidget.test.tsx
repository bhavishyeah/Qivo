// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const SCRIPT_SELECTOR = 'script[src*="challenges.cloudflare.com"]';

describe("TurnstileWidget", () => {
  beforeEach(() => {
    vi.resetModules();
    document.head.querySelectorAll(SCRIPT_SELECTOR).forEach((s) => s.remove());
    delete window.turnstile;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    delete window.turnstile;
  });

  it("renders nothing and loads no script without a site key", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
    const { default: TurnstileWidget } = await import("./TurnstileWidget");
    const { container } = render(<TurnstileWidget onToken={() => {}} />);
    expect(container.innerHTML).toBe("");
    expect(document.head.querySelector(SCRIPT_SELECTOR)).toBeNull();
  });

  it("renders the widget and forwards the token when a key is set", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "site-key");
    const render_ = vi.fn((_el: HTMLElement, opts: { callback: (t: string) => void }) => {
      opts.callback("tok-123");
      return "wid";
    });
    window.turnstile = { render: render_, reset: vi.fn(), remove: vi.fn() };
    const { default: TurnstileWidget } = await import("./TurnstileWidget");
    const onToken = vi.fn();
    render(<TurnstileWidget onToken={onToken} />);
    expect(screen.getByTestId("turnstile-widget")).toBeTruthy();
    await waitFor(() => expect(onToken).toHaveBeenCalledWith("tok-123"));
    expect(render_.mock.calls[0]?.[1]).toMatchObject({ sitekey: "site-key", theme: "light" });
  });
});

describe("turnstile token store and report payload", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.doUnmock("../lib/api");
  });

  it("consumes the token once and asks the widget for a fresh one", async () => {
    vi.resetModules();
    const store = await import("../lib/turnstile");
    const reset = vi.fn();
    store.registerTurnstileReset(reset);
    store.setTurnstileToken("abc");
    expect(store.consumeTurnstileToken()).toBe("abc");
    expect(reset).toHaveBeenCalledOnce();
    expect(store.consumeTurnstileToken()).toBeUndefined();
  });

  it("attaches turnstileToken to the report payload only when present", async () => {
    vi.resetModules();
    const publicPost = vi.fn().mockResolvedValue(undefined);
    vi.doMock("../lib/api", async (orig) => ({
      ...(await orig<typeof import("../lib/api")>()),
      publicPost,
    }));
    const { sendReport } = await import("../lib/reportForm");
    const draft = { reason: "spam", details: "", email: "" } as unknown as Parameters<typeof sendReport>[1];
    await sendReport("s", draft, "", "tok");
    expect(publicPost.mock.calls[0]?.[1]).toMatchObject({ turnstileToken: "tok" });
    await sendReport("s", draft, "");
    expect(publicPost.mock.calls[1]?.[1]).not.toHaveProperty("turnstileToken");
  });
});
