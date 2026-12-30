import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

import prisma from "../../db/prisma.js";
import {
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "../../services/email.js";
import { env } from "../../config/env.js";
import { HttpError } from "../../utils/httpError.js";
import { isPlatformAdminEmail } from "../../services/platformAdmin.js";
import { CURRENT_CONSENT_VERSION, assertCurrentConsent } from "./consent.js";

/**
 * Stored in passwordHash for accounts that have no password (e.g. created via
 * Google). It is not a valid bcrypt hash, so bcrypt.compare against it always
 * fails — password login is impossible for these accounts.
 */
export const NO_PASSWORD_SENTINEL = "oauth:no-password";

/** True when the account cannot authenticate with a password. */
export function hasNoPassword(passwordHash: string | null | undefined): boolean {
  return !passwordHash || passwordHash === NO_PASSWORD_SENTINEL;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return `${base || "workspace"}-${randomBytes(4).toString("hex")}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type SessionOptions = { sliding?: boolean };

type SessionClient = Pick<typeof prisma, "session">;

/**
 * Creates a session and returns the raw token (only its SHA-256 hash is stored).
 * Sliding sessions (accounts that exist to answer forms) last
 * SESSION_SLIDING_DAYS and are renewed on use; everything else keeps SESSION_DAYS.
 */
export async function createSession(
  client: SessionClient,
  userId: string,
  options: SessionOptions = {},
): Promise<{ token: string; expiresAt: Date; sliding: boolean }> {
  const sliding = options.sliding === true;
  const days = sliding ? env.SESSION_SLIDING_DAYS : env.SESSION_DAYS;
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + days * DAY_MS);
  await client.session.create({
    data: { userId, tokenHash: hashToken(token), expiresAt, sliding },
  });
  return { token, expiresAt, sliding };
}

/**
 * Sliding rule (design T7): only for accounts created from the respondent
 * prompt that still have no organiser footprint. Everyone else keeps 30 days.
 */
export async function shouldSlide(
  client: Pick<typeof prisma, "workspaceMember">,
  user: { id: string; email: string; signupSource: string | null },
  source: "form" | undefined,
): Promise<boolean> {
  if (source !== "form" || user.signupSource !== "form") return false;
  if (isPlatformAdminEmail(user.email)) return false;
  const memberships = await client.workspaceMember.count({ where: { userId: user.id } });
  return memberships === 0;
}

export type AuthSource = "form" | undefined;

export type FormAuthContext = {
  source?: AuthSource;
  consent?: { accepted: boolean; version: string };
};

function publicUser(user: {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  consentVersion: string | null;
  signupSource: string | null;
}, hasWorkspace: boolean) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    consentVersion: user.consentVersion,
    signupSource: user.signupSource,
    hasWorkspace,
  };
}

export async function logout(sessionId: string) {
  await prisma.session.deleteMany({
    where: {
      id: sessionId,
    },
  });
}

export async function signup(
  input: {
    name: string;
    email: string;
    password: string;
  } & FormAuthContext,
) {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const fromForm = input.source === "form";

  if (fromForm) {
    // Throws 400 CONSENT_NOT_ACCEPTED / CONSENT_VERSION_UNSUPPORTED.
    assertCurrentConsent(input.consent);
  }
  // Applies to every password signup: platform-admin access is granted by
  // email alone, so these addresses may only sign in through Google.
  if (isPlatformAdminEmail(email)) {
    throw new HttpError(409, "EMAIL_RESERVED", "This email address cannot be used to sign up here.");
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
  });

  if (existingUser) {
    const error = new Error(
      "An account with this email already exists.",
    );
    error.name = "CONFLICT";
    throw error;
  }

  const passwordHash = await bcrypt.hash(input.password, 12);

  try {
    const result = await prisma.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: {
          name,
          email,
          passwordHash,
          ...(fromForm
            ? {
                signupSource: "form",
                // Server clock only; the client never supplies the time.
                consentAt: new Date(),
                consentVersion: CURRENT_CONSENT_VERSION,
              }
            : {}),
        },
      });

      // Respondent accounts get no workspace at signup (created lazily by
      // POST /api/workspaces/ensure-personal when they first open the app).
      const workspace = fromForm
        ? null
        : await transaction.workspace.create({
            data: {
              name: `${name}'s Workspace`,
              slug: createSlug(name),
              ownerId: user.id,
              type: "PERSONAL",
              members: {
                create: {
                  userId: user.id,
                  role: "OWNER",
                },
              },
            },
          });

      const session = await createSession(transaction as unknown as SessionClient, user.id, {
        sliding: fromForm,
      });

      return { user, workspace, session };
    });

    return {
      sessionToken: result.session.token,
      session: { sliding: result.session.sliding, expiresAt: result.session.expiresAt },
      user: publicUser(result.user, result.workspace !== null),
      workspace: result.workspace
        ? {
            id: result.workspace.id,
            name: result.workspace.name,
            slug: result.workspace.slug,
          }
        : null,
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      const conflict = new Error("An account with this email already exists.");
      conflict.name = "CONFLICT";
      throw conflict;
    }
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "P2002");
}

function invalidCredentials(): Error {
  const error = new Error("Invalid email or password.");
  error.name = "UNAUTHORIZED";
  return error;
}

