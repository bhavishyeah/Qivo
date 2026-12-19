// Compact controls bar for the reports dashboard:
//  - one slim row: a segmented date range (All time / 7d / 30d / Custom), a "Filters"
//    button with a count badge, a Lucky draw icon button (only when allowed) and a small
//    muted scope label ("All time - 3 responses") on the right (desktop). On phones the
//    scope label moves into the Filters button name,
//  - the Filters button opens a floating overlay (popover on desktop, bottom sheet on
//    phones) with the condition builder (question, operator, value, Apply, Clear); it
//    never pushes the page down,
//  - removable chips appear on one scrolling line only while a range or filter is active.
//
// The toolbar is controlled: it owns no fetch logic and no debounce. It emits
// onRangeChange / onFilterChange and the page owns the ~300ms debounce. It is not
// sticky, so it can never cover the content below it.

import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import Select from "./Select";
import { CloseIcon, DiceIcon, FilterIcon } from "./FormPageHeader";
import { stripRichText } from "../lib/richText";
import "../styles/reports-filter.css";

export type RangePreset = "7d" | "30d" | "all" | "custom";

export type RangeState = {
  preset: RangePreset;
  // ISO date strings (yyyy-mm-dd) for the custom pickers; empty when unset.
  from: string;
  to: string;
};

export type FilterOperator = "equals" | "not_equals" | "contains" | "not_empty";

export type FilterState = {
  questionId: string;
  operator: FilterOperator;
  value: string;
} | null;

export type ToolbarQuestion = { id: string; label: string };

const OPERATOR_LABELS: Record<FilterOperator, string> = {
  equals: "equals",
  not_equals: "does not equal",
  contains: "contains",
  not_empty: "is not empty",
};

const PRESETS: Array<{ key: RangePreset; label: string; name: string }> = [
  { key: "all", label: "All time", name: "All time" },
  { key: "7d", label: "7d", name: "Last 7 days" },
  { key: "30d", label: "30d", name: "Last 30 days" },
  { key: "custom", label: "Custom", name: "Custom range" },
];

function presetLabel(range: RangeState): string {
  if (range.preset === "all") return "All time";
  if (range.preset === "7d") return "Last 7 days";
  if (range.preset === "30d") return "Last 30 days";
  if (range.from && range.to) return `${range.from} \u2013 ${range.to}`;
  return "Custom range";
}

export type LuckyDrawAction = {
  onOpen: () => void;
  disabled?: boolean;
};

