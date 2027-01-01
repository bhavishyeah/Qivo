// Marquee band text rules. Pure: no canvas. Widths come from an injected measure.
import { ellipsize, segmentGraphemes, type Measure } from "./textLayout";

/** Event names up to this many graphemes are repeated in the default marquee. */
export const MARQUEE_NAME_MAX = 28;
/** A unit wider than this share of the band shrinks the text. */
export const MARQUEE_FIT = 0.92;
/** Smallest scale the fit rule applies. */
export const MARQUEE_SHRINK = 0.75;
export const MARQUEE_LEAD = "REGISTER NOW";
export const MARQUEE_FALLBACK = "SCAN TO REGISTER";

/** Fixed locale so a browser in another locale cannot change an export. Scripts without case pass through. */
export function marqueeUpper(text: string): string {
  return text.toLocaleUpperCase("en");
}

/** Default parts: lead text plus the event name, or the fallback when the name is long (it is the title already). */
export function defaultMarqueeParts(eventName: string): string[] {
  const name = eventName.trim();
  const count = name === "" ? 0 : segmentGraphemes(name).length;
  if (count > 0 && count <= MARQUEE_NAME_MAX) return [MARQUEE_LEAD, marqueeUpper(name)];
  return [MARQUEE_LEAD, MARQUEE_FALLBACK];
}

/** Custom text replaces the whole unit; blank custom text means the default. */
export function marqueeParts(custom: string | undefined, eventName: string): string[] {
  const text = (custom ?? "").trim();
  if (text !== "") return [marqueeUpper(text)];
  return defaultMarqueeParts(eventName);
}

/** The text the owner would get with the field left empty, for the input placeholder. */
export function marqueePlaceholder(eventName: string): string {
  return defaultMarqueeParts(eventName).join(" \u2022 ");
}

export type MarqueeMetrics = {
  /** Width of the text of each part at `size`. */
  partWidths: number[];
  /** Gap on each side of a separator. */
  gap: number;
  /** Width the separator shape takes. */
  sepW: number;
};

export function marqueeMetrics(parts: string[], size: number, measure: Measure): MarqueeMetrics {
  return { partWidths: parts.map((p) => measure(p)), gap: size * 0.6, sepW: size * 0.9 };
}

export function unitWidth(m: MarqueeMetrics): number {
  return m.partWidths.reduce((sum, w) => sum + w + 2 * m.gap + m.sepW, 0);
}

export type MarqueeFit = { parts: string[]; size: number; custom: boolean };

/**
 * Fit rule. If one unit is wider than 92% of the band at full size, shrink down to 0.75x.
 * If it is still wider, a default drops the name part, and custom text is cut on a grapheme
 * boundary with an ellipsis.
 */
export function fitMarquee(o: {
  parts: string[];
  custom: boolean;
  size: number;
  bandWidth: number;
  measureAt: (size: number) => Measure;
}): MarqueeFit {
  const limit = o.bandWidth * MARQUEE_FIT;
  const width = (parts: string[], size: number) => unitWidth(marqueeMetrics(parts, size, o.measureAt(size)));
  const small = o.size * MARQUEE_SHRINK;
  let parts = o.parts;
  for (const size of [o.size, small]) if (width(parts, size) <= limit) return { parts, size, custom: o.custom };
  if (!o.custom && parts.length > 1) {
    parts = parts.slice(0, 1);
    for (const size of [o.size, small]) if (width(parts, size) <= limit) return { parts, size, custom: o.custom };
  }
  // Last resort for both: cut the first part so one unit fits at the smallest size.
  const m = marqueeMetrics([""], small, o.measureAt(small));
  const room = Math.max(0, limit - (2 * m.gap + m.sepW));
  const cut = ellipsize(parts[0] ?? "", room, o.measureAt(small));
  return { parts: [cut], size: small, custom: o.custom };
}

export type MarqueeItem =
  | { kind: "text"; part: number; x: number; w: number }
  | { kind: "sep"; cx: number; w: number };

/**
 * Lay out whole units only: `TEXT sep TEXT sep TEXT`, never a cut glyph. The largest number of texts that
 * fits in the band minus `pad` on each side is used, and the run is centred so the left and right padding match.
 * Spare width is spread over the separator gaps (up to half a gap each side) so the band reads evenly.
 */
export function marqueeItems(m: MarqueeMetrics, bandX: number, bandWidth: number, pad = 0): MarqueeItem[] {
  const count = m.partWidths.length;
  if (count === 0 || unitWidth(m) <= 0) return [];
  const room = bandWidth - 2 * pad;
  const sepSpan = m.sepW + 2 * m.gap;
  const widthOf = (n: number) => {
    let total = 0;
    for (let k = 0; k < n; k++) total += (m.partWidths[k % count] ?? 0) + (k > 0 ? sepSpan : 0);
    return total;
  };
  let n = 1;
  while (n < 60 && widthOf(n + 1) <= room) n++;
  const total = widthOf(n);
  const extra = n > 1 ? Math.min(m.gap * 0.5, Math.max(0, room - total) / (2 * (n - 1))) : 0;
  let x = bandX + (bandWidth - (total + 2 * extra * (n - 1))) / 2;
  const items: MarqueeItem[] = [];
  for (let k = 0; k < n; k++) {
    const part = k % count;
    const w = m.partWidths[part] ?? 0;
    if (k > 0) {
      x += m.gap + extra;
      items.push({ kind: "sep", cx: x + m.sepW / 2, w: m.sepW });
      x += m.sepW + m.gap + extra;
    }
    items.push({ kind: "text", part, x, w });
    x += w;
  }
  return items;
}
