import type { ManualPaymentStatus, ResponseRecord } from "../types";
import type { AccessSupplied } from "./formAccess";

const API_BASE_URL =
  import.meta.env.VITE_API_URL ?? "";

type ApiResponse<T> = {
  success: true;
  data: T;
};

type ApiError = {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

type ApiResult<T> = ApiResponse<T> | ApiError;

export class ApiRequestError extends Error {
  code: string;
  /** Optional machine-readable payload the API attaches to some errors. */
  details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.details = details;
    this.name = "ApiRequestError";
  }
}

/**
 * Parse a fetch Response into our API envelope, turning ANY failure into an
 * ApiRequestError. Handles the cases the old code didn't: non-JSON bodies
 * (gateway 502/504 HTML pages, proxy errors), empty/204 responses, and network
 * hiccups. Also fires the session-expired event on a 401 regardless of body
 * shape. Returns the unwrapped `data` on success.
 */
async function parseApiResponse<T>(
  response: Response,
  opts: { suppressSessionExpired?: boolean } = {},
): Promise<T> {
  // 204 No Content (or an empty body) — success with nothing to unwrap.
  if (response.status === 204) {
    return undefined as T;
  }

  const raw = await response.text();
  let body: ApiResult<T> | null = null;
  if (raw) {
    try {
      body = JSON.parse(raw) as ApiResult<T>;
    } catch {
      body = null; // Non-JSON response (e.g. an HTML error page from a proxy).
    }
  }

  if (!response.ok || !body || body.success !== true) {
    if (response.status === 401 && !opts.suppressSessionExpired) {
      // Let the app surface the "session expired" banner. Fires even when the
      // 401 body isn't our JSON envelope (e.g. a gateway-level 401).
      window.dispatchEvent(new CustomEvent("qivo:session-expired"));
    }

    if (body && body.success === false) {
      throw new ApiRequestError(
        body.error?.code ?? "UNKNOWN",
        body.error?.message ?? "Something went wrong.",
        body.error?.details,
      );
    }

    // No usable JSON envelope — synthesize an error from the HTTP status.
    throw new ApiRequestError(
      body === null && raw ? "PARSE_ERROR" : "UNKNOWN",
      response.status >= 500
        ? "The server is temporarily unavailable. Please try again."
        : "Something went wrong.",
    );
  }

  return body.data;
}

// Session token: always held in memory, mirrored to localStorage for persistence.
// Every storage call is guarded, because storage can throw (blocked storage,
// some private modes, embedded browsers). A storage failure must never stop the
// public form from loading or make a successful sign-in throw before the
// auto-submit runs. This file is the only one that touches "qivo_token".
const TOKEN_KEY = "qivo_token";
function readStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
let sessionToken: string | null = readStoredToken();
/**
 * Sets (or clears, with null) the session token. The in-memory value is always
 * updated first. Returns whether it was also persisted, so the caller can warn
 * that the sign-in will not survive closing the tab.
 */
export function setToken(token: string | null): boolean {
  sessionToken = token;
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
    return true;
  } catch {
    return false;
  }
}
export function clearToken(): void {
  setToken(null);
}
export function getToken(): string | null {
  return sessionToken;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> ?? {}),
  };

  if (sessionToken) {
    headers["Authorization"] = `Bearer ${sessionToken}`;
  }

  // Spread caller options FIRST, then set headers, so a caller passing its own
  // `headers` in options can't accidentally clobber the merged auth headers.
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  return parseApiResponse<T>(response);
}

export const api = {
  get<T>(path: string, opts?: { signal?: AbortSignal }): Promise<T> {
    return request<T>(path, {
      method: "GET",
      ...(opts?.signal ? { signal: opts.signal } : {}),
    });
  },

  post<T>(path: string, data?: unknown): Promise<T> {
    return request<T>(path, {
      method: "POST",
      body: data ? JSON.stringify(data) : undefined,
    });
  },

  put<T>(path: string, data?: unknown): Promise<T> {
    return request<T>(path, {
      method: "PUT",
      body: data ? JSON.stringify(data) : undefined,
    });
  },
  patch<T>(path: string, data?: unknown): Promise<T> {
    return request<T>(path, {
      method: "PATCH",
      body: data ? JSON.stringify(data) : undefined,
    });
  },

  delete<T>(path: string, data?: unknown): Promise<T> {
    return request<T>(path, {
      method: "DELETE",
      body: data ? JSON.stringify(data) : undefined,
    });
  },
};

// Public API (no auth token needed)
export async function publicGet<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "GET",
  });

  return parseApiResponse<T>(response);
}

export async function publicPost<T>(
  path: string,
  data: unknown,
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

  return parseApiResponse<T>(response);
}

