import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import prisma from "../../db/prisma.js";
import { HttpError } from "../../utils/httpError.js";
import type { SubmitCaller } from "./respondentGuards.js";

/**
 * "Who can respond" access gate. The SERVER is the authority: every endpoint
 * that creates a response, takes money or stores a draft calls
 * assertAccessSatisfied. A form with no FormAccess row is open to anyone, so
 * existing forms behave exactly as before.
 *
 * Config lives in two tables (FormAccess, FormAccessEntry), never in
 * Form.schema, so the code hash and the approved list cannot leak through the
 * public payload, versions, templates, duplicates or webhooks.
 */

/**
 * The one place that decides which sign-ins count as identity proof for the
 * domain and email-list modes. Google only for now (password signups are not
 * verified). Relax here when password signups become verified.
 */
export const ACCESS_ACCEPTED_SIGNINS = "google";

export const ACCESS_MODES = ["anyone", "domain", "email_list", "roll_list", "code"] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];
export type EntryKind = "email" | "roll";

export const ACCESS_ENTRIES_MAX = 5000;
export const ACCESS_DOMAINS_MAX = 20;
export const ACCESS_CODE_MIN = 4;
export const ACCESS_CODE_MAX = 40;

export type FormAccessConfig = {
  mode: AccessMode;
  domains: string[];
  codeHash: string | null;
  codeSalt: string | null;
};

/** What the respondent supplies in the request body (`access`). */
export type AccessSupplied = { code?: string | undefined; rollNumber?: string | undefined } | undefined;

/** What the gate verified, for the server-built response metadata. */
export type VerifiedAccess = {
  mode: AccessMode;
  email?: string;
  rollKey?: string;
};


// ---------------------------------------------------------------------------
// Normalisation (pure)
// ---------------------------------------------------------------------------

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidAccessEmail(value: string): boolean {
  return value.length <= 254 && z.email().safeParse(value).success;
}

/** NFKC, remove all whitespace, Unicode dashes to "-", uppercase. Punctuation and zeros are kept. */
export function normalizeRollKey(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .toUpperCase();
}

/** Lowercase host without "@" or "*." prefix. Returns null when it is not a plain dotted host name. */
export function normalizeDomain(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/^@/u, "").replace(/^\*\./u, "");
  if (host.length === 0 || host.length > 253) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/u.test(host)) return null;
  return host;
}

/** Exact host or a true subdomain (`.` + domain). Never a substring: evilcollege.edu.in does not match college.edu.in. */
export function emailMatchesDomains(email: string, domains: readonly string[]): boolean {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf("@");
  if (at <= 0) return false;
  const host = normalized.slice(at + 1);
  if (!host) return false;
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function normalizeCode(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, "").toUpperCase();
}

// ---------------------------------------------------------------------------
// Access code hashing (scrypt + per-form salt)
// ---------------------------------------------------------------------------

function scryptAsync(secret: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, 32, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashCode(code: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16);
  const key = await scryptAsync(normalizeCode(code), salt);
  return { hash: key.toString("base64url"), salt: salt.toString("base64url") };
}

