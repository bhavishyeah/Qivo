// @vitest-environment jsdom
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConditionEditor } from "./FormEditorPage";
import type { Question } from "../types";
import { displayNumber } from "../lib/questionKinds";

afterEach(cleanup);

const choice: Question = {
  id: "q1",
  label: "Pick one",
  type: "SINGLE_CHOICE",
  required: false,
  options: [
    { value: "a", label: "Option A" },
    { value: "b", label: "Option B" },
    { value: "c", label: "Option C" },
  ],
};
const text: Question = { id: "q2", label: "Name", type: "SHORT_TEXT", required: false };
const target: Question = { id: "q3", label: "Follow up", type: "SHORT_TEXT", required: false };

const seen: { q: Question } = { q: target };
const latestOf = () => seen.q;

function edit() {
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
}

function Harness({ initial, all }: { initial: Question; all: Question[] }) {
  const [q, setQ] = useState(initial);
  useEffect(() => {
    seen.q = q;
  });
  return (
    <ConditionEditor
      question={q}
      allQuestions={all.map((x) => (x.id === q.id ? q : x))}
      onChange={(_id, patch) => setQ((cur) => ({ ...cur, ...patch }))}
    />
  );
}

describe("ConditionEditor", () => {
  it("+ Add condition opens the panel, then creates rule 1 on the nearest earlier question", () => {
    render(<Harness initial={{ ...target, conditions: null }} all={[choice, text, target]} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Add condition" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add condition" }));
    expect(latestOf().conditionGroup?.rules).toEqual([{ questionId: "q2", operator: "equals", value: "" }]);
    expect(latestOf().conditions).toBeNull();
  });

  it("checks options into one `in` rule", () => {
    render(
      <Harness
        initial={{
          ...target,
          conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: [] }] },
        }}
        all={[choice, target]}
      />,
    );
    edit();
    expect(screen.getByText("Choose at least one option")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Option A"));
    fireEvent.click(screen.getByLabelText("Option B"));
    expect(latestOf().conditionGroup?.rules[0]).toEqual({ questionId: "q1", operator: "in", value: ["a", "b"] });
    expect(latestOf().conditions).toBeNull();
    fireEvent.click(screen.getByLabelText("Option A"));
    expect(latestOf().conditionGroup?.rules[0]?.value).toEqual(["b"]);
  });

  it("defaults to ANY for the same question and ALL otherwise, then sticks", () => {
    render(
      <Harness
        initial={{
          ...target,
          conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a"] }] },
        }}
        all={[choice, text, target]}
      />,
    );
    edit();
    fireEvent.click(screen.getByRole("button", { name: "+ Add another condition" }));
    expect(latestOf().conditionGroup?.match).toBe("any");
    expect(latestOf().conditionGroup?.rules).toHaveLength(2);
    fireEvent.click(screen.getByRole("radio", { name: "ALL" }));
    expect(latestOf().conditionGroup?.match).toBe("all");
    fireEvent.click(screen.getByRole("button", { name: "+ Add another condition" }));
    expect(latestOf().conditionGroup?.match).toBe("all");
    expect(screen.getByText(/every rule must be true/)).toBeTruthy();
  });

  it("removes a rule and deletes the group with the last one", () => {
    render(
      <Harness
        initial={{
          ...target,
          conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a"] }] },
        }}
        all={[choice, target]}
      />,
    );
    edit();
    fireEvent.click(screen.getByRole("button", { name: "Remove condition" }));
    expect(latestOf().conditionGroup).toBeNull();
  });

  it("flags a rule whose question now comes later and keeps the rule", () => {
    const early: Question = {
      ...target,
      id: "q0",
      conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a"] }] },
    };
    render(<Harness initial={early} all={[early, choice]} />);
    expect(screen.getByText("Condition refers to a question that now comes later")).toBeTruthy();
    expect(latestOf().conditionGroup?.rules).toHaveLength(1);
  });

  it("lists a removed option as stale so it can be unchecked", () => {
    render(
      <Harness
        initial={{
          ...target,
          conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["gone"] }] },
        }}
        all={[choice, target]}
      />,
    );
    edit();
    fireEvent.click(screen.getByLabelText("gone (removed)"));
    expect(latestOf().conditionGroup?.rules[0]?.value).toEqual([]);
  });

  it("shows a summary chip for the collapsed row", () => {
    render(<SummaryOnly />);
    expect(screen.getByText("Pick one is Option A or Option B")).toBeTruthy();
  });
});

function SummaryOnly() {
  const q: Question = {
    ...target,
    conditionGroup: { match: "any", rules: [{ questionId: "q1", operator: "in", value: ["a", "b"] }] },
  };
  return <ConditionEditor question={q} allQuestions={[choice, q]} onChange={() => {}} />;
}

describe("ConditionEditor long labels and numbering", () => {
  it("shows a 200-character label in full in the trigger and listbox, numbered like the card", () => {
    const label200 = ("L".repeat(40) + " " + "Which year are you currently studying in? ".repeat(4)).slice(0, 200);
    const grid: Question = { id: "g", label: "Grid", type: "MULTIPLE_CHOICE_GRID", required: false };
    const block: Question = { id: "blk", label: "Intro", type: "TEXT_BLOCK", required: false };
    const image: Question = { id: "img", label: "Pic", type: "IMAGE_BLOCK", required: false };
    const longQ: Question = { id: "lq", label: label200, type: "SHORT_TEXT", required: false, sectionId: "s2" };
    const later: Question = { id: "tgt", label: "Target", type: "SHORT_TEXT", required: false, sectionId: "s2", conditionGroup: { match: "any", rules: [{ questionId: "lq", operator: "equals", value: "x" }] } };
    const form: Question[] = [{ ...choice, sectionId: "s1" }, block, grid, image, longQ, later];
    const numbering = form.filter((q) => q.type !== "TEXT_BLOCK" && q.type !== "IMAGE_BLOCK");
    const nonGrid = numbering.filter((q) => q.type !== "MULTIPLE_CHOICE_GRID");
    Element.prototype.scrollIntoView = () => {};
    render(<ConditionEditor question={later} allQuestions={nonGrid} numberingList={numbering} onChange={() => {}} />);
    expect(displayNumber(form, "lq")).toBe(3);
    edit();
    const trigger = screen.getByRole("button", { name: /Condition question/i });
    expect(trigger.textContent).toBe(`Q3. ${label200}`);
    expect(trigger.getAttribute("title")).toBe(`Q3. ${label200}`);
    fireEvent.click(trigger);
    const option = screen.getByRole("option", { name: /^Q3\. / });
    expect(option.textContent).toContain(`Q3. ${label200}`);
    expect(screen.getByRole("option", { name: /^Q1\. Pick one/ })).toBeTruthy();
  });
});
