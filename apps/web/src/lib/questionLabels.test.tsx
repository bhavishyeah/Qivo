// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Select from "../components/Select";
import { questionNumber, questionOptionLabel } from "./questionLabels";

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
    expect(questionNumber([{ id: "a" }, { id: "b" }], "b")).toBe(2);
    expect(questionNumber([{ id: "a" }], "z")).toBe(0);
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