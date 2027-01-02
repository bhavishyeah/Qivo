import { getItem, keysWithPrefix, removeItem, setItem, setStrict } from "./safeStorage";
import { randomClientId } from "./formSlug";
import type { AccessSupplied } from "./formAccess";

/**
 * The pending submission: everything needed to restore a form and submit it
 * after the respondent signs in, including across a full-page navigation to
 * Google and back. It lives only in the respondent's own localStorage, expires
 * after 6 hours and is deleted on success, on ALREADY_RESPONDED and on logout.
 *
 * Keyed by slug AND attemptId (one key per prompt attempt), so two tabs on the
 * same form, or two Google redirects in flight, can never overwrite each other.
 * The attemptId is minted when the record is first created and stays the same
 * for that attempt; "Not you?" starts a NEW attempt with a new key.
 */
export const PENDING_PREFIX = "qivo_pending_submit_v1:";
export const OAUTH_PREFIX = "qivo_oauth_v1:";
export const PENDING_TTL_MS = 6 * 60 * 60 * 1000;
export const AUTHED_FRESH_MS = 15 * 60 * 1000;
export const MAX_AUTO_ATTEMPTS = 2;

export type PaymentTriple = {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
};

export type PendingRecord = {
  v: 2;
  slug: string;
  formId: string;
  schemaVersion: number;
  savedAt: number;
  expiresAt: number;
  state: "awaiting-auth" | "authed";
  userId?: string;
  authedAt?: number;
  promptOpen: boolean;
  attemptId: string;
  submissionKey: string;
  autoAttempts: number;
  /** Accept given in the CURRENTLY OPEN prompt only (see consent.ts). */
  consent?: { version: string; at: number };
  answers: Record<string, unknown>;
  email: string;
  history: number[];
  shuffleSeed: string | null;
  respondentAmount: string;
  manualPay: { utr: string; proofUrl: string };
  /** A paid-but-unsaved payment awaiting a retry; reused so there is never a second charge. */
  payment?: PaymentTriple;
  resumeToken?: string | null;
  /** Verified access code / roll number, kept so the Google redirect does not ask again. */
  access?: AccessSupplied | null;
};

/** The fields that change while the respondent fills the form. */
export type PendingSnapshot = Pick<
  PendingRecord,
  "answers" | "email" | "history" | "shuffleSeed" | "respondentAmount" | "manualPay" | "resumeToken" | "access"
>;

export function pendingKey(slug: string, attemptId: string): string {
  return `${PENDING_PREFIX}${slug}:${attemptId}`;
}

export function newAttemptIds(): { attemptId: string; submissionKey: string } {
  return { attemptId: randomClientId(), submissionKey: randomClientId() };
}

export function createPending(input: {
  slug: string;
  formId: string;
  schemaVersion: number;
  snapshot: PendingSnapshot;
  promptOpen: boolean;
  now?: number;
  ids?: { attemptId: string; submissionKey: string };
}): PendingRecord {
  const now = input.now ?? Date.now();
  const ids = input.ids ?? newAttemptIds();
  return {
    v: 2,
    slug: input.slug,
    formId: input.formId,
    schemaVersion: input.schemaVersion,
    savedAt: now,
    expiresAt: now + PENDING_TTL_MS,
    state: "awaiting-auth",
    promptOpen: input.promptOpen,
    attemptId: ids.attemptId,
    submissionKey: ids.submissionKey,
    autoAttempts: 0,
    ...input.snapshot,
  };
}

export function withSnapshot(record: PendingRecord, snapshot: PendingSnapshot, now: number = Date.now()): PendingRecord {
  return { ...record, ...snapshot, savedAt: now, expiresAt: now + PENDING_TTL_MS };
}

function isRecord(value: unknown): value is PendingRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<PendingRecord>;
  return (
    r.v === 2 &&
    typeof r.slug === "string" &&
    typeof r.formId === "string" &&
    typeof r.attemptId === "string" &&
    typeof r.submissionKey === "string" &&
    typeof r.savedAt === "number" &&
    typeof r.expiresAt === "number" &&
    (r.state === "awaiting-auth" || r.state === "authed") &&
    typeof r.answers === "object" &&
    r.answers !== null &&
    Array.isArray(r.history)
  );
}

export function parsePending(raw: string | null, now: number = Date.now()): PendingRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!isRecord(value)) return null;
    if (value.expiresAt <= now) return null;
    return value;
  } catch {
    return null;
  }
}

/** Writes the record. False means storage failed and only the in-memory copy exists. */
export function writePending(record: PendingRecord): boolean {
  return setItem(pendingKey(record.slug, record.attemptId), JSON.stringify(record));
}

export function readPending(key: string, now: number = Date.now()): PendingRecord | null {
  const record = parsePending(getItem(key), now);
  if (!record) removeItem(key);
  return record;
}

export function deletePending(slug: string, attemptId: string): void {
  removeItem(pendingKey(slug, attemptId));
}

/**
 * The newest valid record for this form. Invalid, expired and other-form
 * records under the slug are deleted. Used by the restore coordinator after a
 * reload (the Google callback uses the exact key from its oauth record).
 */
export function findLatestPending(slug: string, formId: string, now: number = Date.now()): PendingRecord | null {
  let best: PendingRecord | null = null;
  for (const key of keysWithPrefix(`${PENDING_PREFIX}${slug}:`)) {
    const record = readPending(key, now);
    if (!record) continue;
    if (record.formId !== formId) {
      removeItem(key);
      continue;
    }
    if (!best || record.savedAt > best.savedAt) best = record;
  }
  return best;
}

/** Deletes every pending and oauth record (logout, "Not you?"). */
export function clearIdentityRecords(): void {
  for (const key of keysWithPrefix(PENDING_PREFIX)) removeItem(key);
  for (const key of keysWithPrefix(OAUTH_PREFIX)) removeItem(key);
}

function storedRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Writes the record and reads it back from REAL storage, comparing every
 * submission field. Only a verified round trip allows a full-page navigation:
 * an in-memory copy cannot survive one. Any mismatch removes the key.
 */
export function persistPendingForNavigation(record: PendingRecord): boolean {
  const key = pendingKey(record.slug, record.attemptId);
  const json = JSON.stringify(record);
  if (!setStrict(key, json)) {
    removeItem(key);
    return false;
  }
  const back = parsePending(storedRaw(key), record.savedAt);
  const ok =
    back !== null &&
    back.attemptId === record.attemptId &&
    back.submissionKey === record.submissionKey &&
    back.formId === record.formId &&
    back.slug === record.slug &&
    back.savedAt === record.savedAt &&
    JSON.stringify(back) === json;
  if (!ok) {
    removeItem(key);
    return false;
  }
  return true;
}

export function pendingAgeOk(record: PendingRecord, now: number = Date.now()): boolean {
  return record.expiresAt > now;
}
