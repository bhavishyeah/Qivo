import type { SessionUser } from "../types";
import { CONSENT_VERSION } from "./consentCopy";
import { AUTHED_FRESH_MS, MAX_AUTO_ATTEMPTS, type PendingRecord } from "./pendingSubmit";

/**
 * Pure decisions for the respondent sign-in flow, kept out of the page so they
 * can be tested as tables.
 */
export type GateMode = "none" | "signin" | "consent";

/** Result of GET /api/auth/me for the current token. */
export type MeStatus = "unknown" | "ok" | "unauthenticated" | "error";

/**
 * What to do when Submit is pressed. The server stays the authority: a stale
 * payload or a dead token is caught by SIGNIN_REQUIRED / CONSENT_REQUIRED. A
 * non-401 failure of /auth/me never forces a second sign-in (the submit call
 * itself will tell).
 */
export function decideGate(input: {
  required: boolean;
  isEditing: boolean;
  hasToken: boolean;
  meStatus: MeStatus;
  me: Pick<SessionUser, "consentVersion"> | null;
}): GateMode {
  if (!input.required || input.isEditing) return "none";
  if (!input.hasToken || input.meStatus === "unauthenticated") return "signin";
  if (input.meStatus === "ok" && input.me && input.me.consentVersion !== CONSENT_VERSION) return "consent";
  return "none";
}

export type AutoSubmitDecision =
  | { action: "submit" }
  | { action: "restore"; reason: "not-authed" | "other-user" | "stale" | "no-token" | "attempts" | "schema-changed" };

/**
 * After a restore: submit automatically only for the account that completed
 * sign-in in THIS attempt, recently, and only a couple of times. A valid token
 * alone never submits.
 */
export function decideAutoSubmit(input: {
  record: PendingRecord;
  hasToken: boolean;
  meUserId: string | null;
  schemaVersion: number;
  now?: number;
}): AutoSubmitDecision {
  const { record } = input;
  const now = input.now ?? Date.now();
  if (record.state !== "authed" || !record.userId || record.authedAt === undefined) {
    return { action: "restore", reason: "not-authed" };
  }
  if (!input.hasToken) return { action: "restore", reason: "no-token" };
  if (input.meUserId !== record.userId) return { action: "restore", reason: "other-user" };
  if (now - record.authedAt >= AUTHED_FRESH_MS) return { action: "restore", reason: "stale" };
  if (record.autoAttempts >= MAX_AUTO_ATTEMPTS) return { action: "restore", reason: "attempts" };
  if (record.schemaVersion !== input.schemaVersion) return { action: "restore", reason: "schema-changed" };
  return { action: "submit" };
}

export type SubmitErrorAction =
  | { kind: "prompt"; mode: "signin" | "consent"; message: string }
  | { kind: "already-responded" }
  | { kind: "access" }
  | { kind: "full" }
  | { kind: "verify-email" }
  | { kind: "field-errors" }
  | { kind: "retry" }
  | { kind: "other" };

/** How the page reacts to a failed (auto-)submit. */
export function actionForSubmitError(code: string | null): SubmitErrorAction {
  switch (code) {
    case "SIGNIN_REQUIRED":
      return { kind: "prompt", mode: "signin", message: "Please sign in again to submit." };
    case "CONSENT_REQUIRED":
      return { kind: "prompt", mode: "consent", message: "Please confirm before submitting." };
    case "ALREADY_RESPONDED":
      return { kind: "already-responded" };
    case "ACCESS_DENIED":
    case "ACCESS_GOOGLE_REQUIRED":
    case "ACCESS_RATE_LIMITED":
      return { kind: "access" };
    case "FORM_FULL":
    case "FORM_CLOSED":
    case "FORM_UNAVAILABLE":
    case "PUBLIC_FORM_NOT_FOUND":
      return { kind: "full" };
    case "EMAIL_NOT_VERIFIED":
      return { kind: "verify-email" };
    case "VALIDATION_ERROR":
    case "INVALID_RESPONSE":
    case "EMAIL_REQUIRED":
    case "MANUAL_PAYMENT_INVALID":
    case "MANUAL_PAYMENT_REQUIRED":
    case "MANUAL_PAYMENT_DUPLICATE_UTR":
      return { kind: "field-errors" };
    case null:
    case "UNKNOWN":
    case "PARSE_ERROR":
      return { kind: "retry" };
    default:
      return { kind: "other" };
  }
}

/**
 * Whether the pending record is deleted after this error. The answers are kept
 * for everything that can be retried or corrected.
 */
export function deletesPendingOn(code: string | null): boolean {
  return (
    code === "ALREADY_RESPONDED" ||
    code === "FORM_FULL" ||
    code === "FORM_CLOSED" ||
    code === "FORM_UNAVAILABLE" ||
    code === "PUBLIC_FORM_NOT_FOUND"
  );
}

/**
 * The submissionKey is rotated after a 4xx that created no row (the answers
 * changed or the attempt is dead), except the gate errors, where the answers did
 * not change and the retry must be idempotent. Network errors and 5xx keep it.
 */
export function rotatesSubmissionKeyOn(code: string | null): boolean {
  if (code === null || code === "UNKNOWN" || code === "PARSE_ERROR") return false;
  return !(
    code === "SIGNIN_REQUIRED" ||
    code === "CONSENT_REQUIRED" ||
    code === "EMAIL_NOT_VERIFIED" ||
    code === "ACCESS_DENIED" ||
    code === "ACCESS_GOOGLE_REQUIRED" ||
    code === "ACCESS_RATE_LIMITED"
  );
}

/** Errors on the paid path that must keep the saved payment triple (money was taken). */
export function keepsPaymentOn(code: string | null): boolean {
  // Everything except a definitive "this payment is done or unusable" answer.
  return !(code === "ALREADY_RESPONDED" || code === "PAYMENT_ORDER_MISMATCH");
}
