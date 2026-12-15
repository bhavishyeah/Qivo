import { useRef, type ClipboardEvent } from "react";
import { useAutoGrow } from "../lib/useAutoGrow";
/**
 * One option/row/column input in the builder: an auto-growing textarea (wraps to 2-3+ lines, no
 * clipping). Enter never inserts a line break: it asks the list to add a new option below.
 */
export default function OptionTextarea({
  id,
  value,
  placeholder,
  ariaLabel,
  invalid,
  describedBy,
  maxLength,
  onValueChange,
  onEnter,
  onBackspaceEmpty,
  onMultiline,
}: {
  id?: string;
  value: string;
  placeholder?: string;
  ariaLabel: string;
  invalid?: boolean;
  describedBy?: string;
  maxLength?: number;
  onValueChange: (value: string) => void;
  /** Enter was pressed: add an option below and focus it. */
  onEnter?: () => void;
  /** Backspace in an empty option: remove it and focus the previous one. */
  onBackspaceEmpty?: () => void;
  /** Text with line breaks (paste, or a soft keyboard that inserted one): the full new text. */
  onMultiline?: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(ref, value, { minRows: 1 });
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const text = e.clipboardData.getData("text");
    if (!onMultiline || !/[\r\n]/.test(text.trim())) return;
    e.preventDefault();
    const el = e.currentTarget;
    onMultiline(value.slice(0, el.selectionStart) + text + value.slice(el.selectionEnd));
  }
  return (
    <textarea
      ref={ref}
      id={id}
      rows={1}
      enterKeyHint="next"
      className="editor-option-input editor-autogrow"
      aria-label={ariaLabel}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      placeholder={placeholder}
      maxLength={maxLength}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onPaste={onPaste}
      onChange={(e) => {
        const next = e.target.value;
        if (/[\r\n]/.test(next)) {
          // Some Android keyboards insert the break instead of sending an Enter keydown.
          if (onMultiline) onMultiline(next);
          else onValueChange(next.replace(/\r?\n/g, " "));
          return;
        }
        onValueChange(next);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter?.();
        } else if (e.key === "Backspace" && value === "" && onBackspaceEmpty) {
          e.preventDefault();
          onBackspaceEmpty();
        }
      }}
    />
  );
}
