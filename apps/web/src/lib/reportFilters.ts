// Multi-rule report filter: the rule shape and operators mirror the API (answerRules.ts).
export const MAX_FILTER_RULES = 5;

export type FilterOperator = "equals" | "not_equals" | "contains" | "not_empty" | "in" | "not_in";
export type MatchMode = "all" | "any";

export type FilterRule = {
  /** Client-only key for React lists; never sent to the API. */
  key: string;
  questionId: string;
  operator: FilterOperator;
  /** Free text for equals / not_equals / contains. */
  value: string;
  /** Selected option values for in / not_in. */
  values: string[];
};

export type FilterState = { match: MatchMode; rules: FilterRule[] } | null;

export type ToolbarQuestion = {
  id: string;
  label: string;
  /** Present for choice questions: the stored value and the label shown to respondents. */
  options?: Array<{ value: string; label: string }>;
};

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
  equals: "equals",
  not_equals: "does not equal",
  contains: "contains",
  not_empty: "is not empty",
  in: "is one of",
  not_in: "is none of",
};

const TEXT_OPERATORS: FilterOperator[] = ["equals", "not_equals", "contains", "not_empty"];
const CHOICE_OPERATORS: FilterOperator[] = ["in", "not_in", "not_empty"];

export function operatorsFor(question: ToolbarQuestion | undefined): FilterOperator[] {
  return question?.options && question.options.length > 0 ? CHOICE_OPERATORS : TEXT_OPERATORS;
}

export function isListOperator(op: FilterOperator): boolean {
  return op === "in" || op === "not_in";
}

let counter = 0;
export function newRule(question: ToolbarQuestion | undefined): FilterRule {
  counter += 1;
  return {
    key: `rule-${counter}`,
    questionId: question?.id ?? "",
    operator: operatorsFor(question)[0] ?? "equals",
    value: "",
    values: [],
  };
}

/** True when the rule has what its operator needs. */
export function isRuleComplete(rule: FilterRule): boolean {
  if (!rule.questionId) return false;
  if (rule.operator === "not_empty") return true;
  if (isListOperator(rule.operator)) return rule.values.length > 0;
  return rule.value.trim() !== "";
}

export type ApiRuleFilter = {
  match: MatchMode;
  rules: Array<{ questionId: string; operator: FilterOperator; value?: string; values?: string[] }>;
};

/** The rule filter in the API shape (no client keys), or undefined when no rules are set. */
export function filterToApi(filter: FilterState): ApiRuleFilter | undefined {
  if (!filter || filter.rules.length === 0) return undefined;
  return {
    match: filter.match,
    rules: filter.rules.map((r) => ({
      questionId: r.questionId,
      operator: r.operator,
      ...(r.operator === "not_empty" ? {} : isListOperator(r.operator) ? { values: r.values } : { value: r.value }),
    })),
  };
}

/** Query string parts (`rules` JSON + `match`) for the report, responses and draw endpoints. */
export function filterToParams(filter: FilterState): Record<string, string> {
  const api = filterToApi(filter);
  return api ? { rules: JSON.stringify(api.rules), match: api.match } : {};
}

/** Human summary of one rule for chips. */
export function describeRule(rule: FilterRule, question: ToolbarQuestion | undefined): string {
  const label = question?.label ?? "Question";
  if (rule.operator === "not_empty") return `${label} ${OPERATOR_LABELS.not_empty}`;
  if (isListOperator(rule.operator)) {
    const names = rule.values.map((v) => question?.options?.find((o) => o.value === v)?.label ?? v);
    return `${label} ${OPERATOR_LABELS[rule.operator]} ${names.join(", ")}`;
  }
  return `${label} ${OPERATOR_LABELS[rule.operator]} \u201c${rule.value}\u201d`;
}
