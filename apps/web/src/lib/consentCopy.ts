/**
 * Consent and storage copy for the respondent sign-in flow. One constant per
 * string: the consent card, the prompt footer, the Privacy and Terms pages and
 * every test import this file. `CONSENT_SENTENCE` has no punctuation inside it
 * and equals CONSENT_SENTENCE in apps/api/src/modules/auth/consent.ts.
 */
export const CONSENT_SENTENCE = "Qivo will save your name and email with this response";

/** Must equal CURRENT_CONSENT_VERSION on the API. */
export const CONSENT_VERSION = "2026-12-v1";

export const CONSENT_DETAIL =
  "The organiser of this form can see them. Qivo also uses them so you can sign in again and see your responses in My registrations.";

export const REJECT_EXPLANATION =
  "Qivo needs to save your name and email with your response, so you cannot submit this form through Qivo without accepting. Your answers are still here if you change your mind.";

/**
 * Shown once, on the first visit to a public form. Honest about what Qivo
 * stores: nothing is a cookie, the keys are in the browser's local storage, and
 * the real fallbacks are named.
 */
export const STORAGE_NOTICE_COPY =
  "Qivo does not set cookies. It keeps your sign-in, your theme, answers you have not submitted yet, " +
  "a random number that keeps a form's question order stable, your choice if you reject saving your " +
  "name and email, and the notices you have closed in your browser's local storage. If local storage " +
  "is blocked, some of these are kept in session storage, or only in memory while the page stays open. " +
  "It also caches the app's own files so pages load faster. Google sign-in, payments and spam checks " +
  "may set their own cookies, and error reports may be sent to our monitoring service.";

export const STORAGE_FALLBACK_NOTE =
  "You are signed in for this tab, but browser storage is unavailable, so you will need to sign in again next time.";
