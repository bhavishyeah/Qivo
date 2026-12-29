import { plainLabel } from "./piping";
import { answerableQuestions } from "./questionKinds";
import { formatResponseValue } from "./responseFormat";
import { isGridType } from "./questionTypes";
import type { FormRecord, Question, ResponseRecord } from "../types";

type FormLike = Pick<FormRecord, "schema"> | null | undefined;

const EMAIL_LABEL = /e-?mail/i;
const NAME_LABEL = /\bname\b|student|participant/i;
const SHORT_ANSWER_TYPES = new Set([
  "SHORT_TEXT",
  "EMAIL",
  "NUMBER",
  "PHONE",
  "DROPDOWN",
  "SINGLE_CHOICE",
  "YES_NO",
  "DATE",
  "TIME",
  "RATING",
  "LINEAR_SCALE",
]);
// Answers that are a file, a drawing or a long block never make a readable one-line label.
const SKIP_IN_SUMMARY = new Set(["FILE_UPLOAD", "SIGNATURE", "LONG_TEXT", "MULTI_ENTRY"]);
const MAX_LABEL_LENGTH = 80;

export type RespondentSummary = {
  /** The line that says who this response belongs to. */
  label: string;
  /** Up to two "Label: value" lines that describe the response further. */
  details: string[];
  /** True when the label is the generic "Response #N" fallback. */
  anonymous: boolean;
};

export function allQuestions(form: FormLike): Question[] {
  return answerableQuestions(form?.schema?.sections?.flatMap((section) => section.questions) ?? []);
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function clip(value: string): string {
  return value.length > MAX_LABEL_LENGTH ? `${value.slice(0, MAX_LABEL_LENGTH - 1)}\u2026` : value;
}

function fallbackLabel(response: ResponseRecord): string {
  return response.responseNumber ? `Response #${response.responseNumber}` : "Response";
}

/**
 * Who a response belongs to, in this order: an email answer, a name-like answer,
 * the respondent's account email, the first short answer, then "Response #N".
 * Returns the label plus the id of the question it came from (to avoid repeating it).
 */
function pickLabel(response: ResponseRecord, questions: Question[]): { label: string; questionId?: string } {
  const answers = response.answers ?? {};
  const label = (q: Question) => plainLabel(q.label, questions);

  for (const q of questions) {
    const value = text(answers[q.id]);
    if (value && (q.type === "EMAIL" || EMAIL_LABEL.test(label(q)))) return { label: clip(value), questionId: q.id };
  }
  const collected = text(response.metadata?.["email"]);
  if (collected) return { label: clip(collected) };

  for (const q of questions) {
    const value = text(answers[q.id]);
    if (value && q.type === "SHORT_TEXT" && NAME_LABEL.test(label(q))) return { label: clip(value), questionId: q.id };
  }

  const account =
    text(response.respondent?.email) ||
    text(response.respondentEmail) ||
    text(response.respondent?.name) ||
    text(response.respondentName);
  if (account) return { label: clip(account) };

  for (const q of questions) {
    if (!SHORT_ANSWER_TYPES.has(q.type)) continue;
    const value = text(answers[q.id]);
    if (value && !/^https?:\/\//i.test(value)) return { label: clip(value), questionId: q.id };
  }
  return { label: fallbackLabel(response) };
}

/** The signed-in account behind a response, with whether its email was confirmed. */
export function respondentIdentity(
  response: ResponseRecord,
): { name: string; email: string; verified: boolean } | null {
  const r = response.respondent;
  if (!r || !r.email) return null;
  return { name: r.name, email: r.email, verified: r.emailVerified === true };
}

/** The respondent line shown in the responses list and the lucky draw. */
export function respondentLabel(response: ResponseRecord, form: FormLike): string {
  return pickLabel(response, allQuestions(form)).label;
}

/** Label plus the next one or two answers as "Label: value". */
export function respondentSummary(response: ResponseRecord, form: FormLike): RespondentSummary {
  return respondentSummaryForQuestions(response, allQuestions(form));
}

/** Same as respondentSummary, for callers that already hold the answerable questions. */
export function respondentSummaryForQuestions(response: ResponseRecord, allQs: Question[]): RespondentSummary {
  const questions = answerableQuestions(allQs);
  const picked = pickLabel(response, questions);
  const answers = response.answers ?? {};
  const details: string[] = [];
  for (const q of questions) {
    if (details.length >= 2) break;
    if (q.id === picked.questionId || SKIP_IN_SUMMARY.has(q.type) || isGridType(q.type)) continue;
    const raw = answers[q.id];
    if (raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0)) continue;
    const value = formatResponseValue(raw, q).trim();
    if (!value || /^https?:\/\//i.test(value)) continue;
    // The email already shown as the label is not repeated under the name.
    if (value === picked.label) continue;
    details.push(`${plainLabel(q.label, questions)}: ${value}`);
  }
  return { label: picked.label, details, anonymous: picked.label === fallbackLabel(response) };
}

/** "15 Oct 2026, 12:08 AM" in the viewer's locale and time zone. */
export function formatSubmitted(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${day}, ${time}`;
}
