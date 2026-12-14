import { animate, utils } from "animejs";
import { useEffect, type RefObject } from "react";

/** Motion needs a real browser: skip with reduced motion, or where IntersectionObserver is missing (tests). */
function motionAllowed(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  if (typeof IntersectionObserver === "undefined") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Plans page motion: cards rise in (gsap), prices count up (anime.js), cards tilt toward the pointer (anime.js),
 * and comparison rows slide in as they reach the screen (gsap).
 */
export function usePlansMotion(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !motionAllowed()) return;

    let ctx: { revert: () => void } | null = null;
    let disposed = false;
    void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(([{ default: gsap }, { ScrollTrigger }]) => {
      if (disposed) return;
      gsap.registerPlugin(ScrollTrigger);
      ctx = gsap.context(() => {
        gsap.from(".plan-slot", {
          y: 80,
          rotateX: -20,
          opacity: 0,
          transformPerspective: 1000,
          transformOrigin: "50% 100%",
          duration: 1.1,
          ease: "power3.out",
          stagger: 0.14,
          delay: 0.15,
        });
        gsap.from(".plans-hero [data-rise]", { y: 36, opacity: 0, duration: 0.9, ease: "power3.out", stagger: 0.1 });
        gsap.utils.toArray<HTMLElement>(".plans-table tbody tr").forEach((row) => {
          gsap.from(row, {
            x: -24,
            opacity: 0,
            duration: 0.6,
            ease: "power2.out",
            scrollTrigger: { trigger: row, start: "top 94%", once: true },
          });
        });
        gsap.from(".plans-fair", {
          y: 60,
          opacity: 0,
          scale: 0.96,
          duration: 1,
          ease: "power3.out",
          scrollTrigger: { trigger: ".plans-fair", start: "top 88%", once: true },
        });
      }, root);
    });

    // Prices count up from zero. The real number is already in the page, so nothing breaks if this never runs.
    const counters = Array.from(root.querySelectorAll<HTMLElement>("[data-count]"));
    const counts = counters.map((el) => {
      const target = Number(el.dataset.count ?? "0");
      if (!target) return null;
      const state = { value: 0 };
      el.textContent = "0";
      return animate(state, {
        value: target,
        duration: 1400,
        delay: 450,
        ease: "outExpo",
        modifier: utils.round(0),
        onUpdate: () => {
          el.textContent = String(state.value);
        },
        onComplete: () => {
          el.textContent = String(target);
        },
      });
    });

    // Pointer tilt, mouse only.
    const cards = Array.from(root.querySelectorAll<HTMLElement>(".plan-card"));
    const tilts = cards.map((card) => {
      const onMove = (event: PointerEvent) => {
        if (event.pointerType !== "mouse") return;
        const rect = card.getBoundingClientRect();
        const px = (event.clientX - rect.left) / rect.width - 0.5;
        const py = (event.clientY - rect.top) / rect.height - 0.5;
        animate(card, { rotateY: px * 10, rotateX: -py * 8, translateY: -6, duration: 300, ease: "outQuad" });
      };
      const onLeave = () => {
        animate(card, { rotateY: 0, rotateX: 0, translateY: 0, duration: 700, ease: "outElastic(1, .6)" });
      };
      card.addEventListener("pointermove", onMove);
      card.addEventListener("pointerleave", onLeave);
      return () => {
        card.removeEventListener("pointermove", onMove);
        card.removeEventListener("pointerleave", onLeave);
      };
    });

    return () => {
      tilts.forEach((fn) => fn());
      counts.forEach((run) => run?.revert());
      counters.forEach((el) => {
        el.textContent = el.dataset.count ?? el.textContent;
      });
      disposed = true;
      ctx?.revert();
    };
  }, [rootRef]);
}

