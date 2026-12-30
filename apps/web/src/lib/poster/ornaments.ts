// Per-layout borders and ornaments. Pure: returns plan ops. Every layout keeps its own device
// (ticket cuts, crop marks, double frame, night sky, ticket card, offset frame).
import type { PosterOp, Rect } from "./layoutPoster";
import { hashString, mulberry32 } from "./posterTexture";
import type { PosterLayoutId, PosterSize } from "./posterTypes";

export type OrnamentInput = {
  layout: PosterLayoutId;
  size: PosterSize;
  W: number;
  H: number;
  /** Ink colour of the layout (frames, ticks, diamonds). */
  fg: string;
  /** Page colour. */
  bg: string;
  /** Forest: width of the left bar. */
  bar?: number;
  /** Cherry: inset of the outer frame. */
  frame?: number;
  /** Midnight: the dark band and the colours of the two halves. */
  darkRect?: Rect;
  light?: string;
  /** Wine: the ticket card. */
  ticket?: Rect;
  /** Boxes that stars must stay away from. */
  avoid?: Rect[];
};

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const by = <T,>(size: PosterSize, story: T, square: T, link: T): T => (size === "story" ? story : size === "square" ? square : link);

function plum(o: OrnamentInput): PosterOp[] {
  const i = by(o.size, 40, 32, 18);
  const n = by(o.size, 22, 18, 14);
  const gap = 12;
  const { W, H } = o;
  return [
    { kind: "frame", rect: rect(i, i, W - 2 * i, H - 2 * i), color: o.fg, width: 3, radius: 0, alpha: 0.9, notch: n },
    { kind: "frame", rect: rect(i + gap, i + gap, W - 2 * (i + gap), H - 2 * (i + gap)), color: o.fg, width: 1.2, radius: 0, alpha: 0.5, notch: n - 8 },
  ];
}

function forest(o: OrnamentInput): PosterOp[] {
  const bar = o.bar ?? 0;
  const { W, H } = o;
  const off = 20;
  const tick = 20;
  const x0 = bar + off;
  const x1 = W - off;
  const y0 = off;
  const y1 = H - off;
  const ops: PosterOp[] = [];
  const line = (ax: number, ay: number, bx: number, by2: number, width: number, alpha: number): PosterOp => ({
    kind: "line", x1: ax, y1: ay, x2: bx, y2: by2, color: o.fg, width, alpha,
  });
  // Print-style crop marks at the four corners.
  for (const [cx, cy, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
    ops.push(line(cx, cy, cx + sx * tick, cy, 3, 1));
    ops.push(line(cx, cy, cx, cy + sy * tick, 3, 1));
  }
  // Inner keyline on the top, right and bottom sides.
  const k = tick + 8;
  ops.push(line(x0 + k, y0, x1 - k, y0, 1.5, 0.35));
  ops.push(line(x1, y0 + k, x1, y1 - k, 1.5, 0.35));
  ops.push(line(x0 + k, y1, x1 - k, y1, 1.5, 0.35));
  return ops;
}

function cherry(o: OrnamentInput): PosterOp[] {
  const f = o.frame ?? 28;
  const { W, H } = o;
  const radii = by(o.size, [36, 52, 68], [28, 40, 52], [12, 18, 24]);
  const c = f + 14;
  const ops: PosterOp[] = [];
  const corners: [number, number, number][] = [
    [c, c, 0],
    [W - c, c, Math.PI / 2],
    [W - c, H - c, Math.PI],
    [c, H - c, (3 * Math.PI) / 2],
  ];
  for (const [cx, cy, from] of corners) {
    radii.forEach((r, k) => {
      ops.push({ kind: "arc", cx, cy, r, from, to: from + Math.PI / 2, color: o.fg, width: 2, alpha: 0.85 - k * 0.15 });
    });
  }
  for (const [cx, cy] of [[W / 2, f], [W / 2, H - f], [f, H / 2], [W - f, H / 2]] as const) {
    ops.push({ kind: "ornament", shape: "diamond", cx, cy, r: 9, color: o.fg, alpha: 1 });
  }
  return ops;
}

function indigo(o: OrnamentInput): PosterOp[] {
  const dark = o.darkRect;
  if (!dark) return [];
  const light = o.light ?? "#FFFFFF";
  const inset = 24;
  const ops: PosterOp[] = [
    { kind: "frame", rect: rect(dark.x + inset, dark.y + inset, dark.w - 2 * inset, dark.h - 2 * inset), color: light, width: 2, radius: 0, alpha: 0.5 },
  ];
  // Seeded scatter of small stars in the empty part of the dark area, never behind text.
  const rand = mulberry32(hashString(`${o.layout}:${o.size}:stars`));
  const want = 14 + Math.floor(rand() * 9);
  const area = rect(dark.x + inset + 24, dark.y + inset + 24, dark.w - 2 * (inset + 24), dark.h - 2 * (inset + 24));
  const avoid = (o.avoid ?? []).map((r) => rect(r.x - 28, r.y - 28, r.w + 56, r.h + 56));
  const placed: { x: number; y: number }[] = [];
  for (let attempt = 0; attempt < 700 && placed.length < want; attempt++) {
    const r = 5 + rand() * 7;
    const alpha = 0.35 + rand() * 0.25;
    const x = area.x + rand() * area.w;
    const y = area.y + rand() * area.h;
    const box = rect(x - r, y - r, 2 * r, 2 * r);
    const hits = avoid.some((a) => box.x < a.x + a.w && a.x < box.x + box.w && box.y < a.y + a.h && a.y < box.y + box.h);
    if (hits || placed.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 44 * 44)) continue;
    placed.push({ x, y });
    ops.push({ kind: "ornament", shape: "star", cx: x, cy: y, r, color: light, alpha });
  }
  return ops;
}

function wine(o: OrnamentInput): PosterOp[] {
  const t = o.ticket;
  if (!t) return [];
  // Double keyline inside the card. The ticket notches are drawn after these, so the lines end at the cut.
  return [
    { kind: "frame", rect: rect(t.x + 10, t.y + 10, t.w - 20, t.h - 20), color: o.fg, width: 2, radius: 22, alpha: 0.55 },
    { kind: "frame", rect: rect(t.x + 15, t.y + 15, t.w - 30, t.h - 30), color: o.fg, width: 1, radius: 17, alpha: 0.55 },
  ];
}

function accent(o: OrnamentInput): PosterOp[] {
  const s = by(o.size, 32, 32, 28);
  const { W, H } = o;
  const main = rect(s, s, W - 2 * s, H - 2 * s);
  return [
    { kind: "frame", rect: rect(main.x + 8, main.y + 8, main.w, main.h), color: o.fg, width: 3, radius: 36, alpha: 0.25 },
    { kind: "frame", rect: main, color: o.fg, width: 3, radius: 36, alpha: 0.9 },
  ];
}

export function buildOrnaments(o: OrnamentInput): PosterOp[] {
  switch (o.layout) {
    case "forest":
      return forest(o);
    case "cherry":
      return cherry(o);
    case "indigo":
      return indigo(o);
    case "wine":
      return wine(o);
    case "accent":
      return accent(o);
    default:
      return plum(o);
  }
}
