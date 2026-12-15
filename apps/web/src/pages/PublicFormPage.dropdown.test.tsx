// @vitest-environment jsdom
import "./__a11yStub";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { useState, type ChangeEvent } from "react";
import { QuestionField } from "./PublicFormPage";
import type { Question } from "../types";
afterEach(cleanup);
const noopInput: (id: string, e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void = () => {};
const LONG = "A very long option that keeps going and going so that it must wrap over several lines \u{1F600}";
const dropdown: Question = {
  id: "d1",
  label: "**Pick** one",
  type: "DROPDOWN",
  required: true,
  options: [
    { value: "red", label: "Red" },
    { value: "long", label: LONG },
  ],
};
function Harness({ question = dropdown, onValue }: { question?: Question; onValue?: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>("");
  return (
    <QuestionField
      question={question}
      value={value as string}
      slug="demo"
      allQuestions={[question]}
      answers={{}}
      onChange={(_id, v) => { setValue(v); onValue?.(v); }}
      onInputChange={noopInput}
      onBlur={() => {}}
    />
  );
}
describe("respondent DROPDOWN uses the custom Select", () => {
  it("renders a themed combobox trigger, never a native select", () => {
    render(<Harness />);
    expect(document.querySelector("select")).toBeNull();
    const trigger = screen.getByRole("button", { name: /Pick one/ });
    expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
    expect(trigger.getAttribute("aria-required")).toBe("true");
    expect(trigger.textContent).toContain("Choose");
    expect(trigger.className).toContain("pf-select");
  });
  it("stores the option value string and shows the full wrapped label", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const seen: unknown[] = [];
    render(<Harness onValue={(v) => seen.push(v)} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Pick one/ }));
    await user.click(screen.getByRole("option", { name: new RegExp("very long option") }));
    expect(seen).toEqual(["long"]);
    expect(screen.getByRole("button", { name: /Pick one/ }).textContent).toContain(LONG);
  });
  it("submits through a hidden input named after the question", () => {
    render(<Harness />);
    expect(document.querySelector('input[type="hidden"][name="d1"]')).toBeTruthy();
  });
  it("renders nothing for an empty label (public form never shows a blank heading)", () => {
    const html = renderToStaticMarkup(
      <QuestionField
        question={{ id: "t", label: "", type: "TEXT_BLOCK", required: false, description: "Body" }}
        value={undefined}
        slug="demo"
        allQuestions={[]}
        answers={{}}
        onChange={() => {}}
        onInputChange={noopInput}
        onBlur={() => {}}
      />,
    );
    expect(html).not.toContain("<h3");
    expect(html).toContain("Body");
    const q = renderToStaticMarkup(
      <QuestionField
        question={{ id: "q", label: "", type: "SHORT_TEXT", required: false }}
        value=""
        slug="demo"
        allQuestions={[]}
        answers={{}}
        onChange={() => {}}
        onInputChange={noopInput}
        onBlur={() => {}}
      />,
    );
    expect(q).not.toContain("Untitled question");
  });
  it("keeps forms that stored the literal text 'Untitled question' unchanged", () => {
    const html = renderToStaticMarkup(
      <QuestionField
        question={{ id: "q", label: "Untitled question", type: "SHORT_TEXT", required: false }}
        value=""
        slug="demo"
        allQuestions={[]}
        answers={{}}
        onChange={() => {}}
        onInputChange={noopInput}
        onBlur={() => {}}
      />,
    );
    expect(html).toContain("Untitled question");
  });
});
