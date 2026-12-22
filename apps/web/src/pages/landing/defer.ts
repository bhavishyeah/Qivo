import { useEffect, useState } from "react";

/**
 * Heavy landing code (three.js, gsap, anime.js) must not compete with the first paint.
 * `afterFirstPaint()` resolves on whichever comes first: the first user interaction, or
 * 1.2 s after load, run from an idle callback (waiting at most 400 ms more for the browser to be idle).
 */
const IDLE_DELAY_MS = 1200;
const IDLE_TIMEOUT_MS = 400;
const INTERACTIONS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

let gate: Promise<void> | null = null;

export function afterFirstPaint(): Promise<void> {
  if (gate) return gate;
  gate = new Promise<void>((resolve) => {
    if (typeof window === "undefined") {
      resolve();
      return;
    }
    let timer: number | undefined;
    const done = () => {
      window.clearTimeout(timer);
      INTERACTIONS.forEach((name) => window.removeEventListener(name, done));
      resolve();
    };
    INTERACTIONS.forEach((name) => window.addEventListener(name, done, { passive: true, once: true }));
    const arm = () => {
      timer = window.setTimeout(() => {
        if (typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(done, { timeout: IDLE_TIMEOUT_MS });
        } else {
          done();
        }
      }, IDLE_DELAY_MS);
    };
    if (document.readyState === "complete") arm();
    else window.addEventListener("load", arm, { once: true });
  });
  return gate;
}

/** False on the first render, true once the first-paint gate has opened. */
export function useAfterFirstPaint(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void afterFirstPaint().then(() => {
      if (live) setOpen(true);
    });
    return () => {
      live = false;
    };
  }, []);
  return open;
}

let queue: Promise<void> = Promise.resolve();
const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Runs `setup` once the gate has opened (skipped if stopped before then). Its returned cleanup runs on
 * stop, or straight away if stopped while `setup` was still loading. Decorative code: failures are swallowed.
 */
export function runDeferred(setup: () => Promise<void | (() => void)>): () => void {
  let cancelled = false;
  let cleanup: void | (() => void);
  void afterFirstPaint()
    .then(() => {
      // One set-up per task, in order, so the effects together never form one long task.
      const turn = queue.then(yieldToMain).then(() => (cancelled ? undefined : setup()));
      queue = turn.then(
        () => undefined,
        () => undefined,
      );
      return turn;
    })
    .then((fn) => {
      if (cancelled) fn?.();
      else cleanup = fn;
    })
    .catch(() => undefined);
  return () => {
    cancelled = true;
    cleanup?.();
  };
}

/** gsap and ScrollTrigger, in their own chunk, loaded on first use. */
export function loadGsap() {
  return Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(([core, trigger]) => {
    core.default.registerPlugin(trigger.ScrollTrigger);
    return { gsap: core.default, ScrollTrigger: trigger.ScrollTrigger };
  });
}

/** anime.js, in its own chunk, loaded on first use. */
export function loadAnime() {
  return import("animejs");
}
