// Pure poster layout: (spec, measure) -> plan. No canvas here. Geometry and text
// fitting are computed from an injected `measure`, so tests can check bounds,
// overlap and contrast without a browser. paintPlan.ts turns the plan into ctx calls.
//
// Plan order (the painter relies on it): background decor, ornaments, over-ornament decor,
// marquee bands, ONE texture op, then every text/icon/pill/QR op, then marquee text and
// separators. Grain therefore never touches text, the QR plate or the marquee text.
import { contrastRatio, mix } from "../editorTheme";
import { checkDeadZone } from "./deadZone";
import { fitMarquee, marqueeItems, marqueeMetrics, marqueeParts } from "./marquee";
import { buildOrnaments } from "./ornaments";
import { mutedOn, PALETTES, resolveAccentPalette } from "./posterColors";
import {
  FONT_CATALOGUE,
  clampWeight,
  elementWeight,
  fontString,
  resolvePosterFonts,
  taglineFont,
} from "./posterFonts";
import type { TextureOp, TextureRegion, Tone } from "./posterTexture";
import { SIZES, type PosterFontElement, type PosterFontId, type PosterFonts, type PosterLayoutId, type PosterSize } from "./posterTypes";
import { fitText, scriptLineHeight, type FitResult, type Measure } from "./textLayout";

export type Rect = { x: number; y: number; w: number; h: number };

export type PosterSpec = {
  size: PosterSize;
  layout: PosterLayoutId;
  /** Form Appearance accent colour (hex) for the "accent" layout. */
  accent?: string | null | undefined;
  title: string;
  tagline?: string | undefined;
  subheading?: string | undefined;
  dateText?: string | null | undefined;
  venue?: string | undefined;
  /** Fee text, or null when unknown (row hidden). */
  fee?: string | null | undefined;
  /** "Limited seats", "Seats left: 12", "Total seats: 120", "Fully booked", or undefined (not shown). */
  seatsText?: string | undefined;
  /** Default true. */
  marqueeEnabled?: boolean | undefined;
  marqueeText?: string | undefined;
  /** Default true. */
  texture?: boolean | undefined;
  /** Index into TEXTURE_LEVELS (size fallback chain). Default 0. */
  textureLevel?: number | undefined;
  fonts?: PosterFonts | undefined;
  caption?: string | undefined;
  locale?: string | undefined;
};

export type MeasureFn = (font: string, text: string) => number;

export type Concession = "tagline1" | "sub1" | "venue1" | "pillInline" | "taglineHidden" | "subHidden";

export type TextOp = {
  kind: "text";
  block: string;
  lines: string[];
  /** x of the left edge (align left) or of the centre line (align center). */
  x: number;
  /** y of the top of the first line. */
  y: number;
  size: number;
  lineHeight: number;
  weight: number;
  fontId: PosterFontId;
  color: string;
  /** Solid colour the text sits on, used by the contrast tests. */
  bg: string;
  align: "left" | "center";
  /** Tight box around the drawn text (cut to `clip` when there is one). */
  box: Rect;
  /** The painter clips the text to this rect (marquee ticker). */
  clip?: Rect;
};

export type BandRule = { color: string; width: number; inset: number; alpha?: number };

export type PosterOp =
  | { kind: "rect"; rect: Rect; fill: string; alpha?: number; radius?: number; /** "rule" marks the short rule under the title. */ id?: string }
  | { kind: "circle"; cx: number; cy: number; r: number; fill: string; alpha: number }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number; alpha?: number; dash?: [number, number] }
  | { kind: "frame"; rect: Rect; color: string; width: number; radius: number; alpha?: number; /** Concave quarter-circle corner cuts of this radius. */ notch?: number }
  | { kind: "arc"; cx: number; cy: number; r: number; from: number; to: number; color: string; width: number; alpha: number }
  | { kind: "ornament"; shape: "star" | "diamond" | "dot"; cx: number; cy: number; r: number; color: string; alpha: number }
  | { kind: "band"; rect: Rect; fill: string | null; radius: number; rules: BandRule[] }
  | TextureOp
  | { kind: "icon"; name: "calendar" | "pin" | "ticket"; x: number; y: number; size: number; color: string; disc: string; discAlpha: number }
  | { kind: "pill"; rect: Rect; fill: string; alpha: number; stroke?: string }
  | { kind: "qr"; rect: Rect; plate: string; modules: string; radius: number; border?: { color: string; width: number } }
  | { kind: "mark"; x: number; y: number; size: number; color: string; bg: string; lead: string; brand: string; leadWidth: number; box: Rect }
  | TextOp;

export type PosterPlan = {
  width: number;
  height: number;
  bg: string;
  safe: Rect;
  ops: PosterOp[];
  concessions: Concession[];
  titleTruncated: boolean;
  /** QR colours the canvas component must render with. */
  qr: { plate: string; modules: string };
};

export const BRAND_LEAD = "Made with ";
export const BRAND_NAME = "Qivo";
export const SEATS_TEXT = "Limited seats";
export const DEFAULT_CAPTION = "Scan to register";
const DOT = "\u00B7";

type Tokens = {
  tag: [number, number];
  title: [number, number];
  titleLines: number;
  titleLh: number;
  sub: [number, number];
  meta: [number, number];
  icon: number;
  rowGap: number;
  pill: number;
  pillText: number;
  plate: number;
  caption: number;
  mark: number;
  band: number;
  gapTagTitle: number;
  gapTitleRule: number;
  gapRuleMeta: number;
};

const TOKENS: Record<PosterSize, Tokens> = {
  story: {
    tag: [104, 56], title: [132, 60], titleLines: 6, titleLh: 1.04, sub: [44, 34], meta: [46, 32], icon: 64, rowGap: 28,
    pill: 64, pillText: 30, plate: 520, caption: 44, mark: 28, band: 72,
    gapTagTitle: 32, gapTitleRule: 48, gapRuleMeta: 48,
  },
  square: {
    tag: [76, 44], title: [96, 44], titleLines: 5, titleLh: 1.06, sub: [34, 26], meta: [36, 26], icon: 48, rowGap: 18,
    pill: 48, pillText: 24, plate: 340, caption: 32, mark: 24, band: 56,
    gapTagTitle: 20, gapTitleRule: 32, gapRuleMeta: 32,
  },
  link: {
    tag: [60, 38], title: [76, 36], titleLines: 4, titleLh: 1.06, sub: [26, 20], meta: [28, 22], icon: 40, rowGap: 14,
    pill: 40, pillText: 20, plate: 336, caption: 26, mark: 20, band: 44,
    gapTagTitle: 14, gapTitleRule: 22, gapRuleMeta: 22,
  },
};

const META_LH = 1.25;
const TAG_LH = 1.1;
const SUB_LH = 1.15;
const RULE_H = 6;
const RULE_W = 120;
const STEPS = 8;
/** Space between the text zone and the marquee band. */
const BAND_GAP = 28;
/** Space between the marquee band and the QR plate (24 px is the minimum clear gap). */
const BAND_PLATE_GAP = 36;
/** Share of the zone that may stay empty before the layout rebalances. */
const LEFTOVER_LIMIT = 0.08;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

type Colors = {
  bg: string;
  fg: string;
  muted: string;
  /** Pill look: fill colour + alpha, optional stroke, text colour and the solid colour behind the text. */
  pillFill: string;
  pillAlpha: number;
  pillStroke?: string;
  pillText: string;
  pillTextBg: string;
};

