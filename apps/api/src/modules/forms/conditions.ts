import { isOtherAnswer, otherText } from "./otherOption.js";
import { isAnswerableQuestion } from "./questionKinds.js";

/**
 * Condition logic. Mirrored in apps/web/src/lib/conditions.ts; both run the
 * shared vectors in test-vectors/conditions.json, so keep them in sync.
 */

export const MAX_CONDITION_RULES = 10;

export type ConditionOperator =
  | "equals"
  | "not_equals"
  | "contains"
  | "not_empty"
  | "in"
  | "not_in";

export type ConditionGroupRule = {
  questionId: string;
  operator: ConditionOperator;
  value?: string | string[] | undefined;
};

export type ConditionGroup = {
  match: "any" | "all";
  rules: ConditionGroupRule[];
};

const OPERATORS = ["equals", "not_equals", "contains", "not_empty", "in", "not_in"];
export const CHOICE_TYPES = ["SINGLE_CHOICE", "MULTIPLE_CHOICE", "DROPDOWN", "YES_NO"];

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

/** Visibility of a question: group (any/all) or the legacy AND-array. */
export function isQuestionVisible(
  q: { conditionGroup?: unknown; conditions?: unknown },
  answers: Record<string, unknown>,
): boolean {
  const group = normalizeConditions(q);
  if (!group) return true;
  const check = (rule: ConditionGroupRule) => evalRule(rule, answers[rule.questionId]);
  return group.match === "any" ? group.rules.some(check) : group.rules.every(check);
}

type RefQuestion = {
  id: string;
  type: string;
  options?: Array<{ value: string }>;
};
type RefSchema = { sections: Array<{ questions: RefQuestion[] }> };

function conditionError(message: string): Error {
  const error = new Error(message);
  error.name = "FORM_SCHEMA_INVALID";
  return error;
}

function choiceValues(controller: RefQuestion): string[] {
  if (controller.type === "YES_NO") return ["yes", "no"];
  return (controller.options ?? []).map((o) => o.value);
}

/**
 * Problem with one group rule of the question at `index` in `ordered`, or null.
 * Option membership (last check) applies only to `in`/`not_in`.
 */
function ruleProblem(
  rule: ConditionGroupRule,
  index: number,
  ordered: RefQuestion[],
  checkOptions: boolean,
): string | null {
  const refIndex = ordered.findIndex((q) => q.id === rule.questionId);
  if (refIndex === -1) return "That condition refers to a question that no longer exists.";
  if (refIndex >= index) return "A condition can only use a question that comes earlier.";
  const controller = ordered[refIndex] as RefQuestion;
  if (!isAnswerableQuestion({ type: controller.type })) {
    return "That question cannot be used in a condition.";
  }
  if (rule.operator === "in" || rule.operator === "not_in") {
    if (!CHOICE_TYPES.includes(controller.type)) {
      return "'is any of' only works with choice questions.";
    }
    if (checkOptions && Array.isArray(rule.value)) {
      const allowed = choiceValues(controller);
      if (rule.value.some((v) => !allowed.includes(v))) {
        return "Pick options that exist on that question.";
      }
    }
  }
  return null;
}

/**
 * Reference check for a group written through PATCH. Throws FORM_SCHEMA_INVALID
 * (mapped to a friendly 400) on the first problem. Legacy `conditions` writes are
 * not reference-checked (unchanged from before).
 */
export function assertConditionRefs(
  schema: RefSchema,
  questionId: string,
  group: ConditionGroup,
): void {
  const ordered = schema.sections.flatMap((s) => s.questions);
  const index = ordered.findIndex((q) => q.id === questionId);
  if (index === -1) return;
  for (const rule of group.rules) {
    const problem = ruleProblem(rule, index, ordered, true);
    if (problem) throw conditionError(problem);
  }
}

/**
 * Publish gate. Only stored `conditionGroup` rules are checked; legacy
 * `conditions` on live forms are never newly blocked. Throws FORM_NOT_READY.
 */
export function assertConditionsPublishable(schema: RefSchema): void {
  const ordered = schema.sections.flatMap((s) => s.questions);
  const answerable = ordered.filter((q) => isAnswerableQuestion({ type: q.type }));
  const problems: string[] = [];
  ordered.forEach((question, index) => {
    const group = (question as { conditionGroup?: unknown }).conditionGroup as
      | { match?: unknown; rules?: unknown }
      | null
      | undefined;
    if (!group || typeof group !== "object" || !Array.isArray(group.rules)) return;
    const n = answerable.indexOf(question) + 1;
    const where = n > 0 ? `Question ${n}` : "A text block";
    if (group.rules.length > MAX_CONDITION_RULES) {
      problems.push(`${where} has more than ${MAX_CONDITION_RULES} conditions.`);
      return;
    }
    for (const rule of group.rules.filter(isRule)) {
      if ((rule.operator === "in" || rule.operator === "not_in") && (!Array.isArray(rule.value) || rule.value.length === 0)) {
        problems.push(`${where} has a condition with no options chosen.`);
        break;
      }
      const problem = ruleProblem(rule, index, ordered, true);
      if (problem) {
        problems.push(`${where} has a condition that is not valid: ${problem}`);
        break;
      }
    }
  });
  if (problems.length === 0) return;
  const list = problems.slice(0, 5).join(" ");
  const error = new Error(
    `${list}${problems.length > 5 ? ` and ${problems.length - 5} more.` : ""} Fix or remove the condition before publishing.`,
  );
  error.name = "FORM_NOT_READY";
  throw error;
}
