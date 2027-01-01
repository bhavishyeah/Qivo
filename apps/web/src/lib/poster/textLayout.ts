// Unicode-safe text wrapping and fitting for the poster. Nothing here assumes
// Latin: words come from Intl.Segmenter, the only way a token is split is on
// grapheme boundaries, and widths are always measured on whole candidate lines.
import { SCRIPT_LINE_BOOSTS } from "./posterFonts";

export type Measure = (text: string) => number;

const ELLIPSIS = "\u2026";

type SegmenterCtor = new (
  locale?: string,
  options?: { granularity: "grapheme" | "word" },
) => { segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }> };

function getSegmenter(): SegmenterCtor | undefined {
  return (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
}

/** Grapheme clusters. Falls back to code points on engines without Intl.Segmenter. */
export function segmentGraphemes(text: string): string[] {
  const Seg = getSegmenter();
  if (!Seg) return Array.from(text);
  return Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}

export type WordToken = { text: string; space: boolean };

const OPENING = /^[\p{Ps}\p{Pi}]+$/u;
const PUNCT = /^[\p{P}\p{M}]+$/u;

/**
 * Break opportunities. `space` marks a token that was preceded by whitespace.
 * Opening punctuation sticks to the NEXT token, closing punctuation to the PREVIOUS one,
 * so a line never ends with "(" or starts with ",".
 */
export function segmentWords(text: string, locale = "en"): WordToken[] {
  const Seg = getSegmenter();
  const tokens: WordToken[] = [];
  if (!Seg) {
    text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .forEach((t, i) => tokens.push({ text: t, space: i > 0 }));
    return tokens;
  }
  let pendingSpace = false;
  let held: WordToken | null = null;
  for (const seg of new Seg(locale, { granularity: "word" }).segment(text)) {
    const s = seg.segment;
    if (/^\s+$/u.test(s)) {
      if (held) {
        tokens.push(held);
        held = null;
      }
      pendingSpace = true;
      continue;
    }
    if (seg.isWordLike) {
      if (held) {
        tokens.push({ text: held.text + s, space: held.space });
        held = null;
      } else {
        tokens.push({ text: s, space: pendingSpace });
      }
      pendingSpace = false;
      continue;
    }
    const last = tokens[tokens.length - 1];
    if (OPENING.test(s)) {
      held = held ? { text: held.text + s, space: held.space } : { text: s, space: pendingSpace };
      pendingSpace = false;
    } else if (PUNCT.test(s) && last && !pendingSpace && !held) {
      last.text += s;
    } else if (held) {
      held = { text: held.text + s, space: held.space };
    } else {
      // Symbols and emoji are their own tokens.
      tokens.push({ text: s, space: pendingSpace });
      pendingSpace = false;
    }
  }
  if (held) tokens.push(held);
  return tokens;
}

/** Remove graphemes from the end until `line` plus an ellipsis fits `maxWidth`. */
export function ellipsize(line: string, maxWidth: number, measure: Measure): string {
  const graphemes = segmentGraphemes(line.trimEnd());
  while (graphemes.length > 0) {
    const candidate = graphemes.join("").trimEnd() + ELLIPSIS;
    if (measure(candidate) <= maxWidth) return candidate;
    graphemes.pop();
  }
  return ELLIPSIS;
}

/** Greedy wrap by word tokens; a token wider than the line is split on grapheme boundaries. */
export function wrapText(text: string, maxWidth: number, measure: Measure, locale = "en"): string[] {
  const tokens = segmentWords(text, locale);
  const lines: string[] = [];
  let line = "";
  const push = () => {
    if (line !== "") lines.push(line);
    line = "";
  };
  for (const token of tokens) {
    const candidate = line === "" ? token.text : line + (token.space ? " " : "") + token.text;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      continue;
    }
    push();
    if (measure(token.text) <= maxWidth) {
      line = token.text;
      continue;
    }
    for (const g of segmentGraphemes(token.text)) {
      if (line !== "" && measure(line + g) > maxWidth) push();
      line += g;
    }
  }
  push();
  return lines;
}

export type FitInput = {
  text: string;
  /** Returns a measure function for a given font size (sets the font, measures a string). */
  measureAt: (size: number) => Measure;
  maxWidth: number;
  maxHeight: number;
  maxLines: number;
  maxSize: number;
  minSize: number;
  step?: number;
  /** Line height as a multiple of the size. */
  lineHeight: number;
  locale?: string;
};

export type FitResult = {
  size: number;
  lines: string[];
  lineHeightPx: number;
  height: number;
  truncated: boolean;
};

/**
 * Largest size (maxSize down to minSize) whose wrapped text fits the box. If even
 * minSize does not fit, the text is cut to the lines that fit and the last line
 * ends with an ellipsis, so overflow is impossible whatever the input.
 */
export function fitText(input: FitInput): FitResult {
  const { text, measureAt, maxWidth, maxHeight, maxLines, maxSize, minSize, lineHeight } = input;
  const step = input.step ?? 2;
  const locale = input.locale ?? "en";
  if (text.trim() === "") return { size: minSize, lines: [], lineHeightPx: minSize * lineHeight, height: 0, truncated: false };

  const tokens = segmentWords(text, locale);
  for (let size = maxSize; size >= minSize; size -= step) {
    const measure = measureAt(size);
    // A size that would split a word is skipped; only the smallest size may break one.
    if (size > minSize && tokens.some((tk) => measure(tk.text) > maxWidth)) continue;
    const lines = wrapText(text, maxWidth, measure, locale);
    const lh = size * lineHeight;
    if (lines.length <= maxLines && lines.length * lh <= maxHeight) {
      return { size, lines, lineHeightPx: lh, height: lines.length * lh, truncated: false };
    }
  }
  const measure = measureAt(minSize);
  const lh = minSize * lineHeight;
  const all = wrapText(text, maxWidth, measure, locale);
  const fits = Math.max(0, Math.min(maxLines, Math.floor(maxHeight / lh)));
  if (fits === 0) return { size: minSize, lines: [], lineHeightPx: lh, height: 0, truncated: true };
  const kept = all.slice(0, fits);
  const truncated = all.length > kept.length;
  if (truncated) kept[kept.length - 1] = ellipsize(kept[kept.length - 1] ?? "", maxWidth, measure);
  return { size: minSize, lines: kept, lineHeightPx: lh, height: kept.length * lh, truncated };
}

/** Line height for text that may need extra leading (Devanagari matras above and below the line). */
export function scriptLineHeight(text: string, base: number): number {
  let boost = 1;
  for (const entry of SCRIPT_LINE_BOOSTS) if (entry.test.test(text)) boost = Math.max(boost, entry.boost);
  return base * boost;
}
