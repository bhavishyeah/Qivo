// Paper texture for the poster: seeded grain tile, fibres and a halftone dot grid.
// Everything is a pure function of (seed string, tone, level). No Math.random and no Date,
// so a poster exports the same pixels every time. paintTexture runs after all decor and
// before every text, icon and QR op, so grain can never touch the QR plate.
import type { Rect } from "./layoutPoster";

export type Tone = "light" | "dark";

export type TextureRegion = {
  rect: Rect;
  radius: number;
  /** "dark" regions get white grain, "light" regions black grain. */
  tone: Tone;
  /** Areas cut out of the region (evenodd), for example a ribbon that has its own grain. */
  holes: { rect: Rect; radius: number }[];
};

export type TextureOp = {
  kind: "texture";
  seed: string;
  /** Index into TEXTURE_LEVELS: 0 is the full look, higher indexes are the size fallbacks. */
  level: number;
  regions: TextureRegion[];
  /** Large decor circles that also get a halftone dot grid. */
  halftone: { cx: number; cy: number; r: number; tone: Tone }[];
};

export type TextureParams = {
  /** Number of distinct alpha values in the grain tile. */
  alphaLevels: number;
  maxAlpha: number;
  fibres: boolean;
  tile: number;
  /** Grain cell size in px (the tile is built from cell x cell blocks). */
  cell: number;
};

/**
 * PNG size fallback chain, applied in order until an export fits its budget:
 * (1) 3 alpha levels, (2) max alpha 0.035, (3) no fibres, (4) 96 px tile with 2 px cells.
 */
export const TEXTURE_LEVELS: readonly TextureParams[] = [
  { alphaLevels: 4, maxAlpha: 0.05, fibres: true, tile: 192, cell: 1 },
  { alphaLevels: 3, maxAlpha: 0.05, fibres: true, tile: 192, cell: 1 },
  { alphaLevels: 3, maxAlpha: 0.035, fibres: true, tile: 192, cell: 1 },
  { alphaLevels: 3, maxAlpha: 0.035, fibres: false, tile: 192, cell: 1 },
  { alphaLevels: 3, maxAlpha: 0.035, fibres: false, tile: 96, cell: 2 },
];

export const FIBRE_MAX_ALPHA = 0.06;
export const HALFTONE_ALPHA = 0.05;
export const HALFTONE_STEP = 14;

export function textureParams(level: number): TextureParams {
  const i = Math.min(TEXTURE_LEVELS.length - 1, Math.max(0, Math.floor(level) || 0));
  return TEXTURE_LEVELS[i]!;
}

/** FNV-1a, 32 bit. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small seeded generator, values in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type NoiseTile = { size: number; data: Uint8ClampedArray };

/** RGBA grain tile. Every cell is white (dark regions) or black (light regions) with a quantised alpha. */
export function noiseTile(seed: string, tone: Tone, level: number): NoiseTile {
  const p = textureParams(level);
  const rand = mulberry32(hashString(`${seed}:${tone}:tile`));
  const size = p.tile;
  const data = new Uint8ClampedArray(size * size * 4);
  const channel = tone === "dark" ? 255 : 0;
  const cells = Math.ceil(size / p.cell);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const step = Math.ceil(rand() * p.alphaLevels) / p.alphaLevels;
      const alpha = Math.round(p.maxAlpha * step * 255);
      for (let y = cy * p.cell; y < Math.min(size, (cy + 1) * p.cell); y++) {
        for (let x = cx * p.cell; x < Math.min(size, (cx + 1) * p.cell); x++) {
          const i = (y * size + x) * 4;
          data[i] = channel;
          data[i + 1] = channel;
          data[i + 2] = channel;
          data[i + 3] = alpha;
        }
      }
    }
  }
  return { size, data };
}

export type Fibre = { x1: number; y1: number; cx: number; cy: number; x2: number; y2: number; alpha: number };

/** Seeded short curved strokes inside `rect`: 10 to 28 px long, alpha 0.03 to 0.06. */
export function fibres(seed: string, tone: Tone, rect: Rect, count: number): Fibre[] {
  const rand = mulberry32(hashString(`${seed}:${tone}:fibres:${Math.round(rect.x)}:${Math.round(rect.y)}`));
  const out: Fibre[] = [];
  for (let i = 0; i < count; i++) {
    const x1 = rect.x + rand() * rect.w;
    const y1 = rect.y + rand() * rect.h;
    const len = 10 + rand() * 18;
    const angle = rand() * Math.PI * 2;
    const bend = (rand() - 0.5) * 8;
    const x2 = x1 + Math.cos(angle) * len;
    const y2 = y1 + Math.sin(angle) * len;
    out.push({
      x1,
      y1,
      x2,
      y2,
      cx: (x1 + x2) / 2 + Math.cos(angle + Math.PI / 2) * bend,
      cy: (y1 + y2) / 2 + Math.sin(angle + Math.PI / 2) * bend,
      alpha: 0.03 + rand() * (FIBRE_MAX_ALPHA - 0.03),
    });
  }
  return out;
}

