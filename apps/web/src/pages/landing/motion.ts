import { useEffect, useRef, type RefObject } from "react";
import { loadAnime, loadGsap, runDeferred } from "./defer";
import { prefersReducedMotion } from "./scene/env";

// gsap, ScrollTrigger and anime.js are loaded after first paint (see defer.ts), each in its own chunk.
// Until then the page is plain, fully visible HTML; every hook below only enhances it.

/** 0 at the top of the hero, 1 once it has scrolled out. The hero scene reads this each frame. */
export function useHeroScroll(heroRef: RefObject<HTMLElement | null>): RefObject<number> {
  const progress = useRef(0);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const { ScrollTrigger } = await loadGsap();
      const trigger = ScrollTrigger.create({
        trigger: hero,
        start: "top top",
        end: "bottom top",
        onUpdate: (self) => {
          progress.current = self.progress;
        },
      });
      return () => trigger.kill();
    });
  }, [heroRef]);
  return progress;
}

/** Buttons marked data-magnetic lean toward a mouse pointer. Skipped on touch and with reduced motion. */
export function useMagnetic(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion() || !window.matchMedia("(hover: hover)").matches) return;
    return runDeferred(async () => {
      const { animate } = await loadAnime();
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
    });
  }, [rootRef]);
}

/** Scroll reveal with gsap: items marked .reveal rise in as groups, staggered. Visible by default without JS or with reduced motion. */
export function useScrollReveals(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const { gsap, ScrollTrigger } = await loadGsap();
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
    });
  }, [rootRef]);
}

/** The feature marquee loops with gsap and speeds up, reverses and skews with scroll velocity. */
export function useMarquee(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    const track = root?.querySelector<HTMLElement>(".l-marquee-track");
    if (!root || !track || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const { gsap, ScrollTrigger } = await loadGsap();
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
    });
  }, [rootRef]);
}

/** Scrubbed parallax and section "curtains" with gsap ScrollTrigger. */
export function useScrollScenery(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const { gsap } = await loadGsap();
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
    });
  }, [rootRef]);
}

/**
 * Cards fly in one by one, scrubbed with the scroll: they tumble up from below with a tilt and settle with a
 * wobble (back-out ease). Hovering a card makes it wiggle (anime.js on the inner element, so it does not fight gsap).
 */
export function useCardPops(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const [{ gsap }, { animate }] = await Promise.all([loadGsap(), loadAnime()]);
      const ctx = gsap.context(() => {
        gsap.utils.toArray<HTMLElement>(".l-card").forEach((card, i) => {
          const dir = i % 2 === 0 ? -1 : 1;
          gsap.fromTo(
            card,
            {
              opacity: 0,
              y: 110,
              rotateX: -45,
              rotateY: dir * 18,
              rotateZ: dir * 6,
              scale: 0.85,
              transformPerspective: 900,
              transformOrigin: "50% 100%",
            },
            {
              opacity: 1,
              y: 0,
              rotateX: 0,
              rotateY: 0,
              rotateZ: 0,
              scale: 1,
              ease: "back.out(1.7)",
              scrollTrigger: { trigger: card, start: "top 100%", end: "top 78%", scrub: 0.6 },
            },
          );
        });
      }, root);

      const inners = Array.from(root.querySelectorAll<HTMLElement>(".l-card-inner"));
      const cleanups = inners.map((inner) => {
        const onEnter = (event: PointerEvent) => {
          if (event.pointerType !== "mouse") return;
          animate(inner, {
            rotate: [0, -3, 2.5, -1.5, 0],
            scale: [1, 1.05, 1.03, 1.045, 1.03],
            duration: 700,
            ease: "outQuad",
          });
        };
        const onLeave = () => {
          animate(inner, { rotate: 0, scale: 1, duration: 500, ease: "outElastic(1, .6)" });
        };
        inner.addEventListener("pointerenter", onEnter);
        inner.addEventListener("pointerleave", onLeave);
        return () => {
          inner.removeEventListener("pointerenter", onEnter);
          inner.removeEventListener("pointerleave", onLeave);
        };
      });
      return () => {
        cleanups.forEach((fn) => fn());
        ctx.revert();
      };
    });
  }, [rootRef]);
}

/** The closing heading, text and buttons pop in one by one with an elastic bounce. */
export function usePopWords(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    return runDeferred(async () => {
      const { gsap } = await loadGsap();
      const ctx = gsap.context(() => {
        const items = gsap.utils.toArray<HTMLElement>(".l-pop");
        if (items.length === 0) return;
        gsap.fromTo(
          items,
          { y: 90, rotate: (i: number) => (i % 2 === 0 ? -9 : 9), scale: 0.6, opacity: 0, transformOrigin: "50% 100%" },
          {
            y: 0,
            rotate: 0,
            scale: 1,
            opacity: 1,
            duration: 1.2,
            ease: "elastic.out(1, 0.55)",
            stagger: 0.11,
            scrollTrigger: { trigger: ".l-close", start: "top 55%", once: true },
          },
        );
      }, root);
      return () => ctx.revert();
    });
  }, [rootRef]);
}

/**
 * Footer curtain: the footer is pinned behind the page (CSS) and is uncovered as the last section scrolls away.
 * The giant wordmark rises letter by letter out of a blur.
 */
export function useFooterReveal(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    const footer = root?.querySelector<HTMLElement>(".l-footer");
    if (!root || !footer) return;
    root.dataset.footerFx = "on";
    const stop = prefersReducedMotion()
      ? undefined
      : runDeferred(async () => {
          const { gsap, ScrollTrigger } = await loadGsap();
          ScrollTrigger.refresh();
          const ctx = gsap.context(() => {
            gsap.fromTo(
              ".l-footer-letter",
              { yPercent: 115, opacity: 0, filter: "blur(16px)" },
              {
                yPercent: 0,
                opacity: 1,
                filter: "blur(0px)",
                duration: 1.3,
                ease: "power4.out",
                stagger: 0.1,
                scrollTrigger: { trigger: ".l-close", start: "bottom 60%", toggleActions: "play none none reverse" },
              },
            );
          }, root);
          return () => ctx.revert();
        });
    return () => {
      stop?.();
      delete root.dataset.footerFx;
    };
  }, [rootRef]);
}
