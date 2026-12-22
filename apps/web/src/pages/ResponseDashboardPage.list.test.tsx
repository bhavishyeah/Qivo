// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: apiMock };
});

import ResponseDashboardPage from "./ResponseDashboardPage";

const CUIDS = ["cmq1w2e3r4t5y6u7i8o9p0a1b", "cmz9x8c7v6b5n4m3l2k1j0h9g", "cm0a1s2d3f4g5h6j7k8l9z0x1"];

const form = {
  id: "f1",
  title: "Survey",
  schema: {
    sections: [
      {
        id: "s1",
        title: "S",
        questions: [
          { id: "qn", label: "Your **name**", type: "SHORT_TEXT", required: true },
          { id: "qe", label: "Email", type: "EMAIL", required: false },
          { id: "qc", label: "City", type: "SHORT_TEXT", required: false },
        ],
      },
    ],
  },
};

const responses = [
  { id: CUIDS[0], formId: "f1", answers: { qn: "Asha Rao", qe: "asha@x.in", qc: "Pune" }, metadata: null, responseNumber: 3, submittedAt: "2026-10-15T00:08:00.000Z" },
  { id: CUIDS[1], formId: "f1", answers: { qn: "Ravi", qc: "Delhi" }, metadata: null, responseNumber: 2, submittedAt: "2026-10-14T10:00:00.000Z" },
  { id: CUIDS[2], formId: "f1", answers: {}, metadata: null, responseNumber: 1, submittedAt: "2026-10-13T10:00:00.000Z" },
];

beforeEach(() => {
  apiMock.get.mockReset();
  apiMock.get.mockImplementation(async (path: string) => {
    if (path.includes("/responses-count")) return { count: 45 };
    if (path.includes("/draws")) return { draws: [] };
    if (path.includes("/responses")) return { responses };
    return { form };
  });
});
afterEach(cleanup);

