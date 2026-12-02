import type { NextFunction, Request, Response } from "express";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 4000;

/**
 * Optional Cloudflare Turnstile check. The secret is read at call time so the
 * feature turns on/off with the environment. No secret = passthrough. A
 * Cloudflare outage (network error, timeout, non-2xx) fails open so respondents
 * are never blocked by a third party. The token is always removed from the body
 * so downstream zod schemas never see it.
 */
export async function verifyTurnstile(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const body = req.body as Record<string, unknown> | undefined;
  const rawToken = body?.turnstileToken;
  if (body && typeof body === "object" && "turnstileToken" in body) {
    delete body.turnstileToken;
  }

  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    next();
    return;
  }

  const token = typeof rawToken === "string" ? rawToken : "";
  if (!token || token.length > 2048) {
    reject(res);
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const params = new URLSearchParams({ secret, response: token });
    if (req.ip) params.set("remoteip", req.ip);
    const result = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      signal: controller.signal,
    });
    if (!result.ok) {
      console.warn(`Turnstile verification unavailable (HTTP ${result.status}); failing open.`);
      next();
      return;
    }
    const data = (await result.json()) as { success?: boolean };
    if (data.success === true) {
      next();
      return;
    }
    reject(res);
  } catch (error) {
    console.warn(
      "Turnstile verification unavailable; failing open.",
      error instanceof Error ? error.name : "unknown",
    );
    next();
  } finally {
    clearTimeout(timer);
  }
}

function reject(res: Response): void {
  res.status(400).json({
    success: false,
    error: {
      code: "TURNSTILE_FAILED",
      message: "We could not verify that you are human. Please try again.",
    },
  });
}
