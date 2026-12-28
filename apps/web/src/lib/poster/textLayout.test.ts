import { describe, expect, it } from "vitest";
import {
  ellipsize,
  fitText,
  scriptLineHeight,
  segmentGraphemes,
  segmentWords,
  wrapText,
  type Measure,
} from "./textLayout";

// 10 per grapheme, 20 for emoji clusters.
const measure: Measure = (s) =>
  segmentGraphemes(s).reduce((w, g) => w + (/\p{Extended_Pictographic}/u.test(g) ? 20 : 10), 0);

const KSHA = "\u0915\u094D\u0937"; // conjunct: one grapheme
const FAMILY = "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67\u200D\uD83D\uDC66";

describe("segmentGraphemes", () => {
  it("keeps conjuncts, matras and ZWJ sequences together", () => {
    expect(segmentGraphemes(KSHA)).toHaveLength(1);
    expect(segmentGraphemes("\u0915\u093F")).toHaveLength(1);
    expect(segmentGraphemes(FAMILY)).toHaveLength(1);
    expect(segmentGraphemes("abc")).toEqual(["a", "b", "c"]);
  });
});

describe("segmentWords", () => {
  it("keeps closing punctuation with the previous word and opening with the next", () => {
    expect(segmentWords("Hello, (world) now").map((t) => t.text)).toEqual(["Hello,", "(world)", "now"]);
  });
  it("keeps an opening quote with the following word", () => {
    expect(segmentWords("say \u201Chello\u201D ok").map((t) => t.text)).toEqual(["say", "\u201Chello\u201D", "ok"]);
  });
  it("marks tokens that follow whitespace", () => {
    expect(segmentWords("a b").map((t) => t.space)).toEqual([false, true]);
  });
  it("handles empty text", () => {
    expect(segmentWords("   ")).toEqual([]);
  });
});

describe("wrapText", () => {
  it("wraps greedily at word boundaries", () => {
    expect(wrapText("aaa bbb ccc", 70, measure)).toEqual(["aaa bbb", "ccc"]);
  });
  it("never starts a line with closing punctuation", () => {
    const lines = wrapText("aaaaa bbbbb, ccc", 60, measure);
    expect(lines.every((l) => !/^[,.!?)]/.test(l))).toBe(true);
  });
  it("splits a too-long token on grapheme boundaries, never inside a cluster", () => {
    const text = KSHA.repeat(10);
    const lines = wrapText(text, 35, measure);
    expect(lines.join("")).toBe(text);
    for (const line of lines) expect(line.length % KSHA.length).toBe(0);
  });
  it("does not split a ZWJ family emoji", () => {
    const lines = wrapText(FAMILY.repeat(4), 45, measure);
    expect(lines.join("")).toBe(FAMILY.repeat(4));
    for (const line of lines) expect(line.length % FAMILY.length).toBe(0);
  });
  it("returns no lines for empty text", () => {
    expect(wrapText("", 100, measure)).toEqual([]);
  });
});

describe("ellipsize", () => {
  it("shortens until the ellipsis fits", () => {
    const out = ellipsize("abcdefghij", 55, measure);
    expect(out.endsWith("\u2026")).toBe(true);
    expect(measure(out)).toBeLessThanOrEqual(55);
  });
});

describe("fitText", () => {
  const base = { measureAt: (size: number): Measure => (s) => measure(s) * (size / 10), lineHeight: 1.2, step: 2 };
  it("picks the largest size that fits", () => {
    const r = fitText({ ...base, text: "aaa bbb", maxWidth: 400, maxHeight: 100, maxLines: 2, maxSize: 40, minSize: 10 });
    expect(r.size).toBe(40);
    expect(r.truncated).toBe(false);
  });
  it("shrinks long text until it fits", () => {
    const r = fitText({ ...base, text: "aaa bbb ccc ddd eee fff", maxWidth: 200, maxHeight: 60, maxLines: 3, maxSize: 40, minSize: 10 });
    expect(r.lines.length).toBeLessThanOrEqual(3);
    expect(r.height).toBeLessThanOrEqual(60);
    expect(r.size).toBeLessThan(40);
  });
  it("cuts with an ellipsis at the minimum size instead of overflowing", () => {
    const text = "word ".repeat(100).trim();
    const r = fitText({ ...base, text, maxWidth: 100, maxHeight: 40, maxLines: 2, maxSize: 20, minSize: 10 });
    expect(r.truncated).toBe(true);
    expect(r.lines.length).toBeLessThanOrEqual(2);
    expect(r.height).toBeLessThanOrEqual(40);
    expect(r.lines[r.lines.length - 1]!.endsWith("\u2026")).toBe(true);
  });
  it("handles empty text and zero height", () => {
    expect(fitText({ ...base, text: "", maxWidth: 100, maxHeight: 40, maxLines: 2, maxSize: 20, minSize: 10 }).lines).toEqual([]);
    expect(fitText({ ...base, text: "abc", maxWidth: 100, maxHeight: 0, maxLines: 2, maxSize: 20, minSize: 10 }).lines).toEqual([]);
  });
});

describe("scriptLineHeight", () => {
  it("adds leading for Devanagari only", () => {
    expect(scriptLineHeight("Hello", 1.1)).toBeCloseTo(1.1);
    expect(scriptLineHeight("\u0928\u092E\u0938\u094D\u0924\u0947", 1.1)).toBeCloseTo(1.1 * 1.28);
  });
});
