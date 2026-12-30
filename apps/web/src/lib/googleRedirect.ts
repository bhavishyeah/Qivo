import { getItem, keysWithPrefix, removeItem, setStrict } from "./safeStorage";
import { isValidFormSlug } from "./formSlug";
import { OAUTH_PREFIX, persistPendingForNavigation, pendingKey, type PendingRecord } from "./pendingSubmit";
import { CONSENT_VERSION } from "./consentCopy";

/**
 * Google sign-in as a full-page redirect (OIDC implicit flow, response_type
 * id_token), so the prompt survives a navigation to Google and back with no new
 * client secret. State and nonce are random, single use, and stored locally.
 *
 * `qivo_oauth_v1:<state>` holds one record per started redirect, so two tabs or
 * two forms never overwrite each other. It carries the key of the pending
 * record it belongs to; the callback only ever continues THAT record.
 */
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const CALLBACK_PATH = "/auth/google/callback";
export const OAUTH_MAX_AGE_MS = 10 * 60 * 1000;

export type OauthRecord = {
  state: string;
  nonce: string;
  slug: string;
  attemptId: string;
  formId: string;
  submissionKey: string;
  pendingKey: string;
  consent: { version: string; at: number };
  createdAt: number;
};

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function oauthKey(state: string): string {
  return `${OAUTH_PREFIX}${state}`;
}

export type StartResult = "started" | "storage-failed" | "not-configured";

/**
 * Persists the pending record AND the oauth record with a verified read-back,
 * then navigates. If storage cannot hold both, nothing navigates and the prompt
 * keeps its in-place sign-in methods.
 */
export function startGoogleRedirect(input: {
  record: PendingRecord;
  clientId: string | undefined;
  origin?: string;
  now?: number;
  navigate?: (url: string) => void;
}): StartResult {
  const { record, clientId } = input;
  if (!clientId) return "not-configured";
  const now = input.now ?? Date.now();
  const origin = input.origin ?? window.location.origin;
  const navigate = input.navigate ?? ((url: string) => window.location.assign(url));

  if (!persistPendingForNavigation({ ...record, promptOpen: true })) return "storage-failed";

  const oauth: OauthRecord = {
    state: randomHex(16),
    nonce: randomHex(16),
    slug: record.slug,
    attemptId: record.attemptId,
    formId: record.formId,
    submissionKey: record.submissionKey,
    pendingKey: pendingKey(record.slug, record.attemptId),
    consent: { version: CONSENT_VERSION, at: now },
    createdAt: now,
  };
  const key = oauthKey(oauth.state);
  const json = JSON.stringify(oauth);
  if (!setStrict(key, json) || getItem(key) !== json) {
    removeItem(key);
    return "storage-failed";
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${origin}${CALLBACK_PATH}`,
    response_type: "id_token",
    scope: "openid email profile",
    prompt: "select_account",
    state: oauth.state,
    nonce: oauth.nonce,
  });
  navigate(`${GOOGLE_AUTH_URL}?${params.toString()}`);
  return "started";
}

export type CallbackFragment = {
  idToken: string | null;
  state: string | null;
  error: string | null;
};

export function parseCallbackFragment(hash: string): CallbackFragment {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return {
    idToken: params.get("id_token"),
    state: params.get("state"),
    error: params.get("error"),
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Deletes oauth records older than 10 minutes. Runs on every callback load and on logout. */
export function purgeStaleOauth(now: number = Date.now()): void {
  for (const key of keysWithPrefix(OAUTH_PREFIX)) {
    try {
      const record = JSON.parse(getItem(key) ?? "null") as Partial<OauthRecord> | null;
      if (!record || typeof record.createdAt !== "number" || now - record.createdAt > OAUTH_MAX_AGE_MS) {
        removeItem(key);
      }
    } catch {
      removeItem(key);
    }
  }
}

/**
 * Reads and DELETES the oauth record for a returned state (single use).
 * Returns null when it is missing, expired, malformed, the state does not
 * match, or its slug is not a valid form slug. Never reads the slug from the URL.
 */
export function consumeOauthRecord(state: string | null, now: number = Date.now()): OauthRecord | null {
  purgeStaleOauth(now);
  if (!state) return null;
  const key = oauthKey(state);
  const raw = getItem(key);
  removeItem(key);
  if (!raw) return null;
  try {
    const record = JSON.parse(raw) as Partial<OauthRecord>;
    if (
      typeof record.state !== "string" ||
      typeof record.nonce !== "string" ||
      typeof record.attemptId !== "string" ||
      typeof record.pendingKey !== "string" ||
      typeof record.formId !== "string" ||
      typeof record.submissionKey !== "string" ||
      typeof record.createdAt !== "number" ||
      !record.consent ||
      !isValidFormSlug(record.slug)
    ) {
      return null;
    }
    if (now - record.createdAt > OAUTH_MAX_AGE_MS) return null;
    if (!constantTimeEqual(record.state, state)) return null;
    if (record.pendingKey !== pendingKey(record.slug, record.attemptId)) return null;
    return record as OauthRecord;
  } catch {
    return null;
  }
}
