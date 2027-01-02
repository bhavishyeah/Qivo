/**
 * Accepts a post-login redirect target only when it is a same-origin path:
 * one leading "/", no "//" or "/\" prefix (protocol-relative), no backslashes
 * or control characters. Anything else returns null so callers fall back to
 * their default destination.
 */
export function safeNext(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\")) return null;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return null;
  }
  try {
    const base = "http://safe-next.invalid";
    if (new URL(value, base).origin !== base) return null;
  } catch {
    return null;
  }
  return value;
}
/** Builds "?invite=..&next=.." for the login/signup switch links; "" when neither is set. */
export function authSearch(invite: string | null, next: string | null): string {
  const params = new URLSearchParams();
  if (invite) params.set("invite", invite);
  if (next) params.set("next", next);
  const text = params.toString();
  return text ? `?${text}` : "";
}