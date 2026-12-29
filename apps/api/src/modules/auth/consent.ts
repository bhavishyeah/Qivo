import { z } from "zod";
import { HttpError } from "../../utils/httpError.js";

/**
 * Consent record for accounts used to submit forms. Only the CURRENT version is
 * accepted on any write (no list of old versions, no downgrade). The web mirrors
 * the sentence and the version in apps/web/src/lib/consentCopy.ts.
 */
export const CURRENT_CONSENT_VERSION = "2026-12-v1";
export const CONSENT_SENTENCE = "Qivo will save your name and email with this response";

export const consentInputSchema = z.object({
  accepted: z.literal(true),
  version: z.string().min(1).max(64),
});

export type ConsentInput = z.infer<typeof consentInputSchema>;

/** Throws unless the input is an accepted consent for the current version. */
export function assertCurrentConsent(input: { accepted?: boolean; version?: string } | undefined): void {
  if (!input || input.accepted !== true) {
    throw new HttpError(400, "CONSENT_NOT_ACCEPTED", "Please accept to continue.");
  }
  if (input.version !== CURRENT_CONSENT_VERSION) {
    throw new HttpError(
      400,
      "CONSENT_VERSION_UNSUPPORTED",
      "This page is out of date. Please reload it and try again.",
    );
  }
}

/** True when the stored consent version is the current one. */
export function hasCurrentConsent(consentVersion: string | null | undefined): boolean {
  return consentVersion === CURRENT_CONSENT_VERSION;
}
