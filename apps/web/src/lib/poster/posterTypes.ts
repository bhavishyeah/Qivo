// Poster ("share card") shared types and constants. The same literal lists live
// in apps/api/src/modules/forms/poster.ts; both sides have a drift test.

export const LAYOUT_IDS = ["plum", "forest", "cherry", "indigo", "wine", "accent"] as const;
export type PosterLayoutId = (typeof LAYOUT_IDS)[number];

export type PosterSize = "story" | "square" | "link";

export type PosterSizeSpec = {
  w: number;
  h: number;
  label: string;
  hint: string;
};

export const SIZES: Record<PosterSize, PosterSizeSpec> = {
  story: { w: 1080, h: 1920, label: "Story", hint: "WhatsApp status, Instagram" },
  square: { w: 1080, h: 1080, label: "Square", hint: "Feeds and chats" },
  link: { w: 1200, h: 630, label: "Link preview", hint: "Wide banner" },
};

export const SIZE_IDS = Object.keys(SIZES) as PosterSize[];

export const LAYOUT_LABELS: Record<PosterLayoutId, string> = {
  plum: "Plum",
  forest: "Forest",
  cherry: "Cherry",
  indigo: "Midnight",
  wine: "Wine",
  accent: "Your accent",
};

export const TAGLINE_MAX = 80;
export const VENUE_MAX = 120;

/** Details saved with the form in schema.settings.poster. Absent key = default. */
export type PosterSettings = {
  tagline?: string | undefined;
  /** "YYYY-MM-DDTHH:mm" local wall clock. */
  startsAt?: string | undefined;
  venue?: string | undefined;
  layout?: PosterLayoutId | undefined;
  size?: PosterSize | undefined;
};

export const DEFAULT_LAYOUT: PosterLayoutId = "plum";
export const DEFAULT_SIZE: PosterSize = "story";
