import { neutralizeFormula } from "./manualUpi";
import { plainLabel } from "./piping";
import { answerableQuestions } from "./questionKinds";
import { formatResponseValue } from "./responseFormat";
import type { Question } from "../types";
import type { ApiRuleFilter } from "./reportFilters";

export type DrawMode = "multiple" | "once";
/** Shown under the dialog title; depends on the form's draw mode. */
export function luckyDrawIntro(mode: DrawMode): string {
  return mode === "once"
    ? "(Lucky draw picks winners at random from the eligible responses. This form allows one draw: once drawn, the result is saved and cannot be redrawn.)"
    : "(Lucky draw picks winners at random from the eligible responses. Every draw is saved. You can run it again for a new draw.)";
}
export const DRAW_MODE_LABEL = "Allow only one draw for this form";
export const DRAW_MODE_HELP = "When on, winners can be drawn once. The result stays saved and cannot be redrawn.";
export const DRAW_READ_ONLY_NOTE = "Only the form owner and editors can run draws";

export type DrawFilters = {
  verifiedPaymentOnly?: boolean;
  excludePreviousWinners?: boolean;
  oneEntryPerEmail?: boolean;
  /** Reports-style answer rules (max 5, all/any) carried over from the Reports filter. */
  rules?: ApiRuleFilter;
  from?: string;
  to?: string;
};

export type DrawSummary = {
  id: string;
  winnerCount: number;
  eligibleCount: number;
  filters: DrawFilters;
  winnerResponseIds: string[];
  createdAt: string;
  drawnBy: string | null;
};

export type DrawWinner =
  | { position: number; responseId: string; deleted: true }
  | {
      position: number;
      responseId: string;
      deleted: false;
      responseNumber: number | null;
      submittedAt: string;
      name: string | null;
      email: string | null;
      answers: Record<string, unknown>;
    };

export type DrawDetails = { draw: DrawSummary; winners: DrawWinner[] };

export function filtersQuery(filters: DrawFilters): string {
  const q = new URLSearchParams();
  if (filters.verifiedPaymentOnly) q.set("verifiedPaymentOnly", "1");
  if (filters.excludePreviousWinners) q.set("excludePreviousWinners", "1");
  if (filters.oneEntryPerEmail) q.set("oneEntryPerEmail", "1");
  if (filters.from) q.set("from", filters.from);
  if (filters.to) q.set("to", filters.to);
  if (filters.rules) {
    q.set("rules", JSON.stringify(filters.rules.rules));
    q.set("match", filters.rules.match);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Local date input (YYYY-MM-DD) to an ISO instant at the start (or end) of that day. */
export function dayToIso(day: string, end = false): string | undefined {
  if (!day) return undefined;
  const d = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Short preview of the first two answered questions, rich text stripped. */
export function answerPreview(answers: Record<string, unknown>, questions: Question[]): string {
  return answerableQuestions(questions)
    .filter((q) => answers[q.id] !== undefined && answers[q.id] !== null && answers[q.id] !== "")
    .slice(0, 2)
    .map((q) => `${plainLabel(q.label, questions)}: ${formatResponseValue(answers[q.id], q)}`)
    .join(" · ");
}

function cell(value: unknown): string {
  return `"${neutralizeFormula(String(value ?? "")).replaceAll('"', '""')}"`;
}

/** Winners CSV: position, response number, name, email, submitted, then every question (plain labels). */
export function winnersCsv(details: DrawDetails, questions: Question[]): string {
  const qs = answerableQuestions(questions);
  const header = ["Winner", "Response #", "Name", "Email", "Submitted at", ...qs.map((q) => plainLabel(q.label, questions))];
  const rows = details.winners.map((w) =>
    w.deleted
      ? [w.position, "", "", "", "(response deleted)", ...qs.map(() => "")]
      : [
          w.position,
          w.responseNumber ?? "",
          w.name ?? "",
          w.email ?? "",
          w.submittedAt,
          ...qs.map((q) => (w.answers[q.id] === undefined ? "" : formatResponseValue(w.answers[q.id], q))),
        ],
  );
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

/** Plain text for "Copy winners". */
export function winnersText(details: DrawDetails, questions: Question[]): string {
  return details.winners
    .map((w) => {
      if (w.deleted) return `${w.position}. (response deleted)`;
      const who = [w.name, w.email].filter(Boolean).join(" ") || answerPreview(w.answers, questions) || "Anonymous";
      return `${w.position}. #${w.responseNumber ?? "?"} ${who}`;
    })
    .join("\n");
}
