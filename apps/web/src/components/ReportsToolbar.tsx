// Compact controls bar for the reports dashboard:
//  - one slim row: a segmented date range (All time / 7d / 30d / Custom), a "Filters"
//    button with a count badge, a Lucky draw icon button (only when allowed) and a small
//    muted scope label ("All time - 3 responses") on the right (desktop). On phones the
//    scope label moves into the Filters button name,
//  - the Filters button opens a floating overlay (popover on desktop, bottom sheet on
//    phones) with the rule builder (up to 5 rules, Any/All, Apply, Clear); it never
//    pushes the page down,
//  - removable chips (one per rule) appear on one scrolling line only while a range or
//    filter is active.
//
// The toolbar is controlled: it owns no fetch logic and no debounce. It emits
// onRangeChange / onFilterChange and the page owns the ~300ms debounce. It is not
// sticky, so it can never cover the content below it.

import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import Select from "./Select";
import { CloseIcon, DiceIcon, FilterIcon, TrashIcon } from "./FormPageHeader";
import { stripRichText } from "../lib/richText";
import {
  MAX_FILTER_RULES,
  OPERATOR_LABELS,
  describeRule,
  isListOperator,
  isRuleComplete,
  newRule,
  operatorsFor,
  type FilterOperator,
  type FilterRule,
  type FilterState,
  type MatchMode,
  type ToolbarQuestion,
} from "../lib/reportFilters";
import "../styles/reports-filter.css";

export type { FilterOperator, FilterRule, FilterState, MatchMode, ToolbarQuestion };

export type RangePreset = "7d" | "30d" | "all" | "custom";

export type RangeState = {
  preset: RangePreset;
  // ISO date strings (yyyy-mm-dd) for the custom pickers; empty when unset.
  from: string;
  to: string;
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

  const filterCount = filter?.rules.length ?? 0;
  const scopeText =
    presetLabel(range) +
    (scopeCount !== null
      ? ` \u00b7 ${filterCount > 0 ? "filtered to " : ""}${scopeCount.toLocaleString()} response${scopeCount === 1 ? "" : "s"}`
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
      {range.preset !== "all" || filterCount > 0 ? (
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
          {filter && filter.rules.length > 1 ? (
            <span className="rf-chip rf-chip-mode">
              <span className="rf-chip-text">{filter.match === "any" ? "Match any" : "Match all"}</span>
            </span>
          ) : null}
          {filter?.rules.map((rule) => {
            const text = describeRule(rule, questions.find((q) => q.id === rule.questionId));
            return (
              <span className="rf-chip" key={rule.key}>
                <span className="rf-chip-text">{text}</span>
                <button
                  type="button"
                  className="rf-chip-clear"
                  aria-label={`Remove filter: ${text}`}
                  onClick={() => {
                    const rest = filter.rules.filter((r) => r.key !== rule.key);
                    onFilterChange(rest.length > 0 ? { match: filter.match, rules: rest } : null);
                  }}
                >
                  <CloseIcon width={12} height={12} />
                </button>
              </span>
            );
          })}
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
  const [match, setMatch] = useState<MatchMode>(filter?.match ?? "all");
  const [rules, setRules] = useState<FilterRule[]>(() =>
    filter && filter.rules.length > 0 ? filter.rules.map((r) => ({ ...r })) : [newRule(questions[0])],
  );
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
      }
      if (event.key !== "Escape" || inList(event.target)) return;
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

  function patchRule(key: string, patch: Partial<FilterRule>) {
    setRules((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setProblem("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (rules.some((r) => !isRuleComplete(r))) {
      setProblem("Fill in every rule before applying, or remove the ones you do not need.");
      return;
    }
    onApply({
      match,
      rules: rules.map((r) => ({
        ...r,
        value: isListOperator(r.operator) || r.operator === "not_empty" ? "" : r.value,
        values: isListOperator(r.operator) ? r.values : [],
      })),
    });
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
            <div className="rf-match" role="group" aria-label="Match mode">
              <span className="rf-field-label">Show responses that match</span>
              <div className="rf-seg">
                {(["all", "any"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="rf-range"
                    aria-pressed={match === m}
                    onClick={() => setMatch(m)}
                  >
                    {m === "all" ? "All rules" : "Any rule"}
                  </button>
                ))}
              </div>
            </div>
            <ol className="rf-rules">
              {rules.map((rule, index) => {
                const question = questions.find((q) => q.id === rule.questionId);
                const operators = operatorsFor(question);
                return (
                  <li key={rule.key} className="rf-rule" aria-label={`Rule ${index + 1}`}>
                    <div className="rf-rule-head">
                      <span className="rf-field-label">Rule {index + 1}</span>
                      <button
                        type="button"
                        className="rf-rule-remove"
                        aria-label={`Remove rule ${index + 1}`}
                        disabled={rules.length === 1}
                        onClick={() => {
                          setRules((list) => list.filter((r) => r.key !== rule.key));
                          setProblem("");
                        }}
                      >
                        <TrashIcon />
                      </button>
                    </div>
                    <Select
                      name={`filterQuestion${index}`}
                      aria-label={`Rule ${index + 1} question`}
                      size="sm"
                      value={rule.questionId}
                      onChange={(v) => {
                        const next = questions.find((q) => q.id === v);
                        patchRule(rule.key, {
                          questionId: v,
                          operator: operatorsFor(next)[0] ?? "equals",
                          value: "",
                          values: [],
                        });
                      }}
                      options={questions.map((q) => ({ value: q.id, label: stripRichText(q.label) }))}
                    />
                    <Select
                      name={`filterOperator${index}`}
                      aria-label={`Rule ${index + 1} condition`}
                      size="sm"
                      value={rule.operator}
                      onChange={(v) => patchRule(rule.key, { operator: v as FilterOperator })}
                      options={operators.map((op) => ({ value: op, label: OPERATOR_LABELS[op] }))}
                    />
                    {isListOperator(rule.operator) && question?.options ? (
                      <fieldset className="rf-options">
                        <legend className="sr-only">Rule {index + 1} options</legend>
                        {question.options.map((option) => (
                          <label key={option.value} className="rf-option">
                            <input
                              type="checkbox"
                              checked={rule.values.includes(option.value)}
                              onChange={(e) =>
                                patchRule(rule.key, {
                                  values: e.target.checked
                                    ? [...rule.values, option.value]
                                    : rule.values.filter((v) => v !== option.value),
                                })
                              }
                            />
                            <span>{stripRichText(option.label)}</span>
                          </label>
                        ))}
                      </fieldset>
                    ) : rule.operator !== "not_empty" ? (
                      <input
                        type="text"
                        name={`filterValue${index}`}
                        className="rf-input"
                        value={rule.value}
                        onChange={(e) => patchRule(rule.key, { value: e.target.value })}
                        placeholder="Value"
                        aria-label={`Rule ${index + 1} value`}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <button
              type="button"
              className="rf-add"
              disabled={rules.length >= MAX_FILTER_RULES}
              onClick={() => setRules((list) => [...list, newRule(questions[0])])}
            >
              {rules.length >= MAX_FILTER_RULES ? `Rule limit reached (${MAX_FILTER_RULES})` : "+ Add rule"}
            </button>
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