export function ReportsToolbar({
  range,
  filter,
  questions,
  scopeCount,
  onRangeChange,
  onFilterChange,
  luckyDraw,
}: {
  range: RangeState;
  filter: FilterState;
  questions: ToolbarQuestion[];
  scopeCount: number | null;
  onRangeChange: (next: RangeState) => void;
  onFilterChange: (next: FilterState) => void;
  /** Present only when the viewer may run a lucky draw. */
  luckyDraw?: LuckyDrawAction;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const customInvalid =
    range.preset === "custom" && Boolean(range.from && range.to) && range.from > range.to;

  function selectPreset(preset: RangePreset) {
    if (preset === "custom") {
      onRangeChange({ ...range, preset: "custom" });
    } else {
      onRangeChange({ preset, from: "", to: "" });
    }
  }

  function closePanel(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  const activeQuestionLabel = filter && questions.find((q) => q.id === filter.questionId)?.label;
  const filterCount = filter ? 1 : 0;
  const scopeText =
    presetLabel(range) +
    (scopeCount !== null
      ? ` \u00b7 ${filter ? "filtered to " : ""}${scopeCount.toLocaleString()} response${scopeCount === 1 ? "" : "s"}`
      : "");
  const filtersName = `Filters${filterCount > 0 ? ` (${filterCount} active)` : ""}. ${scopeText}`;
  return (
    <div className="rf">
      <div className="rf-bar">
        <div className="rf-ranges" role="group" aria-label="Date range">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              className="rf-range"
              aria-pressed={range.preset === p.key}
              aria-label={p.name}
              onClick={() => selectPreset(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="rf-filters">
          <button
            ref={buttonRef}
            type="button"
            className="rf-filters-btn"
            aria-label={filtersName}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpen((v) => !v)}
          >
            <FilterIcon />
            <span className="rf-filters-text">Filters</span>
            {filterCount > 0 ? (
              <span className="rf-badge" aria-hidden="true">
                {filterCount}
              </span>
            ) : null}
          </button>
          {open ? (
            <FilterPanel
              id={panelId}
              anchor={buttonRef}
              questions={questions}
              filter={filter}
              onApply={(next) => {
                onFilterChange(next);
                closePanel(true);
              }}
              onClear={() => {
                onFilterChange(null);
                closePanel(true);
              }}
              onClose={closePanel}
            />
          ) : null}
        </div>
        {luckyDraw ? (
          <button
            type="button"
            className="rf-icon-btn"
            aria-label="Lucky draw"
            title="Lucky draw"
            disabled={luckyDraw.disabled}
            onClick={luckyDraw.onOpen}
          >
            <DiceIcon />
          </button>
        ) : null}
        <span
          className="rf-scope"
          aria-live="polite"
          title={range.preset !== "all" ? "Day boundaries are UTC" : undefined}
        >
          {scopeText}
        </span>
      </div>
      {range.preset === "custom" ? (
        <div className="rf-custom">
          <label className="rf-date">
            <span className="rf-date-label">From</span>
            <input
              type="date"
              aria-label="From date"
              value={range.from}
              max={range.to || undefined}
              onChange={(e) => onRangeChange({ ...range, from: e.target.value })}
            />
          </label>
          <label className="rf-date">
            <span className="rf-date-label">To</span>
            <input
              type="date"
              aria-label="To date"
              value={range.to}
              min={range.from || undefined}
              onChange={(e) => onRangeChange({ ...range, to: e.target.value })}
            />
          </label>
        </div>
      ) : null}
      {customInvalid ? (
        <p className="toolbar-error" role="alert">
          The start date must be on or before the end date.
        </p>
      ) : null}
      {range.preset !== "all" || filter ? (
        <div className="rf-chips">
          {range.preset !== "all" ? (
            <span className="rf-chip">
              {presetLabel(range)}
              <button
                type="button"
                className="rf-chip-clear"
                aria-label="Reset date range"
                onClick={() => onRangeChange({ preset: "all", from: "", to: "" })}
              >
                <CloseIcon width={12} height={12} />
              </button>
            </span>
          ) : null}
          {filter ? (
            <span className="rf-chip">
              <span className="rf-chip-text">
                {activeQuestionLabel ?? "Question"} {OPERATOR_LABELS[filter.operator]}
                {filter.operator !== "not_empty" ? ` \u201c${filter.value}\u201d` : ""}
              </span>
              <button
                type="button"
                className="rf-chip-clear"
                aria-label="Remove filter"
                onClick={() => onFilterChange(null)}
              >
                <CloseIcon width={12} height={12} />
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}// The panel holds its own draft state, seeded from the committed filter every time it
// opens (it is unmounted on close). Apply bubbles the committed filter up.
function FilterPanel({
  id,
  anchor,
  questions,
  filter,
  onApply,
  onClear,
  onClose,
}: {
  id: string;
  anchor: RefObject<HTMLButtonElement | null>;
  questions: ToolbarQuestion[];
  filter: FilterState;
  onApply: (next: FilterState) => void;
  onClear: () => void;
  onClose: (returnFocus: boolean) => void;
}) {
  const [questionId, setQuestionId] = useState(filter?.questionId ?? questions[0]?.id ?? "");
  const [operator, setOperator] = useState<FilterOperator>(filter?.operator ?? "equals");
  const [value, setValue] = useState(filter?.value ?? "");
  const [problem, setProblem] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = `${id}-title`;
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const first = panelRef.current?.querySelector<HTMLElement>("button, input, [tabindex]");
    first?.focus();
    function inList(target: EventTarget | null): boolean {
      return target instanceof Element && Boolean(target.closest('[role="listbox"], .select-panel'));
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Tab" && panelRef.current && !inList(event.target)) {
        const items = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex="0"]'),
        );
        const firstEl = items[0];
        const lastEl = items[items.length - 1];
        if (firstEl && lastEl) {
          if (event.shiftKey && document.activeElement === firstEl) {
            event.preventDefault();
            lastEl.focus();
          } else if (!event.shiftKey && document.activeElement === lastEl) {
            event.preventDefault();
            firstEl.focus();
          }
        }
        return;
      }      if (event.key !== "Escape" || inList(event.target)) return;
      event.stopPropagation();
      onCloseRef.current(true);
    }
    function onPointer(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || anchor.current?.contains(target) || inList(target)) return;
      onCloseRef.current(false);
    }
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [anchor]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!questionId) return;
    if (operator !== "not_empty" && value.trim() === "") {
      setProblem("Enter a value to filter by.");
      return;
    }
    onApply({ questionId, operator, value: operator === "not_empty" ? "" : value });
  }

  return (
    <>
      <div className="rf-backdrop" aria-hidden="true" onClick={() => onClose(true)} />
      <div ref={panelRef} id={id} className="rf-panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="rf-panel-head">
          <h3 id={titleId}>Filter responses</h3>
          <button type="button" className="rf-panel-close" aria-label="Close filters" onClick={() => onClose(true)}>
            <CloseIcon />
          </button>
        </div>

        {questions.length > 0 ? (
          <form className="rf-form" onSubmit={submit}>
            <div className="rf-field">
              <span className="rf-field-label" id={`${id}-q`}>Question</span>
              <Select
                name="filterQuestion"
                aria-labelledby={`${id}-q`}
                size="sm"
                value={questionId}
                onChange={setQuestionId}
                options={questions.map((q) => ({ value: q.id, label: stripRichText(q.label) }))}
              />
            </div>
            <div className="rf-field">
              <span className="rf-field-label" id={`${id}-o`}>Condition</span>
              <Select
                name="filterOperator"
                aria-labelledby={`${id}-o`}
                size="sm"
                value={operator}
                onChange={(v) => {
                  setOperator(v as FilterOperator);
                  setProblem("");
                }}
                options={(Object.keys(OPERATOR_LABELS) as FilterOperator[]).map((op) => ({
                  value: op,
                  label: OPERATOR_LABELS[op],
                }))}
              />
            </div>
            {operator !== "not_empty" ? (
              <label className="rf-field">
                <span className="rf-field-label">Value</span>
                <input
                  type="text"
                  name="filterValue"
                  className="rf-input"
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    setProblem("");
                  }}
                  placeholder="Value"
                  aria-label="Filter value"
                />
              </label>
            ) : null}
            {problem ? (
              <p className="toolbar-error" role="alert">
                {problem}
              </p>
            ) : null}
            <div className="rf-panel-actions">
              <button type="button" className="rf-btn" onClick={onClear} disabled={!filter}>
                Clear
              </button>
              <button type="submit" className="rf-btn is-primary">
                Apply filter
              </button>
            </div>
          </form>
        ) : (
          <p className="muted">No questions available to filter.</p>
        )}

      </div>
    </>
  );
}
