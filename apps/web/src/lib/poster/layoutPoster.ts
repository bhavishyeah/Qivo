// Pure poster layout: (spec, measure) -> plan. No canvas here. Geometry and text
// fitting are computed from an injected `measure`, so tests can check bounds,
// overlap and contrast without a browser. paintPlan.ts turns the plan into ctx calls.
import { mix } from "../editorTheme";
import { mutedOn, PALETTES, resolveAccentPalette } from "./posterColors";
import { fontString, taglineFont, type FontRole } from "./posterFonts";
import { SIZES, type PosterLayoutId, type PosterSize } from "./posterTypes";
import { fitText, scriptLineHeight, type FitResult, type Measure } from "./textLayout";

export type Rect = { x: number; y: number; w: number; h: number };

export type PosterSpec = {
  size: PosterSize;
  layout: PosterLayoutId;
  /** Form Appearance accent colour (hex) for the "accent" layout. */
  accent?: string | null | undefined;
  title: string;
  tagline?: string | undefined;
  dateText?: string | null | undefined;
  venue?: string | undefined;
  /** Fee text, or null when unknown (row hidden). */
  fee?: string | null | undefined;
  /** Plain "Limited seats" text. Never a number. */
  limitedSeats: boolean;
  /** Short link text under the QR code, for example "qivo.app/f/my-event". */
  host: string;
  caption?: string | undefined;
  locale?: string | undefined;
};

export type MeasureFn = (font: string, text: string) => number;

export type Concession = "tagline1" | "venue1" | "pillInline" | "taglineHidden";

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
  role: FontRole;
  color: string;
  /** Solid colour the text sits on, used by the contrast tests. */
  bg: string;
  align: "left" | "center";
  /** Tight box around the drawn text. */
  box: Rect;
};

export type PosterOp =
  | { kind: "rect"; rect: Rect; fill: string; alpha?: number; radius?: number }
  | { kind: "circle"; cx: number; cy: number; r: number; fill: string; alpha: number }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number; alpha?: number; dash?: [number, number] }
  | { kind: "frame"; rect: Rect; color: string; width: number; radius: number; alpha?: number }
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
  meta: [number, number];
  icon: number;
  rowGap: number;
  pill: number;
  pillText: number;
  plate: number;
  caption: number;
  host: [number, number];
  mark: number;
  gapTagTitle: number;
  gapTitleRule: number;
  gapRuleMeta: number;
};

const TOKENS: Record<PosterSize, Tokens> = {
  story: {
    tag: [104, 56], title: [132, 60], titleLines: 6, titleLh: 1.04, meta: [46, 32], icon: 64, rowGap: 28,
    pill: 64, pillText: 30, plate: 420, caption: 44, host: [30, 22], mark: 28,
    gapTagTitle: 32, gapTitleRule: 48, gapRuleMeta: 48,
  },
  square: {
    tag: [76, 44], title: [96, 44], titleLines: 5, titleLh: 1.06, meta: [36, 26], icon: 48, rowGap: 18,
    pill: 48, pillText: 24, plate: 260, caption: 32, host: [24, 18], mark: 24,
    gapTagTitle: 20, gapTitleRule: 32, gapRuleMeta: 32,
  },
  link: {
    tag: [60, 38], title: [76, 36], titleLines: 4, titleLh: 1.06, meta: [28, 22], icon: 40, rowGap: 14,
    pill: 40, pillText: 20, plate: 272, caption: 26, host: [20, 16], mark: 20,
    gapTagTitle: 14, gapTitleRule: 22, gapRuleMeta: 22,
  },
};

const META_LH = 1.25;
const TAG_LH = 1.1;
const RULE_H = 6;
const RULE_W = 120;
const STEPS = 8;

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
  /** "Limited seats" is always appended to the fee row instead of a pill. */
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
  /** Region for the caption/host/mark text. */
  text: Rect;
  align: "left" | "center";
  colors: { fg: string; muted: string; bg: string };
  /** In stack mode, y where caption starts. In side/column mode derived from plate. */
  captionY: number;
};

export type PosterGeometry = {
  bg: string;
  safe: Rect;
  decor: PosterOp[];
  zones: ZoneCfg[];
  qr: QrCfg;
  /** Drawn after the zones and the QR (none today). */
};