export async function verifyCode(code: string, hash: string | null, salt: string | null): Promise<boolean> {
  if (!hash || !salt) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = await scryptAsync(normalizeCode(code), Buffer.from(salt, "base64url"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

type AccessClient = {
  formAccess: { findUnique: typeof prisma.formAccess.findUnique };
  formAccessEntry: { findUnique: typeof prisma.formAccessEntry.findUnique };
  formResponse: { findUnique: typeof prisma.formResponse.findUnique };
};

export const OPEN_ACCESS: FormAccessConfig = { mode: "anyone", domains: [], codeHash: null, codeSalt: null };

function parseDomains(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/** No row means "anyone". An unknown stored mode fails closed (nobody passes). */
export async function getFormAccess(formId: string, client: Pick<AccessClient, "formAccess"> = prisma): Promise<FormAccessConfig> {
  const row = await client.formAccess.findUnique({ where: { formId } });
  if (!row) return OPEN_ACCESS;
  const known = (ACCESS_MODES as readonly string[]).includes(row.mode);
  if (!known) return { mode: "code", domains: [], codeHash: null, codeSalt: null };
  return {
    mode: row.mode as AccessMode,
    domains: parseDomains(row.domains),
    codeHash: row.codeHash,
    codeSalt: row.codeSalt,
  };
}

/** Identity modes always need a signed-in Google account. */
export function accessIdentityRequired(access: FormAccessConfig): boolean {
  return access.mode === "domain" || access.mode === "email_list";
}

/** The public block. Carries the domain names only; never the list, code or hash. */
export function publicAccessBlock(access: FormAccessConfig) {
  return {
    mode: access.mode,
    domains: access.mode === "domain" ? access.domains : [],
    googleOnly: accessIdentityRequired(access),
    needsCode: access.mode === "code",
    needsRoll: access.mode === "roll_list",
  };
}

/** accountKey for roll forms (`roll:<key>`), null otherwise. Needs a supplied roll number. */
export function accessAccountKey(access: FormAccessConfig, supplied: AccessSupplied): string | null {
  if (access.mode !== "roll_list") return null;
  const key = normalizeRollKey(supplied?.rollNumber ?? "");
  return key ? `roll:${key}` : null;
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

function denied(reason: string, message: string): HttpError {
  return new HttpError(403, "ACCESS_DENIED", message, { reason });
}

export function rollAlreadyUsed(): HttpError {
  // Deliberately no responseId: it would be another person's response.
  return new HttpError(409, "ALREADY_RESPONDED", "This roll number has already responded.");
}

function isGoogleVerified(caller: SubmitCaller): boolean {
  return ACCESS_ACCEPTED_SIGNINS === "google" && caller.googleLinked === true && caller.emailVerified === true;
}

/**
 * Throws HttpError when the caller may not respond. Returns what was verified.
 * `skipUsedCheck` lets submit keep its idempotent replay (it re-checks "roll
 * already used" itself right after the replay lookup).
 */
export async function assertAccessSatisfied(
  access: FormAccessConfig,
  formId: string,
  caller: SubmitCaller | undefined,
  supplied: AccessSupplied,
  opts: { client?: AccessClient; skipUsedCheck?: boolean } = {},
): Promise<VerifiedAccess> {
  const client: AccessClient = opts.client ?? prisma;
  switch (access.mode) {
    case "anyone":
      return { mode: "anyone" };
    case "domain":
    case "email_list": {
      if (!caller) throw new HttpError(401, "SIGNIN_REQUIRED", "Please sign in to submit this form.");
      if (!isGoogleVerified(caller) || !caller.email) {
        throw new HttpError(403, "ACCESS_GOOGLE_REQUIRED", "This form needs Google sign-in. Sign in with Google to respond.");
      }
      const email = normalizeEmail(caller.email);
      if (access.mode === "domain") {
        if (!emailMatchesDomains(email, access.domains)) {
          const shown = access.domains.map((d) => `@${d}`).join(" or ");
          throw denied(
            "domain",
            `This form is only for people with a ${shown || "listed"} email. You are signed in as ${email}. Sign in with your college account.`,
          );
        }
        return { mode: "domain", email };
      }
      const entry = await client.formAccessEntry.findUnique({
        where: { formId_kind_key: { formId, kind: "email", key: email } },
        select: { id: true },
      });
      if (!entry) {
        throw denied(
          "not_listed",
          `This form is only for invited people, and ${email} is not on the list. Try another Google account or ask the organiser.`,
        );
      }
      return { mode: "email_list", email };
    }
    case "roll_list": {
      const key = normalizeRollKey(supplied?.rollNumber ?? "");
      const notListed = () =>
        denied("roll", "That roll number is not on this form's list. Check it and try again, or ask the organiser.");
      if (!key) throw notListed();
      const entry = await client.formAccessEntry.findUnique({
        where: { formId_kind_key: { formId, kind: "roll", key } },
        select: { id: true },
      });
      if (!entry) throw notListed();
      if (!opts.skipUsedCheck) {
        const used = await client.formResponse.findUnique({
          where: { formId_accountKey: { formId, accountKey: `roll:${key}` } },
          select: { id: true },
        });
        if (used) throw rollAlreadyUsed();
      }
      return { mode: "roll_list", rollKey: key };
    }
    case "code": {
      const code = supplied?.code ?? "";
      const ok = code.trim().length > 0 && (await verifyCode(code, access.codeHash, access.codeSalt));
      if (!ok) throw denied("code", "That access code is not right. Check it with the organiser.");
      return { mode: "code" };
    }
  }
}