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

/** Scroll reveal with gsap: items marked .reveal rise in as groups, staggered. Visible by default without JS or with reduced motion. */
export function useScrollReveals(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      const items = gsap.utils.toArray<HTMLElement>(".reveal");
      gsap.set(items, { opacity: 0, y: 44 });
      ScrollTrigger.batch(items, {
        start: "top 90%",
        once: true,
        onEnter: (batch) =>
          gsap.to(batch, { opacity: 1, y: 0, duration: 0.9, stagger: 0.09, ease: "power3.out", overwrite: true }),
      });
    }, root);
    // Fonts change line heights, so re-measure once they are in.
    void document.fonts?.ready.then(() => ScrollTrigger.refresh());
    return () => ctx.revert();
  }, [rootRef]);
}

/** The feature marquee loops with gsap and speeds up, reverses and skews with scroll velocity. */
export function useMarquee(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    const track = root?.querySelector<HTMLElement>(".l-marquee-track");
    if (!root || !track || prefersReducedMotion()) return;
    const loop = gsap.to(track, { xPercent: -50, duration: 36, ease: "none", repeat: -1 });
    const skew = gsap.quickTo(track, "skewX", { duration: 0.4, ease: "power3" });
    const trigger = ScrollTrigger.create({
      start: 0,
      end: "max",
      onUpdate: (self) => {
        const velocity = self.getVelocity();
        skew(gsap.utils.clamp(-10, 10, -velocity / 250));
        loop.timeScale(self.direction * (1 + Math.min(5, Math.abs(velocity) / 500)));
      },
    });
    const settle = () => {
      skew(0);
      gsap.to(loop, { timeScale: 1, duration: 0.8, overwrite: true });
    };
    ScrollTrigger.addEventListener("scrollEnd", settle);
    return () => {
      ScrollTrigger.removeEventListener("scrollEnd", settle);
      trigger.kill();
      loop.kill();
      gsap.set(track, { clearProps: "transform" });
    };
  }, [rootRef]);
}

/** Scrubbed parallax and section "curtains" with gsap ScrollTrigger. */
export function useScrollScenery(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      const hero = { trigger: ".l-hero", start: "top top", end: "bottom top", scrub: true };
      gsap.to(".l-hero-copy", { y: -70, ease: "none", scrollTrigger: hero });
      gsap.to(".l-stage-disc", { scale: 1.14, rotate: 25, ease: "none", scrollTrigger: hero });

      gsap.fromTo(
        ".l-rupee",
        { yPercent: 18, rotate: -8 },
        {
          yPercent: -18,
          rotate: 8,
          ease: "none",
          scrollTrigger: { trigger: ".l-india", start: "top bottom", end: "bottom top", scrub: true },
        },
      );

      for (const selector of [".l-india", ".l-close"]) {
        gsap.fromTo(
          selector,
          { scale: 0.92, borderRadius: 56 },
          {
            scale: 1,
            borderRadius: 0,
            transformOrigin: "50% 0%",
            ease: "none",
            scrollTrigger: { trigger: selector, start: "top bottom", end: "top 25%", scrub: true },
          },
        );
      }
    }, root);
    return () => ctx.revert();
  }, [rootRef]);
}
