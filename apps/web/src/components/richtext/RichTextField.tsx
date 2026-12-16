import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import { createPortal } from "react-dom";
import RichText from "../RichText";
import type { Align } from "../../lib/richText";
import type { Variant } from "../../lib/richBlocks";
import RichTextToolbar from "./RichTextToolbar";
import { EMPTY_TOOLBAR, type EditorAttrs, type ToolbarState } from "./types";
import type { EditorHandle } from "./richtext-editor";
import { core, loadRichTextCore, type Core } from "./loadCore";

export type RichTextFieldProps = {
  /** Stored string (see lib/richBlocks). */
  value: string;
  /** Called only when the document changes, with the serialized string. */
  onChange: (next: string) => void;
  /** "inline" is a single line without lists or alignment (question titles). */
  variant: Variant;
  features?: { lists?: boolean; align?: boolean };
  /** Context class shared with the display element, so edit and display look the same. */
  className: string;
  ariaLabel?: string;
  labelledBy?: string;
  describedBy?: string;
  id?: string;
  placeholder?: string;
  autoFocus?: boolean;
  invalid?: boolean;
  /**
   * Where the toolbar renders. undefined: right after the field. An element: portaled there.
   * null: a slot was declared but is not mounted yet, so no toolbar is rendered.
   */
  toolbarSlot?: HTMLElement | null;
  /** Called before the field blurs on Escape. */
  onEscape?: () => void;
  /** Called when focus leaves the field and its toolbar. */
  onBlurCommit?: (e: FocusEvent | globalThis.FocusEvent) => void;
};

/**
 * In-place rich text: the text is formatted where it is edited (bold looks bold, lists look like
 * lists) and a flat toolbar sits under the field. The editor engine loads lazily; until then, or
 * if it fails to load, the value is shown read-only with the same classes.
 */
