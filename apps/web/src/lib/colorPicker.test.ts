import { describe, expect, it } from "vitest";
import { COLOR_PRESETS, contrastHint, parseHexInput, tickColorOn } from "./colorPicker";

describe("parseHexInput", () => {
  it("accepts #abc, abc, #aabbcc and aabbcc in any case", () => {
    expect(parseHexInput("#abc")).toBe("#aabbcc");
    expect(parseHexInput("ABC")).toBe("#aabbcc");
    expect(parseHexInput("#AABBCC")).toBe("#aabbcc");
    expect(parseHexInput(" 42005f ")).toBe("#42005f");
  });
  it("rejects anything else", () => {
    for (const bad of ["", "#", "#ab", "#abcd", "#abcde", "#gggggg", "red", "#1234567"]) {
      expect(parseHexInput(bad)).toBeNull();
    }
  });
});

describe("presets", () => {
  it("has 24 unique lowercase #rrggbb colours including the brand palette", () => {
    const all = COLOR_PRESETS.flatMap((g) => g.colors);
    expect(all).toHaveLength(24);
    expect(new Set(all.map((c) => c.hex)).size).toBe(24);
    for (const c of all) expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(all.find((c) => c.name === "Slime Lime")?.hex).toBe("#b2fd00");
  });
});

describe("contrastHint / tick colour", () => {
  it("flags light and mid colours, passes dark and bright ones", () => {
    expect(contrastHint("#42005f")).toMatchObject({ ok: true, text: "Good contrast with white text" });
    expect(contrastHint("#b2fd00").ok).toBe(true);
    expect(contrastHint("#b2fd00").text).toBe("Good contrast with dark text");
    expect(contrastHint("#7a7a7a")).toMatchObject({ ok: false, text: "Low contrast: text may be hard to read" });
  });
  it("uses a dark tick on light swatches and white on dark ones", () => {
    expect(tickColorOn("#ffffff")).toBe("#0f172a");
    expect(tickColorOn("#42005f")).toBe("#ffffff");
  });
});
