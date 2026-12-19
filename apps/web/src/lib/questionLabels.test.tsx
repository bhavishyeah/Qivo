// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Select from "../components/Select";
import { questionNumber, questionOptionLabel } from "./questionLabels";
import { displayNumber } from "./questionKinds";
import type { Question } from "../types";

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

describe("questionOptionLabel", () => {
  it("prefixes the number, strips rich text and never truncates", () => {
    const long = "W".repeat(200);
    expect(questionOptionLabel(long, 4)).toBe(`Q4. ${long}`);
    expect(questionOptionLabel("", 2)).toBe("Q2. Untitled question");
    expect(questionOptionLabel("Plain")).toBe("Plain");
  });
  it("numbers by position, 0 when absent", () => {
    expect(questionNumber([{ id: "a", type: "SHORT_TEXT" }, { id: "b", type: "SHORT_TEXT" }], "b")).toBe(2);
    expect(questionNumber([{ id: "a", type: "SHORT_TEXT" }], "z")).toBe(0);
  });
  it("matches the card number with grids, blocks and sections", () => {
    const q = (id: string, type: Question["type"], sectionId?: string): Question => ({ id, label: id, type, required: false, sectionId });
    const form = [
      q("a", "SHORT_TEXT", "s1"),
      q("blk", "TEXT_BLOCK", "s1"),
      q("g", "MULTIPLE_CHOICE_GRID", "s1"),
      q("img", "IMAGE_BLOCK", "s2"),
      q("b", "SHORT_TEXT", "s2"),
      q("g2", "CHECKBOX_GRID", "s2"),
      q("c", "EMAIL", "s3"),
    ];
    for (const item of form) expect(questionNumber(form, item.id)).toBe(displayNumber(form, item.id) ?? 0);
    expect(questionNumber(form, "g")).toBe(2);
    expect(questionNumber(form, "b")).toBe(3);
    expect(questionNumber(form, "c")).toBe(5);
    expect(questionNumber(form, "blk")).toBe(0);
  });
});

describe("wrapping question select", () => {
  it("shows a 200-character label in full on the trigger and in the list", async () => {
    const long = `${"Which year are you currently studying in? ".repeat(5)}`.slice(0, 200);
    const label = questionOptionLabel(long, 4);
    const options = [{ value: "q4", label }, { value: "q5", label: questionOptionLabel("Short", 5) }];
    render(<Select aria-label="Condition question" wrap value="q4" options={options} onChange={() => {}} />);
    const trigger = screen.getByRole("button", { name: /Condition question/ });
    expect(trigger.textContent).toContain(label);
    expect(trigger.className).toContain("is-wrap");
    await userEvent.setup().click(trigger);
    const option = screen.getByRole("option", { name: new RegExp("Q4\\. ") });
    expect(option.textContent).toContain(label);
    expect(option.textContent).not.toContain("\u2026");
    expect(screen.getByRole("listbox").className).toContain("is-wrap");
  });
});