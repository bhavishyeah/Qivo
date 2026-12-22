export type AnswerFilterOperator =
  | "equals"
  | "not_equals"
  | "contains"
  | "not_empty";

/**
 * Evaluate a single answer against an operator/value. This is the array-aware
 * operator engine shared verbatim by section jumps, visibility conditions, and
 * the report cross-question filter: for an array answer `equals` means
 * array-contains (not exact-set), `not_equals` array-excludes, `contains`
 * some-element substring, `not_empty` length>0; for a scalar they are
 * string-equality / substring (case-insensitive) / non-empty. Keeping one copy
 * guarantees the three callers never drift.
 */
export function matchesAnswerFilter(
  answer: unknown,
  operator: AnswerFilterOperator,
  value: string | undefined,
): boolean {
  const answerIsArray = Array.isArray(answer);
  switch (operator) {
    case "equals":
      return answerIsArray
        ? (answer as unknown[]).includes(value ?? "")
        : String(answer ?? "") === (value ?? "");
    case "not_equals":
      return answerIsArray
        ? !(answer as unknown[]).includes(value ?? "")
        : String(answer ?? "") !== (value ?? "");
    case "contains":
      return answerIsArray
        ? (answer as string[]).some((a) => a.includes(value ?? ""))
        : String(answer ?? "")
            .toLowerCase()
            .includes((value ?? "").toLowerCase());
    case "not_empty":
      return answerIsArray
        ? (answer as unknown[]).length > 0
        : answer !== undefined && answer !== null && answer !== "";
    default:
      return true;
  }
}
