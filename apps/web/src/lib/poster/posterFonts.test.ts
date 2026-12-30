import { describe, expect, it, vi } from "vitest";
import {
  FONT_CATALOGUE,
  clampWeight,
  elementWeight,
  ensurePosterFonts,
  fontStack,
  fontString,
  hasNonLatinLetter,
  resolveFontId,
  resolvePosterFonts,
  taglineFont,
  type ScriptFont,
} from "./posterFonts";
import { FONT_POOLS } from "./posterTypes";

const HINDI_FONT: ScriptFont = {
  id: "devanagari",
  test: /\p{Script=Devanagari}/u,
  sans: ['"Noto Sans Devanagari"'],
  script: ['"Noto Serif Devanagari"'],
};

describe("fontStack", () => {
  it("defaults reproduce today's stacks", () => {
    expect(fontStack("inter", [])).toBe('"Inter", system-ui, sans-serif');
    expect(fontStack("allura", [])).toBe('"Allura", system-ui, sans-serif');
  });
  it("adding one extra entry extends the sans and script stacks", () => {
    expect(fontStack("inter", [HINDI_FONT])).toBe('"Inter", "Noto Sans Devanagari", system-ui, sans-serif');
    expect(fontStack("allura", [HINDI_FONT])).toBe('"Allura", "Noto Serif Devanagari", system-ui, sans-serif');
    expect(fontStack("fraunces", [HINDI_FONT])).toBe(
      '"Fraunces", "Noto Sans Devanagari", "Inter", system-ui, sans-serif',
    );
  });
  it("other faces fall back to Inter for the rupee sign before the system font", () => {
    expect(fontStack("playfair", [])).toBe('"Playfair Display", "Inter", system-ui, sans-serif');
    expect(fontStack("pacifico", [])).toBe('"Pacifico", "Inter", system-ui, sans-serif');
  });
});

describe("fontString", () => {
  it("defaults give Allura 400 / Inter 800 / Inter 600 strings", () => {
    const tagline = taglineFont("Join us");
    expect(fontString(tagline.weight, 64, tagline.fontId)).toBe('400 64px "Allura", system-ui, sans-serif');
    expect(fontString(800, 120, "inter")).toBe('800 120px "Inter", system-ui, sans-serif');
    expect(fontString(600, 40.123, "inter")).toBe('600 40.12px "Inter", system-ui, sans-serif');
  });
  it("clamps to the weights the file provides (no synthetic bold)", () => {
    expect(fontString(800, 50, "bebas")).toContain("400 50px");
    expect(fontString(800, 50, "dmserif")).toContain("400 50px");
    expect(fontString(300, 50, "playfair")).toContain("400 50px");
    expect(fontString(900, 50, "dancing")).toContain("700 50px");
  });
});

describe("font catalogue", () => {
  it("has an entry for every id in every pool, and category limits hold", () => {
    for (const element of ["tagline", "title", "subheading", "details"] as const) {
      for (const id of FONT_POOLS[element]) {
        const font = FONT_CATALOGUE[id];
        expect(font, `${element}:${id}`).toBeDefined();
        const w = { tagline: font.taglineWeight, title: font.titleWeight, subheading: font.subWeight, details: font.detailsWeight }[element];
        expect(w, `${element}:${id} weight`).not.toBeNull();
      }
    }
    expect(FONT_POOLS.tagline.every((id) => FONT_CATALOGUE[id].category === "script")).toBe(true);
    expect(FONT_POOLS.title.some((id) => FONT_CATALOGUE[id].category === "script")).toBe(false);
    expect(FONT_POOLS.subheading.some((id) => FONT_CATALOGUE[id].category === "display")).toBe(false);
    expect(FONT_POOLS.details).not.toContain("outfit");
  });
  it("keeps tagline weight in its own column", () => {
    expect(FONT_CATALOGUE.dancing.taglineWeight).toBe(600);
    expect(FONT_CATALOGUE.dancing.titleWeight).toBeNull();
    expect(FONT_CATALOGUE.inter.taglineWeight).toBeNull();
  });
  it("defaults are today's fonts and weights", () => {
    expect(resolvePosterFonts(undefined)).toEqual({ tagline: "allura", title: "inter", subheading: "inter", details: "inter" });
    expect(elementWeight("tagline", "allura")).toBe(400);
    expect(elementWeight("title", "inter")).toBe(800);
    expect(elementWeight("details", "inter")).toBe(600);
    expect(elementWeight("subheading", "inter")).toBe(500);
  });
  it("an id outside the element's pool falls back to the element default", () => {
    expect(resolveFontId("title", "allura")).toBe("inter");
    expect(resolveFontId("tagline", "inter")).toBe("allura");
    expect(resolveFontId("details", "outfit")).toBe("inter");
    expect(resolveFontId("subheading", "bebas")).toBe("inter");
    expect(resolveFontId("title", "bebas")).toBe("bebas");
    expect(resolveFontId("title", undefined)).toBe("inter");
  });
  it("every weight is inside the font's range", () => {
    for (const font of Object.values(FONT_CATALOGUE)) {
      for (const w of [font.titleWeight, font.subWeight, font.detailsWeight, font.taglineWeight]) {
        if (w !== null) expect(clampWeight(font.id, w)).toBe(w);
      }
    }
  });
});

describe("taglineFont", () => {
  it("uses the script face for Latin and Inter 500 for other scripts", () => {
    expect(taglineFont("Join us, 7 PM! \u20B9500")).toEqual({ fontId: "allura", weight: 400 });
    expect(taglineFont("\u0906\u092A\u0915\u093E \u0938\u094D\u0935\u093E\u0917\u0924 \u0939\u0948")).toEqual({ fontId: "inter", weight: 500 });
    expect(taglineFont("\u0906\u092A\u0915\u093E", "pacifico")).toEqual({ fontId: "inter", weight: 500 });
    expect(hasNonLatinLetter("caf\u00E9")).toBe(false);
  });
  it("uses the chosen script and its own weight", () => {
    expect(taglineFont("Hi", "dancing")).toEqual({ fontId: "dancing", weight: 600 });
    expect(taglineFont("Hi", "greatvibes")).toEqual({ fontId: "greatvibes", weight: 400 });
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
  it("loads only the chosen families plus Inter", async () => {
    const load = vi.fn().mockResolvedValue([]);
    await ensurePosterFonts("Hello", { load }, [], 5000, { title: "bebas", tagline: "dancing", details: "bitter" });
    const faces = load.mock.calls.map((c) => String(c[0]));
    expect(faces).toContain('400 48px "Bebas Neue"');
    expect(faces).toContain('600 48px "Dancing Script"');
    expect(faces).toContain('600 48px "Bitter"');
    expect(faces).toContain('800 48px "Inter"');
    expect(faces.some((f) => f.includes("Allura") || f.includes("Pacifico") || f.includes("Anton"))).toBe(false);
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