export async function login(
  input: {
    email: string;
    password: string;
  } & FormAuthContext,
) {
  const email = input.email.trim().toLowerCase();
  const fromForm = input.source === "form";

  if (fromForm) assertCurrentConsent(input.consent);

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user) {
    throw invalidCredentials();
  }

  // Accounts created via Google have no password set. Reject password login
  // for them (same generic error to avoid leaking which method an email uses).
  const storedHash = user.passwordHash;
  if (hasNoPassword(storedHash)) {
    throw invalidCredentials();
  }

  // Safe: hasNoPassword ruled out null/undefined/sentinel above.
  const passwordMatches = await bcrypt.compare(
    input.password,
    storedHash as string,
  );

  if (!passwordMatches) {
    throw invalidCredentials();
  }

  // bcrypt ran outside any lock (it is slow). Take the same row lock Google
  // linking uses, re-read the user and require the hash we verified, so a
  // login racing with linking, a password change or a reset cannot leave a
  // session behind (design T5b).
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
    const fresh = await tx.user.findUnique({ where: { id: user.id } });
    if (!fresh || fresh.passwordHash !== storedHash) {
      throw invalidCredentials();
    }

    let current = fresh;
    if (fromForm && fresh.consentVersion !== CURRENT_CONSENT_VERSION) {
      current = await tx.user.update({
        where: { id: fresh.id },
        data: { consentAt: new Date(), consentVersion: CURRENT_CONSENT_VERSION },
      });
    }

    const sliding = await shouldSlide(tx, current, input.source);
    const session = await createSession(tx as unknown as SessionClient, current.id, { sliding });
    return { user: current, session };
  });

  const workspace = await prisma.workspace.findFirst({
    where: {
      ownerId: user.id,
      type: "PERSONAL",
    },
  });
  const memberships = workspace
    ? 1
    : await prisma.workspaceMember.count({ where: { userId: user.id } });

  return {
    sessionToken: result.session.token,
    session: { sliding: result.session.sliding, expiresAt: result.session.expiresAt },
    user: publicUser(result.user, memberships > 0),
    workspace: workspace
      ? {
          id: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
        }
      : null,
  };
}

const RESET_TOKEN_HOURS = 1;
const VERIFY_TOKEN_HOURS = 24;

export async function forgotPassword(email: string) {
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  // Always return success to prevent email enumeration
  if (!user) return { sent: true };

  const resetToken = randomBytes(32).toString("hex");
  const resetTokenExpiry = new Date(
    Date.now() + RESET_TOKEN_HOURS * 60 * 60 * 1000,
  );

  await prisma.user.update({
    where: { id: user.id },
    data: {
      resetToken: hashToken(resetToken),
      resetTokenExpiry,
    },
  });

  // Send password reset email
  void sendPasswordResetEmail(user.email, resetToken);

  return { sent: true };
}

export async function resetPassword(input: {
  token: string;
  newPassword: string;
}) {
  const tokenHash = hashToken(input.token);

  const user = await prisma.user.findFirst({
    where: {
      resetToken: tokenHash,
      resetTokenExpiry: { gt: new Date() },
    },
  });

  if (!user) {
    const error = new Error("Invalid or expired reset token.");
    error.name = "INVALID_TOKEN";
    throw error;
  }

  const passwordHash = await bcrypt.hash(input.newPassword, 12);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      resetToken: null,
      resetTokenExpiry: null,
    },
  });

  // Invalidate all existing sessions for security
  await prisma.session.deleteMany({
    where: { userId: user.id },
  });

  return { success: true };
}

export async function changePassword(
  userId: string,
  input: { currentPassword: string; newPassword: string },
  currentSessionId?: string,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    const error = new Error("User not found.");
    error.name = "USER_NOT_FOUND";
    throw error;
  }

  // Google-only accounts have no password to change/verify against.
  if (hasNoPassword(user.passwordHash)) {
    const error = new Error("This account has no password set. Use Google sign-in.");
    error.name = "UNAUTHORIZED";
    throw error;
  }

  // Safe: hasNoPassword ruled out null/undefined/sentinel above.
  const passwordMatches = await bcrypt.compare(
    input.currentPassword,
    user.passwordHash as string,
  );

  if (!passwordMatches) {
    const error = new Error("Current password is incorrect.");
    error.name = "UNAUTHORIZED";
    throw error;
  }

  const passwordHash = await bcrypt.hash(input.newPassword, 12);
  // Same row-lock protocol as Google linking (google.service.ts): the hash we
  // verified above must still be the stored one, or a concurrent Google
  // recovery (which removes an unproven password) could be undone by writing
  // a new password hash over it.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const locked = await tx.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!locked || locked.passwordHash !== user.passwordHash) {
      const error = new Error("Your account changed while updating the password. Please try again.");
      error.name = "UNAUTHORIZED";
      throw error;
    }
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  });
  // Invalidate every other session so a stolen/old session can't survive a
  // password change. Keep the caller's current session so they stay logged in.
  await prisma.session.deleteMany({
    where: {
      userId,
      ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
    },
  });

  return { success: true };
}

export async function requestEmailVerification(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    const error = new Error("User not found.");
    error.name = "USER_NOT_FOUND";
    throw error;
  }

  if (user.emailVerified) {
    return { alreadyVerified: true };
  }

  const verifyToken = randomBytes(32).toString("hex");
  const verifyTokenExpiry = new Date(
    Date.now() + VERIFY_TOKEN_HOURS * 60 * 60 * 1000,
  );

  await prisma.user.update({
    where: { id: userId },
    data: {
      verifyToken: hashToken(verifyToken),
      verifyTokenExpiry,
    },
  });

  // Send verification email
  void sendVerificationEmail(user.email, verifyToken);

  return { sent: true };
}

export async function verifyEmail(token: string) {
  const tokenHash = hashToken(token);

  const user = await prisma.user.findFirst({
    where: {
      verifyToken: tokenHash,
      verifyTokenExpiry: { gt: new Date() },
    },
  });

  if (!user) {
    const error = new Error("Invalid or expired verification token.");
    error.name = "INVALID_TOKEN";
    throw error;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerified: true,
      verifyToken: null,
      verifyTokenExpiry: null,
    },
  });

  return { verified: true };
}
