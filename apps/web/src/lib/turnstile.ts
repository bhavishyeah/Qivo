/**
 * Shared Cloudflare Turnstile token holder for the public form page. Tokens are
 * single-use, so `consumeTurnstileToken` returns the current token, clears it
 * and asks the widget for a fresh one. Everything is a no-op when
 * VITE_TURNSTILE_SITE_KEY is not set.
 */
export const TURNSTILE_SITE_KEY: string | undefined =
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || undefined;

let currentToken: string | null = null;
let resetWidget: (() => void) | null = null;

export function setTurnstileToken(token: string | null): void {
  currentToken = token;
}

export function registerTurnstileReset(fn: (() => void) | null): void {
  resetWidget = fn;
}

export function consumeTurnstileToken(): string | undefined {
  const token = currentToken ?? undefined;
  currentToken = null;
  if (token) resetWidget?.();
  return token;
}