// Public calls that carry the respondent's session (submit, order, my-response,
// auth/me, auth/consent). A 401 here must NOT fire the global "session expired"
// banner (the page handles it by opening the sign-in prompt) and a dead token is
// dropped so it is not sent again.
async function publicAuthedFetch<T>(path: string, init: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  const sentToken = sessionToken;
  if (sentToken) headers["Authorization"] = `Bearer ${sentToken}`;
  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (response.status === 401 && sentToken && sessionToken === sentToken) {
    clearToken();
  }
  return parseApiResponse<T>(response, { suppressSessionExpired: true });
}
export function publicAuthedGet<T>(path: string): Promise<T> {
  return publicAuthedFetch<T>(path, { method: "GET" });
}
export function publicAuthedPost<T>(path: string, data?: unknown): Promise<T> {
  return publicAuthedFetch<T>(path, {
    method: "POST",
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  });
}
// Auth calls made from the respondent sign-in prompt (sign up, log in, Google,
// consent). No session is sent and a 401 (wrong password) must NOT fire the
// global "session expired" banner: the prompt shows the error inline.
export async function authFormPost<T>(path: string, data: unknown): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return parseApiResponse<T>(response, { suppressSessionExpired: true });
}
// Create a Razorpay order for a payment-enabled form. No body is sent — the
// amount is computed server-side from stored settings. In respondent mode the
// client sends `requestedAmount` (integer PAISE), which the server validates
// against the form's bounds; it is ignored in fixed mode.
export async function createPaymentOrder(
  slug: string,
  body: {
    answers: Record<string, unknown>;
    email?: string;
    requestedAmount?: number;
    access?: AccessSupplied;
  },
): Promise<{
  orderId: string;
  amount: number;
  currency: string;
  keyId: string | null;
}> {
  return publicAuthedPost(`/api/forms/public/${slug}/payment/order`, body);
}

// Pre-Checkout duplicate pre-check. Boolean-only; called before opening
// Checkout on collectEmail && !allowMultipleResponses forms.
export async function checkResponseExists(
  slug: string,
  email: string,
): Promise<{ alreadyResponded: boolean }> {
  return publicPost(`/api/forms/public/${slug}/response-check`, { email });
}

// ---------------------------------------------------------------------------
// Partial save / resume later — draft helpers.
// ---------------------------------------------------------------------------

// Save (create or update) a draft of the in-progress answers. No token → the
// server creates a new draft and returns a fresh token; a valid token → update.
export async function saveDraft(
  slug: string,
  body: {
    answers: Record<string, unknown>;
    email?: string;
    currentSection?: number;
    shuffleSeed?: string;
    token?: string;
    access?: AccessSupplied;
  },
): Promise<{ token: string; expiresAt: string }> {
  // Authed so an identity-mode form (domain / email list) sees the account.
  return publicAuthedPost(`/api/forms/public/${slug}/draft`, body);
}

// Load a saved draft by token. Rejects (ApiRequestError) on an unknown/expired
// token so the caller can show a friendly "start fresh" notice.
export async function loadDraft(
  slug: string,
  token: string,
): Promise<{
  answers: Record<string, unknown>;
  email: string | null;
  currentSection: number | null;
  shuffleSeed?: string | null;
}> {
  return publicGet(
    `/api/forms/public/${slug}/draft?token=${encodeURIComponent(token)}`,
  );
}

// Best-effort delete of a draft after a successful submit. Uses a raw fetch
// because publicPost is POST-only and the endpoint expects DELETE + a body.
// Swallows all errors — a failed prune just leaves the row for the 30-day sweep.
export async function deleteDraft(slug: string, token: string): Promise<void> {
  await fetch(`${API_BASE_URL}/api/forms/public/${slug}/draft`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  }).catch(() => {});
}

// Best-effort "email me the resume link". The link is always shown on-screen too,
// so any failure here is swallowed.
export async function emailResumeLink(
  slug: string,
  token: string,
  email: string,
): Promise<void> {
  await publicPost(`/api/forms/public/${slug}/draft/email`, {
    token,
    email,
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Manual UPI payment review (owner side).
// ---------------------------------------------------------------------------

// Change a response's manual-payment status. Editors only; the server returns
// the full updated response row.
export async function setManualPaymentStatus(
  formId: string,
  responseId: string,
  status: ManualPaymentStatus,
): Promise<{ response: ResponseRecord }> {
  return api.patch(
    `/api/forms/${formId}/responses/${responseId}/manual-payment`,
    { status },
  );
}

// True status counts and duplicate UTRs across ALL responses of the form.
export async function getManualPaymentSummary(formId: string): Promise<{
  counts: { pending: number; verified: number; rejected: number };
  duplicateUtrs: string[];
}> {
  return api.get(`/api/forms/${formId}/manual-payment-summary`);
}
