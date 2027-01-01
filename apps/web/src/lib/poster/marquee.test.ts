import { describe, expect, it } from "vitest";
import {
  MARQUEE_FALLBACK,
  MARQUEE_LEAD,
  MARQUEE_NAME_MAX,
  defaultMarqueeParts,
  fitMarquee,
  marqueeItems,
  marqueeMetrics,
  marqueeParts,
  marqueePlaceholder,
  marqueeUpper,
  unitWidth,
} from "./marquee";

const at = (size: number) => (s: string) => s.length * size * 0.6;

describe("marquee default text", () => {
  it("repeats a short event name after REGISTER NOW", () => {
    expect(defaultMarqueeParts("Farewell 2027 Survey")).toEqual([MARQUEE_LEAD, "FAREWELL 2027 SURVEY"]);
  });
  it("accepts names of 28 graphemes and falls back above that", () => {
    expect(defaultMarqueeParts("a".repeat(MARQUEE_NAME_MAX))).toHaveLength(2);
    expect(defaultMarqueeParts("a".repeat(MARQUEE_NAME_MAX + 1))).toEqual([MARQUEE_LEAD, MARQUEE_FALLBACK]);
  });
  it("counts graphemes, not UTF-16 units", () => {
    expect(defaultMarqueeParts("\uD83C\uDF89".repeat(20))[1]).toBe("\uD83C\uDF89".repeat(20));
  });
  it("accepts very short names and falls back for an empty one", () => {
    expect(defaultMarqueeParts("ab")).toEqual([MARQUEE_LEAD, "AB"]);
    expect(defaultMarqueeParts("  ")).toEqual([MARQUEE_LEAD, MARQUEE_FALLBACK]);
  });
  it("custom text replaces the whole unit and blank custom text means default", () => {
    expect(marqueeParts("free entry", "Gala")).toEqual(["FREE ENTRY"]);
    expect(marqueeParts("   ", "Gala")).toEqual([MARQUEE_LEAD, "GALA"]);
    expect(marqueeParts(undefined, "Gala")).toEqual([MARQUEE_LEAD, "GALA"]);
  });
  it("upper-cases with a fixed locale (Turkish dotless i is not used)", () => {
    expect(marqueeUpper("title")).toBe("TITLE");
    expect(marqueeUpper("\u0905\u0902")).toBe("\u0905\u0902");
  });
  it("placeholder shows the effective default", () => {
    expect(marqueePlaceholder("Gala")).toContain("REGISTER NOW");
    expect(marqueePlaceholder("Gala")).toContain("GALA");
  });
});

describe("marquee fit rule", () => {
  const base = { parts: ["REGISTER NOW", "GALA"], custom: false, size: 36, measureAt: at };
  it("keeps full size when one unit fits in 92% of the band", () => {
    const r = fitMarquee({ ...base, bandWidth: 1080 });
    expect(r.size).toBe(36);
    expect(r.parts).toHaveLength(2);
  });
  it("shrinks to 0.75x before dropping anything", () => {
    const wide = unitWidth(marqueeMetrics(base.parts, 36, at(36)));
    const small = unitWidth(marqueeMetrics(base.parts, 27, at(27)));
    const band = (wide * 0.9 + small * 0.9) / 2 / 0.92 * 1.0;
    const r = fitMarquee({ ...base, bandWidth: Math.max(small / 0.92 + 1, Math.min(band, wide / 0.92 - 1)) });
    expect(r.size).toBe(27);
    expect(r.parts).toHaveLength(2);
  });
  it("a default drops the name part when it still does not fit", () => {
    const r = fitMarquee({ ...base, bandWidth: 400 });
    expect(r.parts).toEqual([MARQUEE_LEAD]);
  });
  it("custom text is cut on a grapheme boundary with an ellipsis", () => {
    const r = fitMarquee({ parts: ["A VERY LONG CUSTOM MARQUEE LINE THAT NEVER FITS"], custom: true, size: 36, bandWidth: 400, measureAt: at });
    expect(r.size).toBe(27);
    expect(r.parts[0]!.endsWith("\u2026")).toBe(true);
    expect(unitWidth(marqueeMetrics(r.parts, 27, at(27)))).toBeLessThanOrEqual(400 * 0.92 + 0.01);
  });
});

describe("marquee items", () => {
  const extent = (i: ReturnType<typeof marqueeItems>[number]) =>
    i.kind === "text" ? [i.x, i.x + i.w] : [i.cx - i.w / 2, i.cx + i.w / 2];
  it("lays out whole units inside the band with equal padding on both sides", () => {
    const m = marqueeMetrics(["REGISTER NOW", "GALA"], 36, at(36));
    for (const width of [500, 700, 1080, 1200]) {
      const items = marqueeItems(m, 100, width, 30);
      expect(items.length).toBeGreaterThan(0);
      const first = extent(items[0]!)[0]!;
      const last = extent(items[items.length - 1]!)[1]!;
      expect(first - 100).toBeGreaterThanOrEqual(30 - 0.001);
      expect(100 + width - last).toBeGreaterThanOrEqual(30 - 0.001);
      expect(first - 100).toBeCloseTo(100 + width - last, 3);
    }
  });
  it("starts and ends on a text, never on a separator", () => {
    const m = marqueeMetrics(["A", "B"], 30, at(30));
    const items = marqueeItems(m, 0, 600, 20);
    expect(items[0]!.kind).toBe("text");
    expect(items[items.length - 1]!.kind).toBe("text");
  });
  it("alternates text and separator", () => {
    const m = marqueeMetrics(["A"], 30, at(30));
    const kinds = marqueeItems(m, 0, 300).map((i) => i.kind);
    for (let i = 1; i < kinds.length; i++) expect(kinds[i]).not.toBe(kinds[i - 1]);
  });
  it("cycles through the parts in order", () => {
    const m = marqueeMetrics(["ONE", "TWO"], 30, at(30));
    const parts = marqueeItems(m, 0, 900, 20).flatMap((i) => (i.kind === "text" ? [i.part] : []));
    parts.forEach((p, k) => expect(p).toBe(k % 2));
  });
  it("keeps one text when only one fits", () => {
    const m = marqueeMetrics(["REGISTER NOW"], 36, at(36));
    const items = marqueeItems(m, 0, 300, 20);
    expect(items).toHaveLength(1);
  });
});