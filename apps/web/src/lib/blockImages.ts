import type { Question } from "../types";
import { IMAGES_PER_BLOCK_MAX } from "./limits";

/** One picture of a title-and-description block gallery. */
export type BlockImage = { url: string; alt?: string; caption?: string };

/**
 * The gallery of a title-and-description block. `settings.images` wins when it
 * is present (even when empty, meaning the owner removed every image); older
 * blocks that only carry the single `imageUrl` read as a one-image gallery.
 */
export function getBlockImages(
  q: Pick<Question, "settings" | "imageUrl" | "imageCaption">,
): BlockImage[] {
  const stored = (q.settings as { images?: unknown } | undefined)?.images;
  if (Array.isArray(stored)) {
    const out: BlockImage[] = [];
    for (const item of stored) {
      if (!item || typeof item !== "object") continue;
      const { url, alt, caption } = item as Record<string, unknown>;
      if (typeof url !== "string" || url === "") continue;
      out.push({
        url,
        ...(typeof alt === "string" && alt ? { alt } : {}),
        ...(typeof caption === "string" && caption ? { caption } : {}),
      });
    }
    return out.slice(0, IMAGES_PER_BLOCK_MAX);
  }
  if (q.imageUrl) {
    return [{ url: q.imageUrl, ...(q.imageCaption ? { caption: q.imageCaption } : {}) }];
  }
  return [];
}

/** Next index after moving `delta` steps, looping at both ends. */
export function wrapIndex(index: number, length: number, delta: number): number {
  if (length <= 0) return 0;
  return (((index + delta) % length) + length) % length;
}

/** Screen-reader position text, e.g. "Image 2 of 5". */
export function imagePosition(index: number, length: number): string {
  return `Image ${index + 1} of ${length}`;
}

/**
 * Direction of a horizontal swipe: +1 (next) for a swipe to the left, -1 (previous)
 * for a swipe to the right, 0 when too short or mostly vertical (a page scroll).
 */
export function swipeDelta(dx: number, dy: number, threshold = 40): -1 | 0 | 1 {
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.2) return 0;
  return dx < 0 ? 1 : -1;
}

/** Move one item of a list; out-of-range moves return the list unchanged. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}