async function renderPage() {
  const view = render(
    <MemoryRouter initialEntries={["/forms/f1/responses"]}>
      <Routes>
        <Route path="/forms/:formId/responses" element={<ResponseDashboardPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText("Select all on this page");
  return view;
}

describe("ResponseDashboardPage list", () => {
  it("identifies each respondent and never shows the raw response id", async () => {
    const { container } = await renderPage();
    expect(screen.getByText("asha@x.in")).toBeTruthy();
    expect(screen.getByText("Ravi")).toBeTruthy();
    expect(screen.getByText("Response #1")).toBeTruthy();
    // The next answers appear as muted "Label: value" lines, dates are friendly.
    expect(screen.getByText("Your name: Asha Rao")).toBeTruthy();
    expect(screen.getByText(/^15 Oct 2026, /)).toBeTruthy();
    for (const id of CUIDS) {
      expect(container.innerHTML).not.toContain(id);
      expect(document.body.innerHTML).not.toContain(id);
    }
  });

  it("deletes with a trash icon button that has an accessible name, and opens the confirm dialog", async () => {
    const user = userEvent.setup();
    await renderPage();
    const trash = screen.getAllByRole("button", { name: /^Delete response from / });
    expect(trash.map((b) => b.getAttribute("aria-label"))).toContain("Delete response from asha@x.in");
    expect(trash).toHaveLength(3);
    expect(trash[0]!.querySelector("svg")).toBeTruthy();
    expect(trash[0]!.textContent).toBe("");
    expect(screen.queryByText("Delete", { selector: "button" })).toBeNull();
    await user.click(trash[0]!);
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("opens the detail with the id and a copy action when a row is pressed", async () => {
    const user = userEvent.setup();
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.includes("/responses-count")) return { count: 45 };
      if (path.includes("/draws")) return { draws: [] };
      if (path.endsWith(`/responses/${CUIDS[0]}`)) return { response: responses[0] };
      if (path.includes("/responses")) return { responses };
      return { form };
    });
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Open response from asha@x.in" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "asha@x.in" })).toBeTruthy();
    expect(within(dialog).getByText(CUIDS[0]!)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Copy response ID" })).toBeTruthy();
  });

  it("offers Print / save as PDF with a print-only block and print:hidden chrome", async () => {
    const user = userEvent.setup();
    const print = vi.fn();
    vi.stubGlobal("print", print);
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.includes("/responses-count")) return { count: 45 };
      if (path.includes("/draws")) return { draws: [] };
      if (path.endsWith(`/responses/${CUIDS[0]}`)) return { response: responses[0] };
      if (path.includes("/responses")) return { responses };
      return { form };
    });
    const { container } = await renderPage();
    expect(document.body.querySelector(".print-response")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open response from asha@x.in" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Print / save as PDF" }));
    expect(print).toHaveBeenCalledTimes(1);

    const block = screen.getByTestId("print-response");
    expect(block.parentElement).toBe(document.body);
    expect(within(block).getByRole("heading", { name: "Survey" })).toBeTruthy();
    expect(within(block).getByText("Respondent").nextElementSibling?.textContent).toBe("asha@x.in");
    expect(within(block).getByText(/^15 Oct 2026, /)).toBeTruthy();
    const labels = [...block.querySelectorAll(".print-q-label")].map((n) => n.textContent);
    expect(labels).toEqual(["Your name", "Email", "City"]);
    expect(within(block).getByText("Pune")).toBeTruthy();
    // Page chrome and the on-screen dialog are hidden when printing.
    expect(container.querySelector("main.print\\:hidden")).toBeTruthy();
    expect(document.querySelector(".response-overlay.print\\:hidden")).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("prints file answers as links and the payment status", async () => {
    const user = userEvent.setup();
    const withFile = {
      ...responses[0]!,
      answers: { qn: "Asha Rao", qc: "https://res.cloudinary.com/demo/raw/upload/v1/cv.pdf" },
      metadata: { manualPayment: { utr: "123456789012", status: "verified", submittedAt: "2026-10-15T00:00:00.000Z" } },
    };
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.includes("/responses-count")) return { count: 1 };
      if (path.includes("/draws")) return { draws: [] };
      if (path.endsWith(`/responses/${CUIDS[0]}`)) return { response: withFile };
      if (path.includes("/responses")) return { responses: [withFile] };
      return { form };
    });
    await renderPage();
    await user.click(screen.getByRole("button", { name: /^Open response from / }));
    await screen.findByRole("dialog");
    const block = screen.getByTestId("print-response");
    const link = block.querySelector("a.print-file-link") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://res.cloudinary.com/demo/raw/upload/v1/cv.pdf");
    expect(within(block).getByText("Payment status")).toBeTruthy();
    expect(within(block).getByText(/Verified/)).toBeTruthy();
    expect(within(block).getByText("No answer")).toBeTruthy();
  });

  it("shows a compact three-column stat strip, the page count and no Lucky draw button", async () => {
    await renderPage();
    const strip = screen.getByLabelText("Response summary");
    expect(within(strip).getByText("45")).toBeTruthy();
    expect(within(strip).getByText("3")).toBeTruthy();
    expect(within(strip).getByText("1 / 3")).toBeTruthy();
    expect(screen.getByText("Page 1 of 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lucky draw" })).toBeNull();
  });

  it("puts every header action in one toolbar", async () => {
    await renderPage();
    const toolbar = screen.getByRole("toolbar", { name: "Responses actions" });
    expect(within(toolbar).getByRole("button", { name: "CSV" })).toBeTruthy();
    expect(within(toolbar).getByRole("button", { name: "Excel" })).toBeTruthy();
    expect(within(toolbar).getByRole("link", { name: "Reports" })).toBeTruthy();
    expect(within(toolbar).getByRole("link", { name: "Edit form" })).toBeTruthy();
  });

  it("shows a bulk bar only when rows are selected", async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(screen.queryByRole("group", { name: "Bulk actions" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Ravi" }));
    const bar = await screen.findByRole("group", { name: "Bulk actions" });
    expect(within(bar).getByText("1 selected")).toBeTruthy();
    await user.click(within(bar).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Bulk actions" })).toBeNull());
  });

  it("lets the user switch off Winners only when it leaves no rows", async () => {
    const user = userEvent.setup();
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.includes("/responses-count")) return { count: 45 };
      if (path.includes("/draws")) return { draws: [{ winnerResponseIds: [CUIDS[0]] }] };
      if (path.includes("/responses")) return { responses: path.includes("winnersOnly=1") ? [] : responses };
      return { form };
    });
    await renderPage();
    await user.click(screen.getByLabelText("Winners only"));
    await screen.findByText("No responses yet");
    const toggle = screen.getByLabelText("Winners only") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await user.click(toggle);
    expect(await screen.findByText("Select all on this page")).toBeTruthy();
  });
});