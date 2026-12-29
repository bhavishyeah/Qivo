import { OAuth2Client } from "google-auth-library";
import { randomBytes, timingSafeEqual } from "node:crypto";
import prisma from "../../db/prisma.js";
import { NO_PASSWORD_SENTINEL, createSession, hasNoPassword, shouldSlide } from "./auth.service.js";
import { CURRENT_CONSENT_VERSION, assertCurrentConsent } from "./consent.js";

function createSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base || "workspace"}-${randomBytes(4).toString("hex")}`;
}

function unauthorized(message: string): Error {
  const error = new Error(message);
  error.name = "UNAUTHORIZED";
  return error;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "P2002");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type GoogleSignInInput = {
  idToken: string;
  /** Random value the web minted before the redirect. Consistency check only. */
  nonce?: string;
  flow?: "popup" | "redirect";
  source?: "form";
  consent?: { accepted: boolean; version: string };
};

type Identity = {
  email: string;
  name: string;
  googleId: string;
  picture: string | null;
};

/**
 * Verify Google ID token and sign in / sign up the user.
 * Returns session token + user info.
 *
 * Identity rules (design T5/T5c). The stable identifier is the Google `sub`:
 *  - subject user and email user are different people: reject, change nothing;
 *  - the email user has no googleId yet: link (an unverified password is removed
 *    and every session deleted, so a pre-registered squatter loses access);
 *  - googleId equals sub: sign in;
 *  - googleId is a different non-null value: reject (never overwrite).
 * Linking runs under a row lock that password login also takes.
 *
 * The nonce is a consistency check that binds the token to the browser that
 * started a redirect. It does not stop replay by someone who already holds the
 * token (the nonce is readable inside it); that residual risk is accepted.
 */
export async function googleSignIn(input: GoogleSignInInput) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    const error = new Error("Google login is not configured.");
    error.name = "GOOGLE_NOT_CONFIGURED";
    throw error;
  }

  const client = new OAuth2Client(clientId);
  let payload;
  try {
    const ticket = await client.verifyIdToken({
      idToken: input.idToken,
      audience: clientId,
    });
    payload = ticket.getPayload();
  } catch {
    throw unauthorized("Invalid Google token.");
  }

  if (!payload || !payload.email) {
    throw unauthorized("Unable to read Google account info.");
  }

  // Only trust Google identities where Google itself has verified the email.
  // Without this, someone could sign in as any account whose email they know
  // by presenting a token for an unverified Google address and we'd silently
  // merge into an existing password-based account (account takeover).
  if (payload.email_verified !== true) {
    throw unauthorized("Your Google email address is not verified.");
  }

  // Nonce: required for the redirect flow, and whenever the token carries one.
  const tokenNonce = typeof payload.nonce === "string" ? payload.nonce : null;
  if (input.flow === "redirect" && !input.nonce) {
    throw unauthorized("Invalid Google token.");
  }
  if (tokenNonce !== null && (!input.nonce || !safeEqual(tokenNonce, input.nonce))) {
    throw unauthorized("Invalid Google token.");
  }

  const fromForm = input.source === "form";
  if (fromForm) assertCurrentConsent(input.consent);

  const email = payload.email.toLowerCase();
  const identity: Identity = {
    email,
    name: payload.name ?? email.split("@")[0] ?? "User",
    googleId: payload.sub,
    picture: payload.picture ?? null,
  };

  let outcome;
  try {
    outcome = await linkOrCreate(identity, input);
  } catch (error) {
    // Two simultaneous first-time sign-ins can both miss the lookup; the second
    // create then fails on the unique email/googleId. Re-run once as a link.
    if (!isUniqueViolation(error)) throw error;
    outcome = await linkOrCreate(identity, input);
  }

  const { user, session, newAccount, passwordRemoved } = outcome;
  const workspace = await prisma.workspace.findFirst({
    where: { ownerId: user.id, type: "PERSONAL" },
  });
  const hasWorkspace = workspace
    ? true
    : (await prisma.workspaceMember.count({ where: { userId: user.id } })) > 0;

  return {
    sessionToken: session.token,
    session: { sliding: session.sliding, expiresAt: session.expiresAt },
    newAccount,
    passwordRemoved,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: true,
      consentVersion: user.consentVersion,
      signupSource: user.signupSource,
      hasWorkspace,
    },
    workspace: workspace
      ? { id: workspace.id, name: workspace.name, slug: workspace.slug }
      : null,
  };
}

async function linkOrCreate(identity: Identity, input: GoogleSignInInput) {
  const fromForm = input.source === "form";

  return prisma.$transaction(async (tx) => {
    const bySubject = await tx.user.findUnique({ where: { googleId: identity.googleId } });
    const byEmail = await tx.user.findUnique({ where: { email: identity.email } });

    if (bySubject && byEmail && bySubject.id !== byEmail.id) {
      console.warn("[auth] google identity split", {
        subjectUserId: bySubject.id,
        emailUserId: byEmail.id,
      });
      throw unauthorized("Invalid Google token.");
    }

    const existing = bySubject ?? byEmail;
    let passwordRemoved = false;
    let newAccount = false;
    let user;

    if (existing) {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${existing.id} FOR UPDATE`;
      const locked = await tx.user.findUnique({ where: { id: existing.id } });
      if (!locked) throw unauthorized("Invalid Google token.");

      const data: Record<string, unknown> = {};
      if (locked.googleId === null) {
        data.googleId = identity.googleId;
        if (!locked.emailVerified && !hasNoPassword(locked.passwordHash)) {
          // The address was claimed with a password nobody proved they own.
          // Google proves ownership, so the password goes and so do sessions.
          data.passwordHash = NO_PASSWORD_SENTINEL;
          passwordRemoved = true;
          await tx.session.deleteMany({ where: { userId: locked.id } });
        }
      } else if (locked.googleId !== identity.googleId) {
        console.warn("[auth] google identity mismatch", { userId: locked.id });
        throw unauthorized("Invalid Google token.");
      }
      if (!locked.emailVerified) data.emailVerified = true;
      if (!locked.avatarUrl && identity.picture) data.avatarUrl = identity.picture;
      if (fromForm && locked.consentVersion !== CURRENT_CONSENT_VERSION) {
        data.consentAt = new Date();
        data.consentVersion = CURRENT_CONSENT_VERSION;
      }
      user = Object.keys(data).length
        ? await tx.user.update({ where: { id: locked.id }, data })
        : locked;
    } else {
      newAccount = true;
      user = await tx.user.create({
        data: {
          name: identity.name,
          email: identity.email,
          googleId: identity.googleId,
          // No password for Google-created accounts; password login rejects them.
          passwordHash: null,
          emailVerified: true, // Google verified the email (checked above)
          avatarUrl: identity.picture,
          ...(fromForm
            ? {
                signupSource: "form",
                consentAt: new Date(),
                consentVersion: CURRENT_CONSENT_VERSION,
              }
            : {}),
        },
      });
      if (!fromForm) {
        await tx.workspace.create({
          data: {
            name: `${identity.name}'s Workspace`,
            slug: createSlug(identity.name),
            ownerId: user.id,
            type: "PERSONAL",
            members: {
              create: { userId: user.id, role: "OWNER" },
            },
          },
        });
      }
    }

    const sliding = await shouldSlide(tx, user, input.source);
    const session = await createSession(tx as unknown as Parameters<typeof createSession>[0], user.id, { sliding });
    return { user, session, newAccount, passwordRemoved };
  });
}
