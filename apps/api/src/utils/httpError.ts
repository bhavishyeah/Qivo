/**
 * Error with an explicit HTTP status and machine-readable code. The central
 * error handler in app.ts turns any HttpError into a JSON error response
 * without growing its per-name switch, and logs it at warn level only (these
 * are expected outcomes such as plan limits, not server faults).
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = code;
    this.details = details;
  }
}
