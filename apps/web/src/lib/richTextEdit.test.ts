import { describe, expect, it } from "vitest";
import { activeMarkers, applyLink, clearFormatting, normalizeLinkUrl, toggleMarker, trimSelection } from "./richTextEdit";
import { stripRichText } from "./richText";

const st = (value: string, start: number, end = start) => ({ value, start, end });
const sel = (value: string, text: string) => {
  const i = value.indexOf(text);
  return st(value, i, i + text.length);
};

describe("toggleMarker: wrap and unwrap", () => {
  it("wraps the selection and keeps it selected", () => {
    const out = toggleMarker(sel("hello world", "world"), "bold");
    expect(out.value).toBe("hello **world**");
    expect(out.value.slice(out.start, out.end)).toBe("world");
  });
  it("uses * for italic and __ for underline", () => {
    expect(toggleMarker(sel("a word", "word"), "italic").value).toBe("a *word*");
    expect(toggleMarker(sel("a word", "word"), "underline").value).toBe("a __word__");
  });
  it("unwraps when the selection is just inside the markers", () => {
    const out = toggleMarker(sel("hello **world**", "world"), "bold");
    expect(out.value).toBe("hello world");
    expect(out.value.slice(out.start, out.end)).toBe("world");
  });
  it("unwraps when the selection includes the markers", () => {
    const v = "hello **world**";
    const out = toggleMarker(st(v, 6, v.length), "bold");
    expect(out.value).toBe("hello world");
    expect(out.value.slice(out.start, out.end)).toBe("world");
  });
  it("splits a span when a middle part is toggled off", () => {
    const out = toggleMarker(sel("**a b c**", "b"), "bold");
    expect(out.value).toBe("**a** b **c**");
    expect(out.value.slice(out.start, out.end)).toBe("b");
  });
});

describe("toggleMarker: nesting", () => {
  it("bold then italic gives ***x*** and each toggles off independently", () => {
    const bold = toggleMarker(sel("say x now", "x"), "bold");
    const both = toggleMarker(bold, "italic");
    expect(both.value).toBe("say ***x*** now");
    expect(activeMarkers(both)).toEqual({ bold: true, italic: true, underline: false });
    const noBold = toggleMarker(both, "bold");
    expect(noBold.value).toBe("say *x* now");
    const none = toggleMarker(noBold, "italic");
    expect(none.value).toBe("say x now");
  });
  it("italic then bold also gives ***x***", () => {
    const it = toggleMarker(sel("x", "x"), "italic");
    expect(toggleMarker(it, "bold").value).toBe("***x***");
  });
  it("wrapping text that already has other formatting nests it", () => {
    const out = toggleMarker(sel("a *b* c", "a *b* c"), "bold");
    expect(out.value).toBe("**a *b* c**");
    expect(stripRichText(out.value)).toBe("a b c");
  });
  it("wrapping a selection that already contains the same kind folds it in", () => {
    const out = toggleMarker(sel("a **b** c", "a **b** c"), "bold");
    expect(out.value).toBe("**a b c**");
  });
});

describe("toggleMarker: selection edges and caret", () => {
  it("keeps leading and trailing whitespace outside the markers", () => {
    const out = toggleMarker(st("a  hi  b", 1, 7), "bold");
    expect(out.value).toBe("a  **hi**  b");
    expect(trimSelection(st("a  hi  b", 1, 7))).toMatchObject({ start: 3, end: 5 });
  });
  it("inserts an empty pair with the caret between, and removes it again", () => {
    const first = toggleMarker(st("ab", 1), "bold");
    expect(first).toEqual({ value: "a****b", start: 3, end: 3 });
    expect(activeMarkers(first).bold).toBe(true);
    expect(toggleMarker(first, "bold")).toEqual({ value: "ab", start: 1, end: 1 });
  });
  it("accepts a backwards selection", () => {
    expect(toggleMarker(st("hello world", 11, 6), "bold").value).toBe("hello **world**");
  });
});

