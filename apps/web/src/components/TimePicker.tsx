import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { computeMenuPosition } from "../lib/menuNav";
import {
  currentStoredTime,
  formatTimeDisplay,
  parseStoredTime,
  toStoredTime,
  type Period,
  type TimeParts,
} from "../lib/timeValue";
import { ClockIcon } from "./questionIcons";

const THEME_VARS = ["--pf-accent", "--pf-accent-ink", "--pf-accent-text", "--pf-accent-c", "--pf-ink-c", "--pf-link-c", "--pf-tint", "--pf-tint-soft", "--pf-ring", "--pf-text", "--pf-muted", "--pf-line"];
const SHEET_QUERY = "(max-width: 520px)";
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const EMPTY: TimeParts = { hour12: 12, minute: 0, period: "AM" };
const pad = (n: number) => String(n).padStart(2, "0");

type ColumnProps = {
  id: string;
  label: string;
  values: number[];
  selected: number | null;
  format: (n: number) => string;
  emphasise?: (n: number) => boolean;
  onPick: (n: number) => void;
  onSide: (dir: -1 | 1) => void;
  columnRef: (el: HTMLDivElement | null) => void;
};

/** One scrolling column of 48px rows. A listbox with aria-activedescendant; arrows pick as they move. */
function TimeColumn({ id, label, values, selected, format, emphasise, onPick, onSide, columnRef }: ColumnProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  // Keep the selected row centred in the column.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || selected === null) return;
    const row = box.querySelector<HTMLElement>(`[data-value="${selected}"]`);
    if (row) box.scrollTop = row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2;
  }, [selected]);

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const at = selected === null ? -1 : values.indexOf(selected);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = at < 0 ? 0 : Math.min(values.length - 1, at + 1);
    else if (event.key === "ArrowUp") next = at < 0 ? 0 : Math.max(0, at - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = values.length - 1;
    else if (event.key === "PageDown") next = Math.min(values.length - 1, Math.max(at, 0) + 5);
    else if (event.key === "PageUp") next = Math.max(0, Math.max(at, 0) - 5);
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      onSide(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    const v = values[next];
    if (v !== undefined) onPick(v);
  }

  const active = selected !== null ? `${id}-o${selected}` : undefined;
  return (
    <div className="pf-time-col">
      <div className="pf-time-col-label" aria-hidden="true">{label}</div>
      <div
        ref={(el) => {
          ref.current = el;
          columnRef(el);
        }}
        id={id}
        role="listbox"
        tabIndex={0}
        aria-label={label}
        aria-activedescendant={active}
        className="pf-time-list"
        onKeyDown={onKeyDown}
      >
        {values.map((n) => (
          <div
            key={n}
            id={`${id}-o${n}`}
            role="option"
            data-value={n}
            aria-selected={n === selected}
            className={`pf-time-opt${n === selected ? " is-selected" : ""}${emphasise?.(n) ? " is-mark" : ""}`}
            onClick={() => onPick(n)}
          >
            {format(n)}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Respondent TIME field: a full-width themed button that shows "04:24 PM" and opens a panel (bottom sheet
 * on narrow screens) with Hour, Minute and AM/PM columns. The stored value stays "HH:MM" (24 hour).
 */
export default function TimePicker({
  id,
  value,
  onChange,
  labelledBy,
  describedBy,
  required,
  invalid,
  onClose,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Id of the plain question label. */
  labelledBy: string;
  describedBy?: string | undefined;
  required?: boolean | undefined;
  invalid?: boolean | undefined;
  /** Runs after the panel closes and the chosen value is committed. */
  onClose?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [themeVars, setThemeVars] = useState<CSSProperties | undefined>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const cols = useRef<(HTMLDivElement | null)[]>([null, null]);
  const base = useId();
  const parts = parseStoredTime(value);
  const display = formatTimeDisplay(value);

  const close = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      setPos(null);
      if (returnFocus) triggerRef.current?.focus();
      if (onClose) window.setTimeout(onClose, 0);
    },
    [onClose],
  );

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel || panel.dataset.sheet === "true") return;
    const rect = trigger.getBoundingClientRect();
    const next = computeMenuPosition(
      rect,
      { width: Math.max(panel.offsetWidth, rect.width), height: panel.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setPos({ top: next.top, left: next.left, width: rect.width });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    cols.current[0]?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    }
    function onScroll(event: Event) {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      reposition();
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close, reposition]);

  function openPanel() {
    setSheet(typeof window.matchMedia === "function" && window.matchMedia(SHEET_QUERY).matches);
    if (triggerRef.current) {
      const cs = window.getComputedStyle(triggerRef.current);
      const vars: Record<string, string> = { colorScheme: "light", fontFamily: cs.fontFamily };
      for (const name of THEME_VARS) {
        const v = cs.getPropertyValue(name).trim();
        if (v) vars[name] = v;
      }
      setThemeVars(vars as CSSProperties);
    }
    setOpen(true);
  }

  function update(patch: Partial<TimeParts>) {
    onChange(toStoredTime({ ...(parts ?? EMPTY), ...patch }));
  }

  function focusSide(from: number, dir: -1 | 1) {
    const to = from + dir;
    if (to < 0) return;
    if (to > 1) panelRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
    else cols.current[to]?.focus({ preventScroll: true });
  }

  function onPeriodKey(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const next: Period = (parts ?? EMPTY).period === "AM" ? "PM" : "AM";
    update({ period: next });
    window.setTimeout(() => panelRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(), 0);
  }

  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Enter" && (event.target as HTMLElement).getAttribute("role") === "listbox") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      const items = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>('[tabindex="0"], button:not(:disabled)') ?? [],
      ).filter((el) => el.getAttribute("tabindex") !== "-1");
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }

  const period = parts?.period ?? null;
  const hourId = `${base}-h`;
  const minuteId = `${base}-m`;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`pf-time-trigger${invalid ? " is-invalid" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${labelledBy} ${id}`}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-required={required || undefined}
        onClick={() => (open ? close(false) : openPanel())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openPanel();
          }
        }}
      >
        <span className={`pf-time-value${display ? "" : " is-placeholder"}`}>{display || "Select time"}</span>
        <ClockIcon size={18} />
      </button>

      {open
        ? createPortal(
            <div className="app-root pf-select-root pf-time-root" style={themeVars}>
              {sheet ? <div className="select-backdrop" aria-hidden="true" /> : null}
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label="Choose a time"
                data-sheet={sheet ? "true" : undefined}
                className={`pf-time-panel${sheet ? " is-sheet" : ""}`}
                style={{
                  position: "fixed",
                  ...(sheet ? {} : { top: pos?.top ?? 0, left: pos?.left ?? 0, minWidth: Math.max(pos?.width ?? 0, 280) }),
                  visibility: pos || sheet ? "visible" : "hidden",
                }}
                onKeyDown={onPanelKeyDown}
              >
                <div className="pf-time-cols">
                  <TimeColumn
                    id={hourId}
                    label="Hour"
                    values={HOURS}
                    selected={parts?.hour12 ?? null}
                    format={pad}
                    onPick={(n) => update({ hour12: n })}
                    onSide={(d) => focusSide(0, d)}
                    columnRef={(el) => {
                      cols.current[0] = el;
                    }}
                  />
                  <TimeColumn
                    id={minuteId}
                    label="Minute"
                    values={MINUTES}
                    selected={parts?.minute ?? null}
                    format={pad}
                    emphasise={(n) => n % 5 === 0}
                    onPick={(n) => update({ minute: n })}
                    onSide={(d) => focusSide(1, d)}
                    columnRef={(el) => {
                      cols.current[1] = el;
                    }}
                  />
                  <div className="pf-time-col pf-time-col-period">
                    <div className="pf-time-col-label" aria-hidden="true">Period</div>
                    <div className="pf-time-seg" role="radiogroup" aria-label="AM or PM">
                      {(["AM", "PM"] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          role="radio"
                          aria-checked={period === p}
                          tabIndex={period === p || (period === null && p === "AM") ? 0 : -1}
                          className={`pf-time-seg-btn${period === p ? " is-selected" : ""}`}
                          onClick={() => update({ period: p })}
                          onKeyDown={onPeriodKey}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="pf-time-actions">
                  <button type="button" className="pf-time-action" onClick={() => onChange(currentStoredTime())}>
                    Now
                  </button>
                  {!required && display ? (
                    <button
                      type="button"
                      className="pf-time-action"
                      onClick={() => {
                        onChange("");
                        close(true);
                      }}
                    >
                      Clear
                    </button>
                  ) : null}
                  <button type="button" className="pf-time-action is-primary" onClick={() => close(true)}>
                    Done
                  </button>
                </div>
                <div className="sr-only" role="status" aria-live="polite">{display ? `Selected ${display}` : ""}</div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
