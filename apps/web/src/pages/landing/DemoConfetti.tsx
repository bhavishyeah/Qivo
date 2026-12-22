import { useEffect, useRef } from "react";
import { loadAnime } from "./defer";
import { PALETTE as C } from "./scene/palette";
import { prefersReducedMotion } from "./scene/env";

const COLORS = [C.cherry, C.forest, C.leaf, C.midnight, C.wine, C.sand, C.plum];
const PIECES = Array.from({ length: 46 }, (_, i) => ({
  color: COLORS[i % COLORS.length],
  round: i % 4 === 0,
}));

/** Paper confetti that bursts up from the middle of its parent and falls, driven by anime.js (loaded on demand). */
export default function DemoConfetti() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || prefersReducedMotion()) return;
    const spread = (el.parentElement?.clientWidth ?? 600) / 2;
    let cancelled = false;
    let revert: (() => void) | undefined;
    void loadAnime()
      .then(({ animate, stagger, utils }) => {
        if (cancelled) return;
        const run = animate(Array.from(el.children), {
          translateX: () => utils.random(-spread, spread),
          translateY: [
            { to: () => -utils.random(120, 240), duration: 650, ease: "outCubic" },
            { to: () => utils.random(260, 460), duration: 1500, ease: "inQuad" },
          ],
          rotate: () => utils.random(-720, 720),
          opacity: [
            { to: 1, duration: 60 },
            { to: 0, delay: 1700, duration: 450 },
          ],
          delay: stagger(14),
          duration: 2150,
        });
        revert = () => {
          run.revert();
        };
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      revert?.();
    };
  }, []);
  return (
    <div className="demo-confetti" ref={host} aria-hidden="true">
      {PIECES.map((piece, i) => (
        <span
          key={i}
          className={`demo-confetti-piece${piece.round ? " is-round" : ""}`}
          style={{ background: piece.color }}
        />
      ))}
    </div>
  );
}
