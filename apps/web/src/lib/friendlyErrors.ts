import { ApiRequestError } from "./api";
import { questionName } from "./editorValidation";
import type { Question } from "../types";

type IssueDetail = { path?: unknown; code?: unknown; limit?: unknown; kind?: unknown; message?: unknown };

const RAW_ZOD = /(^|:\s)(Too big|Too small|Invalid input|Invalid (string|number|option)|expected )/i;

function issuesOf(err: ApiRequestError): IssueDetail[] {
  const details = err.details as { issues?: unknown } | undefined;
  return Array.isArray(details?.issues) ? (details.issues as IssueDetail[]) : [];
}

function fieldPhrase(path: unknown[]): string {
  const segs = path.map(String);
  const first = segs[0] ?? "";
  if (first === "options" && /^\d+$/.test(segs[1] ?? "")) return `option ${Number(segs[1]) + 1}`;
  if (first === "settings" && (segs[1] === "rows" || segs[1] === "columns") && /^\d+$/.test(segs[2] ?? "")) {
    return `${segs[1] === "rows" ? "row" : "column"} ${Number(segs[2]) + 1}`;
  }
  if (first === "label") return "text";
  if (first === "description") return "description";
  if (first === "imageCaption") return "caption";
  if (first === "title") return "title";
  if (first === "options") return "options";
  return first ? first.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() : "value";
}

/**
 * One human sentence for a failed save. Names the question (and option) from the API's
 * `details.issues`, e.g. "Question 5, option 3 is too long (max 500 characters)."
 * Never returns raw validator text.
 */
export function describeSaveError(
  err: unknown,
  ctx: { questions?: Question[]; questionId?: string; subject?: string } = {},
): string {
  if (!(err instanceof ApiRequestError)) {
    return "Could not reach the server. Your changes are kept on this device.";
  }
  const where = ctx.questionId && ctx.questions ? questionName(ctx.questions, ctx.questionId) : ctx.subject ?? "";
  const issue = issuesOf(err)[0];
  if (issue && Array.isArray(issue.path)) {
    const field = fieldPhrase(issue.path as unknown[]);
    const subject = ctx.subject && !ctx.questionId
      ? ctx.subject
      : where
        ? `${where}, ${field}`
        : field.charAt(0).toUpperCase() + field.slice(1);
    const limit = typeof issue.limit === "number" ? issue.limit : undefined;
    if (issue.code === "too_big" && limit !== undefined) {
      return issue.kind === "array"
        ? `${subject} has too many items (max ${limit}).`
        : `${subject} is too long (max ${limit} characters).`;
    }
    if (issue.code === "too_small") return `${subject} cannot be empty.`;
    if (issue.code === "invalid_type") return `${subject} has an invalid value.`;
  }
  const message = err.message || "Something went wrong.";
  if (RAW_ZOD.test(message)) return where ? `${where} has an invalid value.` : "Some of your changes are invalid.";
  return where ? `${where}: ${message}` : message;
}