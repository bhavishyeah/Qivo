/**
 * Optional Sentry error tracking. Without VITE_SENTRY_DSN nothing is imported
 * and no network call is made; the SDK is loaded via dynamic import so it
 * stays out of the entry chunk.
 */

type SentryModule = typeof import("@sentry/react");
let sentry: SentryModule | null = null;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const TOKEN_RE = /\b(?:eyJ[\w-]{8,}\.[\w-]+\.[\w-]*|[A-Fa-f0-9]{32,}|Bearer\s+\S+)/g;
const SLUG_PATH_RE = /(\/f\/[^/?#\s]+)[^?#\s]*/g;

function maskString(value: string): string {
  return value
    .replace(/\?[^\s#]*/g, "?[redacted]")
    .replace(SLUG_PATH_RE, "$1")
    .replace(EMAIL_RE, "[email]")
    .replace(TOKEN_RE, "[token]");
}

function maskDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return maskString(value);
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = maskDeep(v, depth + 1);
  }
  return out;
}

/** Pure scrubber used as Sentry's beforeSend. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function scrubEvent<T extends Record<string, any>>(event: T): T {
  const e: Record<string, any> = { ...event }; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (e.request) {
    const r: Record<string, any> = { ...e.request }; // eslint-disable-line @typescript-eslint/no-explicit-any
    delete r.data;
    delete r.cookies;
    delete r.headers;
    delete r.query_string;
    if (typeof r.url === "string") r.url = maskString(r.url);
    e.request = r;
  }
  // The web app never needs a user identity in error reports.
  delete e.user;
  for (const key of ["extra", "contexts", "breadcrumbs", "tags"]) {
    if (e[key]) e[key] = maskDeep(e[key]);
  }
  if (typeof e.message === "string") e.message = maskString(e.message);
  // Transaction events: the name is a URL/route and spans carry URLs and SQL/HTTP data.
  if (typeof e.transaction === "string") e.transaction = maskString(e.transaction);
  if (Array.isArray(e.spans)) {
    e.spans = e.spans.map((s: Record<string, unknown>) => ({
      ...s,
      ...(typeof s.description === "string" ? { description: maskString(s.description) } : {}),
      ...(s.data ? { data: maskDeep(s.data) } : {}),
    }));
  }
  if (e.exception?.values) {
    e.exception = {
      ...e.exception,
      values: e.exception.values.map((v: Record<string, unknown>) => ({
        ...v,
        value: typeof v.value === "string" ? maskString(v.value) : v.value,
      })),
    };
  }
  return e as T;
}

export async function initMonitoring(): Promise<void> {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn || sentry) return;
  try {
    const mod = await import("@sentry/react");
    mod.init({
      dsn,
      release: (import.meta.env.VITE_RELEASE as string | undefined) || undefined,
      environment: import.meta.env.MODE,
      tracesSampleRate: 0.05,
      ignoreErrors: [/ResizeObserver loop/, /Failed to fetch/, /NetworkError/, /Load failed/],
      denyUrls: [/^chrome-extension:\/\//],
      beforeSend: (event) => scrubEvent(event),
      beforeSendTransaction: (event) => scrubEvent(event),
    });
    sentry = mod;
  } catch {
    /* monitoring must never break the app */
  }
}

/** Reports to Sentry only if it has been initialised. */
export function captureError(error: unknown): void {
  try {
    sentry?.captureException(error);
  } catch {
    /* ignore */
  }
}
