import { beforeEach, describe, expect, it, vi } from "vitest";

// Paid forms: ownership of a Razorpay order and idempotent replay (design 6.4).
const platformMock = vi.hoisted(() => ({
  state: { enabled: true, requireVerifiedEmail: false },
}));
vi.mock("./respondentSignin.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./respondentSignin.js")>()),
  getPlatformRespondentSignin: vi.fn(async () => ({ ...platformMock.state })),
}));

const prismaMock = vi.hoisted(() => ({
  formAccess: { findUnique: vi.fn() },
  form: { findFirst: vi.fn() },
  formResponse: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), count: vi.fn() },
  formAnalytics: { create: vi.fn() },
  payment: { findUnique: vi.fn() },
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
  verifyEditToken: vi.fn(),
}));

const { Prisma } = await import("../../generated/prisma/client.js");
const { submitFormResponse } = await import("./form.service.js");
const { CURRENT_CONSENT_VERSION } = await import("../auth/consent.js");

const alice = { id: "alice", emailVerified: true, consentVersion: CURRENT_CONSENT_VERSION };
const bob = { id: "bob", emailVerified: true, consentVersion: CURRENT_CONSENT_VERSION };
const paidInput = {
  answers: { q_name: "Asha" },
  payment: { razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: "sig" },
};

function formRow(settings: Record<string, unknown> = {}) {
  return {
    id: "form_1",
    slug: "my-form",
    title: "Paid event",
    ownerId: "owner_1",
    workspaceId: "ws_1",
    status: "PUBLISHED",
    workspace: { organisation: null },
    schema: {
      version: 1,
      sections: [
        { id: "s1", title: "S", questions: [{ id: "q_name", label: "Name", type: "SHORT_TEXT", required: true }] },
      ],
      settings: {
        collectEmail: false,
        allowMultipleResponses: true,
        payment: { enabled: true, mode: "fixed", amount: 50000 },
        ...settings,
      },
    },
  };
}

function payment(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_row_1",
    formId: "form_1",
    razorpayOrderId: "order_1",
    razorpayPaymentId: null,
    status: "created",
    responseId: null,
    userId: null,
    ...overrides,
  };
}

function makeTx(linkedCount: number) {
  return {
    payment: {
      updateMany: vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: linkedCount }),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    formResponse: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: "resp_new",
        submittedAt: new Date(),
        ...args.data,
      })),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  platformMock.state = { enabled: true, requireVerifiedEmail: false };
  process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "owner@example.com";
  prismaMock.workspace.findUnique.mockResolvedValue({ owner: { email: "owner@example.com" } });
  prismaMock.form.findFirst.mockResolvedValue(formRow());
  prismaMock.formAnalytics.create.mockResolvedValue({});
  prismaMock.formResponse.findFirst.mockResolvedValue(null);
  prismaMock.formResponse.count.mockResolvedValue(0);
  razorpayMock.verifyPaymentSignature.mockReturnValue(true);
});

