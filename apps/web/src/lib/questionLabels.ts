import { stripRichText } from "./richText";

/** Full plain-text label for a select option: rich-text markers stripped, never truncated. */
export function questionOptionLabel(label: string | undefined, number?: number): string {
  const plain = stripRichText(label ?? "").trim() || "Untitled question";
  return number ? `Q${number}. ${plain}` : plain;
}

/** 1-based number of a question within the list the editor numbers (0 when absent). */
export function questionNumber(list: Array<{ id: string }>, id: string): number {
  return list.findIndex((q) => q.id === id) + 1;
}
