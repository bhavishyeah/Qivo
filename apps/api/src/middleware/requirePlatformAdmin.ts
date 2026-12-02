import type { NextFunction, Request, Response } from "express";
import { isPlatformAdminEmail } from "../services/platformAdmin.js";
import type { AuthenticatedRequest } from "./auth.js";

/**
 * Platform-admin guard for /api/admin. Fails closed: no user, or an email not
 * in PLATFORM_ADMIN_EMAILS, gets 403 FORBIDDEN (an unset env means nobody).
 * Must run after requireAuth so req.user is present.
 */
export function requirePlatformAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!isPlatformAdminEmail(req.user?.email)) {
    res.status(403).json({
      success: false,
      error: {
        code: "FORBIDDEN",
        message: "You do not have permission to perform this action.",
      },
    });
    return;
  }
  next();
}

/** Narrowing helper for handlers that already ran requireAuth. */
export function adminUser(req: Request): { id: string; email: string; name: string } {
  const u = (req as AuthenticatedRequest).user!;
  return { id: u.id, email: u.email, name: u.name };
}
