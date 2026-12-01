import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { allowedUrl, escapeRichText, hasRichMarkup, parseRichText, stripRichText } from "./richText";

const vectors = JSON.parse(readFileSync(new URL("../../../../test-vectors/richText.json", import.meta.url), "utf8")) as {
  legacy: string[];
  strip: { in: string; out: string }[];
};

describe("shared strip vectors", () => {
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
      const tokens = parseRichText(s);
      expect(tokens.every((t) => t.type === "text")).toBe(true);
      expect(tokens.length).toBeLessThanOrEqual(1);
      expect(hasRichMarkup(s)).toBe(false);
    });
  }
});

describe("parseRichText tree", () => {
  it("builds bold, bold+italic and links", () => {
    expect(parseRichText("**a**")).toEqual([{ type: "bold", children: [{ type: "text", text: "a" }] }]);
    expect(parseRichText("***a***")).toEqual([
      { type: "bold", children: [{ type: "italic", children: [{ type: "text", text: "a" }] }] },
    ]);
    expect(parseRichText("[**a**](https://x.com)")).toEqual([
      {
        type: "link",
        href: "https://x.com",
        children: [{ type: "bold", children: [{ type: "text", text: "a" }] }],
      },
    ]);
    expect(parseRichText("__u__")).toEqual([{ type: "underline", children: [{ type: "text", text: "u" }] }]);
  });
  it("keeps disallowed links as literal text", () => {
    expect(parseRichText("[a](javascript:x)")).toEqual([{ type: "text", text: "[a](javascript:x)" }]);
  });
  it("emits the href as typed (trimmed)", () => {
    const [link] = parseRichText("[a](https://x.com/Path?q=1)");
    expect(link).toMatchObject({ type: "link", href: "https://x.com/Path?q=1" });
  });
  it("does not nest links", () => {
    expect(stripRichText("[a [b](https://y.com)](https://x.com)")).toBe("[a b](https://x.com)");
  });
});

describe("allowedUrl", () => {
  it("allows http, https and mailto only", () => {
    expect(allowedUrl("https://a.com")).toBe("https://a.com");
    expect(allowedUrl(" http://a.com ")).toBe("http://a.com");
    expect(allowedUrl("mailto:a@b.co")).toBe("mailto:a@b.co");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://a.com", "//a.com", "/x", "https://", "https://a b.com", ""]) {
      expect(allowedUrl(bad)).toBeNull();
    }
  });
});

describe("escapeRichText", () => {
  it("escapes markup characters so they stay literal", () => {
    const raw = "a*b_c[d]";
    expect(stripRichText(escapeRichText(raw))).toBe(raw);
  });
});
