import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateConditions, isQuestionVisible, normalizeConditions } from "./conditions";
import type { ConditionGroupRule } from "../types";

const vectors = JSON.parse(
  readFileSync(new URL("../../../../test-vectors/conditions.json", import.meta.url), "utf8"),
) as {
  normalize: Array<{ name: string; question: Record<string, unknown>; expected: unknown }>;
  evaluate: Array<{ name: string; question: Record<string, unknown>; answers: Record<string, never>; visible: boolean }>;
};

describe("shared condition vectors (web)", () => {
  for (const v of vectors.normalize) {
    it(`normalize: ${v.name}`, () => {
      expect(normalizeConditions(v.question)).toEqual(v.expected);
    });
  }
  for (const v of vectors.evaluate) {
    it(`evaluate: ${v.name}`, () => {
      expect(isQuestionVisible(v.question, v.answers)).toBe(v.visible);
    });
  }
});

/** Each kind pairs a rule with an answer that makes it true or false, independent of the evaluator. */
const KINDS: Array<{ name: string; rule: (id: string) => ConditionGroupRule; answer: (truth: boolean) => string }> = [
  { name: "in", rule: (id) => ({ questionId: id, operator: "in", value: ["a", "b"] }), answer: (t) => (t ? "b" : "c") },
  { name: "not_in", rule: (id) => ({ questionId: id, operator: "not_in", value: ["a", "b"] }), answer: (t) => (t ? "c" : "a") },
  { name: "equals", rule: (id) => ({ questionId: id, operator: "equals", value: "a" }), answer: (t) => (t ? "a" : "z") },
];

describe("any/all truth table (web)", () => {
  for (const size of [2, 3]) {
    const combos = KINDS.length ** size;
    for (let c = 0; c < combos; c++) {
      const kinds = Array.from({ length: size }, (_, i) => KINDS[Math.floor(c / KINDS.length ** i) % KINDS.length]!);
      for (let t = 0; t < 2 ** size; t++) {
        const truths = kinds.map((_, i) => ((t >> i) & 1) === 1);
        for (const match of ["any", "all"] as const) {
          const name = `${match} ${kinds.map((k, i) => `${k.name}=${truths[i]}`).join(" ")}`;
          it(name, () => {
            const rules = kinds.map((k, i) => k.rule(`q${i}`));
            const answers: Record<string, never> = {};
            kinds.forEach((k, i) => {
              answers[`q${i}`] = k.answer(truths[i]!) as never;
            });
            const expected = match === "any" ? truths.some(Boolean) : truths.every(Boolean);
            expect(isQuestionVisible({ conditionGroup: { match, rules } }, answers)).toBe(expected);
          });
        }
      }
    }
  }
});

describe("evaluateConditions (legacy entry point)", () => {
  it("keeps AND semantics", () => {
    const rules = [
      { questionId: "q1", operator: "equals" as const, value: "a" },
      { questionId: "q2", operator: "equals" as const, value: "b" },
    ];
    expect(evaluateConditions(rules, { q1: "a", q2: "b" })).toBe(true);
    expect(evaluateConditions(rules, { q1: "a", q2: "x" })).toBe(false);
    expect(evaluateConditions(undefined, {})).toBe(true);
  });
});