type ZoneCfg = {
  rect: Rect;
  colors: Colors;
  align: "left" | "center";
  valign: "top" | "center";
  tagline: boolean;
  title: boolean;
  rule: boolean;
  meta: boolean;
  icons: boolean;
  /** The seats text is always appended to the fee row instead of a pill. */
  pillInline?: boolean;
  id: string;
};

type QrCfg = {
  plate: Rect;
  plateFill: string;
  modules: string;
  border?: { color: string; width: number };
  radius: number;
  mode: "side" | "stack" | "column";
  /** Region for the caption and mark text. */
  text: Rect;
  align: "left" | "center";
  colors: { fg: string; muted: string; bg: string };
  /** In stack mode, y where caption starts. In side/column mode derived from plate. */
  captionY: number;
};

type MarqueeStyle = {
  /** null = outline band (rules only). */
  fill: string | null;
  text: string;
  textBg: string;
  radius: number;
  rules: BandRule[];
  sep: "star" | "diamond" | "dot";
  /** Extra decor painted with the band (for example a dotted rule). */
  extra: PosterOp[];
};

type MarqueeSlot = { rect: Rect; style: MarqueeStyle };

export type PosterGeometry = {
  bg: string;
  safe: Rect;
  decor: PosterOp[];
  /** Decor painted after the ornaments (ticket notches). */
  over: PosterOp[];
  zones: ZoneCfg[];
  qr: QrCfg;
  slot: MarqueeSlot | null;
  /** Texture regions before the marquee band is added. */
  tex: TextureRegion[];
  /** Colours and shapes the ornaments need. */
  orn: {
    fg: string;
    bg: string;
    bar?: number;
    frame?: number;
    darkRect?: Rect;
    light?: string;
    ticket?: Rect;
  };
};

type Env = {
  W: number;
  H: number;
  t: Tokens;
  size: PosterSize;
  measure: MeasureFn;
  spec: PosterSpec;
  /** Resolved font ids per element. */
  F: Record<PosterFontElement, PosterFontId>;
  marquee: boolean;
};

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

function makeColors(bg: string, fg: string, pill: "outline" | "solid"): Colors {
  if (pill === "solid") {
    return { bg, fg, muted: mutedOn(fg, bg), pillFill: fg, pillAlpha: 1, pillText: bg, pillTextBg: fg };
  }
  return {
    bg,
    fg,
    muted: mutedOn(fg, bg),
    pillFill: fg,
    pillAlpha: 0.14,
    pillStroke: fg,
    pillText: fg,
    pillTextBg: mix(bg, fg, 0.14).toUpperCase(),
  };
}

const toneOf = (hex: string): Tone => (contrastRatio(hex, "#FFFFFF") > contrastRatio(hex, "#000000") ? "dark" : "light");

function fullRegion(env: Env, tone: Tone, holes: TextureRegion["holes"] = []): TextureRegion {
  return { rect: rect(0, 0, env.W, env.H), radius: 0, tone, holes };
}

/** Solid ribbon: `fill` behind `text`. */
function ribbon(fill: string, text: string, sep: MarqueeStyle["sep"], rules: BandRule[], radius = 0, extra: PosterOp[] = []): MarqueeStyle {
  return { fill, text, textBg: fill, radius, rules, sep, extra };
}

// ---------------------------------------------------------------------------
// Geometry per layout and size
// ---------------------------------------------------------------------------

function baseGeometry(env: Env, layout: PosterLayoutId): PosterGeometry {
  const { W, H, size } = env;
  const accent = layout === "accent" ? resolveAccentPalette(env.spec.accent) : null;
  let bg: string;
  let fg: string;
  let plate: string;
  let modules: string;
  let border: { color: string; width: number } | undefined;
  let pill: "outline" | "solid" = "outline";
  const decor: PosterOp[] = [];
  const M = size === "story" ? 96 : size === "square" ? 72 : 56;
  const bar = size === "story" ? 36 : size === "square" ? 28 : 20;
  let bandLeft = 0;
  let bandRight = W;
  let styleFor: (band: Rect) => MarqueeStyle;
  if (layout === "forest") {
    bg = PALETTES.forest.light;
    fg = PALETTES.forest.dark;
    plate = "#FFFFFF";
    modules = fg;
    border = { color: fg, width: 3 };
    pill = "solid";
    decor.push({ kind: "rect", rect: rect(0, 0, bar, H), fill: fg });
    decor.push({ kind: "circle", cx: W, cy: H, r: 0.5 * W, fill: fg, alpha: 0.06 });
    bandLeft = bar;
    styleFor = (band) =>
      ribbon(fg, bg, "diamond", [], 0, [
        { kind: "line", x1: band.x, y1: band.y - 12, x2: band.x + band.w, y2: band.y - 12, color: fg, width: 3, alpha: 0.6, dash: [2, 10] },
      ]);
  } else if (accent) {
    bg = accent.bg;
    fg = accent.fg;
    plate = "#FFFFFF";
    modules = "#0F172A";
    pill = "solid";
    decor.push({ kind: "circle", cx: 0.95 * W, cy: -0.04 * H, r: 0.62 * W, fill: fg, alpha: 0.08 });
    decor.push({ kind: "circle", cx: 0, cy: H, r: 0.4 * W, fill: fg, alpha: 0.06 });
    bandLeft = M;
    bandRight = W - M;
    styleFor = (band) => ribbon(fg, bg, "dot", [], band.h / 2);
  } else {
    bg = PALETTES.plum.dark;
    fg = PALETTES.plum.light;
    plate = fg;
    modules = bg;
    decor.push({ kind: "circle", cx: 0.95 * W, cy: -0.04 * H, r: 0.62 * W, fill: fg, alpha: 0.06 });
    decor.push({ kind: "circle", cx: 0, cy: H, r: 0.4 * W, fill: fg, alpha: 0.04 });
    styleFor = () => ribbon(fg, bg, "star", [{ color: bg, width: 1.5, inset: 8 }]);
  }
  const colors = makeColors(bg, fg, pill);
  const top = size === "story" ? 120 : M;
  const radius = size === "story" ? 28 : size === "square" ? 24 : 20;
  const geo = columnLayout(env, {
    bg, safe: rect(M, top, W - 2 * M, H - top - M), decor, colors, plate, modules, border, radius, M, top, bottom: H - M,
    bandLeft, bandRight, styleFor,
  });
  geo.tex = [fullRegion(env, toneOf(bg))];
  geo.orn = { fg, bg, bar };
  return geo;
}

type Common = {
  bg: string;
  safe: Rect;
  decor: PosterOp[];
  colors: Colors;
  plate: string;
  modules: string;
  border: { color: string; width: number } | undefined;
  radius: number;
  M: number;
  top: number;
  bottom: number;
  /** x range of the marquee band on story and square. On link it starts at bandLeft and stops before the QR column. */
  bandLeft: number;
  bandRight: number;
  styleFor: (band: Rect) => MarqueeStyle;
};

