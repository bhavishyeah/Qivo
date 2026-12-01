// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ColorPicker from "./ColorPicker";

afterEach(cleanup);

function Harness({ initial = "", onChange }: { initial?: string; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <ColorPicker
      id="c"
      label="Accent color"
      value={value}
      fallback="#2563eb"
      showContrast
      resetLabel="Reset to workspace color"
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
}

describe("ColorPicker", () => {
  it("opens from the swatch, closes with Escape and returns focus to it", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Accent color: pick a colour" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Accent color picker" })).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("Done closes the picker", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Accent color: pick a colour" }));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clicking a preset emits a lowercase #rrggbb and marks it selected", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Accent color: pick a colour" }));
    await user.click(screen.getByRole("radio", { name: "Slime Lime #b2fd00" }));
    expect(onChange).toHaveBeenLastCalledWith("#b2fd00");
    expect(screen.getByRole("radio", { name: "Slime Lime #b2fd00" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Indigo #42005f" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("radiogroup", { name: "Qivo colors" })).toBeTruthy();
  });

  it("validates the hex field: accepts #abc and abc, shows an error for junk", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Accent color: pick a colour" }));
    const hex = screen.getByLabelText("Hex");
    await user.type(hex, "#abc");
    expect(onChange).toHaveBeenLastCalledWith("#aabbcc");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.clear(hex);
    await user.type(hex, "12");
    expect(screen.getByRole("alert").textContent).toMatch(/hex colour/i);
    expect(hex.getAttribute("aria-invalid")).toBe("true");
    await user.clear(hex);
    await user.type(hex, "336699");
    expect(onChange).toHaveBeenLastCalledWith("#336699");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Reset clears the value and only shows while a value is set", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="#42005f" onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Accent color: pick a colour" }));
    await user.click(screen.getByRole("button", { name: "Reset to workspace color" }));
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(screen.queryByRole("button", { name: "Reset to workspace color" })).toBeNull();
  });

  it("shows a live contrast hint for the accent colour", async () => {
    const user = userEvent.setup();
    render(<Harness initial="#42005f" />);
    await user.click(screen.getByRole("button", { name: "Accent color: pick a colour" }));
    expect(screen.getByRole("status").textContent).toBe("Good contrast with white text");
    await user.click(screen.getByRole("radio", { name: "Slate #e3e7ee" }));
    expect(screen.getByRole("status").textContent).toBe("Good contrast with dark text");
  });

  it("the hex input beside the swatch also commits valid values", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.type(screen.getByRole("textbox", { name: "Accent color hex value" }), "#0f766e");
    expect(onChange).toHaveBeenLastCalledWith("#0f766e");
  });
});
