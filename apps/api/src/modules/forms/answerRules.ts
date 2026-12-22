import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { HttpError } from "../../utils/httpError.js";
import { zodErrorMessage } from "../../utils/zodMessage.js";
import { matchesAnswerFilter } from "./answerMatch.js";

/**
 * Multi-rule answer filter shared by the report, the lucky draw eligible pool and the
 * responses list. The operators are the ones used by form conditions, plus `in` and
 * `not_in` (a list of options) for choice questions. One rule list is evaluated either
 * in memory (`matchesRules`, the report path) or as one SQL predicate (`rulesToSql`,
 * the draw and list paths); both follow the same array-aware semantics.
 */
export const MAX_FILTER_RULES = 5;
export const RULE_OPERATORS = ["equals", "not_equals", "contains", "not_empty", "in", "not_in"] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];
export const CHOICE_ONLY_OPERATORS: readonly RuleOperator[] = ["in", "not_in"];
const CHOICE_TYPES = new Set(["SINGLE_CHOICE", "MULTIPLE_CHOICE", "DROPDOWN", "YES_NO"]);

export const answerRuleSchema = z
  .strictObject({
    questionId: z.string().min(1).max(200),
    operator: z.enum(RULE_OPERATORS),
    value: z.string().max(10_000).optional(),
    values: z.array(z.string().min(1).max(1_000)).max(50).optional(),
  })
  .superRefine((rule, ctx) => {
    if (rule.operator === "in" || rule.operator === "not_in") {
      if (!rule.values || rule.values.length === 0) {
        ctx.addIssue({ code: "custom", path: ["values"], message: "Pick at least one option for this rule." });
      }
    } else if (rule.operator !== "not_empty" && (rule.value ?? "") === "") {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Enter a value for this rule." });
    }
  });
export type AnswerRule = z.infer<typeof answerRuleSchema>;

export const ruleFilterSchema = z.strictObject({
  match: z.enum(["all", "any"]).default("all"),
  rules: z.array(answerRuleSchema).min(1).max(MAX_FILTER_RULES),
});
export type RuleFilter = z.infer<typeof ruleFilterSchema>;

/** Parses the `rules` (JSON) and `match` query parameters. Returns null when no rules are sent. */
export function parseRuleFilterParams(rules: string | undefined, match: string | undefined): RuleFilter | null {
  if (rules === undefined || rules === "") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(rules);
  } catch {
    throw new HttpError(400, "INVALID_FILTER_RULES", "The filter rules could not be read. Reset the filters and try again.");
  }
  const parsed = ruleFilterSchema.safeParse({ match: match ?? "all", rules: raw });
  if (!parsed.success) {
    throw new HttpError(400, "INVALID_FILTER_RULES", zodErrorMessage(parsed.error));
  }
  return parsed.data;
}

type RuleQuestion = { id: string; type: string };

/** Friendly 400 for rules that name a deleted question or use a choice-only operator wrongly. */
export function assertRulesMatchQuestions(filter: RuleFilter, questions: readonly RuleQuestion[]): void {
  const byId = new Map(questions.map((q) => [q.id, q]));
  for (const rule of filter.rules) {
    const question = byId.get(rule.questionId);
    if (!question) {
      throw new HttpError(
        400,
        "UNKNOWN_FILTER_QUESTION",
        "A filter rule refers to a question that no longer exists. Remove that rule and try again.",
      );
    }
    if (CHOICE_ONLY_OPERATORS.includes(rule.operator) && !CHOICE_TYPES.has(question.type)) {
      throw new HttpError(
        400,
        "INVALID_FILTER_RULES",
        "The 'is one of' and 'is none of' conditions only work for choice questions.",
      );
    }
  }
}

/** The questions of a stored form schema (id and type), for validating rules. */
export function schemaRuleQuestions(schema: unknown): RuleQuestion[] {
  const sections = (schema as { sections?: Array<{ questions?: RuleQuestion[] }> } | null)?.sections ?? [];
  return sections.flatMap((s) => s.questions ?? []);
}

function matchesRule(answer: unknown, rule: AnswerRule): boolean {
  if (rule.operator === "in" || rule.operator === "not_in") {
    const values = rule.values ?? [];
    const hit = Array.isArray(answer)
      ? (answer as unknown[]).some((a) => typeof a === "string" && values.includes(a))
      : values.includes(String(answer ?? ""));
    return rule.operator === "in" ? hit : !hit;
  }
  return matchesAnswerFilter(answer, rule.operator, rule.value);
}

/** In-memory evaluation of a rule list against one response's answers. */
export function matchesRules(answers: Record<string, unknown>, filter: RuleFilter): boolean {
  const test = (rule: AnswerRule) => matchesRule(answers[rule.questionId], rule);
  return filter.match === "any" ? filter.rules.some(test) : filter.rules.every(test);
}

function ruleSql(alias: Prisma.Sql, rule: AnswerRule): Prisma.Sql {
  const a = Prisma.sql`(${alias}."answers" -> ${rule.questionId}::text)`;
  const text = Prisma.sql`(${a} #>> '{}')`;
  const isArray = Prisma.sql`jsonb_typeof(${a}) = 'array'`;
  // Prisma.join rejects an empty array; schema validation guarantees values for in/not_in.
  const list = rule.values?.length ? Prisma.join(rule.values.map((v) => Prisma.sql`${v}::text`)) : Prisma.sql`NULL`;
  const value = Prisma.sql`${rule.value ?? ""}::text`;
  const equals = Prisma.sql`CASE WHEN ${isArray} THEN jsonb_exists(${a}, ${value}) ELSE COALESCE(${text} = ${value}, false) END`;
  const isIn = Prisma.sql`CASE WHEN ${isArray}
    THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(${a}) AS e(v) WHERE e.v IN (${list}))
    ELSE COALESCE(${text} IN (${list}), false) END`;
  switch (rule.operator) {
    case "equals":
      return equals;
    case "not_equals":
      return Prisma.sql`NOT (${equals})`;
    case "contains":
      return Prisma.sql`CASE WHEN ${isArray}
        THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(${a}) AS e(v) WHERE strpos(e.v, ${value}) > 0)
        ELSE strpos(lower(COALESCE(${text}, '')), lower(${value})) > 0 END`;
    case "not_empty":
      return Prisma.sql`CASE WHEN ${isArray} THEN jsonb_array_length(${a}) > 0 ELSE COALESCE(${text}, '') <> '' END`;
    case "in":
      return isIn;
    case "not_in":
      return Prisma.sql`NOT (${isIn})`;
  }
}

/** One SQL predicate (no extra queries) for a rule list over "FormResponse" aliased as `alias`. */
export function rulesToSql(filter: RuleFilter, alias = "r"): Prisma.Sql {
  const a = Prisma.raw(`"${alias}"`.replace(/[^\w"]/g, ""));
  const parts = filter.rules.map((rule) => ruleSql(a, rule));
  return Prisma.sql`(${Prisma.join(parts, filter.match === "any" ? " OR " : " AND ")})`;
}
