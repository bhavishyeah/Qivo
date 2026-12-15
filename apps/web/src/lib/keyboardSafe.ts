/**
 * Mobile editing: keep the open question card and the focused field above the on-screen keyboard.
 * The pure helpers take rects and viewport numbers so they can be unit tested without a browser.
 */
/** Gap kept between the sticky header and the top of the active card. */
export const CARD_TOP_GAP = 8;
/** Visual viewport shrink (px) below which we treat the keyboard as closed (browser toolbars). */
export const KEYBOARD_MIN_HEIGHT = 120;
/** Scroll position that puts the top of a card just below the sticky header. */
export function computeCardTargetScroll(input: {
  cardTop: number;
  scrollY: number;
  headerBottom: number;
  gap?: number;
  maxScroll?: number;
}): number {
  const gap = input.gap ?? CARD_TOP_GAP;
  const target = input.scrollY + input.cardTop - (input.headerBottom + gap);
  const capped = input.maxScroll === undefined ? target : Math.min(target, input.maxScroll);
  return Math.max(0, Math.round(capped));
}
/**
 * How far to scroll (positive = down) so a field sits inside the visible area, between the
 * sticky header and the top of the keyboard. 0 when it is already inside.
 */
export function computeFocusScrollDelta(input: {
  fieldTop: number;
  fieldBottom: number;
  visibleTop: number;
  visibleBottom: number;
  margin?: number;
}): number {
  const margin = input.margin ?? 12;
  const top = input.visibleTop + margin;
  const bottom = input.visibleBottom - margin;
  const height = input.fieldBottom - input.fieldTop;
  // A field taller than the visible area: show its top, the caret handles the rest.
  if (height > bottom - top) return Math.round(input.fieldTop - top);
  if (input.fieldBottom > bottom) return Math.round(input.fieldBottom - bottom);
  if (input.fieldTop < top) return Math.round(input.fieldTop - top);
  return 0;
}
/** Keyboard height from the visual viewport (0 when closed or when the layout viewport resized instead). */
export function computeKeyboardHeight(input: {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
}): number {
  const h = Math.round(input.innerHeight - input.vvHeight - input.vvOffsetTop);
  return h >= KEYBOARD_MIN_HEIGHT ? h : 0;
}
