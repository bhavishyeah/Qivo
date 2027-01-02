import { beforeEach, describe, expect, it, vi } from "vitest";

// "Who can respond" gate: services with prisma mocked (same style as form.signin.test.ts).
const platformMock = vi.hoisted(() => ({
  state: { enabled: true, requireVerifiedEmail: false },
}));
vi.mock("./respondentSignin.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./respondentSignin.js")>()),
  getPlatformRespondentSignin: vi.fn(async () => ({ ...platformMock.state })),
}));
const prismaMock = vi.hoisted(() => ({
  formAccess: { findUnique: vi.fn() },
  formAccessEntry: { findUnique: vi.fn() },
  form: { findFirst: vi.fn(), update: vi.fn() },
  formResponse: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  formDraft: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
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
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../../services/razorpay.js", () => razorpayMock);
vi.mock("../../services/email.js", () => ({
  sendNewResponseNotificationEmail: vi.fn(),
  sendResponseConfirmationEmail: vi.fn(),
  sendResponseDigestEmail: vi.fn(),
}));
vi.mock("../../services/webhookDelivery.js", () => ({
  sendWebhooksForResponse: vi.fn(),
  buildResponseCreatedPayload: vi.fn(() => ({})),
  sendFormEventWebhooks: vi.fn(),
}));
vi.mock("../notifications/notification.service.js", () => ({ notifyFormEvent: vi.fn() }));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn() }));
vi.mock("../../services/responseEditToken.js", () => ({
  signEditToken: vi.fn(() => "edit_token"),
  verifyEditToken: vi.fn(() => ({ responseId: "resp_1" })),
}));

const {
  submitFormResponse,
  createPaymentOrder,
  getPublicForm,
  saveDraft,
  loadDraft,
  editFormResponse,
  checkFormAccess,
  getRespondentSigninState,
} = await import("./form.service.js");
const { hashCode } = await import("./formAccess.js");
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
        { id: "s1", title: "S", questions: [{ id: "q_name", label: "Name", type: "SHORT_TEXT", required: true }] },
      ],
      settings: { collectEmail: false, allowMultipleResponses: true, ...settings },
    },
  };
}
const consent = CURRENT_CONSENT_VERSION;
const google = (email: string, extra: Record<string, unknown> = {}) => ({
  id: "user_1",
  email,
  googleLinked: true,
  emailVerified: true,
  consentVersion: consent,
  ...extra,
});
const passwordOnly = {
  id: "user_2",
  email: "a@college.edu.in",
  googleLinked: false,
  emailVerified: true,
  consentVersion: consent,
};
const input = { answers: { q_name: "Asha" } };

function setAccess(row: Record<string, unknown> | null) {
  prismaMock.formAccess.findUnique.mockResolvedValue(row);
}
function setEntries(kind: "email" | "roll", keys: string[]) {
  prismaMock.formAccessEntry.findUnique.mockImplementation(
    async (args: { where: { formId_kind_key: { kind: string; key: string } } }) =>
      args.where.formId_kind_key.kind === kind && keys.includes(args.where.formId_kind_key.key) ? { id: "e1" } : null,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  platformMock.state = { enabled: true, requireVerifiedEmail: false };
  prismaMock.form.findFirst.mockResolvedValue(formRow());
  setAccess(null);
  prismaMock.formAccessEntry.findUnique.mockResolvedValue(null);
  prismaMock.formResponse.findFirst.mockResolvedValue(null);
  prismaMock.formResponse.findUnique.mockResolvedValue(null);
  prismaMock.formResponse.count.mockResolvedValue(0);
  prismaMock.formResponse.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "resp_1",
    submittedAt: new Date("2026-12-17T10:00:00Z"),
    ...args.data,
  }));
  prismaMock.formAnalytics.create.mockResolvedValue({});
  prismaMock.formDraft.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    ...args.data,
  }));
});

describe("anyone (default)", () => {
  it("a form with no FormAccess row behaves exactly as before", async () => {
    await expect(submitFormResponse("my-form", input, google("a@gmail.com"))).resolves.toMatchObject({ id: "resp_1" });
    const data = prismaMock.formResponse.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("accountKey");
    expect(data.metadata).not.toHaveProperty("access");
  });
  it("public payload says anyone and carries no list, code or hash", async () => {
    const result = await getPublicForm("my-form");
    expect(result.access).toEqual({ mode: "anyone", domains: [], googleOnly: false, needsCode: false, needsRoll: false });
  });
});

