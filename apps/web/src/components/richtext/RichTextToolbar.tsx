import { useState, type MouseEvent, type ReactNode } from "react";
import type { Align } from "../../lib/richText";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BoldIcon,
  BulletListIcon,
  ClearFormatIcon,
  ItalicIcon,
  LinkIcon,
  NumberedListIcon,
  UnderlineIcon,
} from "../questionIcons";
import type { ToolbarState } from "./types";

/** Keep focus and the selection in the field when a toolbar button is pressed. */
function keepFocus(e: MouseEvent<HTMLElement>) {
  if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
}

function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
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
      aria-disabled={disabled ? true : undefined}
      onMouseDown={keepFocus}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}

function LinkBox({
  initial,
  onSubmit,
  onClose,
}: {
  initial: string;
  onSubmit: (url: string) => boolean;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(initial);
  const [error, setError] = useState("");

  function submit() {
    if (!onSubmit(url)) setError("Enter a web (https://, http://) or email (mailto:) link.");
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
            onClose();
          }
        }}
      />
      <button type="button" className="rt-link-apply" onClick={submit}>
        {initial ? "Update" : "Apply"}
      </button>
      {error ? (
        <p className="rt-link-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export type RichTextToolbarProps = {
  state: ToolbarState;
  /** Lists and alignment (descriptions and text blocks). Titles get the five inline tools only. */
  lists: boolean;
  align: boolean;
  linkOpen: boolean;
  linkHref: string;
  setRoot: (el: HTMLDivElement | null) => void;
  onBlur: (e: React.FocusEvent<HTMLElement>) => void;
  onToggleMark: (mark: "bold" | "italic" | "underline") => void;
  onClear: () => void;
  onList: (kind: "ul" | "ol") => void;
  onAlign: (align: Align) => void;
  onLink: () => void;
  onSubmitLink: (url: string) => boolean;
  onCloseLink: () => void;
};

/**
 * Flat icon toolbar shown directly under a focused rich text field. No border or pill; buttons
 * are 44px tap targets on touch screens and spread evenly.
 */
export default function RichTextToolbar(props: RichTextToolbarProps) {
  const { state, setRoot, ...p } = props;
  const blockTools = p.lists || p.align;
  return (
    <div
      className={`rt-wrap${blockTools ? " has-block-tools" : ""}`}
      ref={setRoot}
      onBlur={p.onBlur}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={keepFocus}
    >
      <div className="rt-bar" role="toolbar" aria-label="Text formatting">
        <ToolButton label="Bold" pressed={state.bold} onClick={() => p.onToggleMark("bold")}>
          <BoldIcon size={18} />
        </ToolButton>
        <ToolButton label="Italic" pressed={state.italic} onClick={() => p.onToggleMark("italic")}>
          <ItalicIcon size={18} />
        </ToolButton>
        <ToolButton label="Underline" pressed={state.underline} onClick={() => p.onToggleMark("underline")}>
          <UnderlineIcon size={18} />
        </ToolButton>
        <ToolButton label="Link" pressed={p.linkOpen || state.link} disabled={!state.canLink} onClick={p.onLink}>
          <LinkIcon size={18} />
        </ToolButton>
        <ToolButton label="Clear formatting" disabled={!state.canClear} onClick={p.onClear}>
          <ClearFormatIcon size={18} />
        </ToolButton>
        {p.lists ? (
          <>
            <span className="rt-sep" aria-hidden="true" />
            <ToolButton label="Numbered list" pressed={state.list === "ol"} onClick={() => p.onList("ol")}>
              <NumberedListIcon size={18} />
            </ToolButton>
            <ToolButton label="Bulleted list" pressed={state.list === "ul"} onClick={() => p.onList("ul")}>
              <BulletListIcon size={18} />
            </ToolButton>
          </>
        ) : null}
        {p.align ? (
          <>
            <span className="rt-sep" aria-hidden="true" />
            <ToolButton label="Align left" pressed={state.align === "left"} disabled={state.list !== null} onClick={() => p.onAlign("left")}>
              <AlignLeftIcon size={18} />
            </ToolButton>
            <ToolButton label="Align center" pressed={state.align === "center"} disabled={state.list !== null} onClick={() => p.onAlign("center")}>
              <AlignCenterIcon size={18} />
            </ToolButton>
            <ToolButton label="Align right" pressed={state.align === "right"} disabled={state.list !== null} onClick={() => p.onAlign("right")}>
              <AlignRightIcon size={18} />
            </ToolButton>
          </>
        ) : null}
      </div>
      {p.linkOpen ? <LinkBox key={p.linkHref} initial={p.linkHref} onSubmit={p.onSubmitLink} onClose={p.onCloseLink} /> : null}
    </div>
  );
}
