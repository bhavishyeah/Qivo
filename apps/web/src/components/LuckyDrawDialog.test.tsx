// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { answerPreview, filtersQuery, winnersCsv, winnersText, type DrawDetails } from "../lib/luckyDraw";
import type { Question } from "../types";

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: { get: apiGet, post: apiPost, delete: vi.fn() },
  ApiRequestError: class ApiRequestError extends Error {
    code = "X";
    details: unknown;
    constructor(code: string, message: string, details?: unknown) {
      super(message);
      this.code = code;
      this.details = details;
    }
  },
}));

import LuckyDrawDialog from "./LuckyDrawDialog";

const questions: Question[] = [
  { id: "q1", label: "**Full** name", type: "SHORT_TEXT", required: true },
  { id: "q2", label: "Email", type: "EMAIL", required: false },
  { id: "q3", label: "City", type: "SHORT_TEXT", required: false },
];

function details(n: number): DrawDetails {
  return {
    draw: { id: "d1", winnerCount: n, eligibleCount: 40, filters: {}, winnerResponseIds: [], createdAt: "2026-12-10T10:00:00.000Z", drawnBy: "Asha" },
    winners: Array.from({ length: n }, (_, i) => ({
      position: i + 1,
      responseId: `r${i}`,
      deleted: false as const,
      responseNumber: i + 3,
      submittedAt: "2026-12-09T10:00:00.000Z",
      name: null,
      email: `p${i}@x.in`,
      answers: { q1: `Person ${i}`, q2: `p${i}@x.in`, q3: "=cmd" },
    })),
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("lucky draw helpers", () => {
  it("builds the filter query", () => {
    expect(filtersQuery({})).toBe("");
    expect(filtersQuery({ oneEntryPerEmail: true, excludePreviousWinners: true })).toBe("?excludePreviousWinners=1&oneEntryPerEmail=1");
  });

  it("previews the first two answers with plain labels", () => {
    expect(answerPreview({ q1: "Asha", q2: "a@x.in", q3: "Pune" }, questions)).toBe("Full name: Asha · Email: a@x.in");
  });

  it("CSV uses plain labels and neutralizes formulas; copy text lists winners", () => {
    const csv = winnersCsv(details(1), questions);
    const [header, row] = csv.split("\r\n");
    expect(header).toBe('"Winner","Response #","Name","Email","Submitted at","Full name","Email","City"');
    expect(row).toContain(`"'=cmd"`);
    expect(winnersText(details(2), questions)).toBe("1. #3 p0@x.in\n2. #4 p1@x.in");
  });
});

describe("LuckyDrawDialog", () => {
  it("sets 6 winners, draws on the server and reveals them with a live announcement", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never; // reduced motion: no suspense delay
    apiGet.mockImplementation(async (path: string) =>
      path.includes("/eligible")
        ? { eligibleCount: 40, collectsEmail: true, collectsPayment: false }
        : { draws: [{ id: "old", winnerCount: 3, eligibleCount: 20, filters: {}, winnerResponseIds: [], createdAt: "2026-12-01T10:00:00.000Z", drawnBy: "Ravi" }], collectsEmail: true, collectsPayment: false },
    );
    apiPost.mockResolvedValue(details(6));
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);

    expect(await screen.findByText("40 eligible responses")).toBeTruthy();
    expect(screen.getByLabelText(/One entry per email/)).toBeTruthy();
    expect(screen.queryByLabelText(/verified payment/)).toBeNull();
    expect(screen.getByText(/by Ravi/)).toBeTruthy();
    const input = screen.getByLabelText("Number of winners") as HTMLInputElement;
    expect(input.value).toBe("6");
    fireEvent.click(screen.getByRole("button", { name: "One more winner" }));
    fireEvent.click(screen.getByRole("button", { name: "One fewer winner" }));
    fireEvent.click(screen.getByLabelText(/One entry per email/));
    fireEvent.click(screen.getByRole("button", { name: "Draw winners" }));

    await waitFor(() => expect(screen.getAllByText(/Response #/)).toHaveLength(6));
    expect(apiPost).toHaveBeenCalledWith("/api/forms/f1/draws", { winnerCount: 6, filters: { oneEntryPerEmail: true } });
    expect(screen.getByRole("status").textContent).toBe("6 winners drawn");
    expect(screen.getByRole("button", { name: "Download winners CSV" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Draw again" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Redraw a replacement/ })).toHaveLength(6);
  });

  it("offers to draw all when fewer are eligible than requested", async () => {
    apiGet.mockImplementation(async (path: string) =>
      path.includes("/eligible") ? { eligibleCount: 4 } : { draws: [], collectsEmail: false, collectsPayment: true },
    );
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    expect(await screen.findByText(/Only 4 responses can win/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Draw winners" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText(/verified payment/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Draw all 4" }));
    expect((screen.getByLabelText("Number of winners") as HTMLInputElement).value).toBe("4");
  });
  it("explains the draw truthfully under the title and shows a skeleton while counting", async () => {
    apiGet.mockImplementation(async (path: string) =>
      path.includes("/eligible") ? new Promise(() => undefined) : { draws: [], collectsEmail: false, collectsPayment: false },
    );
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    expect(screen.getByText(/picks winners at random from the eligible responses/)).toBeTruthy();
    expect(screen.queryByText(/only use it once/i)).toBeNull();
    expect(screen.getByTestId("lucky-eligible").querySelector(".lucky-skeleton")).toBeTruthy();
    expect(screen.getByText("Counting eligible responses…")).toBeTruthy();
  });

  it("identifies winners by respondent and shows a Saved chip instead of a disabled button", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    apiGet.mockImplementation(async (path: string) =>
      path.includes("/eligible")
        ? { eligibleCount: 40, collectsEmail: true, collectsPayment: false }
        : { draws: [], collectsEmail: true, collectsPayment: false },
    );
    apiPost.mockResolvedValue(details(2));
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    await screen.findByText("40 eligible responses");
    fireEvent.click(screen.getByRole("button", { name: "Draw winners" }));
    await waitFor(() => expect(screen.getAllByText(/^Response #/)).toHaveLength(2));
    expect(screen.getByText("p0@x.in")).toBeTruthy();
    expect(screen.getByText("Saved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Saved/ })).toBeNull();
  });

  it("with one draw per form on: shows the existing draw and hides Draw again", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    apiGet.mockImplementation(async (path: string) => {
      if (path.includes("/eligible")) return { eligibleCount: 40 };
      if (path.endsWith("/draws/d1")) return details(2);
      return {
        draws: [{ id: "d1", winnerCount: 2, eligibleCount: 40, filters: {}, winnerResponseIds: [], createdAt: "2026-12-01T10:00:00.000Z", drawnBy: "Asha" }],
        collectsEmail: true,
        collectsPayment: false,
        oneDrawPerForm: true,
      };
    });
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getAllByText(/^Response #/)).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Draw again" })).toBeNull();
    expect(screen.getByText(/Only one draw is allowed per form/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy winners" })).toBeTruthy();
  });
});
