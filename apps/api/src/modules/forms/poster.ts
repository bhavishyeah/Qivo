// Poster ("share card") details stored in Form.schema.settings.poster.
// Pure helpers shared by the zod schema (form.schemas.ts) and the service.
// The web mirror lives in apps/web/src/lib/poster/posterDetails.ts.
export const POSTER_LAYOUTS = ["plum", "forest", "cherry", "indigo", "wine", "accent"] as const;
export const POSTER_SIZES = ["story", "square", "link"] as const;
export const POSTER_TAGLINE_MAX = 80;
export const POSTER_VENUE_MAX = 120;

export type PosterLayout = (typeof POSTER_LAYOUTS)[number];
export type PosterSize = (typeof POSTER_SIZES)[number];

export type PosterSettings = {
  tagline?: string | undefined;
  startsAt?: string | undefined;
  venue?: string | undefined;
  layout?: PosterLayout | undefined;
  size?: PosterSize | undefined;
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
  const out: PosterSettings = {
    ...(tagline !== undefined ? { tagline } : {}),
    ...(startsAt !== undefined ? { startsAt } : {}),
    ...(venue !== undefined ? { venue } : {}),
    ...(layout !== undefined ? { layout } : {}),
    ...(size !== undefined ? { size } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}