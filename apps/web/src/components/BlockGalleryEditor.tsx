import { useEffect, useRef, useState, type DragEvent } from "react";
import { IMAGES_PER_BLOCK_MAX, IMAGE_CAPTION_MAX } from "../lib/limits";
import { imagePosition, moveItem, type BlockImage } from "../lib/blockImages";
import { validateImageFile } from "../lib/upload";

const ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

/**
 * Editor for the pictures of a title-and-description block: add several images,
 * reorder them (buttons or drag), remove them and give each a caption and alt text.
 */
export function BlockGalleryEditor({
  images,
  onChange,
  upload,
}: {
  images: BlockImage[];
  onChange: (images: BlockImage[]) => void;
  upload: (file: File, onProgress: (percent: number) => void) => Promise<string>;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const latest = useRef(images);
  useEffect(() => { latest.current = images; }, [images]);
  const dragFrom = useRef<number | null>(null);
  const [selected, setSelected] = useState(0);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState<number | null>(null);

  const count = images.length;
  const sel = Math.min(selected, Math.max(0, count - 1));
  const current = images[sel];
  const full = count >= IMAGES_PER_BLOCK_MAX;

  function commit(next: BlockImage[]) {
    latest.current = next;
    onChange(next);
  }

  async function addFiles(files: File[]) {
    setError("");
    const room = IMAGES_PER_BLOCK_MAX - latest.current.length;
    const chosen = files.slice(0, Math.max(0, room));
    const problems: string[] = [];
    if (files.length > chosen.length) problems.push(`Only ${IMAGES_PER_BLOCK_MAX} images fit in one block.`);
    for (const file of chosen) {
      const problem = validateImageFile(file);
      if (problem) { problems.push(`${file.name}: ${problem}`); continue; }
      setPercent(0);
      try {
        const url = await upload(file, setPercent);
        commit([...latest.current, { url }]);
        setSelected(latest.current.length - 1);
      } catch (err) {
        problems.push(err instanceof Error ? err.message : "Upload failed. Please try again.");
      }
    }
    setPercent(null);
    if (problems.length > 0) setError(problems.join(" "));
  }

  function patch(index: number, change: Partial<BlockImage>) {
    commit(latest.current.map((img, i) => {
      if (i !== index) return img;
      const merged = { ...img, ...change };
      if (!merged.alt) delete merged.alt;
      if (!merged.caption) delete merged.caption;
      return merged;
    }));
  }

  function move(from: number, to: number) {
    commit(moveItem(latest.current, from, to));
    setSelected(to);
  }

  function remove(index: number) {
    commit(latest.current.filter((_, i) => i !== index));
    setSelected(Math.max(0, Math.min(index, latest.current.length - 1)));
  }

  function onDrop(e: DragEvent<HTMLElement>, to: number) {
    e.preventDefault();
    e.stopPropagation();
    const from = dragFrom.current;
    dragFrom.current = null;
    setDragOver(null);
    if (from !== null && from !== to) move(from, to);
  }

  return (
    <div className="block-gallery-editor" onClick={(e) => e.stopPropagation()} data-testid="block-gallery-editor">
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        multiple
        accept={ACCEPT}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) void addFiles(files);
        }}
      />
      {count > 0 ? (
        <ul className="block-gallery-strip" aria-label="Images in this block">
          {images.map((img, i) => (
            <li
              key={img.url + i}
              className={dragOver === i ? "is-drop" : undefined}
              draggable
              onDragStart={(e) => { e.stopPropagation(); dragFrom.current = i; e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(i); }}
              onDragLeave={() => setDragOver((v) => (v === i ? null : v))}
              onDrop={(e) => onDrop(e, i)}
              onDragEnd={() => { dragFrom.current = null; setDragOver(null); }}
            >
              <button
                type="button"
                className={`block-gallery-thumb${i === sel ? " is-selected" : ""}`}
                aria-label={imagePosition(i, count)}
                aria-pressed={i === sel}
                onClick={() => setSelected(i)}
              >
                <img src={img.url} alt="" draggable={false} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {current ? (
        <div className="block-gallery-detail">
          <div className="block-gallery-actions">
            <strong className="block-gallery-pos">{imagePosition(sel, count)}</strong>
            <button type="button" className="editor-icon-btn" aria-label="Move image left" title="Move left" disabled={sel === 0} onClick={() => move(sel, sel - 1)}>{"\u2190"}</button>
            <button type="button" className="editor-icon-btn" aria-label="Move image right" title="Move right" disabled={sel === count - 1} onClick={() => move(sel, sel + 1)}>{"\u2192"}</button>
            <button type="button" className="editor-icon-btn" aria-label="Remove image" title="Remove image" onClick={() => remove(sel)}>{"\u2715"}</button>
          </div>
          <input
            type="text"
            className="editor-image-caption"
            aria-label="Image caption"
            placeholder="Caption (optional)"
            maxLength={IMAGE_CAPTION_MAX}
            value={current.caption ?? ""}
            onChange={(e) => patch(sel, { caption: e.target.value })}
          />
          <input
            type="text"
            className="editor-image-caption"
            aria-label="Image alt text"
            placeholder="Alt text for screen readers (optional)"
            maxLength={IMAGE_CAPTION_MAX}
            value={current.alt ?? ""}
            onChange={(e) => patch(sel, { alt: e.target.value })}
          />
        </div>
      ) : null}
      <div className="block-gallery-add">
        <button
          type="button"
          className="secondary-button compact"
          disabled={full || percent !== null}
          onClick={() => inputRef.current?.click()}
        >
          {percent !== null ? `Uploading... ${percent}%` : count === 0 ? "Add image" : "Add another image"}
        </button>
        <small className="muted">
          {count}/{IMAGES_PER_BLOCK_MAX} images. PNG, JPG, GIF or WebP, up to 5 MB each.
        </small>
      </div>
      {error ? <p className="submit-error" role="alert">{error}</p> : null}
    </div>
  );
}
