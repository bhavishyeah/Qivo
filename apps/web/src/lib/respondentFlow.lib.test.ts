// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import consentApiSource from "../../../api/src/modules/auth/consent.ts?raw";
import slugApiSource from "../../../api/src/modules/forms/formSlug.ts?raw";
import { CONSENT_SENTENCE, CONSENT_VERSION, STORAGE_NOTICE_COPY } from "./consentCopy";
import { FORM_SLUG_REGEX, isValidFormSlug, randomClientId } from "./formSlug";
import {
  analyticsAllowed,
  clearReject,
  getConsentChoice,
  hasCurrentConsent,
  needsConsentCard,
  reloadIfBundleOutdated,
  rememberReject,
} from "./consent";
import {
  actionForSubmitError,
  decideAutoSubmit,
  decideGate,
  deletesPendingOn,
  keepsPaymentOn,
  rotatesSubmissionKeyOn,
} from "./respondentSignin";
import { createPending, type PendingRecord } from "./pendingSubmit";
import { isInAppWebview } from "./webview";
import { __resetMemoryStorage } from "./safeStorage";

const snapshot = {
  answers: { q1: "Asha" },
  email: "",
  history: [0],
  shuffleSeed: null,
  respondentAmount: "",
  manualPay: { utr: "", proofUrl: "" },
  resumeToken: null,
};

function record(overrides: Partial<PendingRecord> = {}): PendingRecord {
  return { ...createPending({ slug: "demo", formId: "f1", schemaVersion: 1, snapshot, promptOpen: false }), ...overrides };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetMemoryStorage();
});

describe("shared constants match the API", () => {
  it("consent sentence and version are the same strings", () => {
    expect(consentApiSource).toContain(`CONSENT_SENTENCE = "${CONSENT_SENTENCE}"`);
    expect(consentApiSource).toContain(`CURRENT_CONSENT_VERSION = "${CONSENT_VERSION}"`);
    expect(CONSENT_SENTENCE).toBe("Qivo will save your name and email with this response");
  });
  it("the slug regex source equals the API's", () => {
    const match = /FORM_SLUG_REGEX = \/(.+)\/;/.exec(slugApiSource);
    expect(match?.[1]).toBe(FORM_SLUG_REGEX.source);
  });
  it("the storage notice is honest: no cookies, names the stored Reject choice and the fallbacks", () => {
    expect(STORAGE_NOTICE_COPY).toMatch(/does not set cookies/);
    expect(STORAGE_NOTICE_COPY).toMatch(/reject/i);
    expect(STORAGE_NOTICE_COPY).toMatch(/session storage/);
    expect(STORAGE_NOTICE_COPY).toMatch(/memory/);
  });
});

describe("slug and ids", () => {
  it("accepts real slugs and rejects anything that could change a redirect target", () => {
    expect(isValidFormSlug(`${"a".repeat(200)}-0123456789`)).toBe(true);
    for (const bad of ["", "//evil.com", "a/b", "A", "a b", "x".repeat(257), null, 5]) {
      expect(isValidFormSlug(bad)).toBe(false);
    }
  });
  it("client ids fit the server pattern", () => {
    for (let i = 0; i < 20; i++) expect(randomClientId()).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  });
});

