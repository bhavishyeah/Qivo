/**
 * Mirror of apps/api/src/modules/forms/formSlug.ts. A test asserts the regex
 * sources are equal. Used to validate a slug taken from storage before it is
 * used as a navigation target.
 */
export const FORM_SLUG_MAX = 256;
export const FORM_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidFormSlug(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= FORM_SLUG_MAX && FORM_SLUG_REGEX.test(value);
}

/** Random id of 22 URL-safe characters (16 bytes), matching /^[A-Za-z0-9_-]{16,64}$/. */
export function randomClientId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
