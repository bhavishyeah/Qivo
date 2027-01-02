import { beforeEach, describe, expect, it, vi } from "vitest";

// Respondent sign-in enforcement on the submit and order endpoints (services).
const platformMock = vi.hoisted(() => ({
  state: { enabled: true, requireVerifiedEmail: false },
}));
vi.mock("./respondentSignin.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./respondentSignin.js")>()),
  getPlatformRespondentSignin: vi.fn(async () => ({ ...platformMock.state })),
}));

const prismaMock = vi.hoisted(() => ({
  formAccess: { findUnique: vi.fn() },
  form: { findFirst: vi.fn(), update: vi.fn() },
  formResponse: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    count: vi.fn(),
  },
  formAnalytics: { create: vi.fn() },
  payment: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn() },
  workspace: { findUnique: vi.fn() },
  $transaction: vi.fn(),
}));
const razorpayMock = vi.hoisted(() => ({
  createRazorpayOrder: vi.fn(),
  getPublicKeyId: vi.fn(() => "rzp_test_key"),
  isRazorpayConfigured: vi.fn(() => true),
  isValidAmountPaise: vi.fn(() => true),
  verifyPaymentSignature: vi.fn(() => true),
  verifyWebhookSignature: vi.fn(() => true),
  MIN_PAISE: 100,
  MAX_PAISE: 15_000_000,
  paiseToRupees: (paise: number) => paise / 100,
}));
const webhookMock = vi.hoisted(() => ({
  sendWebhooksForResponse: vi.fn(),
  buildResponseCreatedPayload: vi.fn(() => ({})),
  sendFormEventWebhooks: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../../services/razorpay.js", () => razorpayMock);
vi.mock("../../services/email.js", () => ({
  sendNewResponseNotificationEmail: vi.fn(),
  sendResponseConfirmationEmail: vi.fn(),
  sendResponseDigestEmail: vi.fn(),
}));
vi.mock("../../services/webhookDelivery.js", () => webhookMock);
vi.mock("../notifications/notification.service.js", () => ({ notifyFormEvent: vi.fn() }));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn() }));
vi.mock("../../services/responseEditToken.js", () => ({
  signEditToken: vi.fn(() => "edit_token"),
  verifyEditToken: vi.fn(),
}));

const { submitFormResponse, createPaymentOrder, getPublicForm } = await import("./form.service.js");
const { CURRENT_CONSENT_VERSION } = await import("../auth/consent.js");

type Settings = Record<string, unknown>;

function formRow(settings: Settings = {}) {
  return {
    id: "form_1",
    slug: "my-form",
    title: "Event RSVP",
    description: null,
    ownerId: "owner_1",
    workspaceId: "ws_1",
    status: "PUBLISHED",
    flaggedAt: null,
    workspace: { name: "WS", logoUrl: null, primaryColor: null, organisation: null },
    schema: {
      version: 1,
      sections: [
        {
          id: "s1",
          title: "S",
          questions: [{ id: "q_name", label: "Name", type: "SHORT_TEXT", required: true }],
        },
      ],
      settings: { collectEmail: false, allowMultipleResponses: true, ...settings },
    },
  };
}

const signedIn = { id: "user_1", emailVerified: false, consentVersion: CURRENT_CONSENT_VERSION };
const input = { answers: { q_name: "Asha" } };
const KEY = "key_aaaaaaaaaaaaaaaa";

function p2002(): Error {
  return Object.assign(new Error("Unique constraint failed"), {
    code: "P2002",
    name: "PrismaClientKnownRequestError",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  platformMock.state = { enabled: true, requireVerifiedEmail: false };
  prismaMock.formResponse.findFirst.mockResolvedValue(null);
  prismaMock.formResponse.findUnique.mockResolvedValue(null);
  prismaMock.formResponse.count.mockResolvedValue(0);
  prismaMock.formResponse.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "resp_1",
    submittedAt: new Date("2026-12-17T10:00:00Z"),
    answers: args.data.answers,
    ...args.data,
  }));
  prismaMock.formAnalytics.create.mockResolvedValue({});
  prismaMock.payment.create.mockResolvedValue({});
});

