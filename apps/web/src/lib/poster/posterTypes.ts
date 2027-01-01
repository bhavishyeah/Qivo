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
  link: { w: 1200, h: 630, label: "Landscape", hint: "Wide banner for sharing" },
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
export const SUBHEADING_MAX = 100;
export const MARQUEE_MAX = 60;

export const SEATS_LABELS = ["limited", "left", "total", "hide"] as const;
export type PosterSeatsLabel = (typeof SEATS_LABELS)[number];

/** Font ids per element (mirrors POSTER_*_FONTS in the API). Each element has its own pool. */
export const TAGLINE_FONT_IDS = ["allura", "greatvibes", "dancing", "pacifico"] as const;
export const TITLE_FONT_IDS = [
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
export const SUBHEADING_FONT_IDS = ["inter", "fraunces", "playfair", "dmserif", "outfit", "nunito", "bitter"] as const;
// Detail rows carry the rupee sign (U+20B9). Outfit has no glyph for it, so it is not offered here.
export const DETAILS_FONT_IDS = ["inter", "fraunces", "playfair", "nunito", "bitter"] as const;
export type PosterFontElement = "tagline" | "title" | "subheading" | "details";
export type PosterFontId = (typeof TITLE_FONT_IDS)[number] | (typeof TAGLINE_FONT_IDS)[number];
export const FONT_POOLS: Record<PosterFontElement, readonly PosterFontId[]> = {
  tagline: TAGLINE_FONT_IDS,
  title: TITLE_FONT_IDS,
  subheading: SUBHEADING_FONT_IDS,
  details: DETAILS_FONT_IDS,
};
export const FONT_DEFAULTS: Record<PosterFontElement, PosterFontId> = {
  tagline: "allura",
  title: "inter",
  subheading: "inter",
  details: "inter",
};
export type PosterFonts = { [K in PosterFontElement]?: PosterFontId | undefined };

/** Details saved with the form in schema.settings.poster. Absent key = default. */
export type PosterSettings = {
  tagline?: string | undefined;
  /** "YYYY-MM-DDTHH:mm" local wall clock. */
  startsAt?: string | undefined;
  venue?: string | undefined;
  layout?: PosterLayoutId | undefined;
  size?: PosterSize | undefined;
  subheading?: string | undefined;
  /** Only `false` is stored; absent means the "Free" row is shown. */
  showFree?: false | undefined;
  /** Absent means "limited". The payload never carries "limited". */
  seatsLabel?: PosterSeatsLabel | undefined;
  /** Only `false` is stored; absent means the marquee band is drawn. */
  marqueeEnabled?: false | undefined;
  marqueeText?: string | undefined;
  /** Only `false` is stored; absent means the paper texture is drawn. */
  texture?: false | undefined;
  fonts?: PosterFonts | undefined;
};

export const DEFAULT_LAYOUT: PosterLayoutId = "plum";
export const DEFAULT_SIZE: PosterSize = "story";
