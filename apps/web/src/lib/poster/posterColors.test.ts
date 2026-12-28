import { describe, expect, it } from "vitest";
import { contrastRatio } from "../editorTheme";
import { mutedOn, PALETTES, resolveAccentPalette, worstCaseBg } from "./posterColors";

describe("palettes", () => {
  it("pairs match the brand spec", () => {
    expect(PALETTES.plum).toEqual({ dark: "#381932", light: "#FFF3E6" });
    expect(PALETTES.forest).toEqual({ dark: "#064734", light: "#E0FFC2" });
    expect(PALETTES.cherry).toEqual({ dark: "#890149", light: "#F3F3E7" });
    expect(PALETTES.indigo).toEqual({ dark: "#282B4A", light: "#EEEBDA" });
    expect(PALETTES.wine).toEqual({ dark: "#7F011F", light: "#F5EBD0" });
  });
  it("text, muted text and decor shades all reach 4.5:1 in both directions", () => {
    for (const [id, { dark, light }] of Object.entries(PALETTES)) {
      for (const [fg, bg] of [[dark, light], [light, dark]] as const) {
        expect(contrastRatio(fg, bg), `${id} pair`).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(mutedOn(fg, bg), bg), `${id} muted`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(fg, worstCaseBg(bg, fg)), `${id} decor`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("resolveAccentPalette", () => {
  it("default accent gives white text", () => {
    const p = resolveAccentPalette(null);
    expect(p.fg).toBe("#FFFFFF");
    expect(contrastRatio(p.fg, p.bg)).toBeGreaterThanOrEqual(4.5);
  });
  it("falls back to the default for invalid input", () => {
    expect(resolveAccentPalette("nope")).toEqual(resolveAccentPalette(null));
  });
  it("mid-grey is adjusted until text is readable", () => {
    const p = resolveAccentPalette("#777777");
    expect(contrastRatio(p.fg, p.bg)).toBeGreaterThanOrEqual(4.5);
  });
  it("is always readable across 360 hues and three lightness values", () => {
    for (let h = 0; h < 360; h++) {
      for (const l of [30, 50, 70]) {
        const hex = hslToHex(h, 80, l);
        const p = resolveAccentPalette(hex);
        expect(contrastRatio(p.fg, p.bg), hex).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(mutedOn(p.fg, p.bg), p.bg), hex).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const lig = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}