/** story/square: text zone on top, marquee, QR row at the bottom. link: text left (marquee at its bottom), QR column right. */
function columnLayout(env: Env, c: Common): PosterGeometry {
  const { W, t, size } = env;
  const left = c.M;
  const right = W - c.M;
  const textMuted = { fg: c.colors.fg, muted: c.colors.muted, bg: c.colors.bg };
  const bandH = env.marquee ? t.band : 0;
  let slot: MarqueeSlot | null = null;
  if (size === "link") {
    const colX = right - t.plate;
    const plate = rect(colX, c.top + 16, t.plate, t.plate);
    let zoneBottom = c.bottom;
    if (env.marquee) {
      const bandX = Math.max(c.bandLeft, c.M);
      const band = rect(bandX, c.bottom - bandH, colX - 48 - bandX, bandH);
      slot = { rect: band, style: c.styleFor(band) };
      zoneBottom = band.y - BAND_GAP;
    }
    const zone = rect(left, c.top, colX - 92 - left, zoneBottom - c.top);
    return {
      bg: c.bg, safe: c.safe, decor: c.decor, over: [],
      zones: [zoneCfg("main", zone, c.colors, "left", "top", true, true, true, true, true)],
      qr: {
        plate, plateFill: c.plate, modules: c.modules, ...(c.border ? { border: c.border } : {}), radius: c.radius,
        mode: "column", text: rect(colX, plate.y + plate.h + 24, t.plate, 0), align: "left", colors: textMuted, captionY: 0,
      },
      slot, tex: [], orn: { fg: c.colors.fg, bg: c.bg },
    };
  }
  const plate = rect(left, c.bottom - t.plate, t.plate, t.plate);
  const colX = plate.x + plate.w + 48;
  let zoneBottom = plate.y - 64;
  if (env.marquee) {
    const band = rect(c.bandLeft, plate.y - BAND_PLATE_GAP - bandH, c.bandRight - c.bandLeft, bandH);
    slot = { rect: band, style: c.styleFor(band) };
    zoneBottom = band.y - BAND_GAP;
  }
  const zone = rect(left, c.top, right - left, zoneBottom - c.top);
  return {
    bg: c.bg, safe: c.safe, decor: c.decor, over: [],
    zones: [zoneCfg("main", zone, c.colors, "left", size === "story" ? "center" : "top", true, true, true, true, true)],
    qr: {
      plate, plateFill: c.plate, modules: c.modules, ...(c.border ? { border: c.border } : {}), radius: c.radius,
      mode: "side", text: rect(colX, plate.y, right - colX, plate.h), align: "left", colors: textMuted, captionY: plate.y + 8,
    },
    slot, tex: [], orn: { fg: c.colors.fg, bg: c.bg },
  };
}

function zoneCfg(
  id: string, r: Rect, colors: Colors, align: "left" | "center", valign: "top" | "center",
  tagline: boolean, title: boolean, rule: boolean, meta: boolean, icons: boolean, pillInline = false,
): ZoneCfg {
  return { id, rect: r, colors, align, valign, tagline, title, rule, meta, icons, pillInline };
}

function cherryGeometry(env: Env): PosterGeometry {
  const { W, H, t, size } = env;
  const bg = PALETTES.cherry.light;
  const fg = PALETTES.cherry.dark;
  const colors = makeColors(bg, fg, "solid");
  const f = size === "story" ? 36 : size === "square" ? 28 : 24;
  const M = size === "story" ? 96 : size === "square" ? 84 : 72;
  const decor: PosterOp[] = [
    { kind: "frame", rect: rect(f, f, W - 2 * f, H - 2 * f), color: fg, width: 4, radius: 0 },
    { kind: "frame", rect: rect(f + 14, f + 14, W - 2 * (f + 14), H - 2 * (f + 14)), color: fg, width: 1.5, radius: 0, alpha: 0.5 },
  ];
  const safe = rect(M, M, W - 2 * M, H - 2 * M);
  const textColors = { fg, muted: colors.muted, bg };
  const bandH = env.marquee ? t.band : 0;
  const style: MarqueeStyle = { fill: null, text: fg, textBg: bg, radius: 0, rules: [{ color: fg, width: 2, inset: 1 }], sep: "dot", extra: [] };
  let slot: MarqueeSlot | null = null;
  const orn = { fg, bg, frame: f };
  if (size === "link") {
    const colX = W - M - t.plate;
    const plate = rect(colX, M + 16, t.plate, t.plate);
    let zoneBottom = H - M;
    if (env.marquee) {
      const band = rect(M, H - M - bandH, colX - 48 - M, bandH);
      slot = { rect: band, style };
      zoneBottom = band.y - BAND_GAP;
    }
    const zone = rect(M, M, colX - 92 - M, zoneBottom - M);
    return {
      bg, safe, decor, over: [],
      zones: [{ ...zoneCfg("main", zone, colors, "center", "top", true, true, true, true, false) }],
      qr: {
        plate, plateFill: "#FFFFFF", modules: fg, border: { color: fg, width: 3 }, radius: 20,
        mode: "column", text: rect(colX, plate.y + plate.h + 24, t.plate, 0), align: "center", colors: textColors, captionY: 0,
      },
      slot, tex: [fullRegion(env, "light")], orn,
    };
  }
  const plateSize = size === "story" ? 470 : 300;
  const capH = t.caption * 1.2;
  const markH = t.mark * 1.2;
  const stack = 24 + capH + 12 + markH;
  const bottom = H - M;
  const plate = rect((W - plateSize) / 2, bottom - stack - plateSize, plateSize, plateSize);
  const zoneTop = size === "story" ? 140 : 100;
  let zoneBottom = plate.y - 52;
  if (env.marquee) {
    const band = rect(M, plate.y - BAND_PLATE_GAP + 4 - bandH, W - 2 * M, bandH);
    slot = { rect: band, style };
    zoneBottom = band.y - BAND_GAP;
  }
  const zone = rect(M, zoneTop, W - 2 * M, zoneBottom - zoneTop);
  return {
    bg, safe, decor, over: [],
    zones: [zoneCfg("main", zone, colors, "center", size === "story" ? "center" : "top", true, true, true, true, false)],
    qr: {
      plate, plateFill: "#FFFFFF", modules: fg, border: { color: fg, width: 3 }, radius: size === "story" ? 28 : 24,
      mode: "stack", text: rect(M, plate.y + plate.h + 24, W - 2 * M, stack - 24), align: "center", colors: textColors,
      captionY: plate.y + plate.h + 24,
    },
    slot, tex: [fullRegion(env, "light")], orn,
  };
}

