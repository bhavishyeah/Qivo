import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import prisma from "../db/prisma.js";
import { env } from "../config/env.js";

export type AuthenticatedRequest = Request & {
  user?: {
    id: string;
    name: string;
    email: string;
    emailVerified?: boolean;
    googleLinked?: boolean;
    consentVersion?: string | null;
  };
  sessionId?: string;
  sessionSliding?: boolean;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const DAY_MS = 24 * 60 * 60 * 1000;

type ResolvedSession = {
  sessionId: string;
  sliding: boolean;
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    googleLinked: boolean;
    consentVersion: string | null;
  };
};

/**
 * Looks up an unexpired session by raw token. Returns null for an unknown or
 * expired token (an expired row is never revived). Sliding sessions are renewed
 * at most once per day, fire-and-forget, so the hot path pays no extra latency.
 */
export async function resolveSession(token: string): Promise<ResolvedSession | null> {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  const now = new Date();
  if (!session || session.expiresAt <= now) return null;

  if (session.sliding) {
    const slidingMs = env.SESSION_SLIDING_DAYS * DAY_MS;
    if (session.expiresAt.getTime() < now.getTime() + slidingMs - DAY_MS) {
      void prisma.session
        .updateMany({
          where: { id: session.id, sliding: true, expiresAt: { gt: now } },
          data: { expiresAt: new Date(now.getTime() + slidingMs) },
        })
        .catch((error: unknown) => {
          console.warn("[auth] sliding session renewal failed", error instanceof Error ? error.name : "unknown");
        });
    }
  }

  return {
    sessionId: session.id,
    sliding: session.sliding,
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      emailVerified: session.user.emailVerified,
      googleLinked: Boolean(session.user.googleId),
      consentVersion: session.user.consentVersion,
    },
  };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    // Accept token from cookie OR Authorization header
    let token = req.cookies?.[env.SESSION_COOKIE_NAME];
    if (!token) {
      const authHeader = req.get("Authorization");
      if (authHeader?.startsWith("Bearer ")) {
        token = authHeader.slice(7);
      }
    }

    if (!token) {
      res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHENTICATED",
          message: "Authentication is required.",
        },
      });
      return;
    }

    const session = await resolveSession(token);

    if (!session) {
      res.status(401).json({
        success: false,
        error: {
          code: "SESSION_INVALID",
          message: "Your session is invalid or expired.",
        },
      });
      return;
    }

    req.user = session.user;
    req.sessionId = session.sessionId;
    req.sessionSliding = session.sliding;
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Optional auth for public form endpoints. Reads ONLY the Authorization Bearer
 * header, never the ambient cookie, because /public/ routes are CSRF-exempt.
 * No token, a bad token or an expired token all continue anonymously; a
 * database error is passed on (500).
 */
export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
) {
  try {
    const header = req.get("Authorization");
    if (header?.startsWith("Bearer ")) {
      const token = header.slice(7).trim();
      if (token) {
        const session = await resolveSession(token);
        if (session) {
          req.user = session.user;
          req.sessionId = session.sessionId;
          req.sessionSliding = session.sliding;
        }
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}
