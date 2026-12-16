import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertConditionRefs,
  assertConditionsPublishable,
  isQuestionVisible,
  normalizeConditions,
  type ConditionGroupRule,
} from "./conditions.js";
import { rebuildSchemaWithFreshIds, validateSubmission } from "./form.service.js";
import { updateQuestionSchema } from "./form.schemas.js";

const vectors = JSON.parse(
  readFileSync(new URL("../../../../../test-vectors/conditions.json", import.meta.url), "utf8"),
) as {
  normalize: Array<{ name: string; question: Record<string, unknown>; expected: unknown }>;
  evaluate: Array<{ name: string; question: Record<string, unknown>; answers: Record<string, unknown>; visible: boolean }>;
};

describe("shared condition vectors (api)", () => {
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

const KINDS: Array<{ name: string; rule: (id: string) => ConditionGroupRule; answer: (truth: boolean) => string }> = [
  { name: "in", rule: (id) => ({ questionId: id, operator: "in", value: ["a", "b"] }), answer: (t) => (t ? "b" : "c") },
  { name: "not_in", rule: (id) => ({ questionId: id, operator: "not_in", value: ["a", "b"] }), answer: (t) => (t ? "c" : "a") },
  { name: "equals", rule: (id) => ({ questionId: id, operator: "equals", value: "a" }), answer: (t) => (t ? "a" : "z") },
];

describe("any/all truth table (api)", () => {
  for (const size of [2, 3]) {
    for (let c = 0; c < KINDS.length ** size; c++) {
      const kinds = Array.from({ length: size }, (_, i) => KINDS[Math.floor(c / KINDS.length ** i) % KINDS.length]!);
      for (let t = 0; t < 2 ** size; t++) {
        const truths = kinds.map((_, i) => ((t >> i) & 1) === 1);
        for (const match of ["any", "all"] as const) {
          it(`${match} ${kinds.map((k, i) => `${k.name}=${truths[i]}`).join(" ")}`, () => {
            const rules = kinds.map((k, i) => k.rule(`q${i}`));
            const answers: Record<string, unknown> = {};
            kinds.forEach((k, i) => {
              answers[`q${i}`] = k.answer(truths[i]!);
            });
            const expected = match === "any" ? truths.some(Boolean) : truths.every(Boolean);
            expect(isQuestionVisible({ conditionGroup: { match, rules } }, answers)).toBe(expected);
          });
        }
      }
    }
  }
});

function form(questions: Array<Record<string, unknown>>) {
  return {
    version: 1,
    sections: [{ id: "s1", title: "S", questions }],
    settings: { collectEmail: false, allowMultipleResponses: true },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

const choice = {
  id: "q1",
  label: "Pick",
  type: "SINGLE_CHOICE",
  required: false,
  options: [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
  ],
};
const dependant = (group: unknown) => ({
  id: "q2",
  label: "Follow up",
  type: "SHORT_TEXT",
  required: true,
  conditionGroup: group,
});

describe("validateSubmission with a condition group", () => {
  const schema = form([choice, dependant({ match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a", "b"] }] })]);
  it("does not require a hidden question", () => {
    expect(() => validateSubmission(schema, { q1: "c" })).not.toThrow();
    expect(() => validateSubmission(schema, {})).not.toThrow();
  });
  it("requires a visible question", () => {
    expect(() => validateSubmission(schema, { q1: "a" })).toThrow();
    expect(() => validateSubmission(schema, { q1: "b", q2: "ok" })).not.toThrow();
  });
});

describe("assertConditionRefs", () => {
  const schema = form([choice, { id: "q2", label: "T", type: "SHORT_TEXT", required: false }, { id: "q3", label: "X", type: "SHORT_TEXT", required: false }, { id: "tb", label: "H", type: "TEXT_BLOCK", required: false }]);
  const group = (rule: Record<string, unknown>) => ({ match: "any" as const, rules: [rule as unknown as ConditionGroupRule] });
  it("accepts an earlier choice question", () => {
    expect(() => assertConditionRefs(schema, "q3", group({ questionId: "q1", operator: "in", value: ["a"] }))).not.toThrow();
  });
  it("rejects unknown, later, self and block references", () => {
    expect(() => assertConditionRefs(schema, "q3", group({ questionId: "ghost", operator: "equals", value: "a" }))).toThrow(/no longer exists/);
    expect(() => assertConditionRefs(schema, "q2", group({ questionId: "q3", operator: "equals", value: "a" }))).toThrow(/earlier/);
    expect(() => assertConditionRefs(schema, "q3", group({ questionId: "q3", operator: "equals", value: "a" }))).toThrow(/earlier/);
    expect(() => assertConditionRefs(schema, "tb", group({ questionId: "tb", operator: "equals", value: "a" }))).toThrow();
  });
  it("rejects in on a non-choice question and unknown options", () => {
    expect(() => assertConditionRefs(schema, "q3", group({ questionId: "q2", operator: "in", value: ["a"] }))).toThrow(/choice/);
    expect(() => assertConditionRefs(schema, "q3", group({ questionId: "q1", operator: "in", value: ["zzz"] }))).toThrow(/exist/);
  });
  it("does not check equals values against options", () => {
    expect(() => assertConditionRefs(schema, "q3", group({ questionId: "q1", operator: "equals", value: "__other__:x" }))).not.toThrow();
  });
  it("names the problem as FORM_SCHEMA_INVALID", () => {
    try {
      assertConditionRefs(schema, "q3", group({ questionId: "ghost", operator: "equals" }));
    } catch (e) {
      expect((e as Error).name).toBe("FORM_SCHEMA_INVALID");
    }
  });
});

describe("assertConditionsPublishable", () => {
  it("passes a valid group and a form with no conditions", () => {
    expect(() => assertConditionsPublishable(form([choice, dependant({ match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a"] }] })]))).not.toThrow();
    expect(() => assertConditionsPublishable(form([choice]))).not.toThrow();
  });
  it("blocks a dangling group rule with FORM_NOT_READY", () => {
    try {
      assertConditionsPublishable(form([choice, dependant({ match: "any", rules: [{ questionId: "ghost", operator: "equals", value: "a" }] })]));
      expect.unreachable();
    } catch (e) {
      expect((e as Error).name).toBe("FORM_NOT_READY");
      expect((e as Error).message).toMatch(/Question 2/);
    }
  });
  it("blocks an empty option set and a later reference", () => {
    expect(() => assertConditionsPublishable(form([choice, dependant({ match: "any", rules: [{ questionId: "q1", operator: "in", value: [] }] })]))).toThrow(/no options/);
    const later = { ...choice, id: "q0", conditionGroup: { match: "any", rules: [{ questionId: "q2", operator: "equals", value: "x" }] } };
    expect(() => assertConditionsPublishable(form([later, { id: "q2", label: "T", type: "SHORT_TEXT", required: false }]))).toThrow(/earlier/);
  });
  it("never blocks legacy conditions", () => {
    const legacy = { id: "q2", label: "L", type: "SHORT_TEXT", required: false, conditions: [{ questionId: "ghost", operator: "equals", value: "x" }] };
    expect(() => assertConditionsPublishable(form([choice, legacy]))).not.toThrow();
  });
});

describe("rebuildSchemaWithFreshIds with a condition group", () => {
  it("remaps rule question ids, drops unresolved and removes an empty group", () => {
    const source = form([
      choice,
      dependant({ match: "all", rules: [{ questionId: "q1", operator: "in", value: ["a"] }, { questionId: "ghost", operator: "equals", value: "x" }] }),
      { id: "q3", label: "Z", type: "SHORT_TEXT", required: false, conditionGroup: { match: "any", rules: [{ questionId: "ghost", operator: "equals", value: "x" }] } },
    ]);
    const rebuilt = rebuildSchemaWithFreshIds(source);
    const [first, second, third] = rebuilt.sections[0]!.questions;
    expect(second!.conditionGroup).toEqual({
      match: "all",
      rules: [{ questionId: first!.id, operator: "in", value: ["a"] }],
    });
    expect(third!.conditionGroup).toBeUndefined();
  });
});

describe("updateQuestionSchema condition group", () => {
  const parse = (body: unknown) => updateQuestionSchema.safeParse(body);
  it("accepts an in rule with an array and a null group", () => {
    expect(parse({ conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a"] }] }, conditions: null }).success).toBe(true);
    expect(parse({ conditionGroup: null }).success).toBe(true);
  });
  it("accepts an empty option set as a draft (publish blocks it)", () => {
    expect(parse({ conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: [] }] } }).success).toBe(true);
    expect(parse({ conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "not_in", value: [] }] } }).success).toBe(true);
  });
  it("rejects bad shapes", () => {
    expect(parse({ conditionGroup: { match: "some", rules: [{ questionId: "q1", operator: "equals", value: "a" }] } }).success).toBe(false);
    expect(parse({ conditionGroup: { match: "any", rules: [] } }).success).toBe(false);
    expect(parse({ conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: "a" }] } }).success).toBe(false);
    expect(parse({ conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "equals", value: ["a"] }] } }).success).toBe(false);
    expect(parse({ conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "bogus" }] } }).success).toBe(false);
    const eleven = Array.from({ length: 11 }, () => ({ questionId: "q1", operator: "not_empty" }));
    expect(parse({ conditionGroup: { match: "any", rules: eleven } }).success).toBe(false);
  });
  it("rejects a group together with a non-empty legacy array", () => {
    const group = { match: "any", rules: [{ questionId: "q1", operator: "not_empty" }] };
    expect(parse({ conditionGroup: group, conditions: [{ questionId: "q1", operator: "not_empty" }] }).success).toBe(false);
    expect(parse({ conditionGroup: group, conditions: [] }).success).toBe(true);
  });
});
