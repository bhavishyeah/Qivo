import { CanvasTexture, SRGBColorSpace } from "three";
import { DEMO_FEE_RUPEES, DEMO_SEATS_START, DEMO_SEATS_TOTAL, formatRupees } from "../../../lib/landingDemo";
import { CARD_ACCENT, CARD_KINDS, type CardKind } from "./cardKinds";
import { nextFrame } from "./env";
import { PALETTE as C } from "./palette";

export type CardTextures = { cards: CanvasTexture[]; coin: CanvasTexture; qr: CanvasTexture };

/** Logical card size. The canvas is scaled up from this, so all coordinates below are in these units. */
const W = 300;
const H = 400;
const PAD = 24;
const SANS = '"Inter", system-ui, sans-serif';
const SCRIPT = '"Allura", cursive';
const MUTED = "rgba(56, 25, 50, 0.62)";
const FACE = "#FFFCF7";

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(ctx: Ctx, value: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left") {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(value, x, y);
}

function label(ctx: Ctx, value: string, accent: string): void {
  text(ctx, value, PAD, 44, `700 11px ${SANS}`, accent);
}

function field(ctx: Ctx, y: number, h: number, accent: string, value: string, muted = false): void {
  roundRect(ctx, PAD, y, W - PAD * 2, h, 10);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = muted ? "rgba(56, 25, 50, 0.2)" : accent;
  ctx.stroke();
  text(ctx, value, PAD + 14, y + h / 2 + 6, `600 17px ${SANS}`, muted ? MUTED : C.plum);
}

function progress(ctx: Ctx, accent: string, fraction: number): void {
  roundRect(ctx, PAD, H - 34, W - PAD * 2, 6, 3);
  ctx.fillStyle = C.sand;
  ctx.fill();
  roundRect(ctx, PAD, H - 34, (W - PAD * 2) * fraction, 6, 3);
  ctx.fillStyle = accent;
  ctx.fill();
}

function star(ctx: Ctx, cx: number, cy: number, r: number, filled: boolean, color: string): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.lineJoin = "round";
  if (filled) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

const PAINTERS: Record<CardKind, (ctx: Ctx, accent: string) => void> = {
  name(ctx, accent) {
    label(ctx, "QUESTION 1  SHORT TEXT", accent);
    text(ctx, "Your name", PAD, 92, `800 30px ${SANS}`, C.plum);
    field(ctx, 120, 54, accent, "Asha Verma");
    text(ctx, "Required", PAD, 200, `500 12px ${SANS}`, MUTED);
    text(ctx, "College email", PAD, 252, `700 14px ${SANS}`, C.plum);
    field(ctx, 266, 54, accent, "asha@college.edu", true);
    progress(ctx, accent, 0.5);
  },
  year(ctx, accent) {
    label(ctx, "QUESTION 2  CHOICE", accent);
    text(ctx, "Year of study", PAD, 92, `800 30px ${SANS}`, C.plum);
    const options = ["1st year", "2nd year", "3rd year", "Final year"];
    options.forEach((option, i) => {
      const y = 120 + i * 58;
      const selected = i === 1;
      roundRect(ctx, PAD, y, W - PAD * 2, 46, 10);
      ctx.fillStyle = selected ? C.vanilla : "#FFFFFF";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = selected ? accent : "rgba(40, 43, 74, 0.2)";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(PAD + 24, y + 23, 9, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(PAD + 24, y + 23, 5, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
      }
      text(ctx, option, PAD + 46, y + 29, `600 17px ${SANS}`, C.midnight);
    });
    progress(ctx, accent, 0.5);
  },
  upi(ctx, accent) {
    label(ctx, "PAYMENT  UPI", accent);
    text(ctx, "Pay by UPI", PAD, 92, `800 30px ${SANS}`, C.plum);
    text(ctx, formatRupees(DEMO_FEE_RUPEES), PAD, 190, `800 68px ${SANS}`, accent);
    text(ctx, "hacknight@demo", PAD, 222, `600 16px ${SANS}`, MUTED);
    text(ctx, "UTR number", PAD, 266, `700 14px ${SANS}`, C.plum);
    field(ctx, 278, 44, accent, "4082 9917 3306", true);
    roundRect(ctx, PAD, 338, W - PAD * 2, 38, 19);
    ctx.fillStyle = accent;
    ctx.fill();
    text(ctx, "I have paid", W / 2, 362, `700 15px ${SANS}`, C.leaf, "center");
  },
  rating(ctx, accent) {
    label(ctx, "QUESTION 4  RATING", accent);
    text(ctx, "How was the", PAD, 88, `800 28px ${SANS}`, C.plum);
    text(ctx, "session?", PAD, 120, `800 28px ${SANS}`, C.plum);
    for (let i = 0; i < 5; i += 1) star(ctx, PAD + 22 + i * 52, 182, 21, i < 4, accent);
    text(ctx, "4 of 5", PAD, 238, `600 14px ${SANS}`, MUTED);
    text(ctx, "thank you", PAD, 330, `400 76px ${SCRIPT}`, C.cherry);
  },
  seats(ctx, accent) {
    label(ctx, "SEAT LIMIT", accent);
    text(ctx, "Seats left", PAD, 92, `800 30px ${SANS}`, C.plum);
    text(ctx, String(DEMO_SEATS_START), PAD - 4, 238, `800 150px ${SANS}`, accent);
    text(ctx, `of ${DEMO_SEATS_TOTAL}`, PAD, 278, `600 18px ${SANS}`, MUTED);
    roundRect(ctx, PAD, 304, W - PAD * 2, 14, 7);
    ctx.fillStyle = C.sand;
    ctx.fill();
    roundRect(ctx, PAD, 304, (W - PAD * 2) * (1 - DEMO_SEATS_START / DEMO_SEATS_TOTAL), 14, 7);
    ctx.fillStyle = accent;
    ctx.fill();
  },
};

function makeCanvas(width: number, height: number): [HTMLCanvasElement, Ctx] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  return [canvas, ctx];
}

