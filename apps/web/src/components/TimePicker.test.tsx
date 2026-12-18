// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import TimePicker from "./TimePicker";

afterEach(cleanup);

function Harness({ required = false, initial = "" }: { required?: boolean; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <span id="lbl">Start time</span>
      <TimePicker id="t" value={value} onChange={setValue} labelledBy="lbl" required={required} />
      <output data-testid="stored">{value}</output>
    </div>
  );
}
const stored = () => screen.getByTestId("stored").textContent;

describe("TimePicker", () => {
  it("shows a readable 12 hour value and keeps the stored value 24 hour", () => {
    render(<Harness initial="16:24" />);
    const trigger = screen.getByRole("button", { name: /Start time/ });
    expect(trigger.textContent).toContain("04:24 PM");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(stored()).toBe("16:24");
  });

  it("is named by the plain label and announces required", () => {
    render(<Harness required />);
    const trigger = screen.getByRole("button", { name: /Start time/ });
    expect(trigger.getAttribute("aria-required")).toBe("true");
    expect(trigger.textContent).toContain("Select time");
  });

  it("picks hour, minute and AM/PM from the panel", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /Start time/ }));
    await user.click(within(screen.getByRole("listbox", { name: "Hour" })).getByRole("option", { name: "04" }));
    expect(stored()).toBe("04:00");
    const minute = screen.getByRole("listbox", { name: "Minute" });
    await user.click(minute.querySelector('[data-value="24"]')!);
    expect(stored()).toBe("04:24");
    await user.click(screen.getByRole("radio", { name: "PM" }));
    expect(stored()).toBe("16:24");
    expect(screen.getByRole("button", { name: /Start time/ }).textContent).toContain("04:24 PM");
  });

  it("has 12 hours and 60 minutes, with five minute marks emphasised", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /Start time/ }));
    expect(screen.getByRole("listbox", { name: "Hour" }).querySelectorAll('[role="option"]').length).toBe(12);
    const minute = screen.getByRole("listbox", { name: "Minute" });
    expect(minute.querySelectorAll('[role="option"]').length).toBe(60);
    expect(minute.querySelectorAll(".is-mark").length).toBe(12);
  });

  it("moves with arrow keys, closes with Escape and returns focus", async () => {
    const user = userEvent.setup();
    render(<Harness initial="09:30" />);
    const trigger = screen.getByRole("button", { name: /Start time/ });
    await user.click(trigger);
    const hour = screen.getByRole("listbox", { name: "Hour" });
    expect(document.activeElement).toBe(hour);
    fireEvent.keyDown(hour, { key: "ArrowDown" });
    expect(stored()).toBe("10:30");
    fireEvent.keyDown(hour, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("listbox", { name: "Minute" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(stored()).toBe("10:29");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("offers Clear only when the question is optional, and Now sets the current time", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness required initial="09:30" />);
    await user.click(screen.getByRole("button", { name: /Start time/ }));
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Now" }));
    expect(stored()).toMatch(/^\d\d:\d\d$/);
    unmount();

    render(<Harness initial="09:30" />);
    await user.click(screen.getByRole("button", { name: /Start time/ }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(stored()).toBe("");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
