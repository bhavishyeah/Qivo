import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripRichBlocks, stripRichText } from "./stripRichText.js";

// Shared with apps/web/src/lib/richText.test.ts so both parsers stay identical.
const vectors = JSON.parse(readFileSync(new URL("../../../../test-vectors/richText.json", import.meta.url), "utf8")) as {
  legacy: string[];
  strip: { in: string; out: string }[];
  blocks: { in: string; out: string }[];
  v2: { in: string; out: string }[];
  fixtures: { name: string; text: string; plain: string }[];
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

describe("v2 block vectors (parity with web)", () => {
  for (const v of [...vectors.blocks, ...vectors.v2]) {
    it(`blocks ${JSON.stringify(v.in)}`, () => {
      expect(stripRichBlocks(v.in)).toBe(v.out);
      expect(stripRichText(v.in)).toBe(v.out);
    });
  }
  for (const f of vectors.fixtures) {
    it(`fixture ${f.name} strips like the legacy implementation`, () => {
      expect(stripRichText(f.text)).toBe(f.plain);
      expect(stripRichBlocks(f.text)).toBe(f.plain);
    });
  }
});
