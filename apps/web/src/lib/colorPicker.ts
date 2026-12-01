import { contrastRatio, normalizeHex, readableTextOn } from "./editorTheme";

export type ColorPreset = { name: string; hex: string };

/** Qivo brand palette, then soft background pastels, then strong accents. */
export const COLOR_PRESETS: { group: string; colors: ColorPreset[] }[] = [
  {
    group: "Qivo",
    colors: [
      { name: "Indigo", hex: "#42005f" },
      { name: "Slime Lime", hex: "#b2fd00" },
      { name: "Olive", hex: "#484a1c" },
      { name: "Lime Moss", hex: "#8da920" },
      { name: "Lime Cream", hex: "#daf68d" },
      { name: "Orchid", hex: "#c96bdb" },
      { name: "Stone Brown", hex: "#675540" },
      { name: "Blackberry", hex: "#552a4f" },
    ],
  },
  {
    group: "Soft backgrounds",
    colors: [
      { name: "Peach", hex: "#ffd7b3" },
      { name: "Mint", hex: "#d7f2e3" },
      { name: "Sky", hex: "#d6e8fb" },
      { name: "Lavender", hex: "#e6dcf7" },
      { name: "Rose", hex: "#fadadd" },
      { name: "Sand", hex: "#f3ead7" },
      { name: "Slate", hex: "#e3e7ee" },
      { name: "White", hex: "#ffffff" },
    ],
  },
  {
    group: "Strong accents",
    colors: [
      { name: "Blue", hex: "#2563eb" },
      { name: "Teal", hex: "#0f766e" },
      { name: "Green", hex: "#16a34a" },
      { name: "Orange", hex: "#ea580c" },
      { name: "Red", hex: "#dc2626" },
      { name: "Pink", hex: "#db2777" },
      { name: "Violet", hex: "#7c3aed" },
      { name: "Charcoal", hex: "#1f2937" },
    ],
  },
];

/** Accepts "#abc", "abc", "#aabbcc", "aabbcc" (any case) and returns "#rrggbb", else null. */
export function parseHexInput(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  return normalizeHex(t.startsWith("#") ? t : `#${t}`);
}

/** Tick colour that stays visible on top of a swatch. */
export function tickColorOn(hex: string): string {
  return readableTextOn(hex);
}

export type ContrastHint = { ok: boolean; text: string; ratio: number };

/**
 * Button text on an accent is white or slate-900, whichever reads better, so the hint
 * only warns when neither reaches 4.5:1 (mid-tone colours).
 */
export function contrastHint(hex: string): ContrastHint {
  const norm = normalizeHex(hex) ?? "#000000";
  const white = contrastRatio(norm, "#ffffff");
  if (white >= 4.5) return { ok: true, text: "Good contrast with white text", ratio: white };
  const dark = contrastRatio(norm, "#0f172a");
  if (dark >= 4.5) return { ok: true, text: "Good contrast with dark text", ratio: dark };
  return { ok: false, text: "Low contrast: text may be hard to read", ratio: Math.max(white, dark) };
}