function indigoGeometry(env: Env): PosterGeometry {
  const { W, H, t, size } = env;
  const dark = PALETTES.indigo.dark;
  const light = PALETTES.indigo.light;
  const bandColors = makeColors(dark, light, "solid");
  const metaColors = makeColors(light, dark, "solid");
  const M = size === "story" ? 96 : size === "square" ? 72 : 56;
  const top = size === "story" ? 120 : M;
  const radius = size === "story" ? 28 : size === "square" ? 24 : 20;
  const safe = rect(M, top, W - 2 * M, H - top - M);
  const qrText = { fg: dark, muted: metaColors.muted, bg: light };
  const bandH = env.marquee ? t.band : 0;
  const style = ribbon(light, dark, "star", [{ color: dark, width: 2, inset: 6 }]);
  let slot: MarqueeSlot | null = null;
  if (size === "link") {
    const bandW = 760;
    const colX = W - M - t.plate;
    const plate = rect(colX, M + 16, t.plate, t.plate);
    let zoneBottom = H - M;
    if (env.marquee) {
      const band = rect(M, H - M - bandH, bandW - 2 * M, bandH);
      slot = { rect: band, style };
      zoneBottom = band.y - BAND_GAP;
    }
    const zone = rect(M, M, bandW - 2 * M, zoneBottom - M);
    const darkRect = rect(0, 0, bandW, H);
    return {
      bg: light, safe, over: [],
      decor: [{ kind: "rect", rect: darkRect, fill: dark }],
      zones: [zoneCfg("band", zone, bandColors, "left", "top", true, true, false, true, true)],
      qr: {
        plate, plateFill: "#FFFFFF", modules: dark, border: { color: dark, width: 3 }, radius,
        mode: "column", text: rect(colX, plate.y + plate.h + 24, t.plate, 0), align: "left", colors: qrText, captionY: 0,
      },
      slot,
      tex: [
        { rect: darkRect, radius: 0, tone: "dark", holes: [] },
        { rect: rect(0, 0, W, H), radius: 0, tone: "light", holes: [{ rect: darkRect, radius: 0 }] },
      ],
      orn: { fg: dark, bg: light, darkRect, light },
    };
  }
  // Without fee, seats, date or venue the light area below the dark panel has nothing to show: give the panel that room.
  const sp = env.spec;
  const noMeta = !sp.fee && !sp.seatsText?.trim() && !sp.dateText && !sp.venue?.trim();
  const bandH0 = noMeta ? (size === "story" ? 1140 : env.marquee ? 540 : 580) : size === "story" ? 840 : env.marquee ? 400 : 430;
  let bandBottom = bandH0 - 60;
  let metaTop = bandH0 + (size === "story" ? 80 : 36);
  if (env.marquee) {
    const band = rect(0, bandH0 - bandH / 2, W, bandH);
    slot = { rect: band, style };
    bandBottom = band.y - BAND_GAP;
    metaTop = band.y + band.h + BAND_GAP;
  }
  const bandZone = rect(M, top, W - 2 * M, bandBottom - top);
  const plate = rect(M, H - M - t.plate, t.plate, t.plate);
  const colX = plate.x + plate.w + 48;
  const metaBottom = plate.y - (env.marquee && size === "square" ? 40 : 64);
  const metaZone = rect(M, metaTop, W - 2 * M, metaBottom - metaTop);
  const darkRect = rect(0, 0, W, bandH0);
  return {
    bg: light, safe, over: [],
    decor: [{ kind: "rect", rect: darkRect, fill: dark }],
    zones: [
      zoneCfg("band", bandZone, bandColors, "left", "top", true, true, false, false, true),
      zoneCfg("meta", metaZone, metaColors, "left", "top", false, false, false, true, true),
    ],
    qr: {
      plate, plateFill: "#FFFFFF", modules: dark, border: { color: dark, width: 3 }, radius,
      mode: "side", text: rect(colX, plate.y, W - M - colX, plate.h), align: "left", colors: qrText, captionY: plate.y + 8,
    },
    slot,
    tex: [
      { rect: darkRect, radius: 0, tone: "dark", holes: [] },
      { rect: rect(0, 0, W, H), radius: 0, tone: "light", holes: [{ rect: darkRect, radius: 0 }] },
    ],
    orn: { fg: dark, bg: light, darkRect, light },
  };
}

function wineGeometry(env: Env): PosterGeometry {
  const { W, H, t, size } = env;
  const bg = PALETTES.wine.dark;
  const card = PALETTES.wine.light;
  const colors = makeColors(card, bg, "solid");
  const inset = size === "story" ? 52 : size === "square" ? 40 : 32;
  const pad = size === "story" ? 56 : 40;
  const ticket = rect(inset, inset, W - 2 * inset, H - 2 * inset);
  const r = size === "story" ? 28 : size === "square" ? 22 : 18;
  const cx0 = inset + pad;
  const cx1 = W - inset - pad;
  const cy0 = inset + pad;
  const cy1 = H - inset - pad;
  const safe = rect(cx0, cy0, cx1 - cx0, cy1 - cy0);
  const qrText = { fg: bg, muted: colors.muted, bg: card };
  const radius = size === "story" ? 28 : size === "square" ? 24 : 20;
  const decorBase: PosterOp[] = [{ kind: "rect", rect: ticket, fill: card, radius: 32 }];
  const bandH = env.marquee ? t.band : 0;
  const style = ribbon(bg, card, "star", [{ color: card, width: 1.5, inset: 6, alpha: 0.6 }]);
  const tex: TextureRegion[] = [
    { rect: rect(0, 0, W, H), radius: 0, tone: "dark", holes: [{ rect: ticket, radius: 32 }] },
    { rect: ticket, radius: 32, tone: "light", holes: [] },
  ];
  let slot: MarqueeSlot | null = null;
  if (size === "link") {
    const perfX = 740;
    const stub = rect(perfX, cy0, cx1 - perfX, cy1 - cy0);
    const plate = rect(stub.x + (stub.w - t.plate) / 2, cy0 + 16, t.plate, t.plate);
    let zoneBottom = cy1;
    if (env.marquee) {
      const band = rect(cx0, cy1 - bandH, perfX - 40 - cx0, bandH);
      slot = { rect: band, style };
      zoneBottom = band.y - BAND_GAP;
    }
    const zone = rect(cx0, cy0, perfX - 40 - cx0, zoneBottom - cy0);
    return {
      bg, safe,
      decor: [
        ...decorBase,
        { kind: "line", x1: perfX, y1: ticket.y + r + 8, x2: perfX, y2: ticket.y + ticket.h - r - 8, color: bg, width: 3, alpha: 0.35, dash: [14, 12] },
      ],
      over: [
        { kind: "circle", cx: perfX, cy: ticket.y, r, fill: bg, alpha: 1 },
        { kind: "circle", cx: perfX, cy: ticket.y + ticket.h, r, fill: bg, alpha: 1 },
      ],
      zones: [zoneCfg("main", zone, colors, "left", "top", true, true, true, true, true)],
      qr: {
        plate, plateFill: "#FFFFFF", modules: bg, border: { color: bg, width: 3 }, radius,
        mode: "column", text: rect(stub.x, plate.y + plate.h + 24, stub.w, 0), align: "center", colors: qrText, captionY: 0,
      },
      slot, tex, orn: { fg: bg, bg: card, ticket },
    };
  }
  const plate = rect(cx0, cy1 - t.plate, t.plate, t.plate);
  const perfY = plate.y - 28;
  const colX = plate.x + plate.w + 48;
  let zoneBottom = perfY - 28;
  if (env.marquee) {
    const band = rect(ticket.x, perfY - 36 - bandH, ticket.w, bandH);
    slot = { rect: band, style };
    zoneBottom = band.y - BAND_GAP;
  }
  const zone = rect(cx0, cy0, cx1 - cx0, zoneBottom - cy0);
  return {
    bg, safe,
    decor: [
      ...decorBase,
      { kind: "line", x1: ticket.x + r + 8, y1: perfY, x2: ticket.x + ticket.w - r - 8, y2: perfY, color: bg, width: 3, alpha: 0.35, dash: [14, 12] },
    ],
    over: [
      { kind: "circle", cx: ticket.x, cy: perfY, r, fill: bg, alpha: 1 },
      { kind: "circle", cx: ticket.x + ticket.w, cy: perfY, r, fill: bg, alpha: 1 },
    ],
    zones: [zoneCfg("main", zone, colors, "left", size === "story" ? "center" : "top", true, true, true, true, true)],
    qr: {
      plate, plateFill: "#FFFFFF", modules: bg, border: { color: bg, width: 3 }, radius,
      mode: "side", text: rect(colX, plate.y, cx1 - colX, plate.h), align: "left", colors: qrText, captionY: plate.y + 8,
    },
    slot, tex, orn: { fg: bg, bg: card, ticket },
  };
}

