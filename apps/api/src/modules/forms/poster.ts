// Poster ("share card") details stored in Form.schema.settings.poster.
// Pure helpers shared by the zod schema (form.schemas.ts) and the service.
// The web mirror lives in apps/web/src/lib/poster/posterDetails.ts.
export const POSTER_LAYOUTS = ["plum", "forest", "cherry", "indigo", "wine", "accent"] as const;
export const POSTER_SIZES = ["story", "square", "link"] as const;
export const POSTER_TAGLINE_MAX = 80;
export const POSTER_VENUE_MAX = 120;
export const POSTER_SUBHEADING_MAX = 100;
export const POSTER_MARQUEE_MAX = 60;
export const POSTER_SEATS_LABELS = ["limited", "left", "total", "hide"] as const;
/** Font ids per element. Each element has its own pool. */
export const POSTER_TAGLINE_FONTS = ["allura", "greatvibes", "dancing", "pacifico"] as const;
export const POSTER_TITLE_FONTS = [
  "inter",
  "fraunces",
  "playfair",
  "dmserif",
  "bebas",
  "anton",
  "outfit",
  "nunito",
  "bitter",
] as const;
export const POSTER_SUBHEADING_FONTS = [
  "inter",
  "fraunces",
  "playfair",
  "dmserif",
  "outfit",
  "nunito",
  "bitter",
] as const;
// Detail rows carry the rupee sign (U+20B9). Outfit has no glyph for it, so it is not offered here.
export const POSTER_DETAILS_FONTS = ["inter", "fraunces", "playfair", "nunito", "bitter"] as const;
export const POSTER_FONT_DEFAULTS = {
  tagline: "allura",
  title: "inter",
  subheading: "inter",
  details: "inter",
} as const;

export type PosterLayout = (typeof POSTER_LAYOUTS)[number];
export type PosterSize = (typeof POSTER_SIZES)[number];
export type PosterSeatsLabel = (typeof POSTER_SEATS_LABELS)[number];
export type PosterFonts = {
  tagline?: (typeof POSTER_TAGLINE_FONTS)[number] | undefined;
  title?: (typeof POSTER_TITLE_FONTS)[number] | undefined;
  subheading?: (typeof POSTER_SUBHEADING_FONTS)[number] | undefined;
  details?: (typeof POSTER_DETAILS_FONTS)[number] | undefined;
};

export type PosterSettings = {
  tagline?: string | undefined;
  startsAt?: string | undefined;
  venue?: string | undefined;
  layout?: PosterLayout | undefined;
  size?: PosterSize | undefined;
  subheading?: string | undefined;
  /** Only `false` is stored; absent means the "Free" row is shown. */
  showFree?: false | undefined;
  /** Absent means "limited". */
  seatsLabel?: Exclude<PosterSeatsLabel, "limited"> | undefined;
  /** Only `false` is stored; absent means the marquee band is drawn. */
  marqueeEnabled?: false | undefined;
  marqueeText?: string | undefined;
  /** Only `false` is stored; absent means the paper texture is drawn. */
  texture?: false | undefined;
  fonts?: PosterFonts | undefined;
};

/** True for control characters and bidi controls (they can reorder text on a poster). */
export function hasUnsafeChar(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp <= 0x1f ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0x200e ||
      cp === 0x200f ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** "YYYY-MM-DDTHH:mm" that is a real calendar date, year 2000..2100. */
export function isRealLocalDateTime(value: string): boolean {
  const m = LOCAL_DATE_TIME.exec(value);
  if (!m) return false;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  if (year < 2000 || year > 2100 || hour > 23 || minute > 59) return false;
  const d = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day &&
    d.getUTCHours() === hour &&
    d.getUTCMinutes() === minute
  );
}

function cleanLine(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > max || hasUnsafeChar(trimmed)) return undefined;
  return trimmed;
}

/** Keeps a font id only when it is in the element's pool and is not the element's default. */
function cleanFont<T extends string>(value: unknown, pool: readonly T[], fallback: string): T | undefined {
  const found = pool.find((v) => v === value);
  return found !== undefined && found !== fallback ? found : undefined;
}
function cleanFonts(raw: unknown): PosterFonts | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const tagline = cleanFont(r.tagline, POSTER_TAGLINE_FONTS, POSTER_FONT_DEFAULTS.tagline);
  const title = cleanFont(r.title, POSTER_TITLE_FONTS, POSTER_FONT_DEFAULTS.title);
  const subheading = cleanFont(r.subheading, POSTER_SUBHEADING_FONTS, POSTER_FONT_DEFAULTS.subheading);
  const details = cleanFont(r.details, POSTER_DETAILS_FONTS, POSTER_FONT_DEFAULTS.details);
  const out: PosterFonts = {
    ...(tagline !== undefined ? { tagline } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(subheading !== undefined ? { subheading } : {}),
    ...(details !== undefined ? { details } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}
/**
 * Defensive read of stored JSON. Never throws; keeps each field only if it is
 * valid, drops blanks, and returns undefined when nothing is left.
 */
export function sanitizePoster(raw: unknown): PosterSettings | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const tagline = cleanLine(r.tagline, POSTER_TAGLINE_MAX);
  const venue = cleanLine(r.venue, POSTER_VENUE_MAX);
  const startsAt =
    typeof r.startsAt === "string" && isRealLocalDateTime(r.startsAt) ? r.startsAt : undefined;
  const layout = POSTER_LAYOUTS.find((v) => v === r.layout);
  const size = POSTER_SIZES.find((v) => v === r.size);
  const subheading = cleanLine(r.subheading, POSTER_SUBHEADING_MAX);
  const marqueeText = cleanLine(r.marqueeText, POSTER_MARQUEE_MAX);
  const seatsLabel = POSTER_SEATS_LABELS.find((v) => v === r.seatsLabel);
  const fonts = cleanFonts(r.fonts);
  const out: PosterSettings = {
    ...(tagline !== undefined ? { tagline } : {}),
    ...(startsAt !== undefined ? { startsAt } : {}),
    ...(venue !== undefined ? { venue } : {}),
    ...(layout !== undefined ? { layout } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(subheading !== undefined ? { subheading } : {}),
    ...(r.showFree === false ? { showFree: false as const } : {}),
    ...(seatsLabel !== undefined && seatsLabel !== "limited" ? { seatsLabel } : {}),
    ...(r.marqueeEnabled === false ? { marqueeEnabled: false as const } : {}),
    ...(marqueeText !== undefined ? { marqueeText } : {}),
    ...(r.texture === false ? { texture: false as const } : {}),
    ...(fonts !== undefined ? { fonts } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}