function toTexture(canvas: HTMLCanvasElement, anisotropy: number): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Cylinder caps sample the image turned a quarter turn; this turns it back. */
function toCoinTexture(canvas: HTMLCanvasElement, anisotropy: number): CanvasTexture {
  const texture = toTexture(canvas, anisotropy);
  texture.center.set(0.5, 0.5);
  texture.rotation = Math.PI / 2;
  return texture;
}

function drawCard(kind: CardKind, scale: number): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(W * scale, H * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = FACE;
  ctx.fillRect(0, 0, W, H);
  PAINTERS[kind](ctx, CARD_ACCENT[kind]);
  return canvas;
}

/** A QR-looking tile: three finder squares and seeded random modules. Decorative, not scannable. */
function drawQr(): HTMLCanvasElement {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = FACE;
  ctx.fillRect(0, 0, size, size);
  const n = 21;
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  const at = (g: number) => (g + quiet) * cell;
  let seed = 7;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const inFinder = (x: number, y: number) => (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8);
  ctx.fillStyle = C.plum;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (!inFinder(x, y) && rnd() > 0.5) ctx.fillRect(at(x) + 1, at(y) + 1, cell - 2, cell - 2);
    }
  }
  const finder = (gx: number, gy: number) => {
    ctx.fillStyle = C.plum;
    ctx.fillRect(at(gx), at(gy), cell * 7, cell * 7);
    ctx.fillStyle = FACE;
    ctx.fillRect(at(gx + 1), at(gy + 1), cell * 5, cell * 5);
    ctx.fillStyle = C.cherry;
    ctx.fillRect(at(gx + 2), at(gy + 2), cell * 3, cell * 3);
  };
  finder(0, 0);
  finder(n - 7, 0);
  finder(0, n - 7);
  return canvas;
}
function drawCoin(): HTMLCanvasElement {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = C.leaf;
  ctx.fillRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.43, 0, Math.PI * 2);
  ctx.lineWidth = 14;
  ctx.strokeStyle = C.forest;
  ctx.stroke();
  text(ctx, "\u20B9", size / 2, size / 2 + 74, `800 230px ${SANS}`, C.forest, "center");
  return canvas;
}

/** Draws the faces one per animation frame, so no single task is long. Stops early if `cancelled()` turns true. */
export async function buildTextures(
  scale: number,
  anisotropy: number,
  cancelled: () => boolean,
): Promise<CardTextures | null> {
  const cards: CanvasTexture[] = [];
  for (const kind of CARD_KINDS) {
    await nextFrame();
    if (cancelled()) return disposeAll(cards);
    cards.push(toTexture(drawCard(kind, scale), anisotropy));
  }
  await nextFrame();
  if (cancelled()) return disposeAll(cards);
  const coin = toCoinTexture(drawCoin(), anisotropy);
  const qr = toTexture(drawQr(), anisotropy);
  return { cards, coin, qr };
}
function disposeAll(textures: CanvasTexture[]): null {
  textures.forEach((texture) => texture.dispose());
  return null;
}
/** Resolves once the faces used on the cards are ready (or after a short timeout, so the scene never hangs). */
export function loadCardFonts(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  const loads = Promise.all([
    document.fonts.load(`800 30px ${SANS}`, "Yo\u20B90"),
    document.fonts.load(`700 12px ${SANS}`, "Ab"),
    document.fonts.load(`400 60px ${SCRIPT}`, "thank you"),
  ]).then(() => undefined);
  const timeout = new Promise<void>((resolve) => window.setTimeout(resolve, 2500));
  return Promise.race([loads, timeout]);
}


