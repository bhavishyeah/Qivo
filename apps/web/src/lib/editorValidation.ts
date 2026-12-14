import {
  FORM_DESCRIPTION_MAX,
  FORM_TITLE_MAX,
  GRID_LABEL_MAX,
  IMAGE_CAPTION_MAX,
  OPTIONS_PER_QUESTION_MAX,
  OPTION_LABEL_MAX,
  QUESTION_DESCRIPTION_MAX,
  QUESTION_LABEL_MAX,
  SCALE_LABEL_MAX,
  TEXT_BLOCK_DESCRIPTION_MAX,
} from "./limits";
import { displayNumber } from "./questionKinds";
import type { Question } from "../types";

/** Shared by the live counters and the pre-save pass, so both always agree. */
export type FieldKind =
  | "label"
  | "description"
  | "option"
  | "options"
  | "row"
  | "column"
  | "caption"
  | "minLabel"
  | "maxLabel";

export type FieldIssue = {
  questionId: string;
  field: FieldKind;
  /** Option / row / column index (0-based) when the field is a list item. */
  index?: number;
  length: number;
  limit: number;
  kind: "too_long" | "empty" | "too_many";
  /** Human sentence without the question prefix, e.g. "Option 3 is too long (max 500 characters)". */
  message: string;
  /** DOM id of the offending input, when it has one. */
  elementId: string;
};

export function descriptionLimit(type: string): number {
  return type === "TEXT_BLOCK" ? TEXT_BLOCK_DESCRIPTION_MAX : QUESTION_DESCRIPTION_MAX;
}

/** Counter text, e.g. "Option is too long: 512/500". */
export function counterText(noun: string, length: number, limit: number): string {
  return length > limit ? `${noun} is too long: ${length}/${limit}` : `${length}/${limit}`;
}

/** True once a counter should be visible (80% of the cap, or over it). */
export function nearLimit(length: number, limit: number): boolean {
  return length >= Math.floor(limit * 0.8);
}

export function optionInputId(questionId: string, index: number): string {
  return `editor-opt-${questionId}-${index}`;
}
export function fieldInputId(questionId: string, field: FieldKind, index?: number): string {
  if (field === "option") return optionInputId(questionId, index ?? 0);
  return `editor-${field}-${questionId}${index === undefined ? "" : `-${index}`}`;
}

function tooLong(q: Question, field: FieldKind, noun: string, length: number, limit: number, index?: number): FieldIssue {
  return {
    questionId: q.id,
    field,
    ...(index !== undefined ? { index } : {}),
    length,
    limit,
    kind: "too_long",
    message: `${noun} is too long (max ${limit} characters)`,
    elementId: fieldInputId(q.id, field, index),
  };
}

/** Length/emptiness problems that the API would reject for this question. Pure. */
export function validateQuestion(q: Question): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const label = q.label ?? "";
  if (label.length > QUESTION_LABEL_MAX) issues.push(tooLong(q, "label", "The question text", label.length, QUESTION_LABEL_MAX));
  else if (q.type !== "IMAGE_BLOCK" && label.trim() === "") {
    issues.push({ questionId: q.id, field: "label", length: 0, limit: QUESTION_LABEL_MAX, kind: "empty", message: "The question text is empty", elementId: fieldInputId(q.id, "label") });
  }
  const desc = q.description ?? "";
  const descMax = descriptionLimit(q.type);
  if (desc.length > descMax) issues.push(tooLong(q, "description", "The description", desc.length, descMax));
  const options = q.options ?? [];
  if (options.length > OPTIONS_PER_QUESTION_MAX) {
    issues.push({ questionId: q.id, field: "options", length: options.length, limit: OPTIONS_PER_QUESTION_MAX, kind: "too_many", message: `There are too many options (max ${OPTIONS_PER_QUESTION_MAX})`, elementId: fieldInputId(q.id, "options") });
  }
  options.forEach((o, i) => {
    if (o.label.length > OPTION_LABEL_MAX) issues.push(tooLong(q, "option", `Option ${i + 1}`, o.label.length, OPTION_LABEL_MAX, i));
    else if (o.label.trim() === "") {
      issues.push({ questionId: q.id, field: "option", index: i, length: 0, limit: OPTION_LABEL_MAX, kind: "empty", message: `Option ${i + 1} is empty`, elementId: fieldInputId(q.id, "option", i) });
    }
  });
  (q.settings?.rows ?? []).forEach((r, i) => {
    if (r.label.length > GRID_LABEL_MAX) issues.push(tooLong(q, "row", `Row ${i + 1}`, r.label.length, GRID_LABEL_MAX, i));
  });
  (q.settings?.columns ?? []).forEach((c, i) => {
    if (c.label.length > GRID_LABEL_MAX) issues.push(tooLong(q, "column", `Column ${i + 1}`, c.label.length, GRID_LABEL_MAX, i));
  });
  const caption = q.imageCaption ?? "";
  if (caption.length > IMAGE_CAPTION_MAX) issues.push(tooLong(q, "caption", "The image caption", caption.length, IMAGE_CAPTION_MAX));
  for (const key of ["minLabel", "maxLabel"] as const) {
    const v = q.settings?.[key] ?? "";
    if (v.length > SCALE_LABEL_MAX) issues.push(tooLong(q, key, key === "minLabel" ? "The low label" : "The high label", v.length, SCALE_LABEL_MAX));
  }
  return issues;
}

/** "Question 5" for answerable questions, "Block 7" for text/image blocks (position in the form). */
export function questionName(questions: Pick<Question, "id" | "type">[], id: string): string {
  const num = displayNumber(questions, id);
  if (num !== null) return `Question ${num}`;
  const pos = questions.findIndex((q) => q.id === id);
  return pos >= 0 ? `Block ${pos + 1}` : "Question";
}

export function describeIssue(questions: Question[], issue: FieldIssue): string {
  return `${questionName(questions, issue.questionId)}: ${issue.message}.`;
}

export type HeaderIssue = { field: "title" | "description"; length: number; limit: number; message: string };

/** Over-limit form title/description (the header card). */
export function validateHeader(header: { title?: string | null; description?: string | null }): HeaderIssue[] {
  const out: HeaderIssue[] = [];
  const title = header.title ?? "";
  if (title.length > FORM_TITLE_MAX) out.push({ field: "title", length: title.length, limit: FORM_TITLE_MAX, message: `The form title is too long (max ${FORM_TITLE_MAX} characters).` });
  const desc = header.description ?? "";
  if (desc.length > FORM_DESCRIPTION_MAX) out.push({ field: "description", length: desc.length, limit: FORM_DESCRIPTION_MAX, message: `The form description is too long (max ${FORM_DESCRIPTION_MAX} characters).` });
  return out;
}