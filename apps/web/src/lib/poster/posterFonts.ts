// Poster font catalogue and stacks. To add Hindi (or any script) later: declare the @font-face in
// styles/fonts.css and add ONE entry to EXTRA_SCRIPTS below. Nothing else changes.
import {
  FONT_DEFAULTS,
  FONT_POOLS,
  type PosterFontElement,
  type PosterFontId,
  type PosterFonts,
} from "./posterTypes";

export type FontCategory = "sans" | "serif" | "slab" | "rounded" | "display" | "script";

export type PosterFont = {
  id: PosterFontId;
  label: string;
  /** CSS family name declared in styles/fonts.css. */
  family: string;
  category: FontCategory;
  /** Weight range the font file provides. A single-weight font has min === max and never gets synthetic bold. */
  weights: readonly [number, number];
  /** Weight per element. null = the font is not offered for that element. */
  titleWeight: number | null;
  subWeight: number | null;
  detailsWeight: number | null;
  /** Own column (not shared with the others): weight when used as the tagline script. */
  taglineWeight: number | null;
  /** Multiplies the layout's font size so fonts look equally large. */
  sizeScale: number;
  /** Multiplies the line height. */
  lineScale: number;
};

export const FONT_CATALOGUE: Record<PosterFontId, PosterFont> = {
  inter: { id: "inter", label: "Inter", family: "Inter", category: "sans", weights: [100, 900], titleWeight: 800, subWeight: 500, detailsWeight: 600, taglineWeight: null, sizeScale: 1, lineScale: 1 },
  fraunces: { id: "fraunces", label: "Fraunces", family: "Fraunces", category: "serif", weights: [100, 900], titleWeight: 700, subWeight: 500, detailsWeight: 600, taglineWeight: null, sizeScale: 0.98, lineScale: 1.05 },
  playfair: { id: "playfair", label: "Playfair Display", family: "Playfair Display", category: "serif", weights: [400, 900], titleWeight: 800, subWeight: 500, detailsWeight: 600, taglineWeight: null, sizeScale: 0.97, lineScale: 1.08 },
  dmserif: { id: "dmserif", label: "DM Serif Display", family: "DM Serif Display", category: "serif", weights: [400, 400], titleWeight: 400, subWeight: 400, detailsWeight: null, taglineWeight: null, sizeScale: 0.97, lineScale: 1.08 },
  bebas: { id: "bebas", label: "Bebas Neue", family: "Bebas Neue", category: "display", weights: [400, 400], titleWeight: 400, subWeight: null, detailsWeight: null, taglineWeight: null, sizeScale: 1.12, lineScale: 0.95 },
  anton: { id: "anton", label: "Anton", family: "Anton", category: "display", weights: [400, 400], titleWeight: 400, subWeight: null, detailsWeight: null, taglineWeight: null, sizeScale: 1.1, lineScale: 0.98 },
  // Outfit has no rupee glyph (U+20B9), so it has no details weight and is not in the details pool.
  outfit: { id: "outfit", label: "Outfit", family: "Outfit", category: "sans", weights: [100, 900], titleWeight: 700, subWeight: 500, detailsWeight: null, taglineWeight: null, sizeScale: 1, lineScale: 1.02 },
  nunito: { id: "nunito", label: "Nunito", family: "Nunito", category: "rounded", weights: [200, 1000], titleWeight: 800, subWeight: 600, detailsWeight: 700, taglineWeight: null, sizeScale: 1, lineScale: 1.05 },
  bitter: { id: "bitter", label: "Bitter", family: "Bitter", category: "slab", weights: [100, 900], titleWeight: 700, subWeight: 500, detailsWeight: 600, taglineWeight: null, sizeScale: 0.97, lineScale: 1.08 },
  allura: { id: "allura", label: "Allura", family: "Allura", category: "script", weights: [400, 400], titleWeight: null, subWeight: null, detailsWeight: null, taglineWeight: 400, sizeScale: 1, lineScale: 1 },
  greatvibes: { id: "greatvibes", label: "Great Vibes", family: "Great Vibes", category: "script", weights: [400, 400], titleWeight: null, subWeight: null, detailsWeight: null, taglineWeight: 400, sizeScale: 1, lineScale: 1 },
  dancing: { id: "dancing", label: "Dancing Script", family: "Dancing Script", category: "script", weights: [400, 700], titleWeight: null, subWeight: null, detailsWeight: null, taglineWeight: 600, sizeScale: 0.92, lineScale: 1.05 },
  pacifico: { id: "pacifico", label: "Pacifico", family: "Pacifico", category: "script", weights: [400, 400], titleWeight: null, subWeight: null, detailsWeight: null, taglineWeight: 400, sizeScale: 0.88, lineScale: 1.1 },
};

/** Fallback font for any text a Latin-only face cannot draw, and for the brand mark. */
export const BRAND_FONT_ID: PosterFontId = "inter";

export type ScriptFont = {
  id: string;
  /** Matches text that needs this script's fonts. */
  test: RegExp;
  sans: string[];
  script: string[];
  /** Extra family names to preload when `test` matches (defaults to sans + script). */
  load?: string[];
};

// Add Hindi here later, for example:
// { id: "devanagari", test: /\p{Script=Devanagari}/u, sans: ['"Noto Sans Devanagari"'], script: ['"Noto Sans Devanagari"'] },
export const EXTRA_SCRIPTS: ScriptFont[] = [];

