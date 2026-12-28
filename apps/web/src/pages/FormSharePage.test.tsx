// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api };
});
vi.mock("../components/InvitePeople", () => ({ InvitePeople: () => <div>invite-people</div> }));

import FormSharePage from "./FormSharePage";

const form = {
  id: "form_1",
  workspaceId: "ws_1",
  title: "Spring Fest",
  slug: "spring-fest",
  status: "PUBLISHED",
  createdAt: "",
  updatedAt: "",
  schema: { version: 1, sections: [], settings: { collectEmail: false, allowMultipleResponses: true } },
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/forms/form_1/share"]}>
      <Routes>
        <Route path="/forms/:formId/share" element={<FormSharePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.patch.mockReset();
  api.get.mockResolvedValue({ form });
  api.patch.mockResolvedValue({});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  window.history.replaceState(null, "", "/forms/form_1/share");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("FormSharePage tabs", () => {
  it("opens on Link & QR with its original controls and invite section", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "Download PNG" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download SVG" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByText("invite-people")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Link & QR" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".share-shell")?.classList.contains("is-wide")).toBe(false);
  });

  it("switches to the Poster tab, widens the card and updates the hash", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "Poster" }));
    expect(screen.getByLabelText("Venue")).toBeTruthy();
    expect(screen.queryByText("invite-people")).toBeNull();
    expect(document.querySelector(".share-shell")?.classList.contains("is-wide")).toBe(true);
    expect(window.location.hash).toBe("#poster");
  });

  it("opens the Poster tab from #poster", async () => {
    window.history.replaceState(null, "", "/forms/form_1/share#poster");
    renderPage();
    expect(await screen.findByLabelText("Venue")).toBeTruthy();
  });

  it("moves between tabs with the arrow keys", async () => {
    renderPage();
    const tab = await screen.findByRole("tab", { name: "Link & QR" });
    fireEvent.keyDown(tab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Poster" }).getAttribute("aria-selected")).toBe("true");
  });

  it("sizes the card through CSS classes, not inline width, so the Link tab keeps 640px", async () => {
    renderPage();
    await screen.findByRole("tab", { name: "Link & QR" });
    const shell = document.querySelector(".share-shell") as HTMLElement;
    expect(shell.style.width).toBe("");
    expect(shell.style.maxWidth).toBe("");
  });
});