describe("domain mode", () => {
  beforeEach(() => setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: null, codeSalt: null }));
  it("accepts the exact domain and a subdomain", async () => {
    await expect(submitFormResponse("my-form", input, google("a@college.edu.in"))).resolves.toMatchObject({ id: "resp_1" });
    expect(prismaMock.formResponse.create.mock.calls[0]![0].data.metadata.access).toEqual({
      mode: "domain",
      email: "a@college.edu.in",
    });
    prismaMock.formResponse.findFirst.mockResolvedValue(null);
    await expect(submitFormResponse("my-form", input, google("b@student.college.edu.in"))).resolves.toMatchObject({
      id: "resp_1",
    });
  });
  it("rejects a look-alike domain and stores nothing", async () => {
    await expect(submitFormResponse("my-form", input, google("x@evilcollege.edu.in"))).rejects.toMatchObject({
      code: "ACCESS_DENIED",
      status: 403,
      details: { reason: "domain" },
    });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
  it("rejects a password-only account with ACCESS_GOOGLE_REQUIRED", async () => {
    await expect(submitFormResponse("my-form", input, passwordOnly)).rejects.toMatchObject({
      code: "ACCESS_GOOGLE_REQUIRED",
      status: 403,
    });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
  it("rejects a Google account whose email is not verified", async () => {
    await expect(
      submitFormResponse("my-form", input, google("a@college.edu.in", { emailVerified: false })),
    ).rejects.toMatchObject({ code: "ACCESS_GOOGLE_REQUIRED" });
  });
  it("no account is 401 SIGNIN_REQUIRED", async () => {
    await expect(submitFormResponse("my-form", input)).rejects.toMatchObject({ code: "SIGNIN_REQUIRED", status: 401 });
  });
  it("still requires sign-in when the per-form and platform switches are off", async () => {
    platformMock.state = { enabled: false, requireVerifiedEmail: false };
    prismaMock.form.findFirst.mockResolvedValue(formRow({ requireRespondentSignin: false }));
    await expect(submitFormResponse("my-form", input)).rejects.toMatchObject({ code: "SIGNIN_REQUIRED" });
    const payload = await getPublicForm("my-form");
    expect(payload.respondentSignin.required).toBe(true);
    expect(payload.access).toMatchObject({ mode: "domain", domains: ["college.edu.in"], googleOnly: true });
    await expect(getRespondentSigninState("my-form")).resolves.toEqual({ required: true });
  });
  it("the public payload never carries a code hash", async () => {
    setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: "HASH", codeSalt: "SALT" });
    const json = JSON.stringify(await getPublicForm("my-form"));
    expect(json).not.toContain("HASH");
    expect(json).not.toContain("SALT");
  });
});

