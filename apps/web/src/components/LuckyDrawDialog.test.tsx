// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { answerPreview, filtersQuery, winnersCsv, winnersText, type DrawDetails } from "../lib/luckyDraw";
import type { Question } from "../types";

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiPatch = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: { get: apiGet, post: apiPost, patch: apiPatch, delete: vi.fn() },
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
import { ApiRequestError } from "../lib/api";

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

  it("carries the Reports rules into the eligible query", () => {
    const rules = { match: "any" as const, rules: [{ questionId: "q3", operator: "equals" as const, value: "Pune" }] };
    const qs = new URLSearchParams(filtersQuery({ rules }));
    expect(JSON.parse(qs.get("rules")!)).toEqual(rules.rules);
    expect(qs.get("match")).toBe("any");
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

  const pastDraw = { id: "d1", winnerCount: 2, eligibleCount: 40, filters: {}, winnerResponseIds: [], createdAt: "2026-12-01T10:00:00.000Z", drawnBy: "Asha" };
  function serve(mode: "once" | "multiple", draws: unknown[] = [pastDraw]) {
    apiGet.mockImplementation(async (path: string) => {
      if (path.includes("/eligible")) return { eligibleCount: 40 };
      if (path.endsWith("/draws/d1")) return details(2);
      return { draws, collectsEmail: true, collectsPayment: false, mode };
    });
  }
  it("once mode: shows the existing draw, hides Draw again and Redraw, and says so in the intro", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    serve("once");
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getAllByText(/^Response #/)).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Draw again" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Redraw a replacement/ })).toBeNull();
    expect(screen.getByText(/This form allows one draw: once drawn, the result is saved and cannot be redrawn/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy winners" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Allow only one draw for this form" }).getAttribute("aria-checked")).toBe("true");
  });
  it("multiple mode: intro says it can be run again; Draw again and Redraw are offered", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    serve("multiple");
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    expect(await screen.findByText(/Every draw is saved\. You can run it again for a new draw\./)).toBeTruthy();
    fireEvent.click(await screen.findByText("2 of 40"));
    expect(await screen.findByRole("button", { name: "Draw again" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Redraw a replacement/ })).toHaveLength(2);
  });
  it("editors see an enabled, labelled switch with helper text that saves the mode and changes the text", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    serve("multiple", []);
    apiPatch.mockResolvedValue({ mode: "once" });
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    const sw = (await screen.findByRole("switch", { name: "Allow only one draw for this form" })) as HTMLButtonElement;
    expect(sw.disabled).toBe(false);
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("When on, winners can be drawn once. The result stays saved and cannot be redrawn.")).toBeTruthy();
    expect(sw.getAttribute("aria-describedby")).toBe("lucky-mode-help");
    fireEvent.click(sw);
    await waitFor(() => expect(sw.getAttribute("aria-checked")).toBe("true"));
    expect(apiPatch).toHaveBeenCalledWith("/api/forms/f1/draws/settings", { mode: "once" });
    expect(screen.getByText(/This form allows one draw/)).toBeTruthy();
    fireEvent.click(sw);
    await waitFor(() => expect(sw.getAttribute("aria-checked")).toBe("false"));
    expect(apiPatch).toHaveBeenLastCalledWith("/api/forms/f1/draws/settings", { mode: "multiple" });
    expect(screen.getByText(/You can run it again for a new draw/)).toBeTruthy();
  });
  it("viewers get a read-only note and no switch, setup or redraw controls", async () => {
    apiGet.mockImplementation(async (path: string) => {
      if (path.includes("/eligible")) throw new ApiRequestError("FORBIDDEN", "Only owners and editors can run a lucky draw.");
      throw new ApiRequestError("FORBIDDEN", "Only owners and editors can run a lucky draw.");
    });
    render(<LuckyDrawDialog formId="f1" formTitle="Fest" questions={questions} onClose={() => undefined} />);
    expect(await screen.findByText("Only the form owner and editors can run draws")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Draw winners" })).toBeNull();
    expect(apiPatch).not.toHaveBeenCalled();
  });
});