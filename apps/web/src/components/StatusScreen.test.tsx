// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import StatusScreen from "./StatusScreen";
import ConfirmationMessage from "./ConfirmationMessage";
import { confettiPalette } from "../lib/confetti";
import { accentStarOn } from "../lib/publicFormTheme";
import { contrastRatio } from "../lib/editorTheme";

function mockMotion(reduce: boolean) {
  window.matchMedia = vi.fn((q: string) => ({
    matches: reduce && q.includes("reduce"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as never;
}

beforeEach(() => mockMotion(true));
afterEach(() => {
  cleanup();
  document.querySelectorAll("canvas").forEach((c) => c.remove());
});

const EMOJI = /\p{Extended_Pictographic}/u;

describe("StatusScreen", () => {
  it("has an SVG icon and no emoji in the chrome", () => {
    const { container } = render(
      <StatusScreen icon="check" heading="Response submitted" tone="success">
        <ConfirmationMessage text="Thanks" />
      </StatusScreen>,
    );
    expect(container.querySelector("svg.pf-status-svg")).toBeTruthy();
    const chrome = container.cloneNode(true) as HTMLElement;
    chrome.querySelector('[data-testid="confirmation-message"]')?.remove();
    expect(chrome.textContent ?? "").not.toMatch(EMOJI);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Response submitted");
    expect(screen.getByText("Powered by Qivo Forms")).toBeTruthy();
  });

  it("does not run confetti under reduced motion", () => {
    render(<StatusScreen icon="check" heading="Done" confetti accent="#f48fb1" />);
    expect(document.querySelector("canvas[data-confetti]")).toBeNull();
  });

  it("starts confetti when motion is allowed and removes it on unmount", () => {
    mockMotion(false);
    const ctx = { scale: vi.fn(), clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), fillRect: vi.fn() };
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    const { unmount } = render(<StatusScreen icon="check" heading="Done" confetti accent="#f48fb1" />);
    const canvas = document.querySelector("canvas[data-confetti]") as HTMLCanvasElement;
    expect(canvas).toBeTruthy();
    expect(canvas.style.pointerEvents).toBe("none");
    unmount();
    expect(document.querySelector("canvas[data-confetti]")).toBeNull();
    spy.mockRestore();
  });

  it("derives the confetti colours from the accent", () => {
    const palette = confettiPalette("#f48fb1");
    expect(palette[0]).toBe("#f48fb1");
    expect(new Set(palette).size).toBe(4);
  });
});

describe("ConfirmationMessage", () => {
  it("keeps newlines, repeated spaces and indentation exactly", () => {
    const text = "Thank you!\n\n    Indented four\nTwo  spaces\n- item";
    render(<ConfirmationMessage text={text} />);
    const el = screen.getByTestId("confirmation-message");
    expect(el.textContent).toBe(text);
  });

  it("renders non-https bracketed links as plain text", () => {
    render(<ConfirmationMessage text="[a](http://x.com) [b](mailto:a@b.co) [c](https://y.com)" />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://y.com");
  });

  it("links https URLs safely and leaves other schemes as text", () => {
    render(<ConfirmationMessage text={"See https://example.com/a. Also javascript:alert(1) and **bold**"} />);
    const a = screen.getByRole("link", { name: "https://example.com/a" });
    expect(a.getAttribute("href")).toBe("https://example.com/a");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("bold").closest("strong")).toBeTruthy();
  });
});

describe("accent star colour", () => {
  it("keeps the exact accent when it is dark enough, else darkens the same hue to 3:1", () => {
    expect(accentStarOn("#7c3aed")).toBe("#7c3aed");
    const pink = accentStarOn("#f48fb1");
    expect(pink).not.toBe("#f48fb1");
    expect(contrastRatio(pink, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(accentStarOn("#ffe08a"), "#ffffff")).toBeGreaterThanOrEqual(3);
  });
});
