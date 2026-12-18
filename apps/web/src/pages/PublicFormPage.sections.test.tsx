// @vitest-environment jsdom
import "./__a11yStub";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const FORM = {
  id: "f1",
  title: "Farewell party",
  description: "Please tell us everything.",
  branding: null,
  capacity: null,
  schema: {
    settings: { theme: { accentColor: "#f48fb1" } },
    sections: [
      { id: "s1", title: "About you", questions: [{ id: "q1", label: "Name", type: "SHORT_TEXT", required: false }] },
      { id: "s2", title: "The details", questions: [{ id: "q2", label: "Time", type: "SHORT_TEXT", required: false }] },
    ],
  },
};

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, publicGet: vi.fn(async () => ({ form: FORM })) };
});

import PublicFormPage from "./PublicFormPage";

function mount() {
  return render(
    <MemoryRouter initialEntries={["/f/demo"]}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as never;
});
afterEach(cleanup);

describe("PublicFormPage header per section", () => {
  it("shows the full title block on section 1 and a slim header afterwards", async () => {
    mount();
    await screen.findByText("Please tell us everything.");
    const card = document.querySelector(".pf-header-card") as HTMLElement;
    expect(card.dataset.compact).toBe("false");
    expect(screen.getByText(/Section 1 of 2/)).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(screen.getByText(/Section 2 of 2/)).toBeTruthy());
    expect(screen.queryByText("Please tell us everything.")).toBeNull();
    expect((document.querySelector(".pf-header-card") as HTMLElement).dataset.compact).toBe("true");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Farewell party");
    expect(document.querySelector(".public-progress-bar")).toBeTruthy();
    // The section heading takes focus and the card (not the page top) is scrolled into view.
    expect(document.activeElement?.textContent).toMatch(/Section 2 of 2/);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(window.scrollTo).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /back/i }));
    await screen.findByText("Please tell us everything.");
    expect((document.querySelector(".pf-header-card") as HTMLElement).dataset.compact).toBe("false");
  });
});