export const SYSTEM_FALLBACK = ["system-ui", "sans-serif"];

/** Scripts whose marks sit above and below the line need more leading. */
export const SCRIPT_LINE_BOOSTS: { test: RegExp; boost: number }[] = [
  { test: /\p{Script=Devanagari}/u, boost: 1.28 },
];

/** True when the text has a letter that Allura cannot draw (anything outside Latin, digits, punctuation). */
export function hasNonLatinLetter(text: string): boolean {
  return /[\p{L}\p{M}]/u.test(text.replace(/[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/gu, ""));
}

/** A stored or passed id that is not in the element's pool falls back to the element's default. */
export function resolveFontId(element: PosterFontElement, id: string | undefined): PosterFontId {
  return FONT_POOLS[element].find((v) => v === id) ?? FONT_DEFAULTS[element];
}

/** Resolved font ids for the four poster elements. */
export function resolvePosterFonts(fonts: PosterFonts | undefined): Record<PosterFontElement, PosterFontId> {
  return {
    tagline: resolveFontId("tagline", fonts?.tagline),
    title: resolveFontId("title", fonts?.title),
    subheading: resolveFontId("subheading", fonts?.subheading),
    details: resolveFontId("details", fonts?.details),
  };
}

const ELEMENT_WEIGHT_KEY = {
  tagline: "taglineWeight",
  title: "titleWeight",
  subheading: "subWeight",
  details: "detailsWeight",
} as const;

/** Clamp to what the font file provides. A single-weight font always draws at its one weight. */
export function clampWeight(id: PosterFontId, weight: number): number {
  const [min, max] = FONT_CATALOGUE[id].weights;
  return Math.min(max, Math.max(min, weight));
}

/** The catalogue weight for an element, already clamped to the font's range. */
export function elementWeight(element: PosterFontElement, id: PosterFontId): number {
  return clampWeight(id, FONT_CATALOGUE[id][ELEMENT_WEIGHT_KEY[element]] ?? 400);
}

/**
 * CSS font-family list for a font. `extras` defaults to EXTRA_SCRIPTS and is a
 * parameter so tests can inject a fake script. Canvas falls back per glyph, so
 * mixed Latin and Hindi lines work. Faces other than Inter and Allura fall back to
 * Inter before the system font so the rupee sign and punctuation always render.
 * (Allura keeps its original stack, so default output is unchanged.)
 */
export function fontStack(id: PosterFontId, extras: ScriptFont[] = EXTRA_SCRIPTS): string {
  const font = FONT_CATALOGUE[id];
  const scriptRole = font.category === "script" ? "script" : "sans";
  const brand = id !== "inter" && id !== "allura" ? ['"Inter"'] : [];
  return [`"${font.family}"`, ...extras.flatMap((e) => e[scriptRole]), ...brand, ...SYSTEM_FALLBACK].join(", ");
}

/**
 * The tagline uses the chosen script (Allura by default) unless it contains letters
 * that face has no glyphs for, then it uses Inter 500.
 */
export function taglineFont(
  text: string,
  id: PosterFontId = FONT_DEFAULTS.tagline,
): { fontId: PosterFontId; weight: number } {
  if (hasNonLatinLetter(text)) return { fontId: BRAND_FONT_ID, weight: 500 };
  const fontId = resolveFontId("tagline", id);
  return { fontId, weight: elementWeight("tagline", fontId) };
}

export function fontString(
  weight: number,
  size: number,
  fontId: PosterFontId,
  extras: ScriptFont[] = EXTRA_SCRIPTS,
): string {
  return `${clampWeight(fontId, weight)} ${Math.round(size * 100) / 100}px ${fontStack(fontId, extras)}`;
}

export type FontsResult = { ok: boolean };

/**
 * Wait for the poster fonts. `document.fonts.load` is called with the REAL text
 * (plus the rupee sign) because the latin-ext subset that holds it has a
 * unicode-range and would not be fetched otherwise. Only Inter (brand mark and
 * fallback) and the chosen families are loaded.
 */
export async function ensurePosterFonts(
  text: string,
  fonts: Pick<FontFaceSet, "load"> | undefined = typeof document !== "undefined" ? document.fonts : undefined,
  extras: ScriptFont[] = EXTRA_SCRIPTS,
  timeoutMs = 5000,
  chosen?: PosterFonts,
): Promise<FontsResult> {
  if (!fonts) return { ok: false };
  const sample = `${text}\u20B9`;
  const faces = new Set<string>([
    `800 48px "${FONT_CATALOGUE.inter.family}"`,
    `600 48px "${FONT_CATALOGUE.inter.family}"`,
    `500 48px "${FONT_CATALOGUE.inter.family}"`,
  ]);
  const ids = resolvePosterFonts(chosen);
  for (const element of Object.keys(ids) as PosterFontElement[]) {
    const id = ids[element];
    faces.add(`${elementWeight(element, id)} 48px "${FONT_CATALOGUE[id].family}"`);
  }
  const loads: Promise<unknown>[] = [...faces].map((face) => fonts.load(face, sample));
  for (const extra of extras) {
    if (!extra.test.test(text)) continue;
    for (const family of extra.load ?? [...extra.sans, ...extra.script]) {
      loads.push(fonts.load(`500 48px ${family}`, sample));
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const result = await Promise.race([Promise.all(loads).then(() => "loaded" as const), timeout]);
    return { ok: result === "loaded" };
  } catch {
    return { ok: false };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
