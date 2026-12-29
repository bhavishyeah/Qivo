import { z } from "zod";

/**
 * Shared validator for public form slugs. `createFormSlug()` produces a base of
 * up to 200 characters plus "-" plus 10 hex characters, so 256 is generous.
 * The web mirrors these constants in apps/web/src/lib/formSlug.ts and a web
 * test asserts the regex sources are equal.
 */
export const FORM_SLUG_MAX = 256;
export const FORM_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const formSlugSchema = z
  .string()
  .min(1)
  .max(FORM_SLUG_MAX)
  .regex(FORM_SLUG_REGEX);

/** Client-minted ids (attempt and submission keys). */
export const CLIENT_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;
export const clientIdSchema = z.string().regex(CLIENT_ID_REGEX);
