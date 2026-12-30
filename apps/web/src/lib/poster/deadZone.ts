// Dead-zone check: how much empty vertical space is left between drawn elements.
// Pure functions of a finished plan, used by layoutPoster to decide whether to rebalance
// and by the tests as a gate.
import type { PosterOp, PosterPlan, Rect } from "./layoutPoster";
import type { PosterSize } from "./posterTypes";

/** Largest allowed empty gap between consecutive drawn elements, as a share of the poster height. */
export const DEAD_ZONE_MAX: Record<PosterSize, number> = { story: 0.15, square: 0.17, link: 0.2 };

export type Element = { id: string; rect: Rect };

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Extent of an arc between two angles (radians, canvas direction). */
function arcBox(cx: number, cy: number, r: number, from: number, to: number): Rect {
  const pts: [number, number][] = [
    [cx + r * Math.cos(from), cy + r * Math.sin(from)],
    [cx + r * Math.cos(to), cy + r * Math.sin(to)],
  ];
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    if (a > Math.min(from, to) - 1e-9 && a < Math.max(from, to) + 1e-9) pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return rect(x, y, Math.max(...xs) - x, Math.max(...ys) - y);
}

/** Painted extent of an op that has content (text, QR, ornaments, bands, rule, pill, icon). Background shapes return []. */
export function contentRects(op: PosterOp): Rect[] {
  switch (op.kind) {
    case "text":
      return [op.box];
    case "mark":
      return [op.box];
    case "qr":
      return [op.rect];
    case "pill":
      return [op.rect];
    case "icon":
      return [rect(op.x, op.y, op.size, op.size)];
    case "band":
      return [op.rect];
    case "ornament":
      return [rect(op.cx - op.r, op.cy - op.r, 2 * op.r, 2 * op.r)];
    case "arc":
      return [arcBox(op.cx, op.cy, op.r, op.from, op.to)];
    case "rect":
      return op.id === "rule" ? [op.rect] : [];
    default:
      return [];
  }
}

/** Strokes of frames and lines as thin rects: for overlap and clearance tests, not for the dead-zone check. */
export function strokeRects(op: PosterOp): Rect[] {
  if (op.kind === "frame") {
    const { rect: r, width: w } = op;
    return [
      rect(r.x - w / 2, r.y - w / 2, r.w + w, w),
      rect(r.x - w / 2, r.y + r.h - w / 2, r.w + w, w),
      rect(r.x - w / 2, r.y - w / 2, w, r.h + w),
      rect(r.x + r.w - w / 2, r.y - w / 2, w, r.h + w),
    ];
  }
  if (op.kind === "line") {
    const x = Math.min(op.x1, op.x2) - op.width / 2;
    const y = Math.min(op.y1, op.y2) - op.width / 2;
    return [rect(x, y, Math.abs(op.x2 - op.x1) + op.width, Math.abs(op.y2 - op.y1) + op.width)];
  }
  return [];
}

export function drawnElements(plan: PosterPlan): Element[] {
  const out: Element[] = [];
  plan.ops.forEach((op, i) => {
    for (const r of contentRects(op)) out.push({ id: `${op.kind}#${i}`, rect: r });
  });
  return out;
}

/** Largest vertical gap between consecutive elements after merging overlapping vertical spans. */
export function largestVerticalGap(rects: Rect[]): number {
  const spans = rects.filter((r) => r.h > 0).map((r) => [r.y, r.y + r.h] as const).sort((a, b) => a[0] - b[0]);
  let gap = 0;
  let end = Number.NEGATIVE_INFINITY;
  for (const [top, bottom] of spans) {
    if (end !== Number.NEGATIVE_INFINITY && top - end > gap) gap = top - end;
    end = Math.max(end, bottom);
  }
  return gap;
}

export type DeadZoneResult = { ok: boolean; gap: number; share: number; max: number };

export function checkDeadZone(plan: PosterPlan, size: PosterSize): DeadZoneResult {
  const gap = largestVerticalGap(drawnElements(plan).map((e) => e.rect));
  const share = gap / plan.height;
  const max = DEAD_ZONE_MAX[size];
  return { ok: share <= max, gap, share, max };
}
