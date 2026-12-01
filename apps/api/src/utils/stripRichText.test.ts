import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripRichText } from "./stripRichText.js";

// Shared with apps/web/src/lib/richText.test.ts so both parsers stay identical.
const vectors = JSON.parse(readFileSync(new URL("../../../../test-vectors/richText.json", import.meta.url), "utf8")) as {
  legacy: string[];
  strip: { in: string; out: string }[];
};

describe("stripRichText shared vectors (parity with web)", () => {
  for (const v of vectors.strip) {
    it(`strip ${JSON.stringify(v.in)}`, () => {
      expect(stripRichText(v.in)).toBe(v.out);
    });
  }
});

describe("legacy plain labels are untouched", () => {
  for (const s of vectors.legacy) {
    it(`legacy ${JSON.stringify(s)}`, () => {
      expect(stripRichText(s)).toBe(s);
    });
  }
});
