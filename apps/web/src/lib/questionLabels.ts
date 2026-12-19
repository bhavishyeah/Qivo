import { stripRichText } from "./richText";
import { displayNumber } from "./questionKinds";
import type { Question } from "../types";

/** Full plain-text label for a select option: rich-text markers stripped, never truncated. */
export function questionOptionLabel(label: string | undefined, number?: number): string {
  const plain = stripRichText(label ?? "").trim() || "Untitled question";
  return number ? `Q${number}. ${plain}` : plain;
}

/** Card number of a question: same function the editor cards use (0 for blocks or unknown ids). */
export function questionNumber(list: Array<{ id: string; type: string }>, id: string): number {
  return displayNumber(list as Pick<Question, "id" | "type">[], id) ?? 0;
}
