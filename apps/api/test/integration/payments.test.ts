import { describe, expect, it } from "vitest";
import { as, buildPublishedForm, getPrisma, grantPass, publicApi, signupUser, type TestUser } from "./helpers.js";

const MANUAL_UPI = {
  enabled: true,
  upiId: "shop@okbank",
  payeeName: "Qivo Club",
  amount: 5000,
  requireScreenshot: false,
};

/** Manual UPI needs the Pass, so every owner in these tests holds one. */
async function passOwner(): Promise<TestUser> {
  const owner = await signupUser();
  await grantPass(owner);
  return owner;
}

async function manualUpiForm(owner: TestUser) {
  return buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT", required: true }], {
    manualUpi: MANUAL_UPI,
  });
}

describe("manual UPI payments", () => {
  it("requires a UTR, records it as pending, and lets the owner verify it", async () => {
    const owner = await passOwner();
    const form = await manualUpiForm(owner);
    const pub = await publicApi();
    const url = `/api/forms/public/${form.slug}/responses`;
    const answers = { [form.questionIds[0]!]: "Asha" };

    const without = await pub.post(url, { answers });
    expect(without.status).toBe(400);
    expect(without.body.error.code).toBe("MANUAL_PAYMENT_REQUIRED");

    const ok = await pub.post(url, { answers, manualPayment: { utr: "UTR1234567890" } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const responseId = ok.body.data.response.id as string;

    const prisma = await getPrisma();
    const row = await prisma.formResponse.findUniqueOrThrow({ where: { id: responseId } });
    expect(JSON.stringify(row.metadata)).toContain("UTR1234567890");
    expect(JSON.stringify(row.metadata)).toContain("pending");

    const api = await as(owner);
    const verified = await api.patch(`/api/forms/${form.id}/responses/${responseId}/manual-payment`, {
      status: "verified",
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const after = await prisma.formResponse.findUniqueOrThrow({ where: { id: responseId } });
    expect(JSON.stringify(after.metadata)).toContain("verified");
  });

  it("rejects a duplicate UTR on the same form but allows it on another", async () => {
    const owner = await passOwner();
    const form = await manualUpiForm(owner);
    const other = await manualUpiForm(owner);
    const pub = await publicApi();
    const submit = (f: { slug: string; questionIds: string[] }, utr: string) =>
      pub.post(`/api/forms/public/${f.slug}/responses`, {
        answers: { [f.questionIds[0]!]: "Someone" },
        manualPayment: { utr },
      });

    expect((await submit(form, "UTRDUP998877")).status).toBe(201);
    const dup = await submit(form, "UTRDUP998877");
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("MANUAL_PAYMENT_DUPLICATE_UTR");
    const lower = await submit(form, "utrdup998877");
    expect(lower.status).toBe(409);
    expect((await submit(other, "UTRDUP998877")).status).toBe(201);

    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(1);
  });
});

describe("payments allow-list", () => {
  const PAYMENT = { enabled: true, mode: "fixed", amount: 10_000 };

  async function patchPayment(owner: TestUser, formId: string) {
    const api = await as(owner);
    return api.patch(`/api/forms/${formId}/settings`, {
      collectEmail: false,
      allowMultipleResponses: true,
      confirmationMessage: "Thanks",
      payment: PAYMENT,
    });
  }

  it("refuses to enable Razorpay payments for an owner who is not listed", async () => {
    const owner = await signupUser();
    await grantPass(owner);
    const api = await as(owner);
    const created = await api.post("/api/forms", { workspaceId: owner.workspaceId, title: "Paid event" });
    const formId = created.body.data.form.id as string;

    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "";
    const closed = await patchPayment(owner, formId);
    expect(closed.status).toBe(403);
    expect(closed.body.error.code).toBe("PAYMENTS_NOT_ALLOWED");

    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "someone.else@it.test";
    expect((await patchPayment(owner, formId)).status).toBe(403);

    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = owner.email.toUpperCase();
    const open = await patchPayment(owner, formId);
    expect(open.status, JSON.stringify(open.body)).toBe(200);
    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "";
  });

  it("refuses to enable Razorpay payments for a Free owner even when listed", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const created = await api.post("/api/forms", { workspaceId: owner.workspaceId, title: "Free paid form" });
    const formId = created.body.data.form.id as string;
    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = owner.email;
    const blocked = await patchPayment(owner, formId);
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(403);
    expect(blocked.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
    expect(blocked.body.error.details).toMatchObject({ feature: "razorpay", requiredPlan: "PASS" });
    process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = "";
  });

  it("refuses to enable manual UPI payments for a Free owner", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const created = await api.post("/api/forms", { workspaceId: owner.workspaceId, title: "Free UPI form" });
    const formId = created.body.data.form.id as string;
    const blocked = await api.patch(`/api/forms/${formId}/settings`, {
      collectEmail: false,
      allowMultipleResponses: true,
      confirmationMessage: "Thanks",
      manualUpi: { enabled: true, upiId: "shop@okbank", payeeName: "Qivo Club", amount: 5000, requireScreenshot: false },
    });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(403);
    expect(blocked.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
  });
});