function buildGeometry(env: Env): PosterGeometry {
  switch (env.spec.layout) {
    case "cherry":
      return cherryGeometry(env);
    case "indigo":
      return indigoGeometry(env);
    case "wine":
      return wineGeometry(env);
    default:
      return baseGeometry(env, env.spec.layout);
  }
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function measureAtFor(env: Env, weight: number, fontId: PosterFontId) {
  return (size: number): Measure => (s: string) => env.measure(fontString(weight, size, fontId), s);
}

function makeText(
  env: Env, o: {
    block: string; lines: string[]; size: number; lineHeight: number; weight: number; fontId: PosterFontId;
    x: number; y: number; align: "left" | "center"; color: string; bg: string; clip?: Rect;
  },
): TextOp {
  const m = measureAtFor(env, o.weight, o.fontId)(o.size);
  const width = o.lines.reduce((max, l) => Math.max(max, m(l)), 0);
  const bx = o.align === "center" ? o.x - width / 2 : o.x;
  let box = rect(bx, o.y, width, o.lines.length * o.lineHeight);
  if (o.clip) {
    const x0 = Math.max(box.x, o.clip.x);
    const x1 = Math.min(box.x + box.w, o.clip.x + o.clip.w);
    box = rect(x0, box.y, Math.max(0, x1 - x0), box.h);
  }
  return {
    kind: "text", block: o.block, lines: o.lines, x: o.x, y: o.y, size: o.size, lineHeight: o.lineHeight,
    weight: o.weight, fontId: o.fontId, color: o.color, bg: o.bg, align: o.align, box,
    ...(o.clip ? { clip: o.clip } : {}),
  };
}

type Row = {
  block: string;
  icon: "calendar" | "pin" | "ticket";
  text: string;
  fit: FitResult;
  h: number;
  textW: number;
  iconSize: number;
};

type Gaps = { tagTitle: number; titleSub: number; titleRule: number; ruleMeta: number; row: number };

type Built = {
  used: number;
  tagFit: FitResult | null;
  subFit: FitResult | null;
  rows: Row[];
  pill: { h: number; text: FitResult; w: number } | null;
  gaps: Gaps;
  /** Sum of the gaps counted in `used`: the part that rebalancing may stretch. */
  gapSum: number;
  metaSize: number;
  concessions: Concession[];
};

type ConcState = { tagline1: boolean; sub1: boolean; venue1: boolean; pillInline: boolean; taglineHidden: boolean; subHidden: boolean };

/** Per-font size and line-height multipliers. */
function scales(fontId: PosterFontId): { size: number; line: number } {
  const f = FONT_CATALOGUE[fontId];
  return { size: f.sizeScale, line: f.lineScale };
}

function buildStack(env: Env, z: ZoneCfg, s: number, conc: ConcState): Built {
  const { t, spec, F } = env;
  const g = (v: number) => lerp(v * 0.6, v, s);
  const gaps: Gaps = { tagTitle: g(t.gapTagTitle), titleSub: g(t.gapTagTitle), titleRule: g(t.gapTitleRule), ruleMeta: g(t.gapRuleMeta), row: g(t.rowGap) };

  let tagFit: FitResult | null = null;
  const tagText = spec.tagline?.trim() ?? "";
  if (z.tagline && tagText !== "" && !conc.taglineHidden) {
    const tf = taglineFont(tagText, F.tagline);
    const sc = scales(tf.fontId);
    tagFit = fitText({
      text: tagText,
      measureAt: measureAtFor(env, tf.weight, tf.fontId),
      maxWidth: z.rect.w,
      maxHeight: Number.POSITIVE_INFINITY,
      maxLines: conc.tagline1 ? 1 : 2,
      maxSize: lerp(t.tag[1], t.tag[0], s) * sc.size,
      minSize: t.tag[1] * sc.size,
      lineHeight: scriptLineHeight(tagText, TAG_LH) * sc.line,
      locale: spec.locale ?? "en",
    });
  }

  let subFit: FitResult | null = null;
  const subText = spec.subheading?.trim() ?? "";
  if (z.title && subText !== "" && !conc.subHidden) {
    const sc = scales(F.subheading);
    subFit = fitText({
      text: subText,
      measureAt: measureAtFor(env, elementWeight("subheading", F.subheading), F.subheading),
      maxWidth: z.rect.w,
      maxHeight: Number.POSITIVE_INFINITY,
      maxLines: conc.sub1 ? 1 : 2,
      maxSize: lerp(t.sub[1], t.sub[0], s) * sc.size,
      minSize: t.sub[1] * sc.size,
      lineHeight: scriptLineHeight(subText, SUB_LH) * sc.line,
      locale: spec.locale ?? "en",
    });
  }

  const dsc = scales(F.details);
  const dWeight = elementWeight("details", F.details);
  const metaSize = lerp(t.meta[1], t.meta[0], s);
  const iconSize = z.icons ? lerp(t.icon * 0.8, t.icon, s) : 0;
  const iconGap = z.icons ? iconSize * 0.4 : 0;
  const rows: Row[] = [];
  const inline = z.pillInline || conc.pillInline;
  const seatsText = spec.seatsText?.trim() ?? "";
  const showPill = z.meta && seatsText !== "" && !inline;
  const addRow = (block: string, icon: Row["icon"], text: string, maxLines: number) => {
    const textW = z.rect.w - (z.icons ? iconSize + iconGap : 0);
    const fit = fitText({
      text,
      measureAt: measureAtFor(env, dWeight, F.details),
      maxWidth: textW,
      maxHeight: Number.POSITIVE_INFINITY,
      maxLines,
      maxSize: metaSize * dsc.size,
      minSize: t.meta[1] * dsc.size,
      lineHeight: scriptLineHeight(text, META_LH) * dsc.line,
      locale: spec.locale ?? "en",
    });
    rows.push({ block, icon, text, fit, h: Math.max(z.icons ? iconSize : 0, fit.height), textW, iconSize });
  };
  if (z.meta) {
    if (spec.dateText) addRow("date", "calendar", spec.dateText, 1);
    if (spec.venue?.trim()) addRow("venue", "pin", spec.venue.trim(), conc.venue1 ? 1 : 2);
    const seats = seatsText !== "" && inline;
    if (spec.fee) addRow("fee", "ticket", seats ? `${spec.fee} ${DOT} ${seatsText}` : spec.fee, 1);
    else if (seats) addRow("fee", "ticket", seatsText, 1);
  }
  let pill: Built["pill"] = null;
  if (showPill) {
    const ph = lerp(t.pill * 0.8, t.pill, s);
    const ps = lerp(t.pillText * 0.85, t.pillText, s);
    const pw = clampWeight(F.details, dWeight + 100);
    const pf = fitText({
      text: seatsText, measureAt: measureAtFor(env, pw, F.details), maxWidth: z.rect.w, maxHeight: Number.POSITIVE_INFINITY,
      maxLines: 1, maxSize: ps * dsc.size, minSize: t.pillText * 0.85 * dsc.size, lineHeight: 1.2,
    });
    const tw = measureAtFor(env, pw, F.details)(pf.size)(seatsText);
    pill = { h: ph, text: pf, w: tw + ph };
  }

  const metaItems = rows.length + (pill ? 1 : 0);
  const metaH =
    rows.reduce((sum, r) => sum + r.h, 0) + (pill ? pill.h : 0) + Math.max(0, metaItems - 1) * gaps.row;
  let used = 0;
  let gapSum = 0;
  if (tagFit) {
    used += tagFit.height + (z.title ? gaps.tagTitle : 0);
    if (z.title) gapSum += gaps.tagTitle;
  }
  if (subFit) {
    used += gaps.titleSub + subFit.height;
    gapSum += gaps.titleSub;
  }
  const hasMeta = metaItems > 0;
  if (z.title) {
    if (z.rule && hasMeta) {
      used += gaps.titleRule + RULE_H + gaps.ruleMeta;
      gapSum += gaps.titleRule + gaps.ruleMeta;
    } else if (hasMeta) {
      used += gaps.titleRule;
      gapSum += gaps.titleRule;
    }
  } else if (tagFit && hasMeta) {
    used += gaps.ruleMeta;
    gapSum += gaps.ruleMeta;
  }
  used += metaH;
  gapSum += Math.max(0, metaItems - 1) * gaps.row;
  const concessions: Concession[] = [];
  if (conc.tagline1) concessions.push("tagline1");
  if (conc.sub1) concessions.push("sub1");
  if (conc.venue1) concessions.push("venue1");
  if (conc.pillInline) concessions.push("pillInline");
  if (conc.taglineHidden) concessions.push("taglineHidden");
  if (conc.subHidden) concessions.push("subHidden");
  return { used, tagFit, subFit, rows, pill, gaps, gapSum, metaSize, concessions };
}

/** Order from the design: tagline 1 line, sub-heading 1 line, venue 1 line, seats inline, tagline hidden, sub-heading hidden. */
const CONCESSION_STEPS: ConcState[] = [
  { tagline1: false, sub1: false, venue1: false, pillInline: false, taglineHidden: false, subHidden: false },
  { tagline1: true, sub1: false, venue1: false, pillInline: false, taglineHidden: false, subHidden: false },
  { tagline1: true, sub1: true, venue1: false, pillInline: false, taglineHidden: false, subHidden: false },
  { tagline1: true, sub1: true, venue1: true, pillInline: false, taglineHidden: false, subHidden: false },
  { tagline1: true, sub1: true, venue1: true, pillInline: true, taglineHidden: false, subHidden: false },
  { tagline1: true, sub1: true, venue1: true, pillInline: true, taglineHidden: true, subHidden: false },
  { tagline1: true, sub1: true, venue1: true, pillInline: true, taglineHidden: true, subHidden: true },
];

/** Height the title keeps no matter what: its minimum size, at most 3 lines. */
function titleFloor(env: Env, z: ZoneCfg): number {
  if (!z.title) return 0;
  const { t, spec, F } = env;
  const sc = scales(F.title);
  const lh = scriptLineHeight(spec.title, t.titleLh) * sc.line;
  const probe = fitText({
    text: spec.title, measureAt: measureAtFor(env, elementWeight("title", F.title), F.title), maxWidth: z.rect.w,
    maxHeight: Number.POSITIVE_INFINITY, maxLines: 99, maxSize: t.title[1] * sc.size, minSize: t.title[1] * sc.size,
    lineHeight: lh, locale: env.spec.locale ?? "en",
  });
  return Math.min(3, probe.lines.length, t.titleLines) * t.title[1] * sc.size * lh;
}

/**
 * Rebalancing levels, tried in order until the dead-zone check passes. Each acts when more than 8%
 * of the zone would stay empty: 0 = title up to 1.25x, gaps up to 2x and the block centred,
 * 1 = title up to 1.7x and gaps up to 3x, 2 = title up to 2.4x and the gaps spread over the whole zone.
 */
type Balance = { titleBoost: number; gapMax: number; center: boolean; justify: boolean };
const BALANCES: Balance[] = [
  { titleBoost: 1.25, gapMax: 2, center: true, justify: false },
  { titleBoost: 1.7, gapMax: 3, center: true, justify: false },
  { titleBoost: 2.4, gapMax: 3, center: true, justify: true },
];
const JUSTIFY_MAX = 4;

/** The part of a zone's layout that no rebalancing level changes: the stack, the base title fit and whether a level acts. */
type ZonePrep = { built: Built; fitTitle: (boost: number) => FitResult | null; titleFit: FitResult | null; rebalance: boolean };

function prepareZone(env: Env, z: ZoneCfg): ZonePrep {
  const { t, spec, F } = env;
  const floor = titleFloor(env, z);
  let chosen: { built: Built; s: number } | null = null;
  let last: { built: Built; s: number } | null = null;
  outer: for (const conc of CONCESSION_STEPS) {
    for (let i = 0; i <= STEPS; i++) {
      const s = 1 - i / STEPS;
      const built = buildStack(env, z, s, conc);
      last = { built, s };
      if (built.used + floor <= z.rect.h) {
        chosen = { built, s };
        break outer;
      }
    }
  }
  const { built } = chosen ?? (last as { built: Built; s: number });
  const zr = z.rect;
  const tsc = scales(F.title);
  const tWeight = elementWeight("title", F.title);
  const fitTitle = (boost: number): FitResult | null => {
    if (!z.title || spec.title.trim() === "") return null;
    return fitText({
      text: spec.title.trim(),
      measureAt: measureAtFor(env, tWeight, F.title),
      maxWidth: zr.w,
      maxHeight: Math.max(0, zr.h - built.used),
      maxLines: t.titleLines,
      maxSize: t.title[0] * tsc.size * boost,
      minSize: t.title[1] * tsc.size,
      lineHeight: scriptLineHeight(spec.title, t.titleLh) * tsc.line,
      locale: spec.locale ?? "en",
    });
  };
  const titleFit = fitTitle(1);
  const leftover = zr.h - (built.used + (titleFit?.height ?? 0));
  return { built, fitTitle, titleFit, rebalance: leftover > LEFTOVER_LIMIT * zr.h };
}

function layoutZone(env: Env, z: ZoneCfg, ops: PosterOp[], bal: Balance, prep: ZonePrep): { concessions: Concession[]; truncated: boolean } {
  const { spec, F } = env;
  const { built, fitTitle } = prep;
  const tWeight = elementWeight("title", F.title);
  const { rect: zr, colors } = z;
  const ax = z.align === "center" ? zr.x + zr.w / 2 : zr.x;
  let titleFit = prep.titleFit;
  let stretch = 1;
  let center = z.valign === "center";
  if (prep.rebalance) {
    titleFit = fitTitle(bal.titleBoost);
    const left = zr.h - built.used - (titleFit?.height ?? 0);
    if (built.gapSum > 0 && left > 0) {
      stretch = bal.justify ? Math.min(JUSTIFY_MAX, 1 + left / built.gapSum) : Math.min(bal.gapMax, 1 + left / built.gapSum);
    }
    center = center || bal.center;
  }
  const gaps: Gaps = {
    tagTitle: built.gaps.tagTitle * stretch, titleSub: built.gaps.titleSub * stretch, titleRule: built.gaps.titleRule * stretch,
    ruleMeta: built.gaps.ruleMeta * stretch, row: built.gaps.row * stretch,
  };
  const total = built.used + (titleFit?.height ?? 0) + (stretch - 1) * built.gapSum;
  let y = center ? zr.y + Math.max(0, (zr.h - total) / 2) : zr.y;

  if (built.tagFit && built.tagFit.lines.length > 0) {
    const tf = taglineFont(spec.tagline ?? "", F.tagline);
    ops.push(makeText(env, {
      block: `${z.id}:tagline`, lines: built.tagFit.lines, size: built.tagFit.size, lineHeight: built.tagFit.lineHeightPx,
      weight: tf.weight, fontId: tf.fontId, x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
    }));
    y += built.tagFit.height + (z.title ? gaps.tagTitle : gaps.ruleMeta);
  }
  if (titleFit && titleFit.lines.length > 0) {
    ops.push(makeText(env, {
      block: `${z.id}:title`, lines: titleFit.lines, size: titleFit.size, lineHeight: titleFit.lineHeightPx,
      weight: tWeight, fontId: F.title, x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
    }));
    y += titleFit.height;
  }
  if (built.subFit && built.subFit.lines.length > 0) {
    y += gaps.titleSub;
    ops.push(makeText(env, {
      block: `${z.id}:subheading`, lines: built.subFit.lines, size: built.subFit.size, lineHeight: built.subFit.lineHeightPx,
      weight: elementWeight("subheading", F.subheading), fontId: F.subheading, x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
    }));
    y += built.subFit.height;
  }
  const hasMeta = built.rows.length > 0 || built.pill !== null;
  if (titleFit && hasMeta) {
    y += gaps.titleRule;
    if (z.rule) {
      const rx = z.align === "center" ? ax - RULE_W / 2 : ax;
      ops.push({ kind: "rect", rect: rect(rx, y, RULE_W, RULE_H), fill: colors.fg, id: "rule" });
      y += RULE_H + gaps.ruleMeta;
    }
  }
  const dWeight = elementWeight("details", F.details);
  built.rows.forEach((row) => {
    const textH = row.fit.height;
    if (z.icons) {
      ops.push({
        kind: "icon", name: row.icon, x: zr.x, y: y + (row.h - row.iconSize) / 2, size: row.iconSize,
        color: colors.fg, disc: colors.fg, discAlpha: 0.14,
      });
      ops.push(makeText(env, {
        block: `${z.id}:${row.block}`, lines: row.fit.lines, size: row.fit.size, lineHeight: row.fit.lineHeightPx,
        weight: dWeight, fontId: F.details, x: zr.x + row.iconSize * 1.4, y: y + (row.h - textH) / 2, align: "left",
        color: colors.fg, bg: colors.bg,
      }));
    } else {
      ops.push(makeText(env, {
        block: `${z.id}:${row.block}`, lines: row.fit.lines, size: row.fit.size, lineHeight: row.fit.lineHeightPx,
        weight: dWeight, fontId: F.details, x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
      }));
    }
    y += row.h + gaps.row;
  });
  if (built.pill) {
    const p = built.pill;
    const px = z.align === "center" ? ax - p.w / 2 : zr.x;
    ops.push({
      kind: "pill", rect: rect(px, y, p.w, p.h), fill: colors.pillFill, alpha: colors.pillAlpha,
      ...(colors.pillStroke ? { stroke: colors.pillStroke } : {}),
    });
    ops.push(makeText(env, {
      block: `${z.id}:pill`, lines: [spec.seatsText?.trim() ?? ""], size: p.text.size, lineHeight: p.text.lineHeightPx,
      weight: clampWeight(F.details, dWeight + 100), fontId: F.details,
      x: px + p.w / 2, y: y + (p.h - p.text.lineHeightPx) / 2, align: "center", color: colors.pillText, bg: colors.pillTextBg,
    }));
  }
  return { concessions: built.concessions, truncated: titleFit?.truncated ?? false };
}

/** Short hint under "Scan to register", centred in the space between the caption and the brand mark. No URL. */
export const CTA_TEXT = "Point your phone camera at the code";
function sideCta(env: Env, width: number, capBottom: number, markY: number): { fit: FitResult; y: number } | null {
  const { t } = env;
  const fit = fitText({
    text: CTA_TEXT, measureAt: measureAtFor(env, 500, "inter"), maxWidth: width, maxHeight: Number.POSITIVE_INFINITY,
    maxLines: 4, maxSize: t.caption * 0.74, minSize: t.caption * 0.5, lineHeight: 1.3,
  });
  const room = markY - capBottom;
  if (fit.truncated || fit.height + 40 > room) return null;
  return { fit, y: capBottom + (room - fit.height) / 2 };
}
function layoutQr(env: Env, q: QrCfg, ops: PosterOp[]): void {
  const { t, spec } = env;
  ops.push({
    kind: "qr", rect: q.plate, plate: q.plateFill, modules: q.modules, radius: q.radius,
    ...(q.border ? { border: q.border } : {}),
  });
  const centre = q.align === "center";
  const tx = centre ? q.text.x + q.text.w / 2 : q.text.x;
  const w = q.text.w;
  const caption = spec.caption ?? DEFAULT_CAPTION;
  const capFit = fitText({
    text: caption, measureAt: measureAtFor(env, 700, "inter"), maxWidth: w, maxHeight: Number.POSITIVE_INFINITY,
    maxLines: 2, maxSize: t.caption, minSize: t.caption * 0.7, lineHeight: 1.2,
  });
  const markSize = t.mark;
  let capY: number;
  let markY: number;
  if (q.mode === "side") {
    capY = q.captionY;
    markY = q.plate.y + q.plate.h - markSize * 1.2;
  } else if (q.mode === "stack") {
    capY = q.captionY;
    markY = q.text.y + q.text.h - markSize * 1.2;
  } else {
    capY = q.text.y;
    markY = capY + capFit.height + 24;
  }
  const colors = q.colors;
  const capBottom = capY + capFit.height;
  const cta = q.mode === "side" ? sideCta(env, w, capBottom, markY) : null;
  ops.push(makeText(env, {
    block: "qr:caption", lines: capFit.lines, size: capFit.size, lineHeight: capFit.lineHeightPx, weight: 700, fontId: "inter",
    x: tx, y: capY, align: q.align, color: colors.fg, bg: colors.bg,
  }));
  if (cta) {
    ops.push(makeText(env, {
      block: "qr:cta", lines: cta.fit.lines, size: cta.fit.size, lineHeight: cta.fit.lineHeightPx, weight: 500, fontId: "inter",
      x: tx, y: cta.y, align: q.align, color: colors.fg, bg: colors.bg,
    }));
  }
  // The mark is ALWAYS drawn. There is no input that can turn it off.
  const leadW = env.measure(fontString(600, markSize, "inter"), BRAND_LEAD);
  const brandW = env.measure(fontString(800, markSize, "inter"), BRAND_NAME);
  const totalW = leadW + brandW;
  const mx = centre ? tx - totalW / 2 : tx;
  ops.push({
    kind: "mark", x: mx, y: markY, size: markSize, color: colors.fg, bg: colors.bg, lead: BRAND_LEAD, brand: BRAND_NAME,
    leadWidth: leadW, box: rect(mx, markY, totalW, markSize * 1.2),
  });
}

/** Marquee text and separators, drawn after the texture. The text is cut by the band like a ticker. */
function layoutMarquee(env: Env, slot: MarqueeSlot): PosterOp[] {
  const { F, spec } = env;
  const band = slot.rect;
  const dsc = scales(F.details);
  const weight = elementWeight("details", F.details);
  const baseSize = Math.round(band.h * 0.5) * dsc.size;
  // Clear space inside the band: a pill needs its rounded ends, a flat band a little air.
  const pad = Math.max(band.h * 0.6, slot.style.radius);
  const custom = (spec.marqueeText ?? "").trim() !== "";
  const measureAt = (size: number): Measure => (s) => env.measure(fontString(weight, size, F.details), s);
  const fit = fitMarquee({
    parts: marqueeParts(spec.marqueeText, spec.title), custom, size: baseSize, bandWidth: band.w - 2 * pad, measureAt,
  });
  const metrics = marqueeMetrics(fit.parts, fit.size, measureAt(fit.size));
  const lh = fit.size * 1.2;
  const y = band.y + (band.h - lh) / 2;
  const ops: PosterOp[] = [];
  let n = 0;
  for (const item of marqueeItems(metrics, band.x, band.w, pad)) {
    if (item.kind === "text") {
      const op = makeText(env, {
        block: `marquee:${n++}`, lines: [fit.parts[item.part] ?? ""], size: fit.size, lineHeight: lh, weight, fontId: F.details,
        x: item.x, y, align: "left", color: slot.style.text, bg: slot.style.textBg, clip: band,
      });
      if (op.box.w > 0) ops.push(op);
    } else if (item.cx - item.w / 2 >= band.x && item.cx + item.w / 2 <= band.x + band.w) {
      ops.push({
        kind: "ornament", shape: slot.style.sep, cx: item.cx, cy: band.y + band.h / 2, r: fit.size * 0.38,
        color: slot.style.text, alpha: 1,
      });
    }
  }
  return ops;
}

function buildTexture(env: Env, geo: PosterGeometry): TextureOp | null {
  if (env.spec.texture === false) return null;
  const regions: TextureRegion[] = geo.tex.map((r) => ({ ...r, holes: [...r.holes] }));
  const band = geo.slot;
  if (band && band.style.fill) {
    const b = band.rect;
    const intersects = (a: Rect, c: Rect) => a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h;
    const contains = (outer: Rect, inner: Rect) =>
      inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
    for (const r of regions) {
      if (contains(r.rect, b) && !r.holes.some((h) => intersects(h.rect, b))) r.holes.push({ rect: b, radius: band.style.radius });
    }
    regions.push({ rect: b, radius: band.style.radius, tone: toneOf(band.style.fill), holes: [] });
  }
  const halftone = geo.decor
    .filter((o): o is Extract<PosterOp, { kind: "circle" }> => o.kind === "circle" && o.r > 0.25 * env.W)
    .map((o) => ({ cx: o.cx, cy: o.cy, r: o.r, tone: regions[0]?.tone ?? ("dark" as Tone) }));
  return {
    kind: "texture", seed: `${env.spec.layout}:${env.spec.size}`, level: env.spec.textureLevel ?? 0, regions, halftone,
  };
}

/** Level-independent work shared by the rebalancing levels of one layoutPoster call. */
type Memo = { zones: ZonePrep[] | null };
type BuiltPlan = { plan: PosterPlan; rebalanced: boolean };

function buildPlan(spec: PosterSpec, measure: MeasureFn, bal: Balance, memo: Memo | null): BuiltPlan {
  const { w: W, h: H } = SIZES[spec.size];
  const env: Env = {
    W, H, t: TOKENS[spec.size], size: spec.size, measure, spec,
    F: resolvePosterFonts(spec.fonts), marquee: spec.marqueeEnabled !== false,
  };
  const geo = buildGeometry(env);
  const body: PosterOp[] = [];
  const concessions: Concession[] = [];
  let titleTruncated = false;
  const preps = memo?.zones ?? geo.zones.map((zone) => prepareZone(env, zone));
  if (memo) memo.zones = preps;
  for (const [i, zone] of geo.zones.entries()) {
    const r = layoutZone(env, zone, body, bal, preps[i] as ZonePrep);
    for (const c of r.concessions) if (!concessions.includes(c)) concessions.push(c);
    titleTruncated = titleTruncated || r.truncated;
  }
  layoutQr(env, geo.qr, body);

  const avoid: Rect[] = [];
  for (const op of body) {
    if (op.kind === "text") avoid.push(op.box);
    if (op.kind === "mark") avoid.push(op.box);
    if (op.kind === "pill") avoid.push(op.rect);
    if (op.kind === "icon") avoid.push(rect(op.x, op.y, op.size, op.size));
    if (op.kind === "rect") avoid.push(op.rect);
    if (op.kind === "qr") avoid.push(op.rect);
  }
  if (geo.slot) avoid.push(geo.slot.rect);
  const ornaments = buildOrnaments({ layout: spec.layout, size: spec.size, W, H, ...geo.orn, avoid });

  const bandOps: PosterOp[] = [];
  if (geo.slot) {
    bandOps.push(...geo.slot.style.extra);
    bandOps.push({ kind: "band", rect: geo.slot.rect, fill: geo.slot.style.fill, radius: geo.slot.style.radius, rules: geo.slot.style.rules });
  }
  const texture = buildTexture(env, geo);
  const ops: PosterOp[] = [
    ...geo.decor, ...ornaments, ...geo.over, ...bandOps, ...(texture ? [texture] : []), ...body,
    ...(geo.slot ? layoutMarquee(env, geo.slot) : []),
  ];
  const plan: PosterPlan = {
    width: W, height: H, bg: geo.bg, safe: geo.safe, ops, concessions, titleTruncated,
    qr: { plate: geo.qr.plateFill, modules: geo.qr.modules },
  };
  return { plan, rebalanced: preps.some((p) => p.rebalance) };
}

/** Memoise a measure function for one layout call: the same font and text are measured many times. */
function cachedMeasure(measure: MeasureFn): MeasureFn {
  const cache = new Map<string, number>();
  return (font, text) => {
    const key = `${font}\u0000${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      w = measure(font, text);
      cache.set(key, w);
    }
    return w;
  };
}

/**
 * Lay the poster out. Every rebalancing level is considered and the plan with the smallest vertical gap
 * between drawn elements (see deadZone.ts) is returned. A later level with a bigger title wins unless its gap is more than 1% of the height worse.
 * Measurements and the level-independent part of each zone are shared between levels, and when no zone
 * has enough empty space for a level to act, every level would build the same plan, so only the first is built.
 */
export function layoutPoster(spec: PosterSpec, measure: MeasureFn): PosterPlan {
  const m = cachedMeasure(measure);
  const memo: Memo = { zones: null };
  const first = buildPlan(spec, m, BALANCES[0] as Balance, memo);
  if (!first.rebalanced) return first.plan;
  return pickBest(BALANCES.map((bal, i) => (i === 0 ? first.plan : buildPlan(spec, m, bal, memo).plan)), spec);
}

/** The same choice as layoutPoster with every level built from scratch, for tests of the fast path. */
export function layoutPosterExhaustive(spec: PosterSpec, measure: MeasureFn): PosterPlan {
  return pickBest(BALANCES.map((bal) => buildPlan(spec, measure, bal, null).plan), spec);
}

function pickBest(plans: PosterPlan[], spec: PosterSpec): PosterPlan {
  let best: { plan: PosterPlan; gap: number } | null = null;
  let minGap = Number.POSITIVE_INFINITY;
  for (const plan of plans) {
    const check = checkDeadZone(plan, spec.size);
    minGap = Math.min(minGap, check.gap);
    // A later level (bigger title) wins unless its gap is more than 1% of the height worse than the best seen.
    if (check.gap <= minGap + 0.01 * plan.height) best = { plan, gap: check.gap };
  }
  return (best as { plan: PosterPlan; gap: number }).plan;
}

export function textOps(plan: PosterPlan): TextOp[] {
  return plan.ops.filter((o): o is TextOp => o.kind === "text");
}

/** Everything the plan prints, for the canvas aria-label and tests. The repeated marquee text is left out. */
export function planText(plan: PosterPlan): string {
  const parts: string[] = [];
  for (const op of plan.ops) {
    if (op.kind === "text" && !op.block.startsWith("marquee:")) parts.push(op.lines.join(" "));
    else if (op.kind === "mark") parts.push(op.lead + op.brand);
  }
  return parts.join(". ");
}
