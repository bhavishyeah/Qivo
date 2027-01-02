import prisma from "../../db/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { HttpError } from "../../utils/httpError.js";
import { hasCurrentConsent } from "../auth/consent.js";
import type { ResolvedRespondentSignin } from "./respondentSignin.js";
import { rollAlreadyUsed } from "./formAccess.js";

/** The signed-in account behind a submit or order request (from optionalAuth). */
export type SubmitCaller = {
  id: string;
  emailVerified?: boolean | undefined;
  consentVersion?: string | null | undefined;
  /** Account email and whether a Google account is linked (for the access gate). */
  email?: string | undefined;
  googleLinked?: boolean | undefined;
};

type FormResponseRow = Awaited<ReturnType<typeof prisma.formResponse.create>>;
type ResponseClient = Pick<Prisma.TransactionClient, "formResponse">;

/**
 * The sign-in, consent and verified-email checks. The SERVER is the authority:
 * a missing, invalid or expired session is always SIGNIN_REQUIRED when sign-in
 * is required, whatever the UI believed.
 */
export function assertSigninSatisfied(
  resolved: ResolvedRespondentSignin,
  caller: SubmitCaller | undefined,
): void {
  if (!resolved.required) return;
  if (!caller) {
    throw new HttpError(401, "SIGNIN_REQUIRED", "Please sign in to submit this form.");
  }
  if (!hasCurrentConsent(caller.consentVersion)) {
    throw new HttpError(
      403,
      "CONSENT_REQUIRED",
      "Please accept that Qivo will save your name and email with your response.",
    );
  }
  if (resolved.requireVerifiedEmail && caller.emailVerified !== true) {
    throw new HttpError(403, "EMAIL_NOT_VERIFIED", "Please verify your email address to submit this form.");
  }
}

/** Thrown to exit the submit path with an already-stored response (idempotent replay). */
export class ReplaySignal extends Error {
  readonly row: FormResponseRow;
  constructor(row: FormResponseRow) {
    super("replay");
    this.name = "REPLAY_SIGNAL";
    this.row = row;
  }
}

/** Thrown inside the paid transaction when the payment could not be linked. */
export class PaymentLinkConflict extends Error {
  constructor() {
    super("payment link conflict");
    this.name = "PAYMENT_LINK_CONFLICT";
  }
}

export function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === "P2002";
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "P2002");
}

export function alreadyResponded(responseId: string): HttpError {
  return new HttpError(409, "ALREADY_RESPONDED", "You have already responded to this form.", {
    responseId,
  });
}

export function submissionKeyConflict(): HttpError {
  return new HttpError(400, "VALIDATION_ERROR", "This submission could not be processed. Please reload and try again.");
}

export function paymentMismatchError(): Error {
  const error = new Error("This payment could not be matched to the form.");
  error.name = "PAYMENT_ORDER_MISMATCH";
  return error;
}

/**
 * Decides what a failed insert meant, by LOOKUP in a fixed order (never by
 * Prisma `meta.target`, never inside an aborted transaction):
 *   1. same (formId, submissionKey) owned by the caller  -> ReplaySignal
 *   1b. same key owned by someone else                   -> 400 VALIDATION_ERROR
 *   2. (formId, accountKey) row                          -> 409 ALREADY_RESPONDED
 * Returns normally when nothing matched; the caller then falls back to its
 * existing handling (email duplicate, capacity).
 */
export async function classifyInsertConflict(
  client: ResponseClient,
  args: {
    formId: string;
    respondentId: string | null;
    submissionKey?: string | null | undefined;
    accountKey?: string | null | undefined;
  },
): Promise<void> {
  if (args.submissionKey) {
    const row = await client.formResponse.findUnique({
      where: { formId_submissionKey: { formId: args.formId, submissionKey: args.submissionKey } },
    });
    if (row) {
      if (row.respondentId !== null && row.respondentId === args.respondentId) {
        throw new ReplaySignal(row);
      }
      throw submissionKeyConflict();
    }
  }
  if (args.accountKey) {
    const row = await client.formResponse.findUnique({
      where: { formId_accountKey: { formId: args.formId, accountKey: args.accountKey } },
      select: { id: true },
    });
    if (row) {
      // A roll number key must never reveal another person's response id.
      if (args.accountKey.startsWith("roll:")) throw rollAlreadyUsed();
      throw alreadyResponded(row.id);
    }
  }
}

/**
 * Paid replay rule (step 0): a payment that already links a response returns
 * that response only to the owner (the caller's own response, the payer, or an
 * anonymous legacy payment whose owner fields are both null). Anything else is
 * PAYMENT_ORDER_MISMATCH, so account A's payment never reaches account B.
 */
export async function findOwnedPaymentReplay(
  payment: { userId: string | null; responseId: string | null },
  caller: SubmitCaller | undefined,
): Promise<FormResponseRow | null> {
  if (!payment.responseId) return null;
  const row = await prisma.formResponse.findUnique({ where: { id: payment.responseId } });
  if (!row) return null;
  const callerId = caller?.id ?? null;
  const ownResponse = callerId !== null && row.respondentId === callerId;
  const ownPayment = callerId !== null && payment.userId === callerId;
  const anonymousLegacy = row.respondentId === null && payment.userId === null;
  if (ownResponse || ownPayment || anonymousLegacy) return row;
  throw paymentMismatchError();
}

type EditableSchema = {
  settings: {
    responseEditing?: "disabled" | "timed" | "until_close" | undefined;
    responseEditMinutes?: number | undefined;
    scheduledCloseAt?: string | null | undefined;
  };
};

/**
 * Whether a stored response can still be edited. Same rules editFormResponse
 * applies (mode, timed window, closed form, scheduled close), without throwing.
 */
export function isResponseEditable(
  schema: EditableSchema,
  formStatus: string,
  submittedAt: Date,
  now: number = Date.now(),
): boolean {
  const mode = schema.settings.responseEditing ?? "disabled";
  if (mode === "disabled") return false;
  if (mode === "timed") {
    const minutes = schema.settings.responseEditMinutes ?? 15;
    return now <= submittedAt.getTime() + minutes * 60_000;
  }
  if (formStatus === "CLOSED") return false;
  if (schema.settings.scheduledCloseAt) {
    const closeMs = new Date(schema.settings.scheduledCloseAt).getTime();
    if (!Number.isNaN(closeMs) && now > closeMs) return false;
  }
  return true;
}