type Env = {
  W: number;
  H: number;
  t: Tokens;
  size: PosterSize;
  measure: MeasureFn;
  spec: PosterSpec;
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
  if (layout === "forest") {
    bg = PALETTES.forest.light;
    fg = PALETTES.forest.dark;
    plate = "#FFFFFF";
    modules = fg;
    border = { color: fg, width: 3 };
    pill = "solid";
    const bar = size === "story" ? 36 : size === "square" ? 28 : 20;
    decor.push({ kind: "rect", rect: rect(0, 0, bar, H), fill: fg });
    decor.push({ kind: "circle", cx: W, cy: H, r: 0.5 * W, fill: fg, alpha: 0.06 });
  } else if (accent) {
    bg = accent.bg;
    fg = accent.fg;
    plate = "#FFFFFF";
    modules = "#0F172A";
    pill = "solid";
    decor.push({ kind: "circle", cx: 0.95 * W, cy: -0.04 * H, r: 0.62 * W, fill: fg, alpha: 0.08 });
    decor.push({ kind: "circle", cx: 0, cy: H, r: 0.4 * W, fill: fg, alpha: 0.06 });
  } else {
    bg = PALETTES.plum.dark;
    fg = PALETTES.plum.light;
    plate = fg;
    modules = bg;
    decor.push({ kind: "circle", cx: 0.95 * W, cy: -0.04 * H, r: 0.62 * W, fill: fg, alpha: 0.06 });
    decor.push({ kind: "circle", cx: 0, cy: H, r: 0.4 * W, fill: fg, alpha: 0.04 });
  }
  const colors = makeColors(bg, fg, pill);
  const M = size === "story" ? 96 : size === "square" ? 72 : 56;
  const top = size === "story" ? 120 : M;
  const radius = size === "story" ? 28 : size === "square" ? 24 : 20;
  return columnLayout(env, { bg, safe: rect(M, top, W - 2 * M, H - top - M), decor, colors, plate, modules, border, radius, M, top, bottom: H - M });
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
  /** Left edge of content (differs from M only for ticket and frame layouts). */
  left?: number;
  right?: number;
};

