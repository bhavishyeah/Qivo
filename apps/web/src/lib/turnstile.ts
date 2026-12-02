/**
 * Shared Cloudflare Turnstile token holder for the public form page. Tokens are
 * single-use, so `consumeTurnstileToken` returns the current token, clears it
 * and asks the widget for a fresh one. Everything is a no-op when
 * VITE_TURNSTILE_SITE_KEY is not set.
 */
import { ApiRequestError } from "./api";
export const TURNSTILE_SITE_KEY: string | undefined =
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || undefined;

let currentToken: string | null = null;
let resetWidget: (() => void) | null = null;

const waiters = new Set<(token: string) => void>();
export const TURNSTILE_LOADING_MESSAGE =
  "Verification is still loading. Please try again in a moment.";
export function setTurnstileToken(token: string | null): void {
  currentToken = token;
  if (token) {
    for (const wake of [...waiters]) wake(token);
  }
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
/**
 * Like `consumeTurnstileToken`, but when a site key is configured and the token
 * was just consumed (e.g. by an upload), waits up to `waitMs` for the widget to
 * deliver a fresh one. Resolves `undefined` on timeout or without a site key.
 */
export function takeTurnstileToken({ waitMs = 3000 }: { waitMs?: number } = {}): Promise<
  string | undefined
> {
  const now = consumeTurnstileToken();
  if (now || !TURNSTILE_SITE_KEY) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (token: string | undefined) => {
      clearTimeout(timer);
      waiters.delete(wake);
      resolve(token);
    };
    const wake = () => {
      finish(consumeTurnstileToken());
    };
    const timer = setTimeout(() => finish(undefined), waitMs);
    waiters.add(wake);
  });
}
/**
 * Runs `send` with `firstToken`; if the server answers TURNSTILE_FAILED, retries
 * once with a fresh token (throws the loading message if none arrives).
 */
export async function sendWithTurnstileRetry<T>(
  send: (token: string | undefined) => Promise<T>,
  firstToken: string | undefined,
): Promise<T> {
  let failure: unknown;
  try {
    return await send(firstToken);
  } catch (err) {
    failure = err;
  }
  if (
    !(failure instanceof ApiRequestError) ||
    failure.code !== "TURNSTILE_FAILED" ||
    !TURNSTILE_SITE_KEY
  ) {
    throw failure;
  }
  const fresh = await takeTurnstileToken();
  if (!fresh) throw new Error(TURNSTILE_LOADING_MESSAGE);
  return send(fresh);
}