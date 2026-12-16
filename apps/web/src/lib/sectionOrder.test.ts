import { describe, expect, it } from "vitest";
import {
  applySectionOrder,
  dropTargetIndex,
  moveSection,
  orderQuestionsBySections,
  questionsWithLaterConditions,
  sectionMoveAnnouncement,
  sectionsWithBackwardJumps,
} from "./sectionOrder";
import type { Question } from "../types";

const q = (id: string, sectionId?: string, extra: Partial<Question> = {}): Question =>
  ({ id, label: id, type: "SHORT_TEXT", required: false, ...(sectionId ? { sectionId } : {}), ...extra }) as Question;

describe("moveSection", () => {
  it("moves a section and keeps the objects", () => {
    const sections = [{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }];
    const next = moveSection(sections, 2, 0);
    expect(next.map((s) => s.id)).toEqual(["c", "a", "b"]);
    expect(next[0]).toBe(sections[2]);
  });
});

describe("orderQuestionsBySections", () => {
  it("regroups questions in section order, keeping the order inside each section and the ids", () => {
    const questions = [q("q1", "a"), q("q2", "a"), q("q3", "b"), q("q4", "c"), q("q5", "b")];
    const next = orderQuestionsBySections(questions, [{ id: "c" }, { id: "a" }, { id: "b" }]);
    expect(next.map((x) => x.id)).toEqual(["q4", "q1", "q2", "q3", "q5"]);
    expect(next[1]).toBe(questions[0]);
  });
  it("treats a question without a section as part of the first section", () => {
    const next = orderQuestionsBySections([q("q1"), q("q2", "b")], [{ id: "a" }, { id: "b" }]);
    expect(next.map((x) => x.id)).toEqual(["q1", "q2"]);
    const swapped = orderQuestionsBySections([q("q1"), q("q2", "a"), q("q3", "b")], [{ id: "b" }, { id: "a" }]);
    expect(swapped.map((x) => x.id)).toEqual(["q1", "q3", "q2"]);
  });
});

describe("sectionsWithBackwardJumps", () => {
  const rule = (target: string) => ({ questionId: "q", operator: "equals" as const, value: "x", target });
  it("flags jumps to the same or an earlier section after a reorder", () => {
    const sections = [
      { id: "a", title: "A", jumpRules: [rule("b")] },
      { id: "b", title: "B" },
    ];
    expect(sectionsWithBackwardJumps(sections).size).toBe(0);
    const swapped = moveSection(sections, 0, 1);
    expect(sectionsWithBackwardJumps(swapped).has("a")).toBe(true);
  });
  it("ignores submit, unknown and forward targets", () => {
    const sections = [
      { id: "a", title: "A", jumpRules: [rule("__submit__"), rule("ghost"), rule("c")] },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
    ];
    expect(sectionsWithBackwardJumps(sections).size).toBe(0);
  });
  it("flags a jump to itself", () => {
    expect(sectionsWithBackwardJumps([{ id: "a", title: "A", jumpRules: [rule("a")] }]).has("a")).toBe(true);
  });
});

describe("questionsWithLaterConditions", () => {
  const dependant = q("q2", "b", {
    conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a"] }] },
  } as Partial<Question>);
  it("is empty while the controlling question comes first", () => {
    expect(questionsWithLaterConditions([q("q1", "a"), dependant]).size).toBe(0);
  });
  it("flags a condition whose question now comes later, and keeps the rule", () => {
    const reordered = orderQuestionsBySections([q("q1", "a"), dependant], [{ id: "b" }, { id: "a" }]);
    expect([...questionsWithLaterConditions(reordered)]).toEqual(["q2"]);
    expect(reordered[0]).toBe(dependant);
  });
  it("also flags the legacy single condition", () => {
    const legacy = q("q2", "b", { conditions: [{ questionId: "q1", operator: "equals", value: "a" }] } as Partial<Question>);
    expect(questionsWithLaterConditions([legacy, q("q1", "a")]).has("q2")).toBe(true);
  });
});

describe("applySectionOrder", () => {
  const sections = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("restores a saved order", () => {
    expect(applySectionOrder(sections, ["c", "a", "b"]).map((s) => s.id)).toEqual(["c", "a", "b"]);
  });
  it("skips deleted ids and keeps new sections at the end", () => {
    expect(applySectionOrder(sections, ["c", "gone", "a"]).map((s) => s.id)).toEqual(["c", "a", "b"]);
  });
});

describe("dropTargetIndex", () => {
  it("maps a drop before or after a section to the final index", () => {
    expect(dropTargetIndex(0, 2, true)).toBe(2);
    expect(dropTargetIndex(0, 2, false)).toBe(1);
    expect(dropTargetIndex(2, 0, false)).toBe(0);
    expect(dropTargetIndex(2, 0, true)).toBe(1);
    expect(dropTargetIndex(1, 1, true)).toBe(1);
    expect(dropTargetIndex(1, 1, false)).toBe(1);
  });
});

describe("sectionMoveAnnouncement", () => {
  it("names the section and its new position", () => {
    expect(sectionMoveAnnouncement("Venue Selection", 2, 3)).toBe("Section Venue Selection moved to position 2 of 3.");
  });
});
