import { dateToParts, formatLocalValue, parseLocalValue, to12Hour } from "../dateTimeValue";
import type { FormSchema } from "../../types";
import {
  FONT_DEFAULTS,
  FONT_POOLS,
  LAYOUT_IDS,
  MARQUEE_MAX,
  SEATS_LABELS,
  SIZE_IDS,
  SUBHEADING_MAX,
  TAGLINE_MAX,
  VENUE_MAX,
  type PosterFontElement,
  type PosterFonts,
  type PosterSettings,
} from "./posterTypes";
import { segmentGraphemes } from "./textLayout";

const RUPEE = "\u20B9";
const DOT = "\u00B7";
const EN_DASH = "\u2013";

/** Control characters and bidi controls: they can reorder or hide text on a poster. */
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

/** Replace unsafe characters with spaces, collapse whitespace, trim, cut to `max` units on a grapheme boundary. */
export function normalizeLine(value: string, max: number): string {
  let out = "";
  for (const ch of value) out += hasUnsafeChar(ch) ? " " : ch;
  out = out.replace(/\s+/g, " ").trim();
  if (out.length <= max) return out;
  let cut = "";
  for (const g of segmentGraphemes(out)) {
    if (cut.length + g.length > max) break;
    cut += g;
  }
  return cut.trim();
}

/** Real calendar date, year 2000..2100, same rule as the API. */
export function isValidStartsAt(value: string): boolean {
  const p = parseLocalValue(value);
  return p !== null && p.year >= 2000 && p.year <= 2100;
}

export type PosterErrors = {
  tagline?: string;
  venue?: string;
  startsAt?: string;
  subheading?: string;
  marqueeText?: string;
};

/** Same limits as the API; used for inline messages. Blank values are valid (treated as absent). */
export function validatePosterDetails(p: PosterSettings): { ok: boolean; errors: PosterErrors } {
  const errors: PosterErrors = {};
  const tagline = (p.tagline ?? "").trim();
  const venue = (p.venue ?? "").trim();
  if (tagline.length > TAGLINE_MAX) errors.tagline = `Keep the tagline to ${TAGLINE_MAX} characters.`;
  else if (hasUnsafeChar(tagline)) errors.tagline = "Remove line breaks and special control characters.";
  if (venue.length > VENUE_MAX) errors.venue = `Keep the venue to ${VENUE_MAX} characters.`;
  else if (hasUnsafeChar(venue)) errors.venue = "Remove line breaks and special control characters.";
  if (p.startsAt && !isValidStartsAt(p.startsAt)) errors.startsAt = "Enter a real date and time.";
  const subheading = (p.subheading ?? "").trim();
  const marqueeText = (p.marqueeText ?? "").trim();
  if (subheading.length > SUBHEADING_MAX) errors.subheading = `Keep the sub-heading to ${SUBHEADING_MAX} characters.`;
  else if (hasUnsafeChar(subheading)) errors.subheading = "Remove line breaks and special control characters.";
  if (marqueeText.length > MARQUEE_MAX) errors.marqueeText = `Keep the marquee text to ${MARQUEE_MAX} characters.`;
  else if (hasUnsafeChar(marqueeText)) errors.marqueeText = "Remove line breaks and special control characters.";
  return { ok: Object.keys(errors).length === 0, errors };
}

function cleanLine(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim();
  if (t === "" || t.length > max || hasUnsafeChar(t)) return undefined;
  return t;
}