describe("effective switch (platform x form)", () => {
  const cases: Array<[boolean, Settings, boolean]> = [
    [true, { requireRespondentSignin: true }, true],
    [true, { requireRespondentSignin: false }, false],
    [false, { requireRespondentSignin: true }, false],
    [false, { requireRespondentSignin: false }, false],
    [true, {}, true], // existing forms have no key: ON
  ];
  it.each(cases)("platform=%s form=%j -> required=%s in the public payload", async (enabled, settings, required) => {
    platformMock.state = { enabled, requireVerifiedEmail: false };
    prismaMock.form.findFirst.mockResolvedValue(formRow(settings));
    const result = await getPublicForm("my-form");
    expect(result.respondentSignin.required).toBe(required);
    expect(result.respondentSignin.consentVersion).toBe(CURRENT_CONSENT_VERSION);
    // The raw per-form key never reaches the public payload.
    expect(result.schema.settings).not.toHaveProperty("requireRespondentSignin");
  });

  it("the submit endpoint agrees with the payload for every combination", async () => {
    for (const [enabled, settings, required] of cases) {
      platformMock.state = { enabled, requireVerifiedEmail: false };
      prismaMock.form.findFirst.mockResolvedValue(formRow(settings));
      const run = submitFormResponse("my-form", input);
      if (required) await expect(run).rejects.toMatchObject({ code: "SIGNIN_REQUIRED", status: 401 });
      else await expect(run).resolves.toMatchObject({ id: "resp_1" });
    }
  });
});

describe("submit enforcement", () => {
  beforeEach(() => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
  });

  it("rejects an unauthenticated submit with SIGNIN_REQUIRED and stores nothing", async () => {
    await expect(submitFormResponse("my-form", input)).rejects.toMatchObject({
      code: "SIGNIN_REQUIRED",
      status: 401,
    });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });

  it("rejects an account without the current consent with CONSENT_REQUIRED", async () => {
    await expect(
      submitFormResponse("my-form", input, { id: "user_1", consentVersion: null }),
    ).rejects.toMatchObject({ code: "CONSENT_REQUIRED", status: 403 });
    await expect(
      submitFormResponse("my-form", input, { id: "user_1", consentVersion: "2020-old" }),
    ).rejects.toMatchObject({ code: "CONSENT_REQUIRED" });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });

  it("requires a verified email only when the platform flag is on", async () => {
    await expect(submitFormResponse("my-form", input, signedIn)).resolves.toMatchObject({ id: "resp_1" });
    platformMock.state = { enabled: true, requireVerifiedEmail: true };
    await expect(submitFormResponse("my-form", input, signedIn)).rejects.toMatchObject({
      code: "EMAIL_NOT_VERIFIED",
    });
    await expect(
      submitFormResponse("my-form", input, { ...signedIn, emailVerified: true }),
    ).resolves.toMatchObject({ id: "resp_1" });
  });

  it("stores the account on the response when sign-in is required", async () => {
    await submitFormResponse("my-form", input, signedIn);
    const data = prismaMock.formResponse.create.mock.calls[0]![0].data;
    expect(data.respondentId).toBe("user_1");
  });

  it("ignores a signed-in caller when the requirement is off (A2): no identity stored", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ requireRespondentSignin: false }));
    await submitFormResponse("my-form", { ...input, submissionKey: KEY }, signedIn);
    const data = prismaMock.formResponse.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("respondentId");
    expect(data).not.toHaveProperty("submissionKey");
    expect(data).not.toHaveProperty("accountKey");
  });
});

describe("one response per account", () => {
  it("sets accountKey and rejects a second response with ALREADY_RESPONDED", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ allowMultipleResponses: false }));
    await submitFormResponse("my-form", input, signedIn);
    expect(prismaMock.formResponse.create.mock.calls[0]![0].data.accountKey).toBe("user_1");

    prismaMock.formResponse.findFirst.mockResolvedValue({ id: "resp_old" });
    await expect(submitFormResponse("my-form", input, signedIn)).rejects.toMatchObject({
      code: "ALREADY_RESPONDED",
      status: 409,
      details: { responseId: "resp_old" },
    });
  });

  it("a form that allows multiple responses still requires sign-in but allows repeats", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ allowMultipleResponses: true }));
    await expect(submitFormResponse("my-form", input)).rejects.toMatchObject({ code: "SIGNIN_REQUIRED" });
    // An earlier response exists, and the repeat is still accepted.
    prismaMock.formResponse.findFirst.mockResolvedValue({ id: "resp_old" });
    await expect(submitFormResponse("my-form", input, signedIn)).resolves.toMatchObject({ id: "resp_1" });
    await expect(submitFormResponse("my-form", input, signedIn)).resolves.toMatchObject({ id: "resp_1" });
    for (const call of prismaMock.formResponse.create.mock.calls) {
      expect(call[0].data).not.toHaveProperty("accountKey");
    }
  });

  it("race: two parallel submits, the loser hits the unique index and gets ALREADY_RESPONDED", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ allowMultipleResponses: false }));
    let inserted: Record<string, unknown> | null = null;
    prismaMock.formResponse.create.mockImplementation(async (args: { data: Record<string, unknown> }) => {
      await Promise.resolve();
      if (inserted) throw p2002();
      inserted = { id: "resp_win", ...args.data };
      return { id: "resp_win", submittedAt: new Date(), answers: args.data.answers, ...args.data };
    });
    // Both pre-checks see nothing; the account lookup after the failure finds the winner.
    prismaMock.formResponse.findUnique.mockImplementation(async (args: { where: Record<string, unknown> }) => {
      const key = args.where as { formId_accountKey?: unknown };
      return key.formId_accountKey && inserted ? { id: "resp_win" } : null;
    });
    const results = await Promise.allSettled([
      submitFormResponse("my-form", input, signedIn),
      submitFormResponse("my-form", input, signedIn),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.reason).toMatchObject({ code: "ALREADY_RESPONDED", details: { responseId: "resp_win" } });
  });
});

