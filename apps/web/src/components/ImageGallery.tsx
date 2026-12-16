import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { imagePosition, swipeDelta, wrapIndex, type BlockImage } from "../lib/blockImages";

/**
 * Pictures of a title-and-description block. One image renders responsively with
 * its caption; two or more become a carousel (previous/next, dots, swipe, arrow
 * keys) inside a fixed 16:10 box so the page does not jump while browsing.
 */
export function ImageGallery({ images, label }: { images: BlockImage[]; label?: string }) {
  const [index, setIndex] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const count = images.length;
  const current = images[Math.min(index, count - 1)];

  // Warm the next picture so a tap on "Next" shows it at once.
  useEffect(() => {
    if (count < 2) return;
    const next = images[wrapIndex(index, count, 1)];
    if (next) new Image().src = next.url;
  }, [images, index, count]);

  if (!current) return null;

  if (count === 1) {
    return (
      <figure className="block-gallery block-gallery-single">
        <img src={current.url} alt={current.alt || current.caption || label || ""} loading="lazy" />
        {current.caption ? <figcaption>{current.caption}</figcaption> : null}
      </figure>
    );
  }

  const go = (delta: number) => setIndex((i) => wrapIndex(i, count, delta));
  const hasCaptions = images.some((i) => i.caption);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
  }
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    start.current = { x: e.clientX, y: e.clientY };
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const delta = swipeDelta(e.clientX - s.x, e.clientY - s.y);
    if (delta !== 0) go(delta);
  }

  return (
    <section className="block-gallery" role="group" aria-roledescription="carousel" aria-label={label ? `${label} images` : "Image gallery"}>
      <div
        className="block-gallery-viewport"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { start.current = null; }}
      >
        <img
          key={current.url + index}
          className="block-gallery-img"
          src={current.url}
          alt={current.alt || current.caption || `${label || "Gallery"} image ${index + 1}`}
          draggable={false}
        />
        <button type="button" className="block-gallery-nav is-prev" aria-label="Previous image" onClick={() => go(-1)}>
          <span aria-hidden="true">{"\u2039"}</span>
        </button>
        <button type="button" className="block-gallery-nav is-next" aria-label="Next image" onClick={() => go(1)}>
          <span aria-hidden="true">{"\u203A"}</span>
        </button>
      </div>
      {hasCaptions ? <p className="block-gallery-caption">{current.caption ?? ""}</p> : null}
      <div className="block-gallery-dots">
        {images.map((img, i) => (
          <button
            key={img.url + i}
            type="button"
            className={`block-gallery-dot${i === index ? " is-current" : ""}`}
            aria-label={`Show ${imagePosition(i, count).toLowerCase()}`}
            aria-current={i === index ? "true" : undefined}
            onClick={() => setIndex(i)}
          />
        ))}
      </div>
      <p className="sr-only" aria-live="polite">{imagePosition(index, count)}</p>
    </section>
  );
}
