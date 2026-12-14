import { animate, createSpring, stagger } from "animejs";
import { useCallback, useEffect, useRef } from "react";
import { prefersReducedMotion } from "./scene/env";

const COLS = 9;
const ROWS = 6;
const CELLS = Array.from({ length: COLS * ROWS }, (_, i) => i);

/** A grid of tiles. Click or tap one and a wave runs out from it (anime.js grid stagger). It also pulses by itself while on screen. */
export default function RippleGrid() {
  const grid = useRef<HTMLDivElement>(null);

  const ripple = useCallback((from: number) => {
    const el = grid.current;
    if (!el || prefersReducedMotion()) return;
    const cells = Array.from(el.children);
    animate(cells, {
      scale: [
        { to: 0.35, ease: "inOut(3)", duration: 220 },
        { to: 1, ease: createSpring({ stiffness: 260, damping: 9 }) },
      ],
      rotate: [
        { to: 90, duration: 220 },
        { to: 0, duration: 700, ease: "outElastic(1, .6)" },
      ],
      backgroundColor: [
        { to: "#e0ffc2", duration: 220 },
        { to: "rgba(255, 243, 230, 0.2)", duration: 800 },
      ],
      delay: stagger(55, { grid: [COLS, ROWS], from }),
    });
  }, []);

  useEffect(() => {
    const el = grid.current;
    if (!el || prefersReducedMotion()) return;
    let timer: number | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearInterval(timer);
      if (!entry.isIntersecting) return;
      ripple(Math.floor((COLS * ROWS) / 2));
      timer = window.setInterval(() => ripple(Math.floor(Math.random() * COLS * ROWS)), 5200);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, [ripple]);

  return (
    <div className="l-ripple" ref={grid} aria-hidden="true">
      {CELLS.map((i) => (
        <button
          key={i}
          type="button"
          tabIndex={-1}
          className="l-ripple-cell"
          onClick={() => ripple(i)}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse" && !prefersReducedMotion()) {
              animate(event.currentTarget, { scale: [1, 1.4, 1], duration: 500, ease: "outQuad" });
            }
          }}
        />
      ))}
    </div>
  );
}
