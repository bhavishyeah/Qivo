import { stripRichText } from "../../utils/stripRichText.js";
import { isAnswerableQuestion } from "./questionKinds.js";
/**
 * Drafts may keep an empty question label (the editor shows a ghost placeholder), but a form
 * cannot go live (publish or schedule) while an answerable question has none.
 * `questions` must be the answerable questions in display order.
 */
export function assertQuestionsTitled(questions: Array<{ label: string }>): void {
  const missing = questions
    .map((q, i) => ({ n: i + 1, empty: !stripRichText(q.label ?? "").trim() }))
    .filter((q) => q.empty)
    .map((q) => q.n);
  if (missing.length === 0) return;
  const list = missing.slice(0, 5).map((n) => `Question ${n}`).join(", ");
  const error = new Error(
    missing.length === 1
      ? `${list} has no title. Add a title before publishing.`
      : `${list}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""} have no title. Add titles before publishing.`,
  );
  error.name = "FORM_NOT_READY";
  throw error;
}

/**
 * A published form is edited in place and respondents see the schema immediately, so an empty label
 * is stored as the plain fallback text there. Drafts keep the empty label (ghost placeholder in the editor).
 */
export function labelForStatus(label: string, status: string, type?: string): string {
  const trimmed = label.trim();
  if (trimmed || status !== "PUBLISHED") return trimmed;
  // Content-only blocks (text/image) may legitimately have no title.
  if (type !== undefined && !isAnswerableQuestion({ type })) return trimmed;
  return "Untitled question";
}
