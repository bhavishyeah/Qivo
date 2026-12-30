// Thin painter: PosterPlan -> Canvas 2D calls. All geometry was decided in layoutPoster.
import type { PosterOp, PosterPlan, Rect } from "./layoutPoster";
import { fontString } from "./posterFonts";

type Ctx = CanvasRenderingContext2D;

// 24x24 stroke icons.
const ICONS: Record<"calendar" | "pin" | "ticket", string[]> = {
  calendar: [
    "M7 2.5v3.5M17 2.5v3.5M3.5 9h17",
    "M5.5 4.5h13A2 2 0 0 1 20.5 6.5v12a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2z",
  ],
  pin: [
    "M12 21.5s-6.5-5.6-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.9 12 21.5 12 21.5z",
    "M12 7.8a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z",
  ],
  ticket: [
    "M3.5 7.5h17v3a1.5 1.5 0 0 0 0 3v3h-17v-3a1.5 1.5 0 0 0 0-3z",
    "M14 7.5v9",
  ],
};

function roundRectPath(ctx: Ctx, r: Rect, radius: number): void {
  const rad = Math.max(0, Math.min(radius, r.w / 2, r.h / 2));
  ctx.beginPath();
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

function setLang(ctx: Ctx, lang: string | undefined): void {
  if (lang && "lang" in ctx) (ctx as unknown as { lang: string }).lang = lang;
}

function paintOp(ctx: Ctx, op: PosterOp, qr: CanvasImageSource | null): void {
  switch (op.kind) {
    case "rect": {
      ctx.save();
      ctx.globalAlpha = op.alpha ?? 1;
      ctx.fillStyle = op.fill;
      roundRectPath(ctx, op.rect, op.radius ?? 0);
      ctx.fill();
      ctx.restore();
      return;
    }
    case "circle": {
      ctx.save();
      ctx.globalAlpha = op.alpha;
      ctx.fillStyle = op.fill;
      ctx.beginPath();
      ctx.arc(op.cx, op.cy, op.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    case "line": {
      ctx.save();
      ctx.globalAlpha = op.alpha ?? 1;
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.width;
      ctx.setLineDash(op.dash ?? []);
      ctx.beginPath();
      ctx.moveTo(op.x1, op.y1);
      ctx.lineTo(op.x2, op.y2);
      ctx.stroke();
      ctx.restore();
      return;
    }
    case "frame": {
      ctx.save();
      ctx.globalAlpha = op.alpha ?? 1;
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.width;
      roundRectPath(ctx, op.rect, op.radius);
      ctx.stroke();
      ctx.restore();
      return;
    }
    case "pill": {
      ctx.save();
      ctx.globalAlpha = op.alpha;
      ctx.fillStyle = op.fill;
      roundRectPath(ctx, op.rect, op.rect.h / 2);
      ctx.fill();
      ctx.restore();
      if (op.stroke) {
        ctx.save();
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = 2;
        roundRectPath(ctx, op.rect, op.rect.h / 2);
        ctx.stroke();
        ctx.restore();
      }
      return;
    }
    case "icon": {
      ctx.save();
      ctx.globalAlpha = op.discAlpha;
      ctx.fillStyle = op.disc;
      ctx.beginPath();
      ctx.arc(op.x + op.size / 2, op.y + op.size / 2, op.size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (typeof Path2D !== "undefined") {
        const glyph = op.size * 0.52;
        ctx.save();
        ctx.translate(op.x + (op.size - glyph) / 2, op.y + (op.size - glyph) / 2);
        ctx.scale(glyph / 24, glyph / 24);
        ctx.strokeStyle = op.color;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (const d of ICONS[op.name]) ctx.stroke(new Path2D(d));
        ctx.restore();
      }
      return;
    }
    case "qr": {
      ctx.save();
      ctx.fillStyle = op.plate;
      roundRectPath(ctx, op.rect, op.radius);
      ctx.fill();
      if (qr) {
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(qr, op.rect.x, op.rect.y, op.rect.w, op.rect.h);
      }
      ctx.restore();
      if (op.border) {
        ctx.save();
        ctx.strokeStyle = op.border.color;
        ctx.lineWidth = op.border.width;
        roundRectPath(
          ctx,
          { x: op.rect.x + op.border.width / 2, y: op.rect.y + op.border.width / 2, w: op.rect.w - op.border.width, h: op.rect.h - op.border.width },
          Math.max(0, op.radius - op.border.width / 2),
        );
        ctx.stroke();
        ctx.restore();
      }
      return;
    }
    case "mark": {
      ctx.save();
      ctx.fillStyle = op.color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const cy = op.y + op.box.h / 2;
      ctx.font = fontString(600, op.size, "inter");
      ctx.fillText(op.lead, op.x, cy);
      ctx.font = fontString(800, op.size, "inter");
      ctx.fillText(op.brand, op.x + op.leadWidth, cy);
      ctx.restore();
      return;
    }
    case "text": {
      ctx.save();
      ctx.font = fontString(op.weight, op.size, op.fontId);
      ctx.fillStyle = op.color;
      ctx.textAlign = op.align;
      ctx.textBaseline = "middle";
      op.lines.forEach((line, i) => {
        ctx.fillText(line, op.x, op.y + i * op.lineHeight + op.lineHeight / 2);
      });
      ctx.restore();
      return;
    }
  }
}

/**
 * Paint the plan. `qr` is the already drawn QR canvas (modules in plan.qr.modules on
 * plan.qr.plate). Never touches ctx.letterSpacing: it breaks cursive and conjunct shaping.
 */
export function paintPlan(ctx: Ctx, plan: PosterPlan, qr: CanvasImageSource | null, lang?: string): void {
  setLang(ctx, lang);
  ctx.save();
  ctx.fillStyle = plan.bg;
  ctx.fillRect(0, 0, plan.width, plan.height);
  for (const op of plan.ops) paintOp(ctx, op, qr);
  ctx.restore();
}
