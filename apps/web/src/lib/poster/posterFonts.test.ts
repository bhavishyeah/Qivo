import { describe, expect, it, vi } from "vitest";
import {
  ensurePosterFonts,
  fontStack,
  hasNonLatinLetter,
  taglineFont,
  type ScriptFont,
} from "./posterFonts";

const HINDI_FONT: ScriptFont = {
  id: "devanagari",
  test: /\p{Script=Devanagari}/u,
  sans: ['"Noto Sans Devanagari"'],
  script: ['"Noto Serif Devanagari"'],
};

describe("fontStack", () => {
  it("orders base, extra scripts, then system fallback", () => {
    expect(fontStack("sans", [])).toBe('"Inter", system-ui, sans-serif');
    expect(fontStack("script", [])).toBe('"Allura", system-ui, sans-serif');
  });
  it("adding one extra entry extends both roles", () => {
    expect(fontStack("sans", [HINDI_FONT])).toBe('"Inter", "Noto Sans Devanagari", system-ui, sans-serif');
    expect(fontStack("script", [HINDI_FONT])).toBe('"Allura", "Noto Serif Devanagari", system-ui, sans-serif');
  });
});

describe("taglineFont", () => {
  it("uses the script face for Latin and sans for other scripts", () => {
    expect(taglineFont("Join us, 7 PM! \u20B9500")).toEqual({ role: "script", weight: 400 });
    expect(taglineFont("\u0906\u092A\u0915\u093E \u0938\u094D\u0935\u093E\u0917\u0924 \u0939\u0948")).toEqual({ role: "sans", weight: 500 });
    expect(hasNonLatinLetter("caf\u00E9")).toBe(false);
  });
});

describe("ensurePosterFonts", () => {
  it("loads Inter and Allura with the real text plus the rupee sign", async () => {
    const load = vi.fn().mockResolvedValue([]);
    const r = await ensurePosterFonts("Hello", { load }, []);
    expect(r.ok).toBe(true);
    expect(load).toHaveBeenCalledWith('800 48px "Inter"', "Hello\u20B9");
    expect(load).toHaveBeenCalledWith('400 48px "Allura"', "Hello\u20B9");
  });
  it("loads an extra script only when the text needs it", async () => {
    const load = vi.fn().mockResolvedValue([]);
    await ensurePosterFonts("Hello", { load }, [HINDI_FONT]);
    expect(load.mock.calls.some((c) => String(c[0]).includes("Devanagari"))).toBe(false);
    await ensurePosterFonts("\u0928\u092E\u0938\u094D\u0924\u0947", { load }, [HINDI_FONT]);
    expect(load.mock.calls.some((c) => String(c[0]).includes("Noto Sans Devanagari"))).toBe(true);
  });
  it("reports failure on rejection and on timeout instead of throwing", async () => {
    expect((await ensurePosterFonts("x", { load: () => Promise.reject(new Error("no")) }, [])).ok).toBe(false);
    expect((await ensurePosterFonts("x", { load: () => new Promise(() => undefined) }, [], 20)).ok).toBe(false);
    expect((await ensurePosterFonts("x", undefined)).ok).toBe(false);
  });
});
