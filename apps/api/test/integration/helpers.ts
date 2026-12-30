import request from "supertest";
import type { Express } from "express";

export const ORIGIN = "http://localhost:5173";

let cached: Express | undefined;
/** Imports the app lazily so DATABASE_URL (set by globalSetup) is in place first. */
export async function getApp(): Promise<Express> {
  if (!cached) {
    cached = (await import("../../src/app.js")).default as Express;
    // app.ts only trusts the proxy header when NODE_ENV=production, which this suite refuses.
    cached.set("trust proxy", 1);
  }
  return cached;
}

let counter = 0;
export function uniqueEmail(prefix = "user"): string {
  counter += 1;
  return `${prefix}.${Date.now().toString(36)}.${counter}@it.test`;
}

export const PASSWORD = "correct-horse-battery";

export type TestUser = {
  token: string;
  id: string;
  email: string;
  workspaceId: string;
};

export async function signupUser(email = uniqueEmail(), name = "Test User"): Promise<TestUser> {
  const app = await getApp();
  const res = await request(app)
    .post("/api/auth/signup")
    .set("Origin", ORIGIN)
    .send({ name, email, password: PASSWORD });
  if (res.status !== 201) {
    throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.data.token,
    id: res.body.data.user.id,
    email,
    workspaceId: res.body.data.workspace.id,
  };
}

/**
 * A platform-admin account (PLATFORM_ADMIN_EMAILS). Password signup is reserved
 * for these addresses (they may only sign in through Google), so the user is
 * created directly, without a password, and given a fresh session.
 */
export async function platformAdminUser(email: string, name = "Platform Admin"): Promise<TestUser> {
  const prisma = await getPrisma();
  const { createSession, NO_PASSWORD_SENTINEL } = await import("../../src/modules/auth/auth.service.js");
  const user =
    (await prisma.user.findUnique({ where: { email } })) ??
    (await prisma.user.create({ data: { name, email, passwordHash: NO_PASSWORD_SENTINEL, emailVerified: true } }));
  const { token } = await createSession(prisma, user.id);
  const member = await prisma.workspaceMember.findFirst({ where: { userId: user.id } });
  return { token, id: user.id, email, workspaceId: member?.workspaceId ?? "" };
}

/** Authenticated request helpers (Bearer token, so no Origin header is needed). */
export async function as(user: { token: string }) {
  const app = await getApp();
  const auth = { Authorization: `Bearer ${user.token}` };
  return {
    get: (path: string) => request(app).get(path).set(auth),
    post: (path: string, body?: object) => request(app).post(path).set(auth).send(body ?? {}),
    patch: (path: string, body?: object) => request(app).patch(path).set(auth).send(body ?? {}),
    delete: (path: string, body?: object) => request(app).delete(path).set(auth).send(body ?? {}),
  };
}

/** Grants the Qivo Pass to a signed-up user (mirrors the admin action). */
export async function grantPass(user: TestUser): Promise<void> {
  const prisma = await getPrisma();
  await prisma.user.update({
    where: { id: user.id },
    data: { passGrantedAt: new Date(), passSource: "ADMIN_GRANT" },
  });
}

export async function publicApi() {
  const app = await getApp();
  return {
    get: (path: string) => request(app).get(path),
    post: (path: string, body?: object, ip?: string) => {
      const req = request(app).post(path);
      if (ip) req.set("X-Forwarded-For", ip);
      return req.send(body ?? {});
    },
  };
}

/** Prisma client bound to the throwaway database (imported after globalSetup set DATABASE_URL). */
export async function getPrisma() {
  return (await import("../../src/db/prisma.js")).default;
}

export type QuestionInput = {
  label: string;
  type: string;
  required?: boolean;
  options?: { value: string; label: string }[];
  settings?: Record<string, unknown>;
};

export type BuiltForm = {
  id: string;
  slug: string;
  /** Question ids in the order they were given. */
  questionIds: string[];
};

export const BASE_SETTINGS = {
  collectEmail: false,
  allowMultipleResponses: true,
  // Existing integration flows submit anonymously. Respondent sign-in tests
  // (respondentSignin.test.ts) turn the requirement back on explicitly.
  requireRespondentSignin: false,
  confirmationMessage: "Thanks",
};

/** Creates a form with the given questions, applies settings, and publishes it. */
export async function buildPublishedForm(
  user: TestUser,
  questions: QuestionInput[],
  settings: Record<string, unknown> = {},
  title = "Integration form",
): Promise<BuiltForm> {
  const api = await as(user);
  const created = await api.post("/api/forms", { workspaceId: user.workspaceId, title });
  if (created.status !== 201) throw new Error(`create form: ${JSON.stringify(created.body)}`);
  const id = created.body.data.form.id as string;
  const questionIds: string[] = [];
  for (const q of questions) {
    const res = await api.post(`/api/forms/${id}/questions`, q);
    if (res.status !== 201) throw new Error(`add question ${q.type}: ${JSON.stringify(res.body)}`);
    questionIds.push(res.body.data.question.id);
  }
  const patched = await api.patch(`/api/forms/${id}/settings`, { ...BASE_SETTINGS, ...settings });
  if (patched.status !== 200) throw new Error(`settings: ${JSON.stringify(patched.body)}`);
  const published = await api.post(`/api/forms/${id}/publish`);
  if (published.status !== 200) throw new Error(`publish: ${JSON.stringify(published.body)}`);
  return { id, slug: published.body.data.form.slug as string, questionIds };
}