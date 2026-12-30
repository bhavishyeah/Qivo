import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  ORIGIN,
  PASSWORD,
  as,
  buildPublishedForm,
  getApp,
  getPrisma,
  platformAdminUser,
  signupUser,
  uniqueEmail,
  type BuiltForm,
  type TestUser,
} from "./helpers.js";

const CONSENT = { accepted: true, version: "2026-12-v1" };
const DAY = 24 * 60 * 60 * 1000;

type Respondent = { token: string; id: string; email: string };

/** Signs a respondent up through the prompt endpoint (no workspace, sliding session). */
async function respondent(name = "Asha Rao"): Promise<Respondent> {
  const app = await getApp();
  const email = uniqueEmail("resp");
  const res = await request(app)
    .post("/api/auth/signup")
    .set("Origin", ORIGIN)
    .send({ name, email, password: PASSWORD, source: "form", consent: CONSENT });
  if (res.status !== 201) throw new Error(`respondent signup: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.data.token, id: res.body.data.user.id, email };
}

async function submit(form: BuiltForm, who: Respondent | null, body: Record<string, unknown> = {}) {
  const app = await getApp();
  const req = request(app).post(`/api/forms/public/${form.slug}/responses`);
  if (who) req.set("Authorization", `Bearer ${who.token}`);
  return req.send({ answers: { [form.questionIds[0]!]: "Asha" }, ...body });
}

let keyCounter = 0;
const key = () => `key-${Date.now().toString(36)}-${(keyCounter += 1)}-aaaaaaaaaaaa`;

async function organiserForm(settings: Record<string, unknown> = {}): Promise<{ owner: TestUser; form: BuiltForm }> {
  const owner = await signupUser();
  const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT", required: true }], {
    requireRespondentSignin: true,
    ...settings,
  });
  return { owner, form };
}

describe("migration", () => {
  it("adds the columns, unique indexes and the settings table", async () => {
    const prisma = await getPrisma();
    const cols = await prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE (table_name, column_name) IN (
        ('User','consentAt'),('User','consentVersion'),('User','signupSource'),('Session','sliding'),
        ('FormResponse','accountKey'),('FormResponse','submissionKey'),('Payment','userId'),('PlatformSetting','key'))`;
    expect(cols).toHaveLength(8);
    const idx = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes WHERE indexname IN (
        'FormResponse_formId_accountKey_key','FormResponse_formId_submissionKey_key',
        'FormResponse_respondentId_submittedAt_idx','Payment_userId_idx','FormAnalytics_event_createdAt_idx')`;
    expect(idx).toHaveLength(5);
  });
});

describe("enforcement on the submit endpoint", () => {
  it("rejects an unauthenticated submit, a dead token and an account without consent", async () => {
    const { form } = await organiserForm();
    const anon = await submit(form, null);
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe("SIGNIN_REQUIRED");
    const dead = await submit(form, { token: "not-a-session", id: "x", email: "x" });
    expect(dead.status).toBe(401);
    expect(dead.body.error.code).toBe("SIGNIN_REQUIRED");

    // An ordinary signup (no consent) cannot create an identified response.
    const ordinary = await signupUser();
    const noConsent = await submit(form, { token: ordinary.token, id: ordinary.id, email: ordinary.email });
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.error.code).toBe("CONSENT_REQUIRED");

    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(0);
  });

  it("signup from the prompt needs accepted consent for the current version", async () => {
    const app = await getApp();
    const base = { name: "Asha Rao", password: PASSWORD, source: "form" };
    const missing = await request(app).post("/api/auth/signup").set("Origin", ORIGIN).send({ ...base, email: uniqueEmail() });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("CONSENT_NOT_ACCEPTED");
    const old = await request(app)
      .post("/api/auth/signup")
      .set("Origin", ORIGIN)
      .send({ ...base, email: uniqueEmail(), consent: { accepted: true, version: "2020-old" } });
    expect(old.status).toBe(400);
    expect(old.body.error.code).toBe("CONSENT_VERSION_UNSUPPORTED");
  });

  it("creates a workspace-less respondent with a sliding 365-day hashed session and stored consent", async () => {
    const who = await respondent();
    const prisma = await getPrisma();
    const user = await prisma.user.findUniqueOrThrow({ where: { id: who.id } });
    expect(user).toMatchObject({ signupSource: "form", consentVersion: "2026-12-v1", emailVerified: false });
    expect(user.consentAt).toBeInstanceOf(Date);
    expect(await prisma.workspaceMember.count({ where: { userId: who.id } })).toBe(0);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: who.id } });
    expect(session.sliding).toBe(true);
    expect(session.tokenHash).not.toBe(who.token);
    expect(session.expiresAt.getTime() - Date.now()).toBeGreaterThan(364 * DAY);
    // Normal signups keep the 30-day session.
    const normal = await signupUser();
    const normalSession = await prisma.session.findFirstOrThrow({ where: { userId: normal.id } });
    expect(normalSession.sliding).toBe(false);
    expect(normalSession.expiresAt.getTime() - Date.now()).toBeLessThan(31 * DAY);
  });

  it("stores the account, then rejects a second response on a one-per-account form", async () => {
    const { form } = await organiserForm({ allowMultipleResponses: false });
    const who = await respondent();
    const first = await submit(form, who, { submissionKey: key() });
    expect(first.status).toBe(201);
    const prisma = await getPrisma();
    const row = await prisma.formResponse.findFirstOrThrow({ where: { formId: form.id } });
    expect(row).toMatchObject({ respondentId: who.id, accountKey: who.id });
    const second = await submit(form, who, { submissionKey: key() });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("ALREADY_RESPONDED");
    expect(second.body.error.details.responseId).toBe(row.id);
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(1);
  });

  it("a form that allows multiple responses still requires sign-in and allows repeats", async () => {
    const { form } = await organiserForm({ allowMultipleResponses: true });
    expect((await submit(form, null)).status).toBe(401);
    const who = await respondent();
    expect((await submit(form, who, { submissionKey: key() })).status).toBe(201);
    expect((await submit(form, who, { submissionKey: key() })).status).toBe(201);
    const prisma = await getPrisma();
    const rows = await prisma.formResponse.findMany({ where: { formId: form.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.accountKey === null && r.respondentId === who.id)).toBe(true);
  });

  it("race: 20 parallel submits from one account create exactly one response", async () => {
    const { form } = await organiserForm({ allowMultipleResponses: false });
    const who = await respondent();
    const results = await Promise.all(Array.from({ length: 20 }, () => submit(form, who, { submissionKey: key() })));
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(19);
    expect(codes.some((c) => c >= 500)).toBe(false);
    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(1);
  });

  it("race: 20 parallel retries with ONE submissionKey all succeed and store one row", async () => {
    const { form } = await organiserForm({ allowMultipleResponses: true });
    const who = await respondent();
    const sameKey = key();
    const results = await Promise.all(Array.from({ length: 20 }, () => submit(form, who, { submissionKey: sameKey })));
    // Exactly one request creates (201); every replay is exactly 200.
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 200)).toHaveLength(19);
    expect(new Set(results.map((r) => r.body.data.response.id)).size).toBe(1);
    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(1);
    // A later replay is 200 too and runs no side effects: one "submission" event only.
    const later = await submit(form, who, { submissionKey: sameKey });
    expect(later.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await prisma.formAnalytics.count({ where: { formId: form.id, event: "submission" } })).toBe(1);
  });

  it("another account's submissionKey is a validation error and never discloses the response", async () => {
    const { form } = await organiserForm({ allowMultipleResponses: true });
    const a = await respondent();
    const b = await respondent("Ravi");
    const shared = key();
    expect((await submit(form, a, { submissionKey: shared })).status).toBe(201);
    const clash = await submit(form, b, { submissionKey: shared });
    expect(clash.status).toBe(400);
    expect(clash.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("race on a one-seat form: exactly one of five respondents gets the seat", async () => {
    const { form } = await organiserForm({ allowMultipleResponses: false, capacity: { enabled: true, limit: 1 } });
    const people = await Promise.all(Array.from({ length: 5 }, (_, i) => respondent(`Person ${i}`)));
    const results = await Promise.all(people.map((p) => submit(form, p, { submissionKey: key() })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 201).every((r) => r.body.error.code === "FORM_FULL")).toBe(true);
    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(1);
  });
});

describe("switches (platform x form)", () => {
  it("the public payload and the submit endpoint agree for every combination", async () => {
    const app = await getApp();
    const admin = await platformAdminUser("admin@it.test");
    const adminApi = await as(admin);
    const prisma = await getPrisma();
    const { form: on } = await organiserForm();
    const { form: off } = await organiserForm({ requireRespondentSignin: false });
    const required = async (f: BuiltForm) =>
      (await request(app).get(`/api/forms/public/${f.slug}`)).body.data.form.respondentSignin.required as boolean;

    // The default platform state is ON: form ON requires, form OFF does not.
    expect(await required(on)).toBe(true);
    expect(await required(off)).toBe(false);
    expect((await submit(off, null)).status).toBe(201);
    expect((await submit(on, null)).status).toBe(401);

    // Turn the platform OFF: nobody is asked.
    const patched = await adminApi.patch("/api/admin/settings/respondent-signin", { enabled: false });
    expect(patched.status).toBe(200);
    expect(await required(on)).toBe(false);
    expect((await submit(on, null)).status).toBe(201);
    // A signed-in respondent's identity is NOT stored while the requirement is off.
    const who = await respondent();
    await submit(on, who, { submissionKey: key() });
    const stored = await prisma.formResponse.findMany({ where: { formId: on.id }, orderBy: { submittedAt: "desc" } });
    expect(stored[0]).toMatchObject({ respondentId: null, submissionKey: null });

    // Audit entry written with before and after.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "PLATFORM_RESPONDENT_SIGNIN_UPDATED" } });
    expect(audit).toMatchObject({ workspaceId: "platform", userId: admin.id });
    expect(audit.metadata).toMatchObject({ before: { enabled: true }, after: { enabled: false } });

    // Back ON.
    expect((await adminApi.patch("/api/admin/settings/respondent-signin", { enabled: true })).status).toBe(200);
    expect(await required(on)).toBe(true);
    expect((await submit(on, null)).status).toBe(401);
  });

  it("only platform admins can read or change the platform switch", async () => {
    const user = await signupUser();
    const api = await as(user);
    expect((await api.get("/api/admin/settings/respondent-signin")).status).toBe(403);
    expect((await api.patch("/api/admin/settings/respondent-signin", { enabled: false })).status).toBe(403);
    const anon = await request(await getApp()).patch("/api/admin/settings/respondent-signin").send({ enabled: false });
    expect([401, 403]).toContain(anon.status);
  });

  it("the per-form switch is saved by the editor, audited, and survives other settings changes", async () => {
    const { owner, form } = await organiserForm();
    const api = await as(owner);
    expect((await api.patch(`/api/forms/${form.id}/settings`, { collectEmail: false, allowMultipleResponses: true, confirmationMessage: "Thanks", requireRespondentSignin: false })).status).toBe(200);
    // Saving another setting without the key leaves it OFF.
    expect((await api.patch(`/api/forms/${form.id}/settings`, { collectEmail: false, allowMultipleResponses: true, confirmationMessage: "Thanks again" })).status).toBe(200);
    const detail = await api.get(`/api/forms/${form.id}`);
    expect(detail.body.data.form.schema.settings.requireRespondentSignin).toBe(false);
    const prisma = await getPrisma();
    const audit = await prisma.auditLog.findFirst({ where: { action: "FORM_SETTINGS_RESPONDENT_SIGNIN", entityId: form.id } });
    expect(audit?.metadata).toMatchObject({ from: true, to: false });
  });
});

describe("respondent and organiser views", () => {
  it("my-response, My registrations and the organiser list respect ownership", async () => {
    const { owner, form } = await organiserForm({ allowMultipleResponses: false });
    const a = await respondent("Asha Rao");
    const b = await respondent("Ravi");
    const posted = await submit(form, a, { submissionKey: key() });
    const responseId = posted.body.data.response.id as string;

    const mine = await (await as(a)).get("/api/me/registrations");
    expect(mine.status).toBe(200);
    expect(mine.body.data.items).toHaveLength(1);
    expect(mine.body.data.items[0]).toMatchObject({ responseId, form: { slug: form.slug, status: "open" } });
    expect(JSON.stringify(mine.body.data)).not.toContain(form.id);
    const detail = await (await as(a)).get(`/api/me/registrations/${responseId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.answers).toEqual({ [form.questionIds[0]!]: "Asha" });
    // Another account gets a 404, never a 403.
    expect((await (await as(b)).get(`/api/me/registrations/${responseId}`)).status).toBe(404);
    expect((await (await as(b)).get("/api/me/registrations")).body.data.items).toHaveLength(0);

    const again = await (await as(a)).get(`/api/forms/public/${form.slug}/my-response`);
    expect(again.body.data).toMatchObject({ responded: true, response: { id: responseId } });
    const other = await (await as(b)).get(`/api/forms/public/${form.slug}/my-response`);
    expect(other.body.data).toEqual({ responded: false });
    expect((await (await as(b)).get(`/api/forms/public/${form.slug}/my-response?responseId=${responseId}`)).status).toBe(404);

    // The organiser sees name and email, never the duplicate-control keys.
    const list = await (await as(owner)).get(`/api/forms/${form.id}/responses`);
    expect(list.status).toBe(200);
    const row = list.body.data.responses[0];
    expect(row.respondent).toMatchObject({ name: "Asha Rao", email: a.email, emailVerified: false });
    expect(row).not.toHaveProperty("accountKey");
    expect(row).not.toHaveProperty("submissionKey");
  });

  it("track accepts the allow-listed client events and rejects signin_complete", async () => {
    const { form } = await organiserForm();
    const app = await getApp();
    const attemptId = "attempt-aaaaaaaaaaaaaaaa";
    const ok = await request(app).post(`/api/forms/public/${form.slug}/track`).send({ event: "signin_prompt", attemptId });
    expect(ok.status).toBe(204);
    const bad = await request(app).post(`/api/forms/public/${form.slug}/track`).send({ event: "signin_complete", attemptId });
    expect(bad.status).toBe(400);
    await new Promise((r) => setTimeout(r, 200));
    const prisma = await getPrisma();
    const events = await prisma.formAnalytics.findMany({ where: { formId: form.id, event: "signin_prompt" } });
    expect(events).toHaveLength(1);
    expect(events[0]?.metadata).toEqual({ attemptId });
  });

  it("deleting the account unlinks identity and clears the duplicate-control keys", async () => {
    const { owner, form } = await organiserForm({ allowMultipleResponses: false });
    const who = await respondent();
    await submit(form, who, { submissionKey: key() });
    const del = await (await as({ token: who.token })).delete("/api/auth/me", { email: who.email, password: PASSWORD });
    expect(del.status).toBeLessThan(500);
    const prisma = await getPrisma();
    const row = await prisma.formResponse.findFirst({ where: { formId: form.id } });
    expect(row).toMatchObject({ respondentId: null, accountKey: null, submissionKey: null });
    void owner;
  });
});
