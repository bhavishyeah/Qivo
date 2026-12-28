// Poster font stack. To add Hindi (or any script) later: declare the @font-face in
// styles/fonts.css and add ONE entry to EXTRA_SCRIPTS below. Nothing else changes.

export type FontRole = "sans" | "script";

export type ScriptFont = {
  id: string;
  /** Matches text that needs this script's fonts. */
  test: RegExp;
  sans: string[];
  script: string[];
  /** Extra family names to preload when `test` matches (defaults to sans + script). */
  load?: string[];
};

const BASE: Record<FontRole, string[]> = {
  sans: ['"Inter"'], // variable 100..900, /fonts/inter-*.woff2
  script: ['"Allura"'], // Latin only, accent role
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

/**
 * CSS font-family list for a role. `extras` defaults to EXTRA_SCRIPTS and is a
 * parameter so tests can inject a fake script. Canvas falls back per glyph, so
 * mixed Latin and Hindi lines work.
 */
export function fontStack(role: FontRole, extras: ScriptFont[] = EXTRA_SCRIPTS): string {
  return [...BASE[role], ...extras.flatMap((e) => e[role]), ...SYSTEM_FALLBACK].join(", ");
}

/** The tagline uses Allura unless it contains letters Allura has no glyphs for. */
export function taglineFont(text: string): { role: FontRole; weight: number } {
  return hasNonLatinLetter(text) ? { role: "sans", weight: 500 } : { role: "script", weight: 400 };
}

export function fontString(weight: number, size: number, role: FontRole): string {
  return `${weight} ${Math.round(size * 100) / 100}px ${fontStack(role)}`;
}

export type FontsResult = { ok: boolean };

/**
 * Wait for the poster fonts. `document.fonts.load` is called with the REAL text
 * (plus the rupee sign) because the latin-ext subset that holds it has a
 * unicode-range and would not be fetched otherwise.
 */
export async function ensurePosterFonts(
  text: string,
  fonts: Pick<FontFaceSet, "load"> | undefined = typeof document !== "undefined" ? document.fonts : undefined,
  extras: ScriptFont[] = EXTRA_SCRIPTS,
  timeoutMs = 5000,
): Promise<FontsResult> {
  if (!fonts) return { ok: false };
  const sample = `${text}\u20B9`;
  const loads: Promise<unknown>[] = [
    fonts.load('800 48px "Inter"', sample),
    fonts.load('600 48px "Inter"', sample),
    fonts.load('500 48px "Inter"', sample),
    fonts.load('400 48px "Allura"', sample),
  ];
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
