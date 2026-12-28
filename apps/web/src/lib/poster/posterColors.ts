import { contrastRatio, mix, normalizeHex } from "../editorTheme";
import { DEFAULT_ACCENT } from "../theme";
import type { PosterLayoutId } from "./posterTypes";

export type Pair = { dark: string; light: string };

/** Qivo brand palette pairs, upper case. */
export const PALETTES: Record<Exclude<PosterLayoutId, "accent">, Pair> = {
  plum: { dark: "#381932", light: "#FFF3E6" },
  forest: { dark: "#064734", light: "#E0FFC2" },
  cherry: { dark: "#890149", light: "#F3F3E7" },
  indigo: { dark: "#282B4A", light: "#EEEBDA" },
  wine: { dark: "#7F011F", light: "#F5EBD0" },
};

export const WHITE = "#FFFFFF";
export const INK = "#0F172A";
export const MIN_TEXT_CONTRAST = 4.5;

/** Secondary text: 20% of the way from the text colour toward the background. */
export function mutedOn(fg: string, bg: string): string {
  return mix(fg, bg, 0.2).toUpperCase();
}

/** The background a text colour sees at worst, under a decorative shape of `alpha` in the text colour. */
export function worstCaseBg(bg: string, fg: string, alpha = 0.1): string {
  return mix(bg, fg, alpha).toUpperCase();
}

/** Primary and muted text both reach 4.5:1 on the background and on its worst-case decor shade. */
function readsEverywhere(fg: string, bg: string): boolean {
  const muted = mutedOn(fg, bg);
  return [fg, muted].every(
    (c) => contrastRatio(c, bg) >= MIN_TEXT_CONTRAST && contrastRatio(c, worstCaseBg(bg, c)) >= MIN_TEXT_CONTRAST,
  );
}

export type AccentPalette = { bg: string; fg: string };

/**
 * Background and text colour for the "Your accent" layout. Text is white or ink,
 * whichever reads better; if that is still below 4.5:1 the background is moved
 * toward black (white text) or white (ink text) in 4% steps. The check is against the\n * worst-case shade under a 10% decorative shape, so text also passes where a circle sits behind it.
 */
export function resolveAccentPalette(hex: string | null | undefined): AccentPalette {
  const base = (normalizeHex(hex) ?? normalizeHex(DEFAULT_ACCENT) ?? "#2563eb").toUpperCase();
  const fg = contrastRatio(base, WHITE) >= contrastRatio(base, INK) ? WHITE : INK;
  const target = fg === WHITE ? "#000000" : "#FFFFFF";
  let bg = base;
  for (let step = 0; step <= 25 && !readsEverywhere(fg, bg); step++) {
    bg = mix(base, target, step * 0.04).toUpperCase();
  }
  return { bg, fg };
}

/** Miniature colours for the layout swatches: page, accent block and text bar. */
export function swatchColors(layout: PosterLayoutId, accent: string | null | undefined): { bg: string; block: string; ink: string } {
  switch (layout) {
    case "forest":
      return { bg: PALETTES.forest.light, block: PALETTES.forest.dark, ink: PALETTES.forest.dark };
    case "cherry":
      return { bg: PALETTES.cherry.light, block: PALETTES.cherry.light, ink: PALETTES.cherry.dark };
    case "indigo":
      return { bg: PALETTES.indigo.light, block: PALETTES.indigo.dark, ink: PALETTES.indigo.light };
    case "wine":
      return { bg: PALETTES.wine.dark, block: PALETTES.wine.light, ink: PALETTES.wine.dark };
    case "accent": {
      const a = resolveAccentPalette(accent);
      return { bg: a.bg, block: a.bg, ink: a.fg };
    }
    default:
      return { bg: PALETTES.plum.dark, block: PALETTES.plum.dark, ink: PALETTES.plum.light };
  }
}
