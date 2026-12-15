import { flushSync } from "react-dom";
import type { QuestionOption, QuestionType } from "../types";
import { useStableKeys } from "../lib/useStableKeys";
import { OPTION_LABEL_MAX, OPTIONS_PER_QUESTION_MAX } from "../lib/limits";
import { optionInputId } from "../lib/editorValidation";
import LimitCounter from "./LimitCounter";
import OptionTextarea from "./OptionTextarea";
import { focusField } from "../lib/focusField";

let optionSeq = 0;
/** A fresh option with a unique value (the editor re-derives the value from the label on edit). */
function makeOption(label: string): QuestionOption {
  return { value: `option_${Date.now()}_${++optionSeq}`, label };
}
/**
 * Option rows for a choice question in the builder. Each row is keyed by a
 * generated stable key (not the typed text), so the input keeps focus and caret
 * while typing.
 */
export default function ChoiceOptionsEditor({
  type,
  options,
  questionId = "q",
  allowsOther,
  otherOn,
  shuffleOn,
  onOptionsChange,
  onAllowOther,
  onShuffleOff,
}: {
  type: QuestionType;
  options: QuestionOption[];
  /** Used for stable input ids (the pre-save check scrolls to and focuses the offending option). */
  questionId?: string;
  allowsOther: boolean;
  otherOn: boolean;
  shuffleOn: boolean;
  onOptionsChange: (options: QuestionOption[]) => void;
  onAllowOther: (on: boolean) => void;
  onShuffleOff: () => void;
}) {
  const { keys, insertKeys, removeKey } = useStableKeys(options.length);
  const atMax = options.length >= OPTIONS_PER_QUESTION_MAX;
  /** Insert options at `at` and focus the first new one in the same gesture (keeps the keyboard open). */
  function insertAt(at: number, labels: string[], selectFirst: boolean) {
    const room = OPTIONS_PER_QUESTION_MAX - options.length;
    const take = labels.slice(0, Math.max(0, room));
    if (take.length === 0) return;
    flushSync(() => {
      insertKeys(at, take.length);
      onOptionsChange([...options.slice(0, at), ...take.map(makeOption), ...options.slice(at)]);
    });
    focusField(optionInputId(questionId, at), selectFirst);
  }
  function addOption() {
    insertAt(options.length, [`Option ${options.length + 1}`], true);
  }
  function updateOption(idx: number, label: string) {
    onOptionsChange(
      options.map((o, i) =>
        i === idx ? { ...o, label, value: label.toLowerCase().replace(/\s+/g, "_") || o.value } : o,
      ),
    );
  }
  function removeOption(idx: number) {
    removeKey(idx);
    onOptionsChange(options.filter((_, i) => i !== idx));
  }
  function backspaceRemove(idx: number) {
    if (options.length <= 1) return;
    flushSync(() => removeOption(idx));
    focusField(optionInputId(questionId, Math.max(0, idx - 1)));
  }
  /** Text with line breaks: the first line stays in this option, each further line becomes a new option below. */
  function splitLines(idx: number, text: string) {
    let lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) lines = [options[idx]!.label];
    // A lone Enter from a soft keyboard: keep the text and add a default option below.
    const pasted = lines.length > 1;
    const room = OPTIONS_PER_QUESTION_MAX - options.length;
    const extra = pasted ? lines.slice(1, 1 + Math.max(0, room)) : room > 0 ? [`Option ${options.length + 1}`] : [];
    const derive = (l: string, fallback: string) => l.toLowerCase().replace(/\s+/g, "_") || fallback;
    flushSync(() => {
      insertKeys(idx + 1, extra.length);
      onOptionsChange([
        ...options.slice(0, idx),
        { ...options[idx]!, label: lines[0]!, value: derive(lines[0]!, options[idx]!.value) },
        ...extra.map(makeOption).map((o) => ({ ...o, value: pasted ? derive(o.label, o.value) : o.value })),
        ...options.slice(idx + 1),
      ]);
    });
    focusField(optionInputId(questionId, idx + extra.length), !pasted);
  }
  // Keep the focused option from blurring when the Add row is pressed, so the keyboard stays open.
  const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();
  return (
    <div className="editor-options">
      {options.map((option, idx) => {
        const over = option.label.length > OPTION_LABEL_MAX;
        const counterId = `${optionInputId(questionId, idx)}-count`;
        return (
        <div key={keys[idx]} className={`editor-option-row${over ? " is-over-limit" : ""}`}>
          <span className={`editor-option-marker ${type === "MULTIPLE_CHOICE" ? "is-square" : ""}`} aria-hidden="true" />
          <OptionTextarea
            id={optionInputId(questionId, idx)}
            invalid={over}
            describedBy={over ? counterId : undefined}
            value={option.label}
            onValueChange={(v) => updateOption(idx, v)}
            onEnter={() => insertAt(idx + 1, [`Option ${options.length + 1}`], true)}
            onBackspaceEmpty={() => backspaceRemove(idx)}
            onMultiline={(text) => splitLines(idx, text)}
            placeholder={`Option ${idx + 1}`}
            ariaLabel={`Option ${idx + 1}`}
          />
          {options.length > 1 ? (
            <button
              type="button"
              className="editor-option-remove"
              onClick={(e) => { e.stopPropagation(); removeOption(idx); }}
              title={`Remove option ${idx + 1}`}
              aria-label={`Remove option ${idx + 1}`}
            >
              {"\u00d7"}
            </button>
          ) : <span className="editor-option-remove-slot" aria-hidden="true" />}
          <LimitCounter id={counterId} noun="Option" length={option.label.length} limit={OPTION_LABEL_MAX} />
        </div>
        );
      })}
      {allowsOther && otherOn ? (
        <div className="editor-option-row">
          <span className={`editor-option-marker ${type === "MULTIPLE_CHOICE" ? "is-square" : ""}`} aria-hidden="true" />
          <span className="editor-option-other">Other...</span>
          <button
            type="button"
            className="editor-option-remove"
            onClick={(e) => { e.stopPropagation(); onAllowOther(false); }}
            title='Remove "Other"'
            aria-label='Remove "Other" option'
          >
            {"\u00d7"}
          </button>
        </div>
      ) : null}
      <div className="editor-option-row">
        <span className={`editor-option-marker is-ghost ${type === "MULTIPLE_CHOICE" ? "is-square" : ""}`} aria-hidden="true" />
        <span className="editor-option-add-cell">
          <button
            type="button"
            className="editor-add-option"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            disabled={atMax}
            title={atMax ? `Up to ${OPTIONS_PER_QUESTION_MAX} options` : undefined}
            onClick={(e) => { e.stopPropagation(); addOption(); }}
          >
            Add option
          </button>
          {allowsOther && !otherOn ? (
            <>
              <span className="editor-option-or">or</span>
              <button
                type="button"
                className="editor-add-option"
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={(e) => { e.stopPropagation(); onAllowOther(true); }}
              >
                add &quot;Other&quot;
              </button>
            </>
          ) : null}
        </span>
      </div>
      {shuffleOn ? (
        <label className="editor-inline-toggle" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked
            onChange={() => onShuffleOff()}
          />
          <span>Shuffle option order{allowsOther && otherOn ? ' ("Other" stays last)' : ""}</span>
        </label>
      ) : null}
    </div>
  );
}