describe("email_list mode", () => {
  beforeEach(() => {
    setAccess({ mode: "email_list", domains: null, codeHash: null, codeSalt: null });
    setEntries("email", ["a@gmail.com"]);
  });
  it("accepts a listed Google account (case-insensitive) and stores one response per account", async () => {
    await expect(submitFormResponse("my-form", input, google("A@Gmail.com"))).resolves.toMatchObject({ id: "resp_1" });
    const data = prismaMock.formResponse.create.mock.calls[0]![0].data;
    expect(data.accountKey).toBe("user_1");
    expect(data.respondentId).toBe("user_1");
  });
  it("rejects an unlisted account", async () => {
    await expect(submitFormResponse("my-form", input, google("z@gmail.com"))).rejects.toMatchObject({
      code: "ACCESS_DENIED",
      details: { reason: "not_listed" },
    });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
  it("a second response by the same account is 409 ALREADY_RESPONDED even with multiple responses allowed", async () => {
    prismaMock.formResponse.findFirst.mockResolvedValue({ id: "resp_old" });
    await expect(submitFormResponse("my-form", input, google("a@gmail.com"))).rejects.toMatchObject({
      code: "ALREADY_RESPONDED",
      status: 409,
    });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
});

describe("roll_list mode", () => {
  beforeEach(() => {
    setAccess({ mode: "roll_list", domains: null, codeHash: null, codeSalt: null });
    setEntries("roll", ["2021-CS-014"]);
    prismaMock.form.findFirst.mockResolvedValue(formRow({ requireRespondentSignin: false }));
  });
  it.each(["2021-cs-014", "  2021-CS-014 ", "2021 - cs - 014", "2021\u2013cs-014"])(
    "accepts %j without sign-in",
    async (roll) => {
      await expect(
        submitFormResponse("my-form", { ...input, access: { rollNumber: roll } }),
      ).resolves.toMatchObject({ id: "resp_1" });
      const data = prismaMock.formResponse.create.mock.calls[0]![0].data;
      expect(data.accountKey).toBe("roll:2021-CS-014");
      expect(data.metadata.access).toEqual({ mode: "roll_list", rollKey: "2021-CS-014" });
    },
  );
  it("keeps punctuation: 2021CS014 is a different roll number", async () => {
    await expect(
      submitFormResponse("my-form", { ...input, access: { rollNumber: "2021CS014" } }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  });
  it("rejects a missing or unknown roll number", async () => {
    await expect(submitFormResponse("my-form", input)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      submitFormResponse("my-form", { ...input, access: { rollNumber: "9999" } }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
  it("a reused roll number is 409 with no responseId", async () => {
    prismaMock.formResponse.findUnique.mockResolvedValue({ id: "someone_elses_response" });
    const error = await submitFormResponse("my-form", { ...input, access: { rollNumber: "2021-cs-014" } }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "ALREADY_RESPONDED", status: 409 });
    expect(JSON.stringify(error)).not.toContain("someone_elses_response");
    expect((error as { details?: unknown }).details).toBeUndefined();
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
  it("a unique-index race on the roll key is also 409 without responseId", async () => {
    prismaMock.formResponse.create.mockRejectedValue(
      Object.assign(new Error("Unique"), { code: "P2002", name: "PrismaClientKnownRequestError" }),
    );
    prismaMock.formResponse.findUnique.mockImplementation(async (args: { where: Record<string, unknown> }) =>
      "formId_accountKey" in args.where ? { id: "winner" } : null,
    );
    // The pre-check sees nothing (first lookup), then the create loses the race.
    prismaMock.formResponse.findUnique.mockResolvedValueOnce(null);
    const error = await submitFormResponse("my-form", { ...input, access: { rollNumber: "2021-CS-014" } }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "ALREADY_RESPONDED" });
    expect((error as { details?: unknown }).details).toBeUndefined();
  });
  it("public payload asks for a roll number but never lists any", async () => {
    const payload = await getPublicForm("my-form");
    expect(payload.access).toEqual({ mode: "roll_list", domains: [], googleOnly: false, needsCode: false, needsRoll: true });
  });
  it("a signed-in caller of a single-response form is still limited to one response per account", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ allowMultipleResponses: false }));
    prismaMock.formResponse.findFirst.mockResolvedValue({ id: "resp_mine" });
    await expect(
      submitFormResponse("my-form", { ...input, access: { rollNumber: "2021-CS-014" } }, google("a@gmail.com")),
    ).rejects.toMatchObject({ code: "ALREADY_RESPONDED", details: { responseId: "resp_mine" } });
  });
});

describe("code mode", () => {
  beforeEach(async () => {
    const { hash, salt } = await hashCode("Spring 24");
    setAccess({ mode: "code", domains: null, codeHash: hash, codeSalt: salt });
    prismaMock.form.findFirst.mockResolvedValue(formRow({ requireRespondentSignin: false }));
  });
  it.each(["Spring 24", "spring24", "  SPRING   24  "])("accepts %j", async (code) => {
    await expect(submitFormResponse("my-form", { ...input, access: { code } })).resolves.toMatchObject({ id: "resp_1" });
  });
  it("rejects a wrong or missing code", async () => {
    await expect(submitFormResponse("my-form", { ...input, access: { code: "nope" } })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
      details: { reason: "code" },
    });
    await expect(submitFormResponse("my-form", input)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(submitFormResponse("my-form", { ...input, access: { code: "   " } })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
  it("a code row without a hash rejects everyone (fail closed)", async () => {
    setAccess({ mode: "code", domains: null, codeHash: null, codeSalt: null });
    await expect(submitFormResponse("my-form", { ...input, access: { code: "anything" } })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
  });
  it("an unknown stored mode fails closed", async () => {
    setAccess({ mode: "surprise", domains: null, codeHash: null, codeSalt: null });
    await expect(submitFormResponse("my-form", { ...input, access: { code: "x" } })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
  });
  it("the code is never stored on the response", async () => {
    await submitFormResponse("my-form", { ...input, access: { code: "spring24" } });
    expect(JSON.stringify(prismaMock.formResponse.create.mock.calls[0]![0])).not.toMatch(/spring/i);
  });
  it("client metadata cannot forge the server-built access record", async () => {
    await submitFormResponse("my-form", {
      ...input,
      access: { code: "spring24" },
      metadata: { access: { mode: "anyone", email: "x" }, note: "n" },
    });
    const meta = prismaMock.formResponse.create.mock.calls[0]![0].data.metadata;
    expect(meta.access).toEqual({ mode: "code" });
    expect(meta.note).toBe("n");
  });
});

describe("access-check endpoint service", () => {
  it("passes and fails like the submit gate", async () => {
    setAccess({ mode: "roll_list", domains: null, codeHash: null, codeSalt: null });
    setEntries("roll", ["R1"]);
    prismaMock.form.findFirst.mockResolvedValue(formRow({ requireRespondentSignin: false }));
    await expect(checkFormAccess("my-form", { rollNumber: " r1 " })).resolves.toEqual({ ok: true });
    await expect(checkFormAccess("my-form", { rollNumber: "R2" })).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    prismaMock.formResponse.findUnique.mockResolvedValue({ id: "x" });
    await expect(checkFormAccess("my-form", { rollNumber: "R1" })).rejects.toMatchObject({ code: "ALREADY_RESPONDED" });
  });
});

describe("paid forms", () => {
  const paid = { payment: { enabled: true, mode: "fixed", amount: 50_000 } };
  beforeEach(() => {
    prismaMock.form.findFirst.mockResolvedValue(formRow(paid));
    prismaMock.workspace.findUnique.mockResolvedValue({ owner: { email: "owner@example.com" } });
    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "owner@example.com";
    razorpayMock.createRazorpayOrder.mockResolvedValue({ id: "order_1" });
  });
  const rejections: Array<[string, Record<string, unknown>, unknown, unknown]> = [
    ["domain, wrong domain", { mode: "domain", domains: ["college.edu.in"] }, google("x@gmail.com"), undefined],
    ["domain, password account", { mode: "domain", domains: ["college.edu.in"] }, passwordOnly, undefined],
    ["domain, no account", { mode: "domain", domains: ["college.edu.in"] }, undefined, undefined],
    ["email list, unlisted", { mode: "email_list" }, google("x@gmail.com"), undefined],
    ["roll list, unknown roll", { mode: "roll_list" }, google("x@gmail.com"), { rollNumber: "nope" }],
    ["code, wrong code", { mode: "code", codeHash: "h", codeSalt: "s" }, google("x@gmail.com"), { code: "nope" }],
  ];
  it.each(rejections)("order: %s never creates a Razorpay order or Payment row", async (_name, access, caller, supplied) => {
    setAccess({ domains: null, codeHash: null, codeSalt: null, ...access });
    await expect(
      createPaymentOrder("my-form", { ...input, ...(supplied ? { access: supplied } : {}) } as never, caller as never),
    ).rejects.toBeTruthy();
    expect(razorpayMock.createRazorpayOrder).not.toHaveBeenCalled();
    expect(prismaMock.payment.create).not.toHaveBeenCalled();
  });
  it("order: a used roll number is rejected before any order", async () => {
    setAccess({ mode: "roll_list", domains: null, codeHash: null, codeSalt: null });
    setEntries("roll", ["R1"]);
    prismaMock.form.findFirst.mockResolvedValue(formRow({ ...paid, requireRespondentSignin: false }));
    prismaMock.formResponse.findUnique.mockResolvedValue({ id: "x" });
    await expect(createPaymentOrder("my-form", { ...input, access: { rollNumber: "r1" } })).rejects.toMatchObject({
      code: "ALREADY_RESPONDED",
    });
    expect(razorpayMock.createRazorpayOrder).not.toHaveBeenCalled();
    expect(prismaMock.payment.create).not.toHaveBeenCalled();
  });
  it("order: an allowed caller still gets an order", async () => {
    setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: null, codeSalt: null });
    await expect(createPaymentOrder("my-form", input, google("a@college.edu.in"))).resolves.toMatchObject({
      orderId: "order_1",
    });
    expect(prismaMock.payment.create).toHaveBeenCalledTimes(1);
  });
  it("order: the gate runs before the payment.enabled check", async () => {
    setAccess({ mode: "code", domains: null, codeHash: "h", codeSalt: "s" });
    prismaMock.form.findFirst.mockResolvedValue(formRow({}));
    await expect(createPaymentOrder("my-form", input, google("a@x.com"))).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
  });
  it("verified submit re-runs the gate before touching the payment", async () => {
    setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: null, codeSalt: null });
    const payment = { razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: "sig" };
    await expect(submitFormResponse("my-form", { ...input, payment }, google("x@gmail.com"))).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect(prismaMock.payment.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.formResponse.create).not.toHaveBeenCalled();
  });
});

describe("capacity", () => {
  it("a rejected caller never reaches the seat-taking transaction", async () => {
    setAccess({ mode: "email_list", domains: null, codeHash: null, codeSalt: null });
    prismaMock.form.findFirst.mockResolvedValue(formRow({ capacity: { enabled: true, limit: 1 } }));
    await expect(submitFormResponse("my-form", input, google("x@gmail.com"))).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
  it("an approved caller goes through the atomic insert for the last seat", async () => {
    setAccess({ mode: "email_list", domains: null, codeHash: null, codeSalt: null });
    setEntries("email", ["a@gmail.com"]);
    prismaMock.form.findFirst.mockResolvedValue(formRow({ capacity: { enabled: true, limit: 1 } }));
    prismaMock.$transaction.mockResolvedValue({ id: "resp_1", submittedAt: new Date() });
    await expect(submitFormResponse("my-form", input, google("a@gmail.com"))).resolves.toMatchObject({ id: "resp_1" });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe("drafts", () => {
  const draftInput = { answers: { q_name: "A" } };
  beforeEach(() => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ allowPartialSave: true, requireRespondentSignin: false }));
  });
  it("saveDraft is gated: outsiders cannot use the storage", async () => {
    setAccess({ mode: "code", domains: null, codeHash: "h", codeSalt: "s" });
    await expect(saveDraft("my-form", { ...draftInput, access: { code: "bad" } })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect(prismaMock.formDraft.create).not.toHaveBeenCalled();
    setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: null, codeSalt: null });
    await expect(saveDraft("my-form", draftInput)).rejects.toMatchObject({ code: "SIGNIN_REQUIRED" });
    await expect(saveDraft("my-form", draftInput, google("x@gmail.com"))).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect(prismaMock.formDraft.create).not.toHaveBeenCalled();
  });
  it("an allowed caller saves a draft that stores no access values", async () => {
    setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: null, codeSalt: null });
    await expect(
      saveDraft("my-form", { ...draftInput, access: { code: "secret-ish" } }, google("a@college.edu.in")),
    ).resolves.toHaveProperty("token");
    expect(JSON.stringify(prismaMock.formDraft.create.mock.calls[0]![0])).not.toContain("secret-ish");
  });
  it("loadDraft stays token-only and never consults the gate", async () => {
    setAccess({ mode: "code", domains: null, codeHash: "h", codeSalt: "s" });
    prismaMock.formDraft.findUnique.mockResolvedValue({
      token: "t",
      formId: "form_1",
      answers: { q_name: "A" },
      email: null,
      currentSection: 0,
      expiresAt: new Date(Date.now() + 100000),
    });
    await expect(loadDraft("my-form", "t")).resolves.toMatchObject({ answers: { q_name: "A" } });
    expect(prismaMock.formAccess.findUnique).not.toHaveBeenCalled();
  });
});

describe("editing a stored response", () => {
  it("is not re-gated after the mode changed, and cannot alter the roll key", async () => {
    setAccess({ mode: "domain", domains: ["college.edu.in"], codeHash: null, codeSalt: null });
    prismaMock.form.findFirst.mockResolvedValue(formRow({ responseEditing: "until_close" }));
    prismaMock.formResponse.findFirst.mockResolvedValue({
      id: "resp_1",
      formId: "form_1",
      respondentId: "user_1",
      accountKey: "roll:R1",
      answers: { q_name: "A" },
      metadata: { access: { mode: "roll_list", rollKey: "R1" } },
      respondentEmail: null,
      submittedAt: new Date(),
      editedAt: null,
    });
    prismaMock.formResponse.update.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
      id: "resp_1",
      ...args.data,
    }));
    await editFormResponse(
      "my-form",
      "resp_1",
      { answers: { q_name: "B" }, access: { rollNumber: "OTHER" } } as never,
      "tok",
    );
    expect(prismaMock.formResponse.update).toHaveBeenCalledTimes(1);
    expect(prismaMock.formAccess.findUnique).not.toHaveBeenCalled();
    for (const call of prismaMock.formResponse.update.mock.calls) {
      const data = (call[0] as { data: Record<string, unknown> }).data;
      expect(data).not.toHaveProperty("accountKey");
      expect(JSON.stringify(data)).not.toContain("OTHER");
    }
  });
});
