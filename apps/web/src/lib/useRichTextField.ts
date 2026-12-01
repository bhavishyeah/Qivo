import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { hasRichMarkup } from "./richText";
import {
  activeMarkers,
  applyLink,
  clearFormatting,
  toggleMarker,
  type ActiveMarkers,
  type EditState,
  type MarkKind,
} from "./richTextEdit";

type FieldEl = HTMLInputElement | HTMLTextAreaElement;

/** Everything the toolbar needs. Holds no refs. */
export type RichTextToolbarState = {
  /** Callback ref for the toolbar root. */
  setRoot: (el: HTMLDivElement | null) => void;
  /** The toolbar shows while the field (or the toolbar itself) has focus. */
  active: boolean;
  /** Called by the toolbar when focus leaves it. */
  onBlur: (e: FocusEvent<HTMLElement>) => void;
  pressed: ActiveMarkers;
  /** True when the value contains any formatting (shows the live preview). */
  hasMarkup: boolean;
  toggle: (kind: MarkKind) => void;
  clear: () => void;
  linkOpen: boolean;
  openLink: () => void;
  closeLink: () => void;
  /** Applies the link to the selection captured when the link box opened. False for a bad URL. */
  submitLink: (url: string) => boolean;
};

export type RichTextField<T extends FieldEl = FieldEl> = {
  /** Spread on the <input>/<textarea> (ref, focus, selection and shortcut handlers). */
  fieldProps: {
    ref: RefObject<T | null>;
    onFocus: () => void;
    onBlur: (e: FocusEvent<T>) => void;
    onSelect: () => void;
    onKeyDown: (e: KeyboardEvent<T>) => void;
  };
  /** True when `node` is inside the formatting toolbar (for the field's own blur handler). */
  isInToolbar: (node: Node | null) => boolean;
  toolbar: RichTextToolbarState;
};

/**
 * Wires a plain <input>/<textarea> to the rich text toolbar. The field keeps showing the raw
 * markers; this hook reads and restores the selection around each edit and handles
 * Ctrl/Cmd+B, I, U and K.
 */
export function useRichTextField<T extends FieldEl = HTMLInputElement>(
  value: string,
  onChange: (next: string) => void,
): RichTextField<T> {
  const ref = useRef<T | null>(null);
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  const linkSelection = useRef<{ start: number; end: number } | null>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [active, setActive] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });

  const read = useCallback((): EditState => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    return { value, start, end };
  }, [value]);

  const syncSelection = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    setSelection((cur) => (cur.start === start && cur.end === end ? cur : { start, end }));
  }, []);

  const commit = useCallback(
    (next: EditState) => {
      if (next.value !== value) onChange(next.value);
      pendingSelection.current = { start: next.start, end: next.end };
      setSelection({ start: next.start, end: next.end });
      // Restore focus and the selection once React has written the new value.
      requestAnimationFrame(() => {
        const el = ref.current;
        const sel = pendingSelection.current;
        if (el && sel) {
          el.focus();
          el.setSelectionRange(sel.start, sel.end);
          pendingSelection.current = null;
        }
      });
    },
    [onChange, value],
  );

  // After React writes the new value, put the caret/selection back.
  useLayoutEffect(() => {
    const el = ref.current;
    const sel = pendingSelection.current;
    if (el && sel && el.value === value) {
      el.setSelectionRange(sel.start, sel.end);
    }
  });

  const toggle = useCallback((kind: MarkKind) => commit(toggleMarker(read(), kind)), [commit, read]);
  const clear = useCallback(() => commit(clearFormatting(read())), [commit, read]);

  const openLink = useCallback(() => {
    const s = read();
    linkSelection.current = { start: s.start, end: s.end };
    setLinkOpen(true);
  }, [read]);

  const closeLink = useCallback(() => {
    setLinkOpen(false);
    requestAnimationFrame(() => ref.current?.focus());
  }, []);

  const submitLink = useCallback(
    (url: string): boolean => {
      const sel = linkSelection.current ?? { start: value.length, end: value.length };
      const next = applyLink({ value, ...sel }, url);
      if (!next) return false;
      setLinkOpen(false);
      commit(next);
      return true;
    },
    [commit, value],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<T>) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "b") toggle("bold");
      else if (key === "i") toggle("italic");
      else if (key === "u") toggle("underline");
      else if (key === "k") openLink();
      else return;
      e.preventDefault();
    },
    [toggle, openLink],
  );

  const isInToolbar = useCallback((node: Node | null) => Boolean(node && root?.contains(node)), [root]);

  const onFocus = useCallback(() => {
    setActive(true);
    syncSelection();
  }, [syncSelection]);

  // Pressing a control below the field blurs it on pointerdown. Hiding the toolbar right then
  // would shift the layout under the pointer and swallow the click, so while a pointer is down
  // the hide waits until it is released (after the click has been delivered).
  const pointerDown = useRef(false);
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
    if (focused && (focused === ref.current || (root && root.contains(focused)))) return;
    setActive(false);
    setLinkOpen(false);
  }, [root]);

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

  const onBlur = useCallback(
    (e: FocusEvent<T>) => {
      if (isInToolbar(e.relatedTarget as Node | null)) return;
      deactivate();
    },
    [isInToolbar, deactivate],
  );

  const onToolbarBlur = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      const next = e.relatedTarget as Node | null;
      if (next && (isInToolbar(next) || ref.current === next)) return;
      deactivate();
    },
    [isInToolbar, deactivate],
  );

  const pressed = useMemo(
    () => activeMarkers({ value, start: selection.start, end: selection.end }),
    [value, selection],
  );
  const markup = useMemo(() => hasRichMarkup(value), [value]);

  return {
    fieldProps: { ref, onFocus, onBlur, onSelect: syncSelection, onKeyDown },
    isInToolbar,
    toolbar: {
      setRoot,
      active,
      onBlur: onToolbarBlur,
      pressed,
      hasMarkup: markup,
      toggle,
      clear,
      linkOpen,
      openLink,
      closeLink,
      submitLink,
    },
  };
}
