// Tiny dependency free confetti burst for the respondent thank-you screen. One transparent canvas,
// removed when the animation ends. Skipped for reduced motion and for data saver connections.
import { mix, normalizeHex } from "./editorTheme";
import { DEFAULT_ACCENT } from "./theme";

export const CONFETTI_MS = 2500;
const PARTICLES = 90;

/** True when the visitor asked for less motion or less data. */
export function confettiDisabled(): boolean {
  if (typeof window === "undefined") return true;
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

/** The accent plus four tints and shades of it. */
export function confettiPalette(accent: string | undefined): string[] {
  const base = normalizeHex(accent) ?? DEFAULT_ACCENT;
  return [base, mix(base, "#ffffff", 0.35), mix(base, "#ffffff", 0.62), mix(base, "#000000", 0.22)];
}

type Particle = { x: number; y: number; vx: number; vy: number; w: number; h: number; rot: number; vr: number; color: string };

/** Starts a burst; returns a function that stops it and removes the canvas. */
export function launchConfetti(accent: string | undefined): () => void {
  if (confettiDisabled() || typeof document === "undefined") return () => undefined;
  const canvas = document.createElement("canvas");
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!ctx) return () => undefined;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.setAttribute("aria-hidden", "true");
  canvas.setAttribute("data-confetti", "true");
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    zIndex: "1200",
  });
  document.body.appendChild(canvas);
  ctx.scale(dpr, dpr);

  const colors = confettiPalette(accent);
  const originX = width / 2;
  const originY = height * 0.32;
  const particles: Particle[] = Array.from({ length: PARTICLES }, (_, i) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const speed = 6 + Math.random() * 8;
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.4,
      color: colors[i % colors.length] ?? DEFAULT_ACCENT,
    };
  });

  let raf = 0;
  let done = false;
  const start = performance.now();
  function stop() {
    if (done) return;
    done = true;
    window.cancelAnimationFrame(raf);
    canvas.remove();
  }
  function frame(now: number) {
    if (done) return;
    const t = now - start;
    if (t >= CONFETTI_MS) {
      stop();
      return;
    }
    ctx!.clearRect(0, 0, width, height);
    const fade = t > CONFETTI_MS - 600 ? (CONFETTI_MS - t) / 600 : 1;
    for (const p of particles) {
      p.vy += 0.28;
      p.vx *= 0.992;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx!.save();
      ctx!.globalAlpha = Math.max(0, fade);
      ctx!.translate(p.x, p.y);
      ctx!.rotate(p.rot);
      ctx!.fillStyle = p.color;
      ctx!.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx!.restore();
    }
    raf = window.requestAnimationFrame(frame);
  }
  raf = window.requestAnimationFrame(frame);
  return stop;
}
