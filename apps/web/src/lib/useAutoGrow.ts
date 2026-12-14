import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Fraction of the viewport height a growing field may take before it scrolls internally. */
export const AUTO_GROW_MAX_VH = 0.6;

/**
 * Sizes a textarea to its content: at least `minRows` lines, at most `maxPx`, with internal
 * scrolling beyond that. Keeps the page scroll position so the layout does not jump.
 */
export function fitToContent(el: HTMLTextAreaElement, maxPx: number, minRows = 2): void {
  const style = window.getComputedStyle(el);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 20;
  const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  const border = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  const minPx = Math.ceil(line * minRows + padding + border);
  const scrollY = window.scrollY;
  el.style.height = "auto";
  const full = el.scrollHeight + border;
  const height = Math.max(minPx, Math.min(full, maxPx));
  el.style.height = `${height}px`;
  el.style.overflowY = full > maxPx ? "auto" : "hidden";
  if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY });
}

/**
 * Keeps the caret visible above the on-screen keyboard. With visualViewport (mobile), the
 * visible area excludes the keyboard; when the caret sits at the end of the text (the usual
 * typing case) the field's bottom edge is where it is.
 */
export function keepCaretVisible(el: HTMLTextAreaElement | HTMLInputElement): void {
  const vv = window.visualViewport;
  const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const visibleTop = vv ? vv.offsetTop : 0;
  const rect = el.getBoundingClientRect();
  const atEnd = (el.selectionEnd ?? el.value.length) >= el.value.length;
  const caretY = atEnd ? Math.min(rect.bottom, rect.top + el.clientHeight) : rect.top + 24;
  if (caretY > visibleBottom - 8) {
    window.scrollBy({ top: caretY - visibleBottom + 24 });
  } else if (rect.top < visibleTop) {
    el.scrollIntoView({ block: "nearest" });
  }
}

/**
 * Auto-grows a textarea to fit `value` (min 2 rows, max ~60vh) and keeps the caret visible while
 * typing on mobile. Works with fields that mount later (it re-measures whenever the element,
 * value or width changes).
 */
export function useAutoGrow(
  ref: RefObject<HTMLTextAreaElement | HTMLInputElement | null>,
  value: string,
  opts: { minRows?: number } = {},
): void {
  const minRows = opts.minRows ?? 2;
  const last = useRef<{ el: Element | null; value: string; width: number }>({ el: null, value: "", width: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!(el instanceof HTMLTextAreaElement)) return;
    const width = el.clientWidth;
    const prev = last.current;
    if (prev.el === el && prev.value === value && prev.width === width) return;
    last.current = { el, value, width };
    fitToContent(el, Math.round(window.innerHeight * AUTO_GROW_MAX_VH), minRows);
  });

  useEffect(() => {
    function refit() {
      const el = ref.current;
      if (el instanceof HTMLTextAreaElement) {
        fitToContent(el, Math.round(window.innerHeight * AUTO_GROW_MAX_VH), minRows);
      }
    }
    function onFocusOrInput(e: Event) {
      const el = ref.current;
      if (el && e.target === el) requestAnimationFrame(() => keepCaretVisible(el));
    }
    window.addEventListener("resize", refit);
    window.visualViewport?.addEventListener("resize", refit);
    document.addEventListener("focusin", onFocusOrInput);
    document.addEventListener("input", onFocusOrInput);
    return () => {
      window.removeEventListener("resize", refit);
      window.visualViewport?.removeEventListener("resize", refit);
      document.removeEventListener("focusin", onFocusOrInput);
      document.removeEventListener("input", onFocusOrInput);
    };
  }, [ref, minRows]);
}
