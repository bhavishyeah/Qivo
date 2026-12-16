import type {
  AnswerValue,
  ConditionGroup,
  ConditionGroupRule,
  ConditionRule,
  Question,
} from "../types";
import { isOtherAnswer, otherText } from "./otherOption";

/**
 * Condition logic. Mirrored in apps/api/src/modules/forms/conditions.ts; both
 * run the shared vectors in test-vectors/conditions.json, so keep them in sync.
 */

export const MAX_CONDITION_RULES = 10;
const OPERATORS = ["equals", "not_equals", "contains", "not_empty", "in", "not_in"];

function isRule(value: unknown): value is ConditionGroupRule {
  if (!value || typeof value !== "object") return false;
  const rule = value as Record<string, unknown>;
  return (
    typeof rule.questionId === "string" &&
    typeof rule.operator === "string" &&
    OPERATORS.includes(rule.operator)
  );
}

/**
 * The one reader of a question's visibility logic. A valid `conditionGroup`
 * wins; otherwise the legacy `conditions` AND-array becomes `match: "all"`;
 * otherwise null (always visible). Never mutates or rewrites stored data.
 */
export function normalizeConditions(
  q: { conditionGroup?: unknown; conditions?: unknown },
): ConditionGroup | null {
  const group = q.conditionGroup as { match?: unknown; rules?: unknown } | null | undefined;
  if (group && typeof group === "object" && (group.match === "any" || group.match === "all") && Array.isArray(group.rules)) {
    const rules = group.rules.filter(isRule);
    if (rules.length > 0) return { match: group.match, rules };
  }
  if (Array.isArray(q.conditions)) {
    const rules = q.conditions.filter(isRule);
    if (rules.length > 0) return { match: "all", rules };
  }
  return null;
}

function isUnanswered(answer: unknown): boolean {
  return (
    answer === undefined ||
    answer === null ||
    answer === "" ||
    (Array.isArray(answer) && answer.length === 0)
  );
}

/** Booleans (YES_NO answers) compare as "yes"/"no" for in/not_in. */
function setText(item: unknown): string {
  if (item === true) return "yes";
  if (item === false) return "no";
  return String(item);
}

/** Evaluate one rule against its controlling question's answer. */
export function evalRule(rule: ConditionGroupRule, answer: unknown): boolean {
  const value = typeof rule.value === "string" ? rule.value : "";
  const answerIsArray = Array.isArray(answer);

  switch (rule.operator) {
    case "equals":
      return answerIsArray
        ? (answer as unknown[]).includes(value)
        : String(answer ?? "") === value;

    case "not_equals":
      return answerIsArray
        ? !(answer as unknown[]).includes(value)
        : String(answer ?? "") !== value;

    case "contains":
      return answerIsArray
        ? (answer as unknown[]).some((a) =>
            (isOtherAnswer(a) ? otherText(a) : String(a)).includes(value),
          )
        : (isOtherAnswer(answer) ? otherText(answer) : String(answer ?? ""))
            .toLowerCase()
            .includes(value.toLowerCase());

    case "not_empty":
      return answerIsArray
        ? (answer as unknown[]).length > 0
        : answer !== undefined && answer !== null && answer !== "";

    case "in":
    case "not_in": {
      if (isUnanswered(answer)) return false;
      const set = Array.isArray(rule.value)
        ? rule.value.map(String)
        : typeof rule.value === "string" && rule.value !== ""
          ? [rule.value]
          : [];
      if (set.length === 0) return false;
      const selected = answerIsArray ? (answer as unknown[]) : [answer];
      const hit = selected.some((item) => set.includes(setText(item)));
      return rule.operator === "in" ? hit : !hit;
    }

    default:
      return true;
  }
}

/**
 * Evaluates whether a question should be visible based on its conditions.
 * If no conditions, question is always visible.
 * All conditions must pass (AND logic).
 */
