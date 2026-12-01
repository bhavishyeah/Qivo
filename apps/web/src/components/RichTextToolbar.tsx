import { useState, type MouseEvent, type ReactNode } from "react";
import type { RichTextToolbarState } from "../lib/useRichTextField";
import RichText from "./RichText";
import { BoldIcon, ClearFormatIcon, ItalicIcon, LinkIcon, UnderlineIcon } from "./questionIcons";

/** Keep focus and the selection in the field when a toolbar button is pressed. */
function keepFocus(e: MouseEvent<HTMLElement>) {
  if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
}

function ToolButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="rt-btn"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onMouseDown={keepFocus}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

function LinkBox({ field }: { field: RichTextToolbarState }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");

  function submit() {
    if (!field.submitLink(url)) setError("Enter a web (https://, http://) or email (mailto:) link.");
  }

  return (
    <div className="rt-link">
      <input
        className="rt-link-input"
        type="text"
        inputMode="url"
        aria-label="Link URL"
        aria-invalid={error ? true : undefined}
        placeholder="https://example.com"
        value={url}
        autoFocus
        onChange={(e) => {
          setUrl(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            field.closeLink();
          }
        }}
      />
      <button type="button" className="rt-link-apply" onClick={submit}>
        Apply
      </button>
      {error ? <p className="rt-link-error" role="alert">{error}</p> : null}
    </div>
  );
}
/**
 * Formatting toolbar shown beneath a rich text field while it has focus:
 * Bold, Italic, Underline, Link, Clear formatting, plus a live preview once any markup exists.
 */
export default function RichTextToolbar({ field, value }: { field: RichTextToolbarState; value: string }) {
  const { active, pressed, linkOpen, setRoot, onBlur, toggle, clear, openLink, closeLink, hasMarkup } = field;
  if (!active) return null;

  return (
    <div
      className="rt-wrap"
      ref={setRoot}
      onBlur={onBlur}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={keepFocus}
    >
      <div className="rt-toolbar" role="toolbar" aria-label="Text formatting">
        <ToolButton label="Bold" pressed={pressed.bold} onClick={() => toggle("bold")}>
          <BoldIcon size={18} />
        </ToolButton>
        <ToolButton label="Italic" pressed={pressed.italic} onClick={() => toggle("italic")}>
          <ItalicIcon size={18} />
        </ToolButton>
        <ToolButton label="Underline" pressed={pressed.underline} onClick={() => toggle("underline")}>
          <UnderlineIcon size={18} />
        </ToolButton>
        <ToolButton label="Link" pressed={linkOpen} onClick={() => (linkOpen ? closeLink() : openLink())}>
          <LinkIcon size={18} />
        </ToolButton>
        <ToolButton label="Clear formatting" onClick={clear}>
          <ClearFormatIcon size={18} />
        </ToolButton>
      </div>
      {linkOpen ? <LinkBox field={field} /> : null}
      {hasMarkup ? (
        <p className="rt-preview">
          <span className="rt-preview-label">Preview</span> <RichText text={value} />
        </p>
      ) : null}
    </div>
  );
}
