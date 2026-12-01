import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { HexColorPicker } from "react-colorful";
import { computeMenuPosition } from "../lib/menuNav";
import { COLOR_PRESETS, contrastHint, parseHexInput, tickColorOn } from "../lib/colorPicker";

type ColorPickerProps = {
  id: string;
  label: string;
  /** Hex value like "#42005f", or "" when unset. */
  value: string;
  /** Colour the swatch shows while unset. */
  fallback: string;
  onChange: (hex: string) => void;
  help?: string;
  /** Text of the Reset button in the picker; it shows only while a value is set. */
  resetLabel?: string;
  /** Placeholder of the hex input while unset. */
  placeholder?: string;
  /** Show a live contrast hint chip (for accent colours). */
  showContrast?: boolean;
};

const NARROW_QUERY = "(max-width: 640px)";

function isNarrow(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(NARROW_QUERY).matches;
}

/**
 * Swatch button + hex input. The swatch opens a picker: preset swatches, a saturation/brightness
 * area with a hue slider (react-colorful), a validated hex field, Reset and Done. A popover on
 * wide screens, a bottom sheet on narrow ones. Values are always "#rrggbb" lowercase.
 */
export default function ColorPicker({
  id,
  label,
  value,
  fallback,
  onChange,
  help,
  resetLabel = "Reset",
  placeholder = "#000000",
  showContrast = false,
}: ColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  // While a hex box is focused, show what the user is typing; otherwise mirror the value.
  const [draft, setDraft] = useState<string | null>(null);
  const [panelDraft, setPanelDraft] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const errorId = useId();

  const current = value || fallback;
  const panelText = panelDraft ?? value;
  const panelInvalid = panelDraft !== null && panelDraft.trim() !== "" && parseHexInput(panelDraft) === null;

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPos(null);
    setPanelDraft(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  function toggle() {
    if (open) {
      close(false);
      return;
    }
    setSheet(isNarrow());
    setOpen(true);
  }

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel || isNarrow()) return;
    const next = computeMenuPosition(
      trigger.getBoundingClientRect(),
      { width: panel.offsetWidth, height: panel.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setPos({ top: next.top, left: next.left });
  }, []);

  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, reposition]);

  // Move focus into the picker once it is visible (the wide popover is hidden until positioned).
  const placed = open && (sheet || pos !== null);
  useEffect(() => {
    if (!placed) return;
    const panelEl = panelRef.current;
    if (panelEl?.contains(document.activeElement)) return;
    const selected = panelEl?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    (selected ?? panelEl?.querySelector<HTMLElement>(".react-colorful__interactive"))?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      if (!sheet) close(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, sheet, close, reposition]);

  // Lock page scroll behind the sheet.
  useEffect(() => {
    if (!open || !sheet) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, sheet]);

  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      // Keep focus inside the picker while it is open.
      const focusable = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input, [tabindex="0"]') ?? [],
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }

  function onTriggerText(next: string) {
    setDraft(next);
    const parsed = parseHexInput(next);
    if (parsed) onChange(parsed);
  }

  function onPanelText(next: string) {
    setPanelDraft(next);
    const parsed = parseHexInput(next);
    if (parsed) onChange(parsed);
  }

  function pick(hex: string) {
    setPanelDraft(null);
    onChange(hex);
  }

  const hint = showContrast ? contrastHint(current) : null;
  const normalizedValue = value.toLowerCase();

  const panel = (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-label={`${label} picker`}
      aria-modal={sheet ? true : undefined}
      className={`cp-panel app-root${sheet ? " is-sheet" : ""}`}
      style={sheet ? undefined : { position: "fixed", top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}
      onKeyDown={onPanelKeyDown}
    >
      {sheet ? <div className="cp-handle" aria-hidden="true" /> : null}
      <div className="cp-title">{label}</div>

      <div className="cp-presets">
        {COLOR_PRESETS.map((group) => (
          <div key={group.group} role="radiogroup" aria-label={`${group.group} colors`} className="cp-preset-row">
            {group.colors.map((c) => {
              const selected = normalizedValue === c.hex;
              return (
                <button
                  key={c.hex}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`${c.name} ${c.hex}`}
                  title={`${c.name} ${c.hex}`}
                  className={`cp-swatch${selected ? " is-selected" : ""}${c.hex === "#ffffff" ? " is-light" : ""}`}
                  style={{ background: c.hex, color: tickColorOn(c.hex) }}
                  onClick={() => pick(c.hex)}
                >
                  {selected ? (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m5 12.5 4.5 4.5L19 7.5" />
                    </svg>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <HexColorPicker className="cp-area" color={current} onChange={pick} />

      <div className="cp-hex-row">
        <label className="cp-hex-label" htmlFor={`${id}-panel-hex`}>Hex</label>
        <input
          id={`${id}-panel-hex`}
          className="input cp-hex-input"
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={7}
          placeholder={placeholder}
          value={panelText}
          aria-invalid={panelInvalid || undefined}
          aria-describedby={panelInvalid ? errorId : undefined}
          onChange={(e) => onPanelText(e.target.value)}
          onFocus={() => setPanelDraft(value)}
          onBlur={() => setPanelDraft(null)}
        />
        <span className="cp-preview" style={{ background: current }} aria-hidden="true" />
      </div>
      {panelInvalid ? (
        <p id={errorId} className="cp-error" role="alert">
          Enter a hex colour like #2563eb or #26e.
        </p>
      ) : null}
      {hint ? (
        <p className={`cp-hint${hint.ok ? " is-ok" : " is-low"}`} role="status">
          {hint.text}
        </p>
      ) : null}

      <div className="cp-actions">
        {value ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(""); setPanelDraft(null); }}>
            {resetLabel}
          </button>
        ) : <span />}
        <button type="button" className="btn btn-primary btn-sm cp-done" onClick={() => close(true)}>
          Done
        </button>
      </div>
    </div>
  );

  return (
    <div className="ap-field">
      <label className="field-label" htmlFor={`${id}-hex`}>{label}</label>
      {help ? <p className="field-help">{help}</p> : null}
      <div className="ap-color">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          className="cp-trigger"
          aria-label={`${label}: pick a colour`}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          style={{ background: current }}
          onClick={toggle}
        />
        <input
          id={`${id}-hex`}
          className="input ap-hex"
          type="text"
          aria-label={`${label} hex value`}
          value={draft ?? value}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          onChange={(e) => onTriggerText(e.target.value)}
          onFocus={() => setDraft(value)}
          onBlur={() => setDraft(null)}
        />
      </div>
      {open
        ? createPortal(
            <>
              {sheet ? <div className="cp-backdrop" onClick={() => close(true)} aria-hidden="true" /> : null}
              {panel}
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