describe("owner check", () => {
  it("rejects an order created by another account when sign-in is required", async () => {
    prismaMock.payment.findUnique.mockResolvedValue(payment({ userId: "alice" }));
    await expect(submitFormResponse("my-form", paidInput, bob)).rejects.toMatchObject({
      name: "PAYMENT_ORDER_MISMATCH",
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("an anonymous caller gets SIGNIN_REQUIRED before any payment lookup", async () => {
    await expect(submitFormResponse("my-form", paidInput)).rejects.toMatchObject({ code: "SIGNIN_REQUIRED" });
    expect(prismaMock.payment.findUnique).not.toHaveBeenCalled();
  });
});

describe("linking the payment", () => {
  it("claims an unowned order for the caller with a conditional UPDATE", async () => {
    prismaMock.payment.findUnique.mockResolvedValue(payment());
    const tx = makeTx(1);
    prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
    const result = await submitFormResponse("my-form", paidInput, alice);
    expect(result.id).toBe("resp_new");
    expect(tx.formResponse.create.mock.calls[0]![0].data.respondentId).toBe("alice");
    expect(tx.payment.updateMany).toHaveBeenLastCalledWith({
      where: {
        razorpayOrderId: "order_1",
        responseId: null,
        OR: [{ userId: null }, { userId: "alice" }],
      },
      data: { userId: "alice", responseId: "resp_new" },
    });
  });

  it("with sign-in off, leaves the order's owner alone and links anonymously", async () => {
    platformMock.state = { enabled: false, requireVerifiedEmail: false };
    prismaMock.payment.findUnique.mockResolvedValue(payment({ userId: "alice" }));
    const tx = makeTx(1);
    prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
    await submitFormResponse("my-form", paidInput);
    expect(tx.formResponse.create.mock.calls[0]![0].data).not.toHaveProperty("respondentId");
    expect(tx.payment.updateMany).toHaveBeenLastCalledWith({
      where: { razorpayOrderId: "order_1", responseId: null },
      data: { responseId: "resp_new" },
    });
  });

  it("when another submit linked first (0 rows), step 0 returns the owner's response", async () => {
    prismaMock.payment.findUnique
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(null) // claimed by payment id
      .mockResolvedValue(payment({ responseId: "resp_first", userId: "alice" }));
    prismaMock.formResponse.findUnique.mockResolvedValue({
      id: "resp_first",
      respondentId: "alice",
      submittedAt: new Date(),
      answers: { q_name: "Asha" },
    });
    const tx = makeTx(0);
    prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
    await expect(submitFormResponse("my-form", paidInput, alice)).resolves.toMatchObject({ id: "resp_first", replayed: true });
  });

  it("when linking fails and nobody owns the result, the payment is a mismatch (no double response)", async () => {
    prismaMock.payment.findUnique
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(null)
      .mockResolvedValue(payment({ responseId: "resp_first", userId: "alice" }));
    prismaMock.formResponse.findUnique.mockResolvedValue({
      id: "resp_first",
      respondentId: "alice",
      submittedAt: new Date(),
      answers: {},
    });
    const tx = makeTx(0);
    prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
    await expect(submitFormResponse("my-form", paidInput, bob)).rejects.toMatchObject({
      name: "PAYMENT_ORDER_MISMATCH",
    });
  });
});

describe("in-transaction short-circuits (claim lost, unique violation)", () => {
  const ownedRow = {
    id: "resp_first",
    respondentId: "alice",
    submittedAt: new Date(),
    answers: { q_name: "Asha" },
  };
  function setupLinkedElsewhere() {
    prismaMock.payment.findUnique
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(null)
      .mockResolvedValue(payment({ responseId: "resp_first", userId: "alice", razorpayPaymentId: "pay_1" }));
    prismaMock.formResponse.findUnique.mockResolvedValue(ownedRow);
  }
  it("claim lost: the owner gets an early replay with no analytics side effects", async () => {
    setupLinkedElsewhere();
    const tx = makeTx(1);
    tx.payment.updateMany = vi.fn().mockResolvedValueOnce({ count: 0 });
    prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
    await expect(submitFormResponse("my-form", paidInput, alice)).resolves.toMatchObject({ id: "resp_first", replayed: true });
    expect(tx.formResponse.create).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 20));
    expect(prismaMock.formAnalytics.create).not.toHaveBeenCalled();
  });
  it("claim lost: another account never receives the response", async () => {
    setupLinkedElsewhere();
    const tx = makeTx(1);
    tx.payment.updateMany = vi.fn().mockResolvedValueOnce({ count: 0 });
    prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
    await expect(submitFormResponse("my-form", paidInput, bob)).rejects.toMatchObject({
      name: "PAYMENT_ORDER_MISMATCH",
    });
  });
  it("payment-id unique violation in the transaction: owner replay without side effects, other account rejected", async () => {
    const violation = new Prisma.PrismaClientKnownRequestError("dup", {
      code: "P2002",
      clientVersion: "test",
      meta: { target: ["razorpayPaymentId"] },
    });
    for (const [caller, expected] of [
      [alice, "resp_first"],
      [bob, null],
    ] as const) {
      vi.clearAllMocks();
      setupLinkedElsewhere();
      const tx = makeTx(1);
      tx.formResponse.create = vi.fn().mockRejectedValue(violation);
      prismaMock.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
      const outcome = submitFormResponse("my-form", paidInput, caller);
      if (expected) await expect(outcome).resolves.toMatchObject({ id: expected, replayed: true });
      else await expect(outcome).rejects.toMatchObject({ name: "PAYMENT_ORDER_MISMATCH" });
      await new Promise((r) => setTimeout(r, 20));
      expect(prismaMock.formAnalytics.create).not.toHaveBeenCalled();
    }
  });
});
describe("replay of an already linked payment (step 0)", () => {
  function linked(responseOwner: string | null, paymentOwner: string | null) {
    prismaMock.payment.findUnique.mockResolvedValue(
      payment({
        razorpayPaymentId: "pay_1",
        responseId: "resp_1",
        userId: paymentOwner,
        status: "verified",
      }),
    );
    prismaMock.formResponse.findUnique.mockResolvedValue({
      id: "resp_1",
      respondentId: responseOwner,
      submittedAt: new Date(),
      answers: { q_name: "Asha" },
    });
  }

  it("returns the response to its owner without a transaction", async () => {
    linked("alice", "alice");
    await expect(submitFormResponse("my-form", paidInput, alice)).resolves.toMatchObject({ id: "resp_1", replayed: true });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("never returns account A's response to account B", async () => {
    linked("alice", null);
    await expect(submitFormResponse("my-form", paidInput, bob)).rejects.toMatchObject({
      name: "PAYMENT_ORDER_MISMATCH",
    });
  });

  it("keeps the anonymous legacy replay: both owner fields null, sign-in off", async () => {
    platformMock.state = { enabled: false, requireVerifiedEmail: false };
    linked(null, null);
    await expect(submitFormResponse("my-form", paidInput)).resolves.toMatchObject({ id: "resp_1", replayed: true });
  });

  it("never returns an owned response to an anonymous caller (sign-in off)", async () => {
    platformMock.state = { enabled: false, requireVerifiedEmail: false };
    linked("alice", "alice");
    await expect(submitFormResponse("my-form", paidInput)).rejects.toMatchObject({
      name: "PAYMENT_ORDER_MISMATCH",
    });
  });
});