describe("consent (device side)", () => {
  it("remembers only a rejection, and a later accept clears it", () => {
    expect(getConsentChoice()).toBeNull();
    expect(analyticsAllowed()).toBe(true);
    rememberReject();
    expect(getConsentChoice()).toBe("rejected");
    expect(analyticsAllowed()).toBe(false);
    clearReject();
    expect(analyticsAllowed()).toBe(true);
  });
  it("the account, not the device, holds consent", () => {
    expect(hasCurrentConsent(CONSENT_VERSION)).toBe(true);
    expect(hasCurrentConsent("old")).toBe(false);
    expect(needsConsentCard(null)).toBe(true);
    expect(needsConsentCard({ consentVersion: "old" })).toBe(true);
    expect(needsConsentCard({ consentVersion: CONSENT_VERSION })).toBe(false);
  });
  it("reloads once for an outdated bundle and never loops", () => {
    const reload = vi.fn();
    expect(reloadIfBundleOutdated(CONSENT_VERSION, reload)).toBe(false);
    expect(reloadIfBundleOutdated(undefined, reload)).toBe(false);
    expect(reloadIfBundleOutdated("2027-01-v9", reload)).toBe(true);
    expect(reloadIfBundleOutdated("2027-01-v9", reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("decideGate (platform x form is decided by the server; this is the client reaction)", () => {
  const base = { required: true, isEditing: false, hasToken: true, meStatus: "ok" as const, me: { consentVersion: CONSENT_VERSION } };
  it.each([
    ["not required", { ...base, required: false }, "none"],
    ["editing an existing response", { ...base, isEditing: true }, "none"],
    ["no token", { ...base, hasToken: false, meStatus: "unauthenticated" as const, me: null }, "signin"],
    ["token rejected by /auth/me (401)", { ...base, meStatus: "unauthenticated" as const, me: null }, "signin"],
    ["/auth/me failed for another reason: let the submit decide", { ...base, meStatus: "error" as const, me: null }, "none"],
    ["signed in without current consent", { ...base, me: { consentVersion: null } }, "consent"],
    ["signed in with current consent", base, "none"],
  ])("%s -> %s", (_name, input, expected) => {
    expect(decideGate(input)).toBe(expected);
  });
});

describe("decideAutoSubmit", () => {
  const now = 1_000_000_000_000;
  const authed = record({ state: "authed", userId: "u1", authedAt: now - 60_000, autoAttempts: 0 });
  const input = { record: authed, hasToken: true, meUserId: "u1", schemaVersion: 1, now };
  it("submits only for the account that signed in during this attempt", () => {
    expect(decideAutoSubmit(input)).toEqual({ action: "submit" });
  });
  it.each([
    ["state awaiting-auth", { ...input, record: record({ state: "awaiting-auth" }) }, "not-authed"],
    ["no token", { ...input, hasToken: false }, "no-token"],
    ["a token for someone else", { ...input, meUserId: "u2" }, "other-user"],
    ["a stale authedAt", { ...input, record: { ...authed, authedAt: now - 16 * 60_000 } }, "stale"],
    ["too many automatic attempts", { ...input, record: { ...authed, autoAttempts: 2 } }, "attempts"],
    ["the schema changed", { ...input, schemaVersion: 2 }, "schema-changed"],
  ])("never submits with %s", (_name, args, reason) => {
    expect(decideAutoSubmit(args)).toEqual({ action: "restore", reason });
  });
  it("a valid token alone never triggers a submit", () => {
    expect(decideAutoSubmit({ ...input, record: record() }).action).toBe("restore");
  });
});

describe("submit error handling table", () => {
  it("maps the gate errors to the matching prompt", () => {
    expect(actionForSubmitError("SIGNIN_REQUIRED")).toMatchObject({ kind: "prompt", mode: "signin" });
    expect(actionForSubmitError("CONSENT_REQUIRED")).toMatchObject({ kind: "prompt", mode: "consent" });
    expect(actionForSubmitError("ALREADY_RESPONDED")).toEqual({ kind: "already-responded" });
    expect(actionForSubmitError("EMAIL_NOT_VERIFIED")).toEqual({ kind: "verify-email" });
    expect(actionForSubmitError("FORM_FULL")).toEqual({ kind: "full" });
    expect(actionForSubmitError(null)).toEqual({ kind: "retry" });
  });
  it("deletes the record only for terminal outcomes", () => {
    for (const code of ["ALREADY_RESPONDED", "FORM_FULL", "FORM_CLOSED"]) expect(deletesPendingOn(code)).toBe(true);
    for (const code of ["SIGNIN_REQUIRED", "VALIDATION_ERROR", null, "UNKNOWN"]) expect(deletesPendingOn(code)).toBe(false);
  });
  it("keeps the submission key for gate errors and network errors, rotates it otherwise", () => {
    for (const code of ["SIGNIN_REQUIRED", "CONSENT_REQUIRED", "EMAIL_NOT_VERIFIED", null, "UNKNOWN"]) {
      expect(rotatesSubmissionKeyOn(code)).toBe(false);
    }
    for (const code of ["VALIDATION_ERROR", "INVALID_RESPONSE", "DUPLICATE_RESPONSE"]) {
      expect(rotatesSubmissionKeyOn(code)).toBe(true);
    }
  });
  it("keeps a paid-but-unsaved payment on every error except a definitive one", () => {
    for (const code of [null, "UNKNOWN", "TURNSTILE_FAILED", "VALIDATION_ERROR", "SIGNIN_REQUIRED", "INTERNAL_SERVER_ERROR"]) {
      expect(keepsPaymentOn(code)).toBe(true);
    }
    expect(keepsPaymentOn("ALREADY_RESPONDED")).toBe(false);
    expect(keepsPaymentOn("PAYMENT_ORDER_MISMATCH")).toBe(false);
  });
});

describe("access error codes", () => {
  it("routes the access codes to the access card without rotating the key or deleting answers", () => {
    for (const code of ["ACCESS_DENIED", "ACCESS_GOOGLE_REQUIRED", "ACCESS_RATE_LIMITED"]) {
      expect(actionForSubmitError(code)).toEqual({ kind: "access" });
      expect(deletesPendingOn(code)).toBe(false);
      expect(rotatesSubmissionKeyOn(code)).toBe(false);
      expect(keepsPaymentOn(code)).toBe(true);
    }
  });
});
describe("in-app webview detection", () => {
  it("flags the browsers Google refuses", () => {
    expect(isInAppWebview("Mozilla/5.0 (iPhone) Instagram 300.0")).toBe(true);
    expect(isInAppWebview("Mozilla/5.0 (Linux; Android 13; Pixel; wv) Chrome/120")).toBe(true);
    expect(isInAppWebview("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36")).toBe(false);
  });
});
