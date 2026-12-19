// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReportsToolbar, type FilterState, type RangeState } from "./ReportsToolbar";

afterEach(cleanup);

const questions = [
  { id: "q1", label: "Favourite snack" },
  { id: "q2", label: "City" },
];
const allTime: RangeState = { preset: "all", from: "", to: "" };

function setup(over: Partial<{ range: RangeState; filter: FilterState; luckyDraw: { onOpen: () => void; disabled?: boolean } }> = {}) {
  const onRangeChange = vi.fn();
  const onFilterChange = vi.fn();
  render(
    <ReportsToolbar
      range={over.range ?? allTime}
      filter={over.filter ?? null}
      questions={questions}
      scopeCount={3}
      onRangeChange={onRangeChange}
      onFilterChange={onFilterChange}
      {...(over.luckyDraw ? { luckyDraw: over.luckyDraw } : {})}
    />,
  );
  return { onRangeChange, onFilterChange };
}

describe("ReportsToolbar", () => {
  it("shows a segmented range and a Filters button on one bar, with a muted scope line", () => {
    setup();
    const group = screen.getByRole("group", { name: "Date range" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["All time", "7d", "30d", "Custom"]);
    expect(within(group).getByRole("button", { name: "All time" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Filters/ })).toBeTruthy();
    expect(screen.getByText("All time \u00b7 3 responses").className).toBe("rf-scope");
    expect(screen.queryByText(/Showing/)).toBeNull();
    expect(screen.getByRole("button", { name: /Filters/ }).getAttribute("aria-label")).toBe("Filters. All time \u00b7 3 responses");
    expect(document.querySelector(".rf-chips")).toBeNull();
    // The old always-open builder is gone: nothing is rendered until the popover opens.
    expect(screen.queryByRole("button", { name: "Apply filter" })).toBeNull();
  });

  it("changes the range from the segmented control", async () => {
    const { onRangeChange } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
    expect(onRangeChange).toHaveBeenCalledWith({ preset: "7d", from: "", to: "" });
  });

  it("opens a popover with the condition builder and applies a filter", async () => {
    const { onFilterChange } = setup();
    const trigger = screen.getByRole("button", { name: /Filters/ });
    await userEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "Filter responses" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Filter value" }), "Samosa");
    await userEvent.click(within(dialog).getByRole("button", { name: "Apply filter" }));
    expect(onFilterChange).toHaveBeenCalledWith({ questionId: "q1", operator: "equals", value: "Samosa" });
    expect(screen.queryByRole("dialog", { name: "Filter responses" })).toBeNull();
  });

  it("asks for a value before applying", async () => {
    const { onFilterChange } = setup();
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    await userEvent.click(screen.getByRole("button", { name: "Apply filter" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter a value to filter by.");
    expect(onFilterChange).not.toHaveBeenCalled();
  });

  it("shows a count badge and a removable chip for the active filter, and Clear removes it", async () => {
    const filter: FilterState = { questionId: "q2", operator: "contains", value: "pun" };
    const { onFilterChange } = setup({ filter });
    expect(screen.getByRole("button", { name: /Filters \(1 active\)/ })).toBeTruthy();
    expect(screen.getByText(/filtered to 3 responses/)).toBeTruthy();
    expect(document.querySelector(".rf-chips")).toBeTruthy();
    expect(screen.getByText("City contains \u201cpun\u201d")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Remove filter" }));
    expect(onFilterChange).toHaveBeenCalledWith(null);
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onFilterChange).toHaveBeenLastCalledWith(null);
  });

  it("closes on Escape and returns focus to the Filters button", async () => {
    setup();
    const trigger = screen.getByRole("button", { name: /Filters/ });
    await userEvent.click(trigger);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Filter responses" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("offers a Lucky draw icon button in the bar only when the viewer may draw, and it opens the draw", async () => {
    setup();
    expect(screen.queryByRole("button", { name: "Lucky draw" })).toBeNull();
    cleanup();
    const onOpen = vi.fn();
    setup({ luckyDraw: { onOpen } });
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    expect(within(screen.getByRole("dialog", { name: "Filter responses" })).queryByRole("button", { name: "Lucky draw" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Lucky draw" }));
    expect(onOpen).toHaveBeenCalledOnce();
  });
  it("closes the Filters panel on an outside click", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    expect(screen.getByRole("dialog", { name: "Filter responses" })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Filter responses" })).toBeNull();
  });  it("shows From and To inputs for a custom range and flags an inverted range", () => {
    setup({ range: { preset: "custom", from: "2026-02-10", to: "2026-02-01" } });
    expect(screen.getByLabelText("From date")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/start date must be on or before/);
  });
});
