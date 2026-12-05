import { createHash } from "node:crypto";
import type { Request } from "express";

/**
 * Optional Sentry error tracking. Everything is a no-op unless SENTRY_DSN is
 * set (read at call time), and @sentry/node is only imported when it is.
 */

type SentryModule = typeof import("@sentry/node");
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

export function hashUserId(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 16);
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
  if (e.user) {
    const id = e.user.id;
    e.user = id ? { id: hashUserId(String(id)) } : undefined;
    if (!e.user) delete e.user;
  }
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
  const dsn = process.env.SENTRY_DSN;
  if (!dsn || sentry) return;
  try {
    const mod = await import("@sentry/node");
    mod.init({
      dsn,
      environment: process.env.NODE_ENV ?? "development",
      release: process.env.RAILWAY_GIT_COMMIT_SHA || undefined,
      tracesSampleRate: 0.05,
      traceLifecycle: 'static',
      beforeSend: (event) => scrubEvent(event),
      beforeSendTransaction: (event) => scrubEvent(event),
    });
    sentry = mod;
  } catch (err) {
    console.error("[monitoring] Sentry init failed:", err);
  }
}

/** Reports server errors only (status >= 500). Never throws. */
export function captureServerError(err: unknown, req: Request, status: number): void {
  if (!sentry || status < 500) return;
  try {
    const userId = (req as Request & { user?: { id?: string } }).user?.id;
    sentry.withScope((scope) => {
      scope.setTag("route", `${req.method} ${req.route?.path ?? "unknown"}`);
      if (userId) scope.setUser({ id: hashUserId(userId) });
      sentry!.captureException(err);
    });
  } catch {
    /* monitoring must never break the request */
  }
}

/** Test seam: install a fake SDK. */
export function __setSentryForTest(mod: SentryModule | null): void {
  sentry = mod;
}
