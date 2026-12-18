/** True when the visitor asked for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * After moving to another section: bring the top of the header/section card to the top of the viewport
 * (smooth, or instant under reduced motion) and focus the section heading without a second scroll.
 */
export function scrollToSectionTop(card: HTMLElement | null, heading: HTMLElement | null): void {
  if (card) card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  heading?.focus({ preventScroll: true });
}