describe("toggleMarker: escape handling", () => {
  it("escapes markup characters inside the selection so they stay literal", () => {
    const out = toggleMarker(sel("2 a*b_c [x]", "a*b_c [x]"), "bold");
    expect(out.value).toBe("2 **a\\*b\\_c \\[x\\]**");
    expect(stripRichText(out.value)).toBe("2 a*b_c [x]");
  });
  it("keeps the visible text identical for legacy labels", () => {
    for (const legacy of ["Rate (1*5)", "file_name_here", "a * b * c", "Cost: ₹5*"]) {
      for (const kind of ["bold", "italic", "underline"] as const) {
        const out = toggleMarker(st(legacy, 0, legacy.length), kind);
        expect(stripRichText(out.value)).toBe(legacy);
      }
    }
  });
});

describe("round trip", () => {
  it("never changes the visible text", () => {
    const inputs = ["hello **big** world", "a *b* c __d__", "x [l](https://a.com) y", "plain text"];
    for (const v of inputs) {
      for (let i = 0; i < v.length; i += 3) {
        for (const kind of ["bold", "italic", "underline"] as const) {
          const out = toggleMarker(st(v, i, Math.min(v.length, i + 4)), kind);
          expect(stripRichText(out.value)).toBe(stripRichText(v));
        }
      }
    }
  });
});

describe("links", () => {
  it("normalizes and validates URLs", () => {
    expect(normalizeLinkUrl("example.com/a")).toBe("https://example.com/a");
    expect(normalizeLinkUrl("http://a.com")).toBe("http://a.com");
    expect(normalizeLinkUrl("me@a.co")).toBe("mailto:me@a.co");
    expect(normalizeLinkUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkUrl("ftp://a.com")).toBeNull();
    expect(normalizeLinkUrl("a b.com")).toBeNull();
    expect(normalizeLinkUrl("https://a.com/x)")).toBeNull();
    expect(normalizeLinkUrl("  ")).toBeNull();
  });
  it("links the selection", () => {
    const out = applyLink(sel("read the docs now", "docs"), "a.com")!;
    expect(out.value).toBe("read the [docs](https://a.com) now");
    expect(stripRichText(out.value)).toBe("read the docs now");
  });
  it("keeps formatting inside link text and replaces an existing link", () => {
    expect(applyLink(sel("**hi**", "**hi**"), "https://a.com")!.value).toBe("[**hi**](https://a.com)");
    expect(applyLink(sel("[hi](https://old.com)", "[hi](https://old.com)"), "https://new.com")!.value).toBe(
      "[hi](https://new.com)",
    );
  });
  it("inserts [url](url) when nothing is selected", () => {
    const out = applyLink(st("see ", 4), "https://a.com")!;
    expect(out.value).toBe("see [https://a.com](https://a.com)");
    expect(out.start).toBe(out.value.length);
  });
  it("returns null for a bad URL", () => {
    expect(applyLink(sel("x", "x"), "javascript:alert(1)")).toBeNull();
  });
});

describe("clearFormatting", () => {
  it("clears the whole field when nothing is selected and unescapes", () => {
    expect(clearFormatting(st("**a** *b* __c__ [d](https://x.com) \\*e\\*", 0)).value).toBe("a b c d *e*");
  });
  it("clears only the selection", () => {
    const v = "**a** and **b**";
    const out = clearFormatting(st(v, 0, 5));
    expect(out.value).toBe("a and **b**");
  });
  it("also removes markers that wrap the selection from outside", () => {
    const out = clearFormatting(sel("say ***x*** now", "x"));
    expect(out.value).toBe("say x now");
  });
});

describe("activeMarkers", () => {
  it("reflects the format at the selection start", () => {
    expect(activeMarkers(sel("a **b** c", "b"))).toEqual({ bold: true, italic: false, underline: false });
    expect(activeMarkers(sel("a **b** c", "c"))).toEqual({ bold: false, italic: false, underline: false });
    expect(activeMarkers(sel("__u__", "u")).underline).toBe(true);
  });
});