/** Defensive read of stored poster settings. Never throws; drops bad fields and blanks. */
export function sanitizePoster(raw: unknown): PosterSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const tagline = cleanLine(r.tagline, TAGLINE_MAX);
  const venue = cleanLine(r.venue, VENUE_MAX);
  const startsAt =
    typeof r.startsAt === "string" && isValidStartsAt(r.startsAt) ? r.startsAt : undefined;
  const layout = LAYOUT_IDS.find((v) => v === r.layout);
  const size = SIZE_IDS.find((v) => v === r.size);
  const subheading = cleanLine(r.subheading, SUBHEADING_MAX);
  const marqueeText = cleanLine(r.marqueeText, MARQUEE_MAX);
  const seatsLabel = SEATS_LABELS.find((v) => v === r.seatsLabel);
  const fonts = cleanFonts(r.fonts);
  return {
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
}
const FONT_ELEMENTS = Object.keys(FONT_POOLS) as PosterFontElement[];
/** Keeps only ids that are in the element's pool and differ from its default. */
function cleanFonts(raw: unknown): PosterFonts | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: PosterFonts = {};
  for (const element of FONT_ELEMENTS) {
    const id = FONT_POOLS[element].find((v) => v === r[element]);
    if (id !== undefined && id !== FONT_DEFAULTS[element]) out[element] = id;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Request body for PATCH /poster: whole object, blank fields omitted. */
export function posterPayload(p: PosterSettings): PosterSettings {
  const tagline = (p.tagline ?? "").trim();
  const venue = (p.venue ?? "").trim();
  const subheading = (p.subheading ?? "").trim();
  const marqueeText = (p.marqueeText ?? "").trim();
  const fonts = cleanFonts(p.fonts);
  return {
    ...(tagline ? { tagline } : {}),
    ...(p.startsAt ? { startsAt: p.startsAt } : {}),
    ...(venue ? { venue } : {}),
    ...(p.layout ? { layout: p.layout } : {}),
    ...(p.size ? { size: p.size } : {}),
    ...(subheading ? { subheading } : {}),
    ...(p.showFree === false ? { showFree: false as const } : {}),
    ...(p.seatsLabel && p.seatsLabel !== "limited" ? { seatsLabel: p.seatsLabel } : {}),
    ...(p.marqueeEnabled === false ? { marqueeEnabled: false as const } : {}),
    ...(marqueeText ? { marqueeText } : {}),
    ...(p.texture === false ? { texture: false as const } : {}),
    ...(fonts ? { fonts } : {}),
  };
}

export function posterEquals(a: PosterSettings, b: PosterSettings): boolean {
  return JSON.stringify(posterPayload(a)) === JSON.stringify(posterPayload(b));
}

const WEEKDAYS_FMT = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

/**
 * "Sat, 14 March \u00B7 6:00 PM" from a local wall-clock string. Deterministic across
 * time zones (an event is at 6 PM where it is held). Year is appended when it differs from `now`.
 */
export function formatPosterDateTime(startsAt: string | undefined, now: Date = new Date()): string | null {
  const p = startsAt ? parseLocalValue(startsAt) : null;
  if (!p) return null;
  const date = new Date(Date.UTC(p.year, p.month - 1, p.day));
  let day = WEEKDAYS_FMT.format(date);
  // en-IN prints "Sat, 14 March"; some engines print "Sat 14 March". Normalise the comma.
  if (!day.includes(",")) day = day.replace(/^(\S+)\s/, "$1, ");
  if (p.year !== now.getFullYear()) day += ` ${p.year}`;
  const { hour, period } = to12Hour(p.hour);
  return `${day} ${DOT} ${hour}:${String(p.minute).padStart(2, "0")} ${period}`;
}

/** Event start (ISO instant) to the picker's local wall-clock value, using the browser's local getters. */
export function eventStartToLocalValue(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return formatLocalValue(dateToParts(d, d.getHours(), d.getMinutes()));
}

export type PosterEvent = { name: string; startDate: string | null };

/** Read an `/api/events/:id` response defensively. */
export function readPosterEvent(raw: unknown): PosterEvent | null {
  const e = (raw as { event?: unknown } | null | undefined)?.event as
    | { name?: unknown; startDate?: unknown }
    | null
    | undefined;
  if (!e || typeof e.name !== "string" || e.name.trim() === "") return null;
  const startDate = typeof e.startDate === "string" ? e.startDate : null;
  return { name: e.name.trim(), startDate };
}

export function resolveEventName(form: { title: string }, event: PosterEvent | null): string {
  return event?.name ?? form.title;
}

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

function rupees(paise: number): string {
  const value = paise / 100;
  const text = paise % 100 === 0 ? inr.format(value) : value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${RUPEE}${text}`;
}

/** Fee text for the poster, or null when it is unknown (the row is then hidden). */
export function feeLabel(settings: FormSchema["settings"]): string | null {
  const payment = settings.payment;
  if (payment?.enabled) {
    if (payment.mode === "respondent") {
      const { minAmount, maxAmount } = payment;
      if (typeof minAmount === "number" && typeof maxAmount === "number") {
        return `${rupees(minAmount)} ${EN_DASH} ${rupees(maxAmount)}`;
      }
      if (typeof minAmount === "number") return `From ${rupees(minAmount)}`;
      return "Pay what you wish";
    }
    return typeof payment.amount === "number" ? rupees(payment.amount) : null;
  }
  const upi = settings.manualUpi;
  if (upi?.enabled) return typeof upi.amount === "number" ? rupees(upi.amount) : null;
  return "Free";
}

export function posterFilename(slug: string, size: string): string {
  return `${slug}-poster-${size === "link" ? "landscape" : size}.png`;
}
