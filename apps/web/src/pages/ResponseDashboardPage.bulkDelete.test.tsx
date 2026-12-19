// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: apiMock };
});

import ResponseDashboardPage from "./ResponseDashboardPage";

const responses = ["r1", "r2", "r3"].map((id, i) => ({
  id,
  formId: "f1",
  answers: { q1: `Person ${i + 1}` },
  metadata: null,
  responseNumber: 3 - i,
  submittedAt: "2025-01-01T10:00:00.000Z",
}));

beforeEach(() => {
  apiMock.get.mockReset();
  apiMock.post.mockReset();
  apiMock.delete.mockReset();
  apiMock.get.mockImplementation(async (path: string) => {
    if (path.includes("/responses-count")) return { count: 3 };
    if (path.includes("/responses")) return { responses };
    return {
      form: {
        id: "f1",
        title: "Survey",
        schema: { sections: [{ id: "s1", title: "S", questions: [{ id: "q1", label: "Full name", type: "SHORT_TEXT", required: true }] }] },
      },
    };
  });
});
afterEach(cleanup);

async function renderPage() {
  render(
    <MemoryRouter initialEntries={["/forms/f1/responses"]}>
      <Routes>
        <Route path="/forms/:formId/responses" element={<ResponseDashboardPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText("Select all on this page");
}

describe("ResponseDashboardPage deletion", () => {
  it("bulk deletes the selected rows after a confirm dialog", async () => {
    apiMock.post.mockResolvedValue({ deleted: 2 });
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("checkbox", { name: "Select Person 1" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Person 2" }));
    await user.click(screen.getByRole("button", { name: "Delete selected (2)" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete 2 responses?");
    expect(apiMock.post).not.toHaveBeenCalled();

    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith("/api/forms/f1/responses/bulk-delete", {
        ids: ["r1", "r2"],
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: "Select Person 1" })).toBeNull(),
    );
    expect(screen.getByRole("checkbox", { name: "Select Person 3" })).toBeTruthy();
  });

  it("asks for confirmation before deleting a single response", async () => {
    apiMock.delete.mockResolvedValue({ message: "Response deleted." });
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getAllByRole("button", { name: /^Delete response/ })[0]!);
    expect(apiMock.delete).not.toHaveBeenCalled();
    await screen.findByRole("alertdialog");

    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(apiMock.delete).toHaveBeenCalledWith("/api/forms/f1/responses/r1"),
    );
  });

  it("does not delete when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getAllByRole("button", { name: /^Delete response/ })[0]!);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(apiMock.delete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