/** Fibres for one region: about 320 for the whole canvas, fewer for small regions, never fewer than 12. */
export function fibreCount(region: Rect, canvasArea: number): number {
  return Math.max(12, Math.round((320 * region.w * region.h) / canvasArea));
}

/** Dot centres of a square grid that fall inside the circle and the canvas. */
export function halftoneGrid(cx: number, cy: number, r: number, width: number, height: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const x0 = Math.max(0, Math.floor((cx - r) / HALFTONE_STEP) * HALFTONE_STEP);
  const y0 = Math.max(0, Math.floor((cy - r) / HALFTONE_STEP) * HALFTONE_STEP);
  const x1 = Math.min(width, cx + r);
  const y1 = Math.min(height, cy + r);
  for (let y = y0; y <= y1; y += HALFTONE_STEP) {
    for (let x = x0; x <= x1; x += HALFTONE_STEP) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out.push({ x, y });
    }
  }
  return out;
}

type Ctx = CanvasRenderingContext2D;
export type MakeCanvas = (w: number, h: number) => HTMLCanvasElement | null;

const defaultMakeCanvas: MakeCanvas = (w, h) => {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

function patternFor(ctx: Ctx, seed: string, tone: Tone, level: number, makeCanvas: MakeCanvas): CanvasPattern | null {
  try {
    const tile = noiseTile(seed, tone, level);
    const canvas = makeCanvas(tile.size, tile.size);
    const tctx = canvas?.getContext("2d");
    if (!canvas || !tctx) return null;
    const img = tctx.createImageData(tile.size, tile.size);
    if (!img || !img.data || typeof img.data.set !== "function") return null;
    img.data.set(tile.data);
    tctx.putImageData(img, 0, 0);
    return ctx.createPattern(canvas, "repeat") ?? null;
  } catch {
    return null;
  }
}

function roundRectSubpath(ctx: Ctx, r: Rect, radius: number): void {
  const rad = Math.max(0, Math.min(radius, r.w / 2, r.h / 2));
  if (rad === 0) {
    ctx.rect(r.x, r.y, r.w, r.h);
    return;
  }
  ctx.moveTo(r.x + rad, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad);
  ctx.closePath();
}

const toneColor = (tone: Tone) => (tone === "dark" ? "#FFFFFF" : "#000000");

/** Source-over only, so the result is identical across browsers. */
export function paintTexture(ctx: Ctx, op: TextureOp, width: number, height: number, makeCanvas: MakeCanvas = defaultMakeCanvas): void {
  const params = textureParams(op.level);
  const patterns = new Map<Tone, CanvasPattern | null>();
  const canvasArea = width * height;
  for (const region of op.regions) {
    ctx.save();
    ctx.beginPath();
    roundRectSubpath(ctx, region.rect, region.radius);
    for (const hole of region.holes) roundRectSubpath(ctx, hole.rect, hole.radius);
    ctx.clip("evenodd");
    if (!patterns.has(region.tone)) patterns.set(region.tone, patternFor(ctx, op.seed, region.tone, op.level, makeCanvas));
    const pattern = patterns.get(region.tone);
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(region.rect.x, region.rect.y, region.rect.w, region.rect.h);
    }
    if (params.fibres) {
      ctx.strokeStyle = toneColor(region.tone);
      ctx.lineWidth = 1;
      ctx.lineCap = "round";
      for (const f of fibres(op.seed, region.tone, region.rect, fibreCount(region.rect, canvasArea))) {
        ctx.globalAlpha = f.alpha;
        ctx.beginPath();
        ctx.moveTo(f.x1, f.y1);
        ctx.quadraticCurveTo(f.cx, f.cy, f.x2, f.y2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  for (const c of op.halftone) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = HALFTONE_ALPHA;
    ctx.fillStyle = toneColor(c.tone);
    ctx.beginPath();
    for (const d of halftoneGrid(c.cx, c.cy, c.r, width, height)) {
      ctx.moveTo(d.x + 1.5, d.y);
      ctx.arc(d.x, d.y, 1.5, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
  }
}
