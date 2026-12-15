import type { Question, QuestionOption } from "../types";
import { flushSync } from "react-dom";
import { GRID_LABEL_MAX } from "../lib/limits";
import OptionTextarea from "./OptionTextarea";
import { focusField } from "../lib/focusField";

function nextValue(prefix: string, list: QuestionOption[]): string {
  let n = list.length + 1;
  while (list.some((o) => o.value === `${prefix}_${n}`)) n += 1;
  return `${prefix}_${n}`;
}

function OptionList({
  questionId,
  title,
  prefix,
  noun,
  items,
  onChange,
}: {
  questionId: string;
  title: string;
  prefix: string;
  noun: string;
  items: QuestionOption[];
  onChange: (items: QuestionOption[]) => void;
}) {
  const fieldId = (i: number) => `grid-${questionId}-${prefix}-${i}`;
  function insertAt(at: number) {
    flushSync(() =>
      onChange([
        ...items.slice(0, at),
        { value: nextValue(prefix, items), label: `${noun} ${items.length + 1}` },
        ...items.slice(at),
      ]),
    );
    focusField(fieldId(at), true);
  }
  return (
    <div className="grid-editor-list">
      <strong className="grid-editor-title">{title}</strong>
      {items.map((item, idx) => (
        <div className="editor-option-row is-grid" key={item.value}>
          <span className="grid-editor-index" aria-hidden="true">{idx + 1}.</span>
          <OptionTextarea
            id={fieldId(idx)}
            ariaLabel={`${noun} ${idx + 1}`}
            value={item.label}
            maxLength={GRID_LABEL_MAX}
            onValueChange={(v) => onChange(items.map((it, i) => (i === idx ? { ...it, label: v } : it)))}
            onEnter={() => insertAt(idx + 1)}
            onBackspaceEmpty={() => {
              if (items.length <= 1) return;
              flushSync(() => onChange(items.filter((_, i) => i !== idx)));
              focusField(fieldId(Math.max(0, idx - 1)));
            }}
          />
          {items.length > 1 ? (
            <button
              type="button"
              className="editor-option-remove"
              aria-label={`Remove ${noun.toLowerCase()} ${idx + 1}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange(items.filter((_, i) => i !== idx));
              }}
            >
              {"\u00d7"}
            </button>
          ) : <span className="editor-option-remove-slot" aria-hidden="true" />}
        </div>
      ))}
      <button
        type="button"
        className="editor-add-option"
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          insertAt(items.length);
        }}
      >
        Add {noun.toLowerCase()}
      </button>
    </div>
  );
}
/** Editor body for multiple-choice and checkbox grids: rows, columns and the per-row requirement. */
export function GridEditor({
  question,
  onChange,
}: {
  question: Question;
  onChange: (id: string, patch: Partial<Question>) => void;
}) {
  const rows = question.settings?.rows ?? [];
  const columns = question.settings?.columns ?? [];
  const patch = (next: Partial<NonNullable<Question["settings"]>>) =>
    onChange(question.id, { settings: { ...question.settings, ...next } });
  return (
    <div className="grid-editor" onClick={(e) => e.stopPropagation()}>
      <div className="grid-editor-lists">
        <OptionList questionId={question.id} title="Rows" prefix="row" noun="Row" items={rows} onChange={(rows) => patch({ rows })} />
        <OptionList questionId={question.id} title="Columns" prefix="col" noun="Column" items={columns} onChange={(columns) => patch({ columns })} />
      </div>
      <label className="grid-editor-require">
        <input
          type="checkbox"
          checked={Boolean(question.settings?.requireEachRow)}
          onChange={(e) => patch({ requireEachRow: e.target.checked })}
        />
        Require a response in each row
      </label>
    </div>
  );
}