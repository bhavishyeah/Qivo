import type { Draggable } from "animejs";
import { useEffect, useRef } from "react";
import { loadAnime, runDeferred } from "./defer";
import { prefersReducedMotion } from "./scene/env";

const CHIPS: ReadonlyArray<{ label: string; tone: string; x: number; y: number; round?: boolean }> = [
  { label: "\u20B9200", tone: "leaf", x: 8, y: 14, round: true },
  { label: "UPI", tone: "sand", x: 52, y: 8 },
  { label: "UTR", tone: "milk", x: 70, y: 38 },
  { label: "QR", tone: "leaf", x: 14, y: 52, round: true },
  { label: "12 seats", tone: "sand", x: 40, y: 66 },
  { label: "CSV", tone: "milk", x: 74, y: 76 },
];

/** A little tray of payment chips. Drag them around: anime.js draggables that spring back when thrown (loaded after first paint). */
export default function CoinPlayground() {
  const tray = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tray.current;
    if (!el || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const { animate, createDraggable, createSpring, stagger } = await loadAnime();
      const chips = Array.from(el.querySelectorAll<HTMLElement>(".l-chip"));
      const draggables: Draggable[] = chips.map((chip) =>
        createDraggable(chip, {
          container: el,
          releaseEase: createSpring({ stiffness: 90, damping: 8 }),
          containerFriction: 0.6,
          cursor: { onHover: "grab", onGrab: "grabbing" },
          onGrab: () => {
            animate(chip, { scale: 1.12, rotate: 6, duration: 250, ease: "outBack" });
          },
          onRelease: () => {
            animate(chip, { scale: 1, rotate: 0, duration: 600, ease: "outElastic(1, .5)" });
          },
        }),
      );
      // Drop the chips in once the tray is on screen.
      const drop = animate(chips, {
        translateY: [-160, 0],
        opacity: [0, 1],
        rotate: [() => Math.random() * 40 - 20, 0],
        delay: stagger(110),
        duration: 1100,
        ease: "outBounce",
        autoplay: false,
      });
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting) return;
          drop.play();
          observer.disconnect();
        },
        { threshold: 0.35 },
      );
      observer.observe(el);
      chips.forEach((chip) => (chip.style.opacity = "0"));
      return () => {
        observer.disconnect();
        drop.revert();
        draggables.forEach((d) => d.revert());
      };
    });
  }, []);

  return (
    <div className="l-tray" ref={tray} aria-hidden="true">
      <p className="l-tray-hint">Drag the chips</p>
      {CHIPS.map((chip) => (
        <span
          key={chip.label}
          className={`l-chip l-chip-${chip.tone}${chip.round ? " is-round" : ""}`}
          style={{ left: `${chip.x}%`, top: `${chip.y}%` }}
        >
          {chip.label}
        </span>
      ))}
    </div>
  );
}