export function evaluateConditions(
  conditions: ConditionRule[] | undefined | null,
  answers: Record<string, AnswerValue>,
): boolean {
  if (!conditions || conditions.length === 0) return true;
  return conditions.every((rule) => evalRule(rule, answers[rule.questionId]));
}

/** Visibility of a question: group (any/all) or the legacy AND-array. */
export function isQuestionVisible(
  q: Pick<Question, "conditionGroup" | "conditions">,
  answers: Record<string, AnswerValue>,
): boolean {
  const group = normalizeConditions(q);
  if (!group) return true;
  const check = (rule: ConditionGroupRule) => evalRule(rule, answers[rule.questionId]);
  return group.match === "any" ? group.rules.some(check) : group.rules.every(check);
}

/** Types whose answer is one of a fixed set of options (usable with `in` / `not_in`). */
export const CONDITION_CHOICE_TYPES = ["SINGLE_CHOICE", "MULTIPLE_CHOICE", "DROPDOWN", "YES_NO"];

export function isChoiceController(q: Pick<Question, "type"> | undefined): boolean {
  return !!q && CONDITION_CHOICE_TYPES.includes(q.type);
}

/** The options a rule on this question can pick from. YES_NO has the fixed yes/no pair. */
export function choiceOptionsOf(q: Pick<Question, "type" | "options">): Array<{ value: string; label: string }> {
  if (q.type === "YES_NO") return [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];
  return (q.options ?? []).map((o) => ({ value: o.value, label: o.label }));
}

/**
 * Chosen when the second rule is added, then never recomputed: ANY when every
 * rule looks at the same question ("A or B"), otherwise ALL.
 */
export function defaultMatch(rules: ConditionGroupRule[]): ConditionGroup["match"] {
  return rules.length > 0 && rules.every((r) => r.questionId === rules[0]!.questionId) ? "any" : "all";
}

/** "missing": the controlling question is gone; "later": it now sits at or after this question. */
export function ruleIssue(
  rule: ConditionGroupRule,
  ownIndex: number,
  ordered: Array<Pick<Question, "id">>,
): "missing" | "later" | null {
  const refIndex = ordered.findIndex((q) => q.id === rule.questionId);
  if (refIndex === -1) return "missing";
  if (ownIndex >= 0 && refIndex >= ownIndex) return "later";
  return null;
}

const OPERATOR_TEXT: Record<ConditionGroupRule["operator"], string> = {
  equals: "is",
  not_equals: "is not",
  contains: "contains",
  not_empty: "is answered",
  in: "is",
  not_in: "is not",
};

/** One short phrase per rule, e.g. `Q3 is A or B`. `refLabel` shortens the controller's title. */
export function summarizeRule(
  rule: ConditionGroupRule,
  ref: Pick<Question, "type" | "options"> | undefined,
  refLabel: string,
): string {
  const op = OPERATOR_TEXT[rule.operator] ?? "is";
  if (rule.operator === "not_empty") return `${refLabel} ${op}`;
  const labels = ref ? choiceOptionsOf(ref) : [];
  const nameOf = (v: string) => labels.find((o) => o.value === v)?.label ?? v;
  const values = Array.isArray(rule.value) ? rule.value : rule.value ? [rule.value] : [];
  if (values.length === 0) return `${refLabel} ${op} ...`;
  return `${refLabel} ${op} ${values.map(nameOf).join(" or ")}`;
}

/** Summary for the collapsed row: rules joined by "or" (ANY) or "and" (ALL), cut at 60 characters. */
export function summarizeConditions(
  group: ConditionGroup,
  phrase: (rule: ConditionGroupRule) => string,
): string {
  const joiner = group.match === "any" ? " or " : " and ";
  const parts = group.rules.map(phrase);
  let text = "";
  for (let i = 0; i < parts.length; i++) {
    const next = text ? text + joiner + parts[i] : parts[i]!;
    if (text && next.length > 60) return `${text} +${parts.length - i} more`;
    text = next;
  }
  return text;
}