/** story/square: text zone on top, QR row at the bottom. link: text left, QR column right. */
function columnLayout(env: Env, c: Common): PosterGeometry {
  const { W, t, size } = env;
  const left = c.left ?? c.M;
  const right = c.right ?? W - c.M;
  const textMuted = { fg: c.colors.fg, muted: c.colors.muted, bg: c.colors.bg };
  if (size === "link") {
    const colX = right - t.plate;
    const plate = rect(colX, c.top + 16, t.plate, t.plate);
    const zone = rect(left, c.top, colX - 92 - left, c.bottom - c.top);
    return {
      bg: c.bg,
      safe: c.safe,
      decor: c.decor,
      zones: [zoneCfg("main", zone, c.colors, "left", "top", true, true, true, true, true)],
      qr: {
        plate, plateFill: c.plate, modules: c.modules, ...(c.border ? { border: c.border } : {}), radius: c.radius,
        mode: "column", text: rect(colX, plate.y + plate.h + 24, t.plate, 0), align: "left", colors: textMuted, captionY: 0,
      },
    };
  }
  const plate = rect(left, c.bottom - t.plate, t.plate, t.plate);
  const colX = plate.x + plate.w + 48;
  const zoneBottom = plate.y - 64;
  const zone = rect(left, c.top, right - left, zoneBottom - c.top);
  return {
    bg: c.bg,
    safe: c.safe,
    decor: c.decor,
    zones: [zoneCfg("main", zone, c.colors, "left", size === "story" ? "center" : "top", true, true, true, true, true)],
    qr: {
      plate, plateFill: c.plate, modules: c.modules, ...(c.border ? { border: c.border } : {}), radius: c.radius,
      mode: "side", text: rect(colX, plate.y, right - colX, plate.h), align: "left", colors: textMuted, captionY: plate.y + 8,
    },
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
  if (size === "link") {
    const colX = W - M - t.plate;
    const plate = rect(colX, M + 16, t.plate, t.plate);
    const zone = rect(M, M, colX - 92 - M, H - 2 * M);
    return {
      bg, safe, decor,
      zones: [{ ...zoneCfg("main", zone, colors, "center", "top", true, true, true, true, false) }],
      qr: {
        plate, plateFill: "#FFFFFF", modules: fg, border: { color: fg, width: 3 }, radius: 20,
        mode: "column", text: rect(colX, plate.y + plate.h + 24, t.plate, 0), align: "center", colors: textColors, captionY: 0,
      },
    };
  }
  const plateSize = size === "story" ? 380 : 240;
  const capH = t.caption * 1.2;
  const hostH = t.host[0] * 1.2;
  const markH = t.mark * 1.2;
  const stack = 20 + capH + 8 + hostH + 12 + markH;
  const bottom = H - M;
  const plate = rect((W - plateSize) / 2, bottom - stack - plateSize, plateSize, plateSize);
  const zone = rect(M, size === "story" ? 140 : 100, W - 2 * M, plate.y - 52 - (size === "story" ? 140 : 100));
  return {
    bg, safe, decor,
    zones: [zoneCfg("main", zone, colors, "center", size === "story" ? "center" : "top", true, true, true, true, false)],
    qr: {
      plate, plateFill: "#FFFFFF", modules: fg, border: { color: fg, width: 3 }, radius: size === "story" ? 28 : 24,
      mode: "stack", text: rect(M, plate.y + plate.h + 20, W - 2 * M, stack - 20), align: "center", colors: textColors,
      captionY: plate.y + plate.h + 20,
    },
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
  if (size === "link") {
    const bandW = 760;
    const colX = W - M - t.plate;
    const plate = rect(colX, M + 16, t.plate, t.plate);
    const zone = rect(M, M, bandW - 2 * M, H - 2 * M);
    return {
      bg: light, safe,
      decor: [{ kind: "rect", rect: rect(0, 0, bandW, H), fill: dark }],
      zones: [zoneCfg("band", zone, bandColors, "left", "top", true, true, false, true, true)],
      qr: {
        plate, plateFill: "#FFFFFF", modules: dark, border: { color: dark, width: 3 }, radius,
        mode: "column", text: rect(colX, plate.y + plate.h + 24, t.plate, 0), align: "left", colors: qrText, captionY: 0,
      },
    };
  }
  const bandH = size === "story" ? 840 : 430;
  const bandZone = rect(M, top, W - 2 * M, bandH - top - (size === "story" ? 60 : 60));
  const plate = rect(M, H - M - t.plate, t.plate, t.plate);
  const colX = plate.x + plate.w + 48;
  const metaTop = bandH + (size === "story" ? 80 : 36);
  const metaZone = rect(M, metaTop, W - 2 * M, plate.y - 64 - metaTop);
  return {
    bg: light, safe,
    decor: [{ kind: "rect", rect: rect(0, 0, W, bandH), fill: dark }],
    zones: [
      zoneCfg("band", bandZone, bandColors, "left", "top", true, true, false, false, true),
      zoneCfg("meta", metaZone, metaColors, "left", "top", false, false, false, true, true, size === "square"),
    ],
    qr: {
      plate, plateFill: "#FFFFFF", modules: dark, border: { color: dark, width: 3 }, radius,
      mode: "side", text: rect(colX, plate.y, W - M - colX, plate.h), align: "left", colors: qrText, captionY: plate.y + 8,
    },
  };
}

function wineGeometry(env: Env): PosterGeometry {
  const { W, H, t, size } = env;
  const bg = PALETTES.wine.dark;
  const card = PALETTES.wine.light;
  const colors = makeColors(card, bg, "solid");
  const inset = size === "story" ? 48 : size === "square" ? 40 : 32;
  const pad = size === "story" ? 56 : size === "square" ? 40 : 40;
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
  if (size === "link") {
    const perfX = 800;
    const stub = rect(perfX, cy0, cx1 - perfX + 0, cy1 - cy0);
    const plate = rect(stub.x + (stub.w - t.plate) / 2, cy0 + 16, t.plate, t.plate);
    const zone = rect(cx0, cy0, perfX - 40 - cx0, cy1 - cy0);
    return {
      bg, safe,
      decor: [
        ...decorBase,
        { kind: "line", x1: perfX, y1: ticket.y + r + 8, x2: perfX, y2: ticket.y + ticket.h - r - 8, color: bg, width: 3, alpha: 0.35, dash: [14, 12] },
        { kind: "circle", cx: perfX, cy: ticket.y, r, fill: bg, alpha: 1 },
        { kind: "circle", cx: perfX, cy: ticket.y + ticket.h, r, fill: bg, alpha: 1 },
      ],
      zones: [zoneCfg("main", zone, colors, "left", "top", true, true, true, true, true)],
      qr: {
        plate, plateFill: "#FFFFFF", modules: bg, border: { color: bg, width: 3 }, radius,
        mode: "column", text: rect(stub.x, plate.y + plate.h + 24, stub.w, 0), align: "center", colors: qrText, captionY: 0,
      },
    };
  }
  const plate = rect(cx0, cy1 - t.plate, t.plate, t.plate);
  const perfY = plate.y - 24;
  const colX = plate.x + plate.w + 48;
  const zone = rect(cx0, cy0, cx1 - cx0, perfY - 28 - cy0);
  return {
    bg, safe,
    decor: [
      ...decorBase,
      { kind: "line", x1: ticket.x + r + 8, y1: perfY, x2: ticket.x + ticket.w - r - 8, y2: perfY, color: bg, width: 3, alpha: 0.35, dash: [14, 12] },
      { kind: "circle", cx: ticket.x, cy: perfY, r, fill: bg, alpha: 1 },
      { kind: "circle", cx: ticket.x + ticket.w, cy: perfY, r, fill: bg, alpha: 1 },
    ],
    zones: [zoneCfg("main", zone, colors, "left", size === "story" ? "center" : "top", true, true, true, true, true)],
    qr: {
      plate, plateFill: "#FFFFFF", modules: bg, border: { color: bg, width: 3 }, radius,
      mode: "side", text: rect(colX, plate.y, cx1 - colX, plate.h), align: "left", colors: qrText, captionY: plate.y + 8,
    },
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

function measureAtFor(env: Env, weight: number, role: FontRole) {
  return (size: number): Measure => (s: string) => env.measure(fontString(weight, size, role), s);
}

function makeText(
  env: Env, o: {
    block: string; lines: string[]; size: number; lineHeight: number; weight: number; role: FontRole;
    x: number; y: number; align: "left" | "center"; color: string; bg: string;
  },
): TextOp {
  const m = measureAtFor(env, o.weight, o.role)(o.size);
  const width = o.lines.reduce((max, l) => Math.max(max, m(l)), 0);
  const bx = o.align === "center" ? o.x - width / 2 : o.x;
  return {
    kind: "text", block: o.block, lines: o.lines, x: o.x, y: o.y, size: o.size, lineHeight: o.lineHeight,
    weight: o.weight, role: o.role, color: o.color, bg: o.bg, align: o.align,
    box: rect(bx, o.y, width, o.lines.length * o.lineHeight),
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

type Built = {
  used: number;
  tagFit: FitResult | null;
  rows: Row[];
  pill: { h: number; text: FitResult; w: number } | null;
  gaps: { tagTitle: number; titleRule: number; ruleMeta: number; row: number };
  metaSize: number;
  concessions: Concession[];
};

type ConcState = { tagline1: boolean; venue1: boolean; pillInline: boolean; taglineHidden: boolean };

function buildStack(env: Env, z: ZoneCfg, s: number, conc: ConcState): Built {
  const { t, spec } = env;
  const g = (v: number) => lerp(v * 0.6, v, s);
  const gaps = { tagTitle: g(t.gapTagTitle), titleRule: g(t.gapTitleRule), ruleMeta: g(t.gapRuleMeta), row: g(t.rowGap) };

  let tagFit: FitResult | null = null;
  const tagText = spec.tagline?.trim() ?? "";
  if (z.tagline && tagText !== "" && !conc.taglineHidden) {
    const tf = taglineFont(tagText);
    tagFit = fitText({
      text: tagText,
      measureAt: measureAtFor(env, tf.weight, tf.role),
      maxWidth: z.rect.w,
      maxHeight: Number.POSITIVE_INFINITY,
      maxLines: conc.tagline1 ? 1 : 2,
      maxSize: lerp(t.tag[1], t.tag[0], s),
      minSize: t.tag[1],
      lineHeight: scriptLineHeight(tagText, TAG_LH),
      locale: spec.locale ?? "en",
    });
  }

  const metaSize = lerp(t.meta[1], t.meta[0], s);
  const iconSize = z.icons ? lerp(t.icon * 0.8, t.icon, s) : 0;
  const iconGap = z.icons ? iconSize * 0.4 : 0;
  const rows: Row[] = [];
  const inline = z.pillInline || conc.pillInline;
  const showPill = z.meta && spec.limitedSeats && !inline;
  const addRow = (block: string, icon: Row["icon"], text: string, maxLines: number) => {
    const textW = z.rect.w - (z.icons ? iconSize + iconGap : 0);
    const fit = fitText({
      text,
      measureAt: measureAtFor(env, 600, "sans"),
      maxWidth: textW,
      maxHeight: Number.POSITIVE_INFINITY,
      maxLines,
      maxSize: metaSize,
      minSize: t.meta[1],
      lineHeight: scriptLineHeight(text, META_LH),
      locale: spec.locale ?? "en",
    });
    rows.push({ block, icon, text, fit, h: Math.max(z.icons ? iconSize : 0, fit.height), textW, iconSize });
  };
  if (z.meta) {
    if (spec.dateText) addRow("date", "calendar", spec.dateText, 1);
    if (spec.venue?.trim()) addRow("venue", "pin", spec.venue.trim(), conc.venue1 ? 1 : 2);
    const seats = spec.limitedSeats && inline;
    if (spec.fee) addRow("fee", "ticket", seats ? `${spec.fee} ${DOT} ${SEATS_TEXT}` : spec.fee, 1);
    else if (seats) addRow("fee", "ticket", SEATS_TEXT, 1);
  }
  let pill: Built["pill"] = null;
  if (showPill) {
    const ph = lerp(t.pill * 0.8, t.pill, s);
    const ps = lerp(t.pillText * 0.85, t.pillText, s);
    const pf = fitText({
      text: SEATS_TEXT, measureAt: measureAtFor(env, 700, "sans"), maxWidth: z.rect.w, maxHeight: Number.POSITIVE_INFINITY,
      maxLines: 1, maxSize: ps, minSize: t.pillText * 0.85, lineHeight: 1.2,
    });
    const tw = measureAtFor(env, 700, "sans")(pf.size)(SEATS_TEXT);
    pill = { h: ph, text: pf, w: tw + ph };
  }

  const metaItems = rows.length + (pill ? 1 : 0);
  const metaH =
    rows.reduce((sum, r) => sum + r.h, 0) + (pill ? pill.h : 0) + Math.max(0, metaItems - 1) * gaps.row;
  let used = 0;
  if (tagFit) used += tagFit.height + (z.title ? gaps.tagTitle : 0);
  const hasMeta = metaItems > 0;
  if (z.title) used += z.rule && hasMeta ? gaps.titleRule + RULE_H + gaps.ruleMeta : hasMeta ? gaps.titleRule : 0;
  else if (tagFit && hasMeta) used += gaps.ruleMeta;
  used += metaH;
  const concessions: Concession[] = [];
  if (conc.tagline1) concessions.push("tagline1");
  if (conc.venue1) concessions.push("venue1");
  if (conc.pillInline) concessions.push("pillInline");
  if (conc.taglineHidden) concessions.push("taglineHidden");
  return { used, tagFit, rows, pill, gaps, metaSize, concessions };
}

const CONCESSION_STEPS: ConcState[] = [
  { tagline1: false, venue1: false, pillInline: false, taglineHidden: false },
  { tagline1: true, venue1: false, pillInline: false, taglineHidden: false },
  { tagline1: true, venue1: true, pillInline: false, taglineHidden: false },
  { tagline1: true, venue1: true, pillInline: true, taglineHidden: false },
  { tagline1: true, venue1: true, pillInline: true, taglineHidden: true },
];

/** Height the title keeps no matter what: its minimum size, at most 3 lines. */
function titleFloor(env: Env, z: ZoneCfg): number {
  if (!z.title) return 0;
  const { t, spec } = env;
  const lh = scriptLineHeight(spec.title, t.titleLh);
  const probe = fitText({
    text: spec.title, measureAt: measureAtFor(env, 800, "sans"), maxWidth: z.rect.w, maxHeight: Number.POSITIVE_INFINITY,
    maxLines: 99, maxSize: t.title[1], minSize: t.title[1], lineHeight: lh, locale: env.spec.locale ?? "en",
  });
  return Math.min(3, probe.lines.length, t.titleLines) * t.title[1] * lh;
}

function layoutZone(env: Env, z: ZoneCfg, ops: PosterOp[]): { concessions: Concession[]; truncated: boolean } {
  const { t, spec } = env;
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
  const { rect: zr, colors } = z;
  const ax = z.align === "center" ? zr.x + zr.w / 2 : zr.x;

  let titleFit: FitResult | null = null;
  if (z.title && spec.title.trim() !== "") {
    titleFit = fitText({
      text: spec.title.trim(),
      measureAt: measureAtFor(env, 800, "sans"),
      maxWidth: zr.w,
      maxHeight: Math.max(0, zr.h - built.used),
      maxLines: t.titleLines,
      maxSize: t.title[0],
      minSize: t.title[1],
      lineHeight: scriptLineHeight(spec.title, t.titleLh),
      locale: spec.locale ?? "en",
    });
  }
  const total = built.used + (titleFit?.height ?? 0);
  let y = z.valign === "center" ? zr.y + Math.max(0, (zr.h - total) / 2) : zr.y;

  if (built.tagFit && built.tagFit.lines.length > 0) {
    const tf = taglineFont(spec.tagline ?? "");
    ops.push(makeText(env, {
      block: `${z.id}:tagline`, lines: built.tagFit.lines, size: built.tagFit.size, lineHeight: built.tagFit.lineHeightPx,
      weight: tf.weight, role: tf.role, x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
    }));
    y += built.tagFit.height + (z.title ? built.gaps.tagTitle : built.gaps.ruleMeta);
  }
  if (titleFit && titleFit.lines.length > 0) {
    ops.push(makeText(env, {
      block: `${z.id}:title`, lines: titleFit.lines, size: titleFit.size, lineHeight: titleFit.lineHeightPx,
      weight: 800, role: "sans", x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
    }));
    y += titleFit.height;
  }
  const hasMeta = built.rows.length > 0 || built.pill !== null;
  if (titleFit && hasMeta) {
    y += built.gaps.titleRule;
    if (z.rule) {
      const rx = z.align === "center" ? ax - RULE_W / 2 : ax;
      ops.push({ kind: "rect", rect: rect(rx, y, RULE_W, RULE_H), fill: colors.fg });
      y += RULE_H + built.gaps.ruleMeta;
    }
  }
  built.rows.forEach((row, index) => {
    if (index > 0) {
      if (!z.icons && built.gaps.row >= 12) {
        const ly = y - built.gaps.row / 2;
        ops.push({ kind: "line", x1: ax - 14, y1: ly, x2: ax + 14, y2: ly, color: colors.fg, width: 2, alpha: 0.5 });
      }
    }
    const textH = row.fit.height;
    if (z.icons) {
      ops.push({
        kind: "icon", name: row.icon, x: zr.x, y: y + (row.h - row.iconSize) / 2, size: row.iconSize,
        color: colors.fg, disc: colors.fg, discAlpha: 0.14,
      });
      ops.push(makeText(env, {
        block: `${z.id}:${row.block}`, lines: row.fit.lines, size: row.fit.size, lineHeight: row.fit.lineHeightPx,
        weight: 600, role: "sans", x: zr.x + row.iconSize * 1.4, y: y + (row.h - textH) / 2, align: "left",
        color: colors.fg, bg: colors.bg,
      }));
    } else {
      ops.push(makeText(env, {
        block: `${z.id}:${row.block}`, lines: row.fit.lines, size: row.fit.size, lineHeight: row.fit.lineHeightPx,
        weight: 600, role: "sans", x: ax, y, align: z.align, color: colors.fg, bg: colors.bg,
      }));
    }
    y += row.h + built.gaps.row;
  });
  if (built.pill) {
    const p = built.pill;
    const px = z.align === "center" ? ax - p.w / 2 : zr.x;
    ops.push({
      kind: "pill", rect: rect(px, y, p.w, p.h), fill: colors.pillFill, alpha: colors.pillAlpha,
      ...(colors.pillStroke ? { stroke: colors.pillStroke } : {}),
    });
    ops.push(makeText(env, {
      block: `${z.id}:pill`, lines: [SEATS_TEXT], size: p.text.size, lineHeight: p.text.lineHeightPx, weight: 700, role: "sans",
      x: px + p.w / 2, y: y + (p.h - p.text.lineHeightPx) / 2, align: "center", color: colors.pillText, bg: colors.pillTextBg,
    }));
  }
  return { concessions: built.concessions, truncated: titleFit?.truncated ?? false };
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
    text: caption, measureAt: measureAtFor(env, 700, "sans"), maxWidth: w, maxHeight: Number.POSITIVE_INFINITY,
    maxLines: 2, maxSize: t.caption, minSize: t.caption * 0.7, lineHeight: 1.2,
  });
  const hostFit = fitText({
    text: spec.host, measureAt: measureAtFor(env, 500, "sans"), maxWidth: w, maxHeight: Number.POSITIVE_INFINITY,
    maxLines: 1, maxSize: t.host[0], minSize: t.host[1], lineHeight: 1.2,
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
    markY = 0; // set below
  }
  const colors = q.colors;
  const capOp = makeText(env, {
    block: "qr:caption", lines: capFit.lines, size: capFit.size, lineHeight: capFit.lineHeightPx, weight: 700, role: "sans",
    x: tx, y: capY, align: q.align, color: colors.fg, bg: colors.bg,
  });
  ops.push(capOp);
  const hostY = capY + capFit.height + 8;
  ops.push(makeText(env, {
    block: "qr:host", lines: hostFit.lines, size: hostFit.size, lineHeight: hostFit.lineHeightPx, weight: 500, role: "sans",
    x: tx, y: hostY, align: q.align, color: colors.muted, bg: colors.bg,
  }));
  if (q.mode === "column") markY = hostY + hostFit.height + 30;
  // The mark is ALWAYS drawn. There is no input that can turn it off.
  const leadW = env.measure(fontString(600, markSize, "sans"), BRAND_LEAD);
  const brandW = env.measure(fontString(800, markSize, "sans"), BRAND_NAME);
  const totalW = leadW + brandW;
  const mx = centre ? tx - totalW / 2 : tx;
  ops.push({
    kind: "mark", x: mx, y: markY, size: markSize, color: colors.fg, bg: colors.bg, lead: BRAND_LEAD, brand: BRAND_NAME,
    leadWidth: leadW, box: rect(mx, markY, totalW, markSize * 1.2),
  });
}

export function layoutPoster(spec: PosterSpec, measure: MeasureFn): PosterPlan {
  const { w: W, h: H } = SIZES[spec.size];
  const env: Env = { W, H, t: TOKENS[spec.size], size: spec.size, measure, spec };
  const geo = buildGeometry(env);
  const ops: PosterOp[] = [...geo.decor];
  const concessions: Concession[] = [];
  let titleTruncated = false;
  for (const zone of geo.zones) {
    const r = layoutZone(env, zone, ops);
    for (const c of r.concessions) if (!concessions.includes(c)) concessions.push(c);
    titleTruncated = titleTruncated || r.truncated;
  }
  layoutQr(env, geo.qr, ops);
  return {
    width: W, height: H, bg: geo.bg, safe: geo.safe, ops, concessions, titleTruncated,
    qr: { plate: geo.qr.plateFill, modules: geo.qr.modules },
  };
}

export function textOps(plan: PosterPlan): TextOp[] {
  return plan.ops.filter((o): o is TextOp => o.kind === "text");
}

/** Everything the plan prints, for the canvas aria-label and tests. */
export function planText(plan: PosterPlan): string {
  const parts: string[] = [];
  for (const op of plan.ops) {
    if (op.kind === "text") parts.push(op.lines.join(" "));
    else if (op.kind === "mark") parts.push(op.lead + op.brand);
  }
  return parts.join(". ");
}
