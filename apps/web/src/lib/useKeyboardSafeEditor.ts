import { useEffect, useState, type RefObject } from "react";
import { CARD_TOP_GAP, computeCardTargetScroll, computeFocusScrollDelta, computeKeyboardHeight } from "./keyboardSafe";
const NARROW = "(max-width: 768px)";
const EDITABLE = "input, textarea, [contenteditable='true']";
function isNarrow(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
}
function isCoarsePointer(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
/** Bottom edge of the sticky editor header (top bar and tabs), 0 when nothing is stuck. */
export function stickyHeaderBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll<HTMLElement>(".editor-topnav, .editor-tabs")) {
    const position = window.getComputedStyle(el).position;
    if (position !== "sticky" && position !== "fixed") continue;
    bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
  }
  return Math.max(0, Math.round(bottom));
}
/**
 * Phones: when a question becomes active, scroll its top just below the sticky header; while the
 * on-screen keyboard is open keep the focused field above it. Returns the keyboard height, used
 * for a bottom spacer so the last question can scroll above the keyboard.
 */
export function useKeyboardSafeEditor(activeId: string | null, canvasRef: RefObject<HTMLElement | null>): number {
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // Keep the measured header height available to CSS (scroll-margin-top).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const apply = () => canvas.style.setProperty("--editor-sticky-top", `${stickyHeaderBottom() + CARD_TOP_GAP}px`);
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  });
  // Active card: top just below the header.
  useEffect(() => {
    if (!activeId || !isNarrow()) return;
    let second = 0;
    // Two frames: the previously open card has collapsed and the new one has expanded by then.
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const card = canvasRef.current?.querySelector<HTMLElement>(`[data-question-id="${CSS.escape(activeId)}"]`);
        if (!card) return;
        const target = computeCardTargetScroll({
          cardTop: card.getBoundingClientRect().top,
          scrollY: window.scrollY,
          headerBottom: stickyHeaderBottom(),
          maxScroll: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
        });
        window.scrollTo({ top: target, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [activeId, canvasRef]);
  // Keyboard open/close and focus changes.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let frame = 0;
    const keepFocusedVisible = () => {
      const el = document.activeElement as HTMLElement | null;
      // Touch phones only: desktop zoom or pinch-zoom also shrinks the visual viewport.
      if (!isNarrow() || !isCoarsePointer()) return;
      if (!el || !el.matches(EDITABLE) || !el.closest("[data-question-id], .editor-section, .editor-canvas-with-toolbar")) return;
      const rect = el.getBoundingClientRect();
      const delta = computeFocusScrollDelta({
        fieldTop: rect.top,
        fieldBottom: rect.bottom,
        visibleTop: Math.max(vv.offsetTop, stickyHeaderBottom()),
        visibleBottom: vv.offsetTop + vv.height,
      });
      if (delta !== 0) window.scrollBy({ top: delta, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    };
    const onViewport = () => {
      const next = !isNarrow() || !isCoarsePointer() ? 0 : computeKeyboardHeight({ innerHeight: window.innerHeight, vvHeight: vv.height, vvOffsetTop: vv.offsetTop });
      setKeyboardHeight((prev) => (prev === next ? prev : next));
      cancelAnimationFrame(frame);
      // Only chase the caret while the keyboard is really open (shrink >= KEYBOARD_MIN_HEIGHT).
      if (next > 0) frame = requestAnimationFrame(keepFocusedVisible);
    };
    const onFocusIn = () => {
      cancelAnimationFrame(frame);
      // The keyboard animates in after focus; the viewport resize handler re-checks.
      frame = requestAnimationFrame(keepFocusedVisible);
    };
    vv.addEventListener("resize", onViewport);
    vv.addEventListener("scroll", onViewport);
    document.addEventListener("focusin", onFocusIn);
    onViewport();
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", onViewport);
      vv.removeEventListener("scroll", onViewport);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);
  return keyboardHeight;
}
