// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import FileUploadSettings from "./FileUploadSettings";
import type { Question } from "../types";

function make(settings?: Question["settings"]): Question {
  return { id: "q1", label: "CV", type: "FILE_UPLOAD", required: false, settings } as unknown as Question;
}

afterEach(cleanup);

describe("FileUploadSettings", () => {
  it("shows the default size and 'any type' selected", () => {
    render(<FileUploadSettings question={make()} onChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: "5 MB" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("checkbox", { name: "Any allowed type" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByRole("radio")).toHaveLength(4);
  });

  it("changes the size and keeps other settings", async () => {
    const onChange = vi.fn();
    render(<FileUploadSettings question={make({ allowedFileTypes: ["application/pdf"] })} onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: "2 MB" }));
    expect(onChange).toHaveBeenCalledWith("q1", {
      settings: { allowedFileTypes: ["application/pdf"], maxFileSizeMB: 2 },
    });
  });

  it("selects a type group, mapping it onto its MIME list", async () => {
    const onChange = vi.fn();
    render(<FileUploadSettings question={make()} onChange={onChange} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Spreadsheets" }));
    const patch = onChange.mock.calls[0]![1] as { settings: { allowedFileTypes: string[] } };
    expect(patch.settings.allowedFileTypes).toEqual([
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
    ]);
  });

  it("'Any allowed type' clears the list", async () => {
    const onChange = vi.fn();
    render(<FileUploadSettings question={make({ allowedFileTypes: ["application/pdf"] })} onChange={onChange} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Any allowed type" }));
    expect(onChange).toHaveBeenCalledWith("q1", { settings: { allowedFileTypes: [] } });
  });
});
