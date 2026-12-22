import { describe, expect, it } from "vitest";
import {
  describeRule,
  filterToApi,
  filterToParams,
  isRuleComplete,
  newRule,
  operatorsFor,
  type FilterRule,
  type ToolbarQuestion,
} from "./reportFilters";

const plan: ToolbarQuestion = { id: "p", label: "Plan", options: [{ value: "a", label: "Basic" }] };
const city: ToolbarQuestion = { id: "c", label: "City" };
const make = (over: Partial<FilterRule>): FilterRule => ({
  key: "k",
  questionId: "c",
  operator: "equals",
  value: "",
  values: [],
  ...over,
});

describe("reportFilters", () => {
  it("offers choice operators only for choice questions", () => {
    expect(operatorsFor(plan)).toEqual(["in", "not_in", "not_empty"]);
    expect(operatorsFor(city)).toEqual(["equals", "not_equals", "contains", "not_empty"]);
    expect(newRule(plan).operator).toBe("in");
  });
  it("checks completeness per operator", () => {
    expect(isRuleComplete(make({ value: " " }))).toBe(false);
    expect(isRuleComplete(make({ value: "x" }))).toBe(true);
    expect(isRuleComplete(make({ operator: "not_empty" }))).toBe(true);
    expect(isRuleComplete(make({ operator: "in", values: [] }))).toBe(false);
    expect(isRuleComplete(make({ operator: "in", values: ["a"] }))).toBe(true);
  });
  it("serializes to the API shape without client keys, and to nothing when empty", () => {
    expect(filterToParams(null)).toEqual({});
    expect(filterToApi({ match: "all", rules: [] })).toBeUndefined();
    const params = filterToParams({
      match: "any",
      rules: [make({ value: "Pune" }), make({ questionId: "p", operator: "in", values: ["a"] }), make({ operator: "not_empty" })],
    });
    expect(params["match"]).toBe("any");
    expect(JSON.parse(params["rules"]!)).toEqual([
      { questionId: "c", operator: "equals", value: "Pune" },
      { questionId: "p", operator: "in", values: ["a"] },
      { questionId: "c", operator: "not_empty" },
    ]);
  });
  it("describes rules with option labels", () => {
    expect(describeRule(make({ questionId: "p", operator: "not_in", values: ["a", "zz"] }), plan)).toBe("Plan is none of Basic, zz");
  });
});