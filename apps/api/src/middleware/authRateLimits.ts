import { createHash } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env.js";

/**
 * Auth limiters sized for shared campus NATs (design 6.8).
 *
 * The old single IP limiter counted every 4xx per IP, so one classroom of
 * respondents signing up together locked each other out. These replace it on
 * login, signup and google:
 *   - authFailLimiter: per IP + email, counts only 401 responses;
 *   - authIpBackstop: per IP across emails, counts only 401 responses, high;
 *   - signupLimiter: successful signups per IP per hour.
 *
 * Counting uses `requestWasSuccessful` (evaluated AFTER the response) and never
 * `skip`, because `skip` runs before the handler while the status is still 200.
 */
const WINDOW_MS = 15 * 60 * 1000;

function body(code: string, message: string) {
  return { success: false, error: { code, message } };
}

/** True unless the response was a 401, so only failed credentials count. */
export const requestWasSuccessful = (_req: Request, res: Response): boolean =>
  res.statusCode !== 401;

function bodyEmail(req: Request): string {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

export function authFailKey(req: Request): string {
  const ip = ipKeyGenerator(req.ip ?? "");
  const email = bodyEmail(req);
  if (!email) return ip;
  return `${ip}|${createHash("sha256").update(email).digest("hex").slice(0, 16)}`;
}

export function createAuthFailLimiter(limit = env.AUTH_FAIL_MAX): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    keyGenerator: authFailKey,
    validate: { keyGeneratorIpFallback: false },
    skipSuccessfulRequests: true,
    requestWasSuccessful,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: body("AUTH_RATE_LIMITED", "Too many authentication attempts."),
  });
}

export function createAuthIpBackstop(limit = env.AUTH_FAIL_IP_MAX): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
    validate: { keyGeneratorIpFallback: false },
    skipSuccessfulRequests: true,
    requestWasSuccessful,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: body("AUTH_RATE_LIMITED", "Too many authentication attempts."),
  });
}

export function createSignupLimiter(limit = env.RESPONDENT_SIGNUP_LIMIT_PER_HOUR): RequestHandler {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
    validate: { keyGeneratorIpFallback: false },
    // Only successful signups count toward the hourly limit.
    skipFailedRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: body("SIGNUP_RATE_LIMITED", "Too many accounts were created from this network. Please try again later."),
  });
}

/** Set on `res.locals` by public routes that caught an ACCESS_DENIED. */
export const ACCESS_DENIED_FLAG = "accessDenied";
const ACCESS_GUESS_WINDOW_MS = 10 * 60 * 1000;
/**
 * Failure-only limiter for guessing an access code or roll number: key is IP +
 * form slug, and only responses flagged as access denials count, so a class of
 * students who get in first time never fill the bucket.
 */
export function createAccessGuessLimiter(limit = 20): RequestHandler {
  return rateLimit({
    windowMs: ACCESS_GUESS_WINDOW_MS,
    limit,
    keyGenerator: (req) => {
      const slug = (req.params as Record<string, string | undefined>)["slug"] ?? "";
      return `${ipKeyGenerator(req.ip ?? "")}|${slug}`;
    },
    validate: { keyGeneratorIpFallback: false },
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.locals[ACCESS_DENIED_FLAG] !== true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: body("ACCESS_RATE_LIMITED", "Too many wrong attempts. Please wait a few minutes and try again."),
  });
}
/** Bearer token (hashed) when present, otherwise the normalised client IP. */
export function publicLimiterKey(req: Request): string {
  const header = req.get("Authorization");
  if (header?.startsWith("Bearer ")) {
    const token = header.slice(7);
    if (token) return `s:${createHash("sha256").update(token).digest("hex").slice(0, 32)}`;
  }
  return `ip:${ipKeyGenerator(req.ip ?? "")}`;
}

/**
 * Public form limiter: a request carrying a Bearer token is limited per token
 * (RATE_LIMIT_PUBLIC_MAX); anonymous requests per IP (RATE_LIMIT_PUBLIC_ANON_IP_MAX),
 * high enough for one venue IP. A separate IP backstop caps token rotation.
 */
export function createPublicFormLimiters(opts?: {
  tokenLimit?: number;
  anonLimit?: number;
  ipLimit?: number;
}): { primary: RequestHandler; backstop: RequestHandler } {
  const tokenLimit = opts?.tokenLimit ?? env.RATE_LIMIT_PUBLIC_MAX;
  const anonLimit = opts?.anonLimit ?? env.RATE_LIMIT_PUBLIC_ANON_IP_MAX;
  const ipLimit = Math.max(opts?.ipLimit ?? env.RATE_LIMIT_PUBLIC_IP_MAX, anonLimit);
  const tooMany = { success: false, error: { code: "RATE_LIMITED", message: "Too many requests." } };
  const primary = rateLimit({
    windowMs: WINDOW_MS,
    limit: (req) => (req.get("Authorization")?.startsWith("Bearer ") ? tokenLimit : anonLimit),
    keyGenerator: publicLimiterKey,
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: tooMany,
  });
  const backstop = rateLimit({
    windowMs: WINDOW_MS,
    limit: ipLimit,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: false,
    legacyHeaders: false,
    message: tooMany,
  });
  return { primary, backstop };
}
