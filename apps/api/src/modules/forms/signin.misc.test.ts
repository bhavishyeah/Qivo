import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  form: { findFirst: vi.fn() },
  formAnalytics: { create: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));

const { FORM_SLUG_REGEX, FORM_SLUG_MAX, formSlugSchema } = await import("./formSlug.js");
const { trackEventSchema } = await import("./form.schemas.js");
const { recordSigninClientEvent, recordSigninComplete, getSigninFunnel, SIGNIN_MATURITY_MS } = await import(
  "./signinAnalytics.js"
);
const { resolveRespondentSignin, guardsOneResponsePerAccount } = await import("./respondentSignin.js");
const { isResponseEditable } = await import("./respondentGuards.js");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.form.findFirst.mockResolvedValue({ id: "form_1" });
  prismaMock.formAnalytics.create.mockResolvedValue({});
});

describe("form slug validator", () => {
  it("accepts what createFormSlug produces, including a 200 character title", () => {
    expect(formSlugSchema.safeParse(`${"a".repeat(200)}-0123456789`).success).toBe(true);
    expect(formSlugSchema.safeParse("form-1a2b3c4d5e").success).toBe(true);
    expect(FORM_SLUG_MAX).toBeGreaterThanOrEqual(211);
  });
  it("rejects anything that could change a redirect path", () => {
    for (const bad of ["", "UPPER", "a b", "a/b", "//evil.com", "../x", "a--b", "-a", "a-", "x".repeat(257)]) {
      expect(formSlugSchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(FORM_SLUG_REGEX.source).toBe("^[a-z0-9]+(?:-[a-z0-9]+)*$");
  });
});

describe("track allow-list", () => {
  const attemptId = "a".repeat(20);
  it("accepts start, signin_prompt and signin_dismiss", () => {
    for (const event of ["start", "signin_prompt", "signin_dismiss"]) {
      expect(trackEventSchema.safeParse({ event, attemptId }).success).toBe(true);
    }
  });
  it("rejects signin_complete, submission and anything else from the client", () => {
    for (const event of ["signin_complete", "submission", "view", "x"]) {
      expect(trackEventSchema.safeParse({ event, attemptId }).success, event).toBe(false);
    }
    expect(trackEventSchema.safeParse({ event: "signin_prompt", attemptId: "short" }).success).toBe(false);
  });
  it("writes a literal event name and the attemptId, never a client string", async () => {
    await recordSigninClientEvent("my-form", "signin_prompt", attemptId);
    await recordSigninClientEvent("my-form", "signin_dismiss", attemptId);
    expect(prismaMock.formAnalytics.create.mock.calls.map((c) => c[0].data.event)).toEqual([
      "signin_prompt",
      "signin_dismiss",
    ]);
    expect(prismaMock.formAnalytics.create.mock.calls[0]![0].data.metadata).toEqual({ attemptId });
  });
  it("ignores events without an attemptId (an old cached client)", async () => {
    await recordSigninClientEvent("my-form", "signin_prompt", undefined);
    expect(prismaMock.formAnalytics.create).not.toHaveBeenCalled();
  });
  it("404s for an unknown form", async () => {
    prismaMock.form.findFirst.mockResolvedValue(null);
    await expect(recordSigninClientEvent("nope", "signin_prompt", attemptId)).rejects.toMatchObject({
      name: "PUBLIC_FORM_NOT_FOUND",
    });
  });
  it("signin_complete is written server-side with no PII", async () => {
    recordSigninComplete({ formSlug: "my-form", attemptId, method: "google", newAccount: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(prismaMock.formAnalytics.create.mock.calls[0]![0].data).toEqual({
      formId: "form_1",
      event: "signin_complete",
      metadata: { attemptId, method: "google", newAccount: true },
    });
    prismaMock.formAnalytics.create.mockClear();
    recordSigninComplete({ method: "password", newAccount: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(prismaMock.formAnalytics.create).not.toHaveBeenCalled();
  });
});

describe("funnel", () => {
  it("maps the counts and treats prompts younger than 6 hours as in progress", async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      { prompted: 10n, dismissed: 3n, completed: 6n, abandoned: 2n, in_progress: 2n },
    ]);
    const now = new Date("2026-12-17T12:00:00Z");
    expect(await getSigninFunnel({ formId: "form_1", now })).toEqual({
      prompted: 10,
      dismissed: 3,
      completed: 6,
      abandoned: 2,
      inProgress: 2,
    });
    const sql = prismaMock.$queryRaw.mock.calls[0]![0] as { values: unknown[] };
    expect(sql.values).toContainEqual(new Date(now.getTime() - SIGNIN_MATURITY_MS));
  });
  it("returns zeros when there are no events", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    expect(await getSigninFunnel({})).toEqual({ prompted: 0, dismissed: 0, completed: 0, abandoned: 0, inProgress: 0 });
  });
});

describe("gate truth table", () => {
  const cases: Array<[boolean, unknown, boolean]> = [
    [true, { requireRespondentSignin: true }, true],
    [true, { requireRespondentSignin: false }, false],
    [false, { requireRespondentSignin: true }, false],
    [false, { requireRespondentSignin: false }, false],
    [true, {}, true],
    [true, undefined, true],
  ];
  it.each(cases)("platform=%s form=%j -> %s", (enabled, settings, expected) => {
    const resolved = resolveRespondentSignin({ enabled, requireVerifiedEmail: false }, settings as never);
    expect(resolved.required).toBe(expected);
  });
  it("one-per-account applies only when required and multiple responses are explicitly off", () => {
    const on = { required: true, requireVerifiedEmail: false };
    const off = { required: false, requireVerifiedEmail: false };
    expect(guardsOneResponsePerAccount(on, { allowMultipleResponses: false })).toBe(true);
    expect(guardsOneResponsePerAccount(on, { allowMultipleResponses: true })).toBe(false);
    expect(guardsOneResponsePerAccount(on, {})).toBe(false);
    expect(guardsOneResponsePerAccount(off, { allowMultipleResponses: false })).toBe(false);
  });
});

describe("isResponseEditable", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const submitted = new Date(now - 10 * 60_000);
  it("is false when editing is disabled", () => {
    expect(isResponseEditable({ settings: {} }, "PUBLISHED", submitted, now)).toBe(false);
  });
  it("honours the timed window", () => {
    const schema = { settings: { responseEditing: "timed" as const, responseEditMinutes: 15 } };
    expect(isResponseEditable(schema, "PUBLISHED", submitted, now)).toBe(true);
    expect(isResponseEditable(schema, "PUBLISHED", new Date(now - 16 * 60_000), now)).toBe(false);
  });
  it("until_close ends when the form closes or the schedule passes", () => {
    const schema = { settings: { responseEditing: "until_close" as const } };
    expect(isResponseEditable(schema, "PUBLISHED", submitted, now)).toBe(true);
    expect(isResponseEditable(schema, "CLOSED", submitted, now)).toBe(false);
    const scheduled = { settings: { ...schema.settings, scheduledCloseAt: new Date(now - 1).toISOString() } };
    expect(isResponseEditable(scheduled, "PUBLISHED", submitted, now)).toBe(false);
  });
});