describe("idempotent retries (submissionKey)", () => {
  beforeEach(() => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
  });

  it("stores the key and replays the stored response without creating a second row", async () => {
    await submitFormResponse("my-form", { ...input, submissionKey: KEY }, signedIn);
    expect(prismaMock.formResponse.create.mock.calls[0]![0].data.submissionKey).toBe(KEY);

    prismaMock.formResponse.findUnique.mockResolvedValue({
      id: "resp_1",
      respondentId: "user_1",
      submittedAt: new Date(),
      answers: { q_name: "Asha" },
    });
    prismaMock.formResponse.create.mockClear();
    prismaMock.formAnalytics.create.mockClear();
    webhookMock.sendWebhooksForResponse.mockClear();
    const replay = await submitFormResponse("my-form", { ...input, submissionKey: KEY }, signedIn);
    expect(replay).toMatchObject({ id: "resp_1", replayed: true });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
    // A replay runs no post-insert side effects.
    expect(prismaMock.formAnalytics.create).not.toHaveBeenCalled();
    expect(webhookMock.sendWebhooksForResponse).not.toHaveBeenCalled();
  });

  it("a key owned by another account is a validation error and never discloses that response", async () => {
    prismaMock.formResponse.findUnique.mockResolvedValue({
      id: "resp_other",
      respondentId: "someone_else",
      submittedAt: new Date(),
      answers: {},
    });
    await expect(
      submitFormResponse("my-form", { ...input, submissionKey: KEY }, signedIn),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400 });
  });
});

describe("payment order", () => {
  const paid = { payment: { enabled: true, mode: "fixed", amount: 50000 } };

  beforeEach(() => {
    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "owner@example.com";
    prismaMock.workspace.findUnique.mockResolvedValue({ owner: { email: "owner@example.com" } });
    razorpayMock.createRazorpayOrder.mockResolvedValue({ id: "order_1" });
    prismaMock.form.findFirst.mockResolvedValue(formRow(paid));
  });

  it("rejects an unauthenticated order with SIGNIN_REQUIRED before Razorpay or any Payment row", async () => {
    await expect(createPaymentOrder("my-form", input)).rejects.toMatchObject({ code: "SIGNIN_REQUIRED" });
    expect(razorpayMock.createRazorpayOrder).not.toHaveBeenCalled();
    expect(prismaMock.payment.create).not.toHaveBeenCalled();
  });

  it("ties the order to the signed-in account", async () => {
    await createPaymentOrder("my-form", input, signedIn);
    expect(prismaMock.payment.create.mock.calls[0]![0].data.userId).toBe("user_1");
  });

  it("never sets an owner when the requirement is off, even with a valid session", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ ...paid, requireRespondentSignin: false }));
    await createPaymentOrder("my-form", input, signedIn);
    expect(prismaMock.payment.create.mock.calls[0]![0].data).not.toHaveProperty("userId");
  });

  it("does not take money for an account that already responded (one-per-account form)", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ ...paid, allowMultipleResponses: false }));
    prismaMock.formResponse.findFirst.mockResolvedValue({ id: "resp_old" });
    await expect(createPaymentOrder("my-form", input, signedIn)).rejects.toMatchObject({
      code: "ALREADY_RESPONDED",
    });
    expect(razorpayMock.createRazorpayOrder).not.toHaveBeenCalled();
  });
});
