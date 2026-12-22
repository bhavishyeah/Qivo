import { describe, expect, it } from "vitest";
import {
  assertRulesMatchQuestions,
  matchesRules,
  parseRuleFilterParams,
  ruleFilterSchema,
  type RuleFilter,
} from "./answerRules.js";

const rule = (questionId: string, operator: string, extra: Record<string, unknown> = {}) =>
  ({ questionId, operator, ...extra }) as RuleFilter["rules"][number];

describe("matchesRules truth table", () => {
  const row = { a: "Pune", b: ["Tea", "Coffee"], c: "" };
  const hit = rule("a", "equals", { value: "Pune" });
  const miss = rule("a", "equals", { value: "Delhi" });

  it.each([
    ["all", [hit, hit], true],
    ["all", [hit, miss], false],
    ["all", [miss, miss], false],
    ["any", [hit, hit], true],
    ["any", [hit, miss], true],
    ["any", [miss, miss], false],
  ] as const)("match %s with %j gives %s", (match, rules, expected) => {
    expect(matchesRules(row, { match, rules: [...rules] })).toBe(expected);
  });

  it("supports in / not_in on scalar and array answers", () => {
    expect(matchesRules(row, { match: "all", rules: [rule("a", "in", { values: ["Pune", "Goa"] })] })).toBe(true);
    expect(matchesRules(row, { match: "all", rules: [rule("a", "not_in", { values: ["Pune"] })] })).toBe(false);
    expect(matchesRules(row, { match: "all", rules: [rule("b", "in", { values: ["Coffee"] })] })).toBe(true);
    expect(matchesRules(row, { match: "all", rules: [rule("b", "not_in", { values: ["Juice"] })] })).toBe(true);
    expect(matchesRules(row, { match: "all", rules: [rule("b", "not_in", { values: ["Tea", "Juice"] })] })).toBe(false);
  });

  it("treats a missing answer as not equal, not in and empty", () => {
    expect(matchesRules(row, { match: "all", rules: [rule("zz", "not_equals", { value: "x" })] })).toBe(true);
    expect(matchesRules(row, { match: "all", rules: [rule("zz", "not_in", { values: ["x"] })] })).toBe(true);
    expect(matchesRules(row, { match: "all", rules: [rule("zz", "not_empty")] })).toBe(false);
    expect(matchesRules(row, { match: "all", rules: [rule("c", "not_empty")] })).toBe(false);
  });
});

describe("rule schema", () => {
  it("caps rules at 5 and requires values", () => {
    const five = Array.from({ length: 5 }, () => rule("a", "equals", { value: "x" }));
    expect(ruleFilterSchema.safeParse({ rules: five }).success).toBe(true);
    expect(ruleFilterSchema.safeParse({ rules: [...five, five[0]] }).success).toBe(false);
    expect(ruleFilterSchema.safeParse({ rules: [] }).success).toBe(false);
    expect(ruleFilterSchema.safeParse({ rules: [rule("a", "equals")] }).success).toBe(false);
    expect(ruleFilterSchema.safeParse({ rules: [rule("a", "in", { values: [] })] }).success).toBe(false);
    expect(ruleFilterSchema.safeParse({ rules: [rule("a", "not_empty")] }).data?.match).toBe("all");
    expect(ruleFilterSchema.safeParse({ rules: [rule("a", "weird", { value: "x" })] }).success).toBe(false);
  });
});

describe("parseRuleFilterParams", () => {
  it("returns null when no rules are sent", () => {
    expect(parseRuleFilterParams(undefined, undefined)).toBeNull();
  });
  it("parses JSON rules with a match mode", () => {
    const parsed = parseRuleFilterParams(JSON.stringify([rule("a", "equals", { value: "x" })]), "any");
    expect(parsed?.match).toBe("any");
    expect(parsed?.rules).toHaveLength(1);
  });
  it("throws a friendly 400 for bad JSON or invalid rules", () => {
    expect(() => parseRuleFilterParams("{nope", undefined)).toThrowError(/could not be read/);
    try {
      parseRuleFilterParams(JSON.stringify([rule("a", "equals")]), "all");
      throw new Error("expected throw");
    } catch (err) {
      expect((err as { status?: number }).status).toBe(400);
      expect((err as { code?: string }).code).toBe("INVALID_FILTER_RULES");
    }
  });
});

describe("assertRulesMatchQuestions", () => {
  const questions = [
    { id: "a", type: "SHORT_TEXT" },
    { id: "b", type: "MULTIPLE_CHOICE" },
  ];
  it("rejects unknown question ids with a 400", () => {
    try {
      assertRulesMatchQuestions({ match: "all", rules: [rule("gone", "not_empty")] }, questions);
      throw new Error("expected throw");
    } catch (err) {
      expect((err as { status?: number }).status).toBe(400);
      expect((err as { code?: string }).code).toBe("UNKNOWN_FILTER_QUESTION");
    }
  });
  it("only allows in / not_in on choice questions", () => {
    expect(() =>
      assertRulesMatchQuestions({ match: "all", rules: [rule("a", "in", { values: ["x"] })] }, questions),
    ).toThrowError(/choice questions/);
    expect(() =>
      assertRulesMatchQuestions({ match: "all", rules: [rule("b", "in", { values: ["x"] })] }, questions),
    ).not.toThrow();
  });
});