export default function RichTextField(props: RichTextFieldProps) {
  const { value, variant, className, toolbarSlot } = props;
  const lists = props.features?.lists ?? variant === "block";
  const align = props.features?.align ?? variant === "block";

  const [ready, setReady] = useState<Core | null>(core);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tb, setTb] = useState<ToolbarState>(EMPTY_TOOLBAR);
  const [active, setActive] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const [toolbarRoot, setToolbarRoot] = useState<HTMLDivElement | null>(null);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<EditorHandle | null>(null);
  const lastEmitted = useRef(value);
  const wantFocus = useRef(false);
  const pointerDown = useRef(false);

  // Latest props for the editor callbacks, written after each render.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const toolbarRootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    toolbarRootRef.current = toolbarRoot;
  }, [toolbarRoot]);

  // Load the engine.
  useEffect(() => {
    if (ready) return;
    let alive = true;
    loadRichTextCore()
      .then((c) => {
        if (!alive) return;
        setReady(c);
        setFailed(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        console.error("Rich text editor failed to load", err);
        setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [ready, attempt]);

  const isInToolbar = useCallback((node: Node | null) => Boolean(node && toolbarRootRef.current?.contains(node)), []);

  // While a pointer is down, a blur must not hide the toolbar: that would shift the layout under
  // the pointer and swallow the tap. The hide waits until the pointer is released.
  useEffect(() => {
    if (!active) return;
    const down = () => {
      pointerDown.current = true;
    };
    const up = () => {
      pointerDown.current = false;
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      pointerDown.current = false;
    };
  }, [active]);

  const hideUnlessFocused = useCallback(() => {
    const focused = document.activeElement;
    const host = hostRef.current;
    if (focused && ((host && host.contains(focused)) || toolbarRootRef.current?.contains(focused))) return;
    setActive(false);
    setLinkOpen(false);
  }, []);

  const deactivate = useCallback(() => {
    if (!pointerDown.current) {
      hideUnlessFocused();
      return;
    }
    const release = () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      setTimeout(hideUnlessFocused, 0);
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
  }, [hideUnlessFocused]);

  const openLinkBox = useCallback(() => {
    const h = handleRef.current;
    if (!h) return;
    const target = h.openLink();
    if (!target) return;
    setLinkHref(target.href);
    setLinkOpen(true);
  }, []);

  const applyPending = useCallback(() => {
    // After a composition ends, bring in an external value that arrived during it.
    const h = handleRef.current;
    if (!h || h.composing()) return;
    const v = latest.current.value;
    if (v !== lastEmitted.current && v !== h.serialize() && v !== lastEmitted.current.trim() && v !== h.serialize().trim()) {
      h.setValue(v);
      lastEmitted.current = v;
    }
  }, []);

  // Create the editor once the engine is available.
  useEffect(() => {
    const host = hostRef.current;
    if (!ready || !host) return;
    const h = ready.createEditor({
      mount: host,
      value: latest.current.value,
      variant,
      autoFocus: Boolean(latest.current.autoFocus) || wantFocus.current,
      attrs: (): EditorAttrs => {
        const p = latest.current;
        return {
          className: p.className,
          placeholder: p.placeholder,
          ariaLabel: p.ariaLabel,
          labelledBy: p.labelledBy,
          describedBy: p.describedBy,
          id: p.id,
          invalid: p.invalid,
        };
      },
      onChange: (s) => {
        lastEmitted.current = s;
        latest.current.onChange(s);
      },
      onState: setTb,
      onFocus: () => setActive(true),
      onBlur: (e) => {
        if (isInToolbar(e.relatedTarget as Node | null)) return;
        deactivate();
        latest.current.onBlurCommit?.(e);
      },
      onEscape: () => latest.current.onEscape?.(),
      onLinkShortcut: openLinkBox,
      onCompositionEnd: applyPending,
    });
    handleRef.current = h;
    wantFocus.current = false;
    lastEmitted.current = latest.current.value;
    return () => {
      h.destroy();
      handleRef.current = null;
    };
  }, [ready, variant, isInToolbar, deactivate, openLinkBox, applyPending]);

  // Keep aria attributes and the over-limit class current.
  useEffect(() => {
    handleRef.current?.refreshAttrs();
  }, [props.ariaLabel, props.labelledBy, props.describedBy, props.invalid, props.placeholder, props.className, props.id]);

  // value -> document: no-op for our own emits (and their trimmed server echo); external changes
  // (undo, draft restore, another version) replace the document, deferred while composing.
  useEffect(() => {
    const h = handleRef.current;
    if (!h) return;
    const cur = h.serialize();
    if (value === lastEmitted.current || value === cur) return;
    if (value === lastEmitted.current.trim() || value === cur.trim()) return;
    if (h.composing()) return; // applied by onCompositionEnd with the latest value
    h.setValue(value);
    lastEmitted.current = value;
  }, [value, ready]);

  const onToolbarBlur = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      const next = e.relatedTarget as Node | null;
      if (next && (isInToolbar(next) || hostRef.current?.contains(next))) return;
      deactivate();
      latest.current.onBlurCommit?.(e);
    },
    [isInToolbar, deactivate],
  );

  const closeLink = useCallback(() => {
    setLinkOpen(false);
    handleRef.current?.focus();
  }, []);

  const toolbar = active ? (
    <RichTextToolbar
      state={tb}
      lists={lists}
      align={align}
      linkOpen={linkOpen}
      linkHref={linkHref}
      setRoot={setToolbarRoot}
      onBlur={onToolbarBlur}
      onToggleMark={(m) => handleRef.current?.toggleMark(m)}
      onClear={() => handleRef.current?.clearFormatting()}
      onList={(k) => handleRef.current?.toggleList(k)}
      onAlign={(a: Align) => handleRef.current?.setAlign(a)}
      onLink={() => (linkOpen ? closeLink() : openLinkBox())}
      onSubmitLink={(url) => {
        const ok = handleRef.current?.submitLink(url) ?? false;
        if (ok) setLinkOpen(false);
        return ok;
      }}
      onCloseLink={closeLink}
    />
  ) : null;

  const toolbarNode =
    toolbar === null || toolbarSlot === null ? null : toolbarSlot ? createPortal(toolbar, toolbarSlot) : toolbar;

  const staticView = (
    <>
      <div
        className={`${className} rt-editor rt-static${value ? "" : " is-empty"}${props.invalid ? " is-over-limit" : ""}`}
        data-placeholder={props.placeholder ?? ""}
        id={props.id}
        aria-label={props.ariaLabel}
        aria-labelledby={props.labelledBy}
        role="textbox"
        aria-readonly="true"
        aria-multiline={variant === "block"}
        tabIndex={0}
        onFocus={() => {
          wantFocus.current = true;
        }}
        onClick={(e) => {
          wantFocus.current = true;
          e.stopPropagation();
        }}
      >
        <RichText text={value} block={variant === "block"} />
      </div>
      {failed ? (
        <p className="rt-load-error" role="status">
          Formatting tools failed to load.{" "}
          <button
            type="button"
            className="rt-retry"
            aria-label="Retry loading formatting tools"
            onClick={(e) => {
              e.stopPropagation();
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </p>
      ) : null}
    </>
  );

  return (
    <>
      {ready ? <div ref={hostRef} key="editor" onClick={(e) => e.stopPropagation()} /> : staticView}
      {toolbarNode}
    </>
  );
}
