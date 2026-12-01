import { animate, stagger } from "animejs";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "./scene/env";

gsap.registerPlugin(ScrollTrigger);

/** 0 at the top of the hero, 1 once it has scrolled out. The hero scene reads this each frame. */
export function useHeroScroll(heroRef: RefObject<HTMLElement | null>): RefObject<number> {
  const progress = useRef(0);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || prefersReducedMotion()) return;
    const trigger = ScrollTrigger.create({
      trigger: hero,
      start: "top top",
      end: "bottom top",
      onUpdate: (self) => {
        progress.current = self.progress;
      },
    });
    return () => trigger.kill();
  }, [heroRef]);
  return progress;
}

/**
 * Hero entrance with anime.js. Elements marked data-intro-line slide up out of a mask;
 * elements marked data-intro-item fade up. Nothing is hidden unless this hook runs first.
 */
export function useHeroIntro(rootRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    const lines = root.querySelectorAll<HTMLElement>("[data-intro-line]");
    const items = root.querySelectorAll<HTMLElement>("[data-intro-item]");
    root.dataset.intro = "pending";
    const finish = () => {
      delete root.dataset.intro;
    };
    const safety = window.setTimeout(finish, 3000);
    const slide = animate(lines, {
      translateY: ["110%", "0%"],
      duration: 1000,
      delay: stagger(110),
      ease: "outExpo",
    });
    const fade = animate(items, {
      translateY: [24, 0],
      opacity: [0, 1],
      duration: 800,
      delay: stagger(90, { start: 350 }),
      ease: "outQuad",
      onComplete: finish,
    });
    return () => {
      window.clearTimeout(safety);
      slide.revert();
      fade.revert();
      finish();
    };
  }, [rootRef]);
}

/** Buttons marked data-magnetic lean toward a mouse pointer. Skipped on touch and with reduced motion. */
export function useMagnetic(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion() || !window.matchMedia("(hover: hover)").matches) return;
    const targets = Array.from(root.querySelectorAll<HTMLElement>("[data-magnetic]"));
    const cleanups = targets.map((el) => {
      const onMove = (event: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        animate(el, {
          translateX: (event.clientX - (rect.left + rect.width / 2)) * 0.25,
          translateY: (event.clientY - (rect.top + rect.height / 2)) * 0.35,
          duration: 300,
          ease: "outQuad",
        });
      };
      const onLeave = () => {
        animate(el, { translateX: 0, translateY: 0, duration: 700, ease: "outElastic(1, .5)" });
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);
      return () => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
      };
    });
    return () => cleanups.forEach((fn) => fn());
  }, [rootRef]);
}
