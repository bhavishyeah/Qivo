import { getItem, removeItem, setItem } from "./safeStorage";
import { CONSENT_VERSION } from "./consentCopy";

/**
 * Consent logic for the respondent sign-in flow.
 *
 * Consent belongs to the ACCOUNT and the server checks it (CONSENT_REQUIRED).
 * The device only remembers one thing: that the respondent rejected, so no
 * optional analytics are sent afterwards. Accept is never remembered across
 * attempts, so a second person on a shared device sees the card before their
 * own account is created.
 */
const CHOICE_KEY = "qivo_consent_v1";
const NOTICE_KEY = "qivo_storage_notice_v1";
const RELOAD_KEY = "qivo_consent_reload_v1";

export function getConsentChoice(): "rejected" | null {
  try {
    const parsed = JSON.parse(getItem(CHOICE_KEY) ?? "null") as { choice?: unknown } | null;
    return parsed?.choice === "rejected" ? "rejected" : null;
  } catch {
    return null;
  }
}

export function rememberReject(now: Date = new Date()): void {
  setItem(CHOICE_KEY, JSON.stringify({ choice: "rejected", at: now.toISOString() }));
}

/** A later Accept clears the rejected flag. */
export function clearReject(): void {
  removeItem(CHOICE_KEY);
}

/** Optional analytics (start, signin events, the view count) stop after Reject. */
export function analyticsAllowed(): boolean {
  return getConsentChoice() !== "rejected";
}

export function isStorageNoticeDismissed(): boolean {
  return getItem(NOTICE_KEY) !== null;
}

export function dismissStorageNotice(): void {
  setItem(NOTICE_KEY, "1");
}

/** True when the account already holds the version this bundle was built for. */
export function hasCurrentConsent(consentVersion: string | null | undefined): boolean {
  return consentVersion === CONSENT_VERSION;
}

/** Whether a prompt must show the consent card before anything is created or used. */
export function needsConsentCard(me: { consentVersion?: string | null } | null): boolean {
  return !me || !hasCurrentConsent(me.consentVersion);
}

/**
 * The payload carries the server's consent version. When it differs from this
 * bundle's, reload once (guarded by sessionStorage so it can never loop) so the
 * respondent gets a current bundle instead of CONSENT_VERSION_UNSUPPORTED.
 * Returns true when a reload was started.
 */
export function reloadIfBundleOutdated(
  serverVersion: string | undefined,
  reload: () => void = () => window.location.reload(),
): boolean {
  if (!serverVersion || serverVersion === CONSENT_VERSION) return false;
  try {
    if (sessionStorage.getItem(RELOAD_KEY)) return false;
    sessionStorage.setItem(RELOAD_KEY, "1");
  } catch {
    return false;
  }
  reload();
  return true;
}
