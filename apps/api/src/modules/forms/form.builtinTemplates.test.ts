import { beforeEach, describe, expect, it, vi } from "vitest";
// Built-in template copy: plan entitlements, fresh ids, poster, roles. The DB
// is mocked; paymentsAccess.ts is real (reads the env allow-list at call time).
const prismaMock = vi.hoisted(() => ({
  form: { create: vi.fn() },
  formTemplate: { findFirst: vi.fn(), findMany: vi.fn() },
  workspace: { findUnique: vi.fn() },
  workspaceMember: { findUnique: vi.fn() },
}));
const allowanceMock = vi.hoisted(() => ({
  value: { manualUpi: true, razorpay: true },
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../notifications/notification.service.js", () => ({ notifyFormEvent: vi.fn() }));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn(() => Promise.resolve()) }));
vi.mock("../../services/webhookDelivery.js", () => ({
  sendWebhooksForResponse: vi.fn(),
  buildResponseCreatedPayload: vi.fn(),
  sendFormEventWebhooks: vi.fn(),
}));
vi.mock("../../services/email.js", () => ({
  sendNewResponseNotificationEmail: vi.fn(),
  sendResponseConfirmationEmail: vi.fn(),
  sendResponseDigestEmail: vi.fn(),
}));
vi.mock("../../services/responseEditToken.js", () => ({
  signEditToken: vi.fn(),
  verifyEditToken: vi.fn(),
}));
vi.mock("../formShares/formShare.access.js", () => ({
  hasEditorShare: vi.fn(async () => false),
  hasResponseViewShare: vi.fn(async () => false),
}));
vi.mock("../entitlements/entitlements.assert.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../entitlements/entitlements.assert.js")>()),
  assertCanPublish: vi.fn(),
  assertCanUseFeature: vi.fn(),
  assertWorkspaceWritable: vi.fn(),
}));
vi.mock("../entitlements/entitlements.service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../entitlements/entitlements.service.js")>()),
  lockActiveForms: vi.fn(),
  getGatedAllowance: vi.fn(async () => ({ ...allowanceMock.value })),
}));
const {
  createFormFromBuiltInTemplate,
  getTemplatePreviewForWorkspace,
  listTemplatesForWorkspace,
} = await import("./form.service.js");
const { TEMPLATES } = await import("./templates.js");
const OWNER = "owner@example.com";
type Schema = {
  sections: Array<{ id: string; questions: Array<{ id: string; label: string }> }>;
  settings: {
    payment?: { enabled: boolean; amount?: number; description?: string };
    poster?: { tagline?: string };
  };
};
function base(templateId: string) {
  return { templateId, workspaceId: "ws_1", ownerId: "u1", title: "My event" };
}
beforeEach(() => {
  vi.clearAllMocks();
  process.env.PAYMENTS_ALLOWED_OWNER_EMAILS = OWNER;
  allowanceMock.value = { manualUpi: true, razorpay: true };
  prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER" });
  prismaMock.workspace.findUnique.mockResolvedValue({ owner: { email: OWNER } });
  prismaMock.form.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: "form_new",
    ...data,
  }));
});
function createdSchema(): Schema {
  const call = prismaMock.form.create.mock.calls[0]?.[0] as { data: { schema: Schema } };
  return call.data.schema;
}
describe("createFormFromBuiltInTemplate", () => {
  it.each(TEMPLATES.map((t) => t.id))("%s creates a DRAFT with fresh ids, poster and questions", async (id) => {
    const tpl = TEMPLATES.find((t) => t.id === id)!;
    const { form } = await createFormFromBuiltInTemplate(base(id));
    expect(form.status).toBe("DRAFT");
    expect(prismaMock.form.create).toHaveBeenCalledTimes(1);
    const schema = createdSchema();
    const oldIds = new Set(tpl.schema.sections.flatMap((s) => [s.id, ...s.questions.map((q) => q.id)]));
    const newIds = schema.sections.flatMap((s) => [s.id, ...s.questions.map((q) => q.id)]);
    expect(new Set(newIds).size).toBe(newIds.length);
    for (const nid of newIds) expect(oldIds.has(nid)).toBe(false);
    expect(schema.sections.flatMap((s) => s.questions.map((q) => q.label))).toEqual(
      tpl.schema.sections.flatMap((s) => s.questions.map((q) => q.label)),
    );
    expect(schema.settings.poster?.tagline).toBe(tpl.schema.settings.poster?.tagline);
  });
  it("does not mutate the shared template", async () => {
    const before = JSON.stringify(TEMPLATES);
    await createFormFromBuiltInTemplate(base("hackathon-registration"));
    expect(JSON.stringify(TEMPLATES)).toBe(before);
  });
  it("keeps the payment on when the plan and allow-list permit it", async () => {
    const result = await createFormFromBuiltInTemplate(base("hackathon-registration"));
    expect(createdSchema().settings.payment?.enabled).toBe(true);
    expect(result.notice).toBeUndefined();
  });
  it("switches payment off on a plan without Razorpay, keeps the fee text, returns a notice", async () => {
    allowanceMock.value = { manualUpi: false, razorpay: false };
    const result = await createFormFromBuiltInTemplate(base("workshop-registration"));
    const payment = createdSchema().settings.payment;
    expect(payment?.enabled).toBe(false);
    expect(payment?.amount).toBe(10000);
    expect(payment?.description).toBe("Workshop fee");
    expect(result.notice).toContain("registration fee");
  });
  it("switches payment off when the workspace owner is not on the payments allow-list", async () => {
    prismaMock.workspace.findUnique.mockResolvedValue({ owner: { email: "someone@else.com" } });
    const result = await createFormFromBuiltInTemplate(base("hackathon-registration"));
    expect(createdSchema().settings.payment?.enabled).toBe(false);
    expect(result.notice).toBeTruthy();
  });
  it("returns no notice for a template without a fee", async () => {
    allowanceMock.value = { manualUpi: false, razorpay: false };
    const result = await createFormFromBuiltInTemplate(base("fest-rsvp"));
    expect(result.notice).toBeUndefined();
  });
  it("blocks a VIEWER", async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: "VIEWER" });
    await expect(createFormFromBuiltInTemplate(base("fest-rsvp"))).rejects.toMatchObject({
      name: "FORBIDDEN",
    });
    expect(prismaMock.form.create).not.toHaveBeenCalled();
  });
  it("returns WORKSPACE_NOT_FOUND for a non-member", async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue(null);
    await expect(createFormFromBuiltInTemplate(base("fest-rsvp"))).rejects.toMatchObject({
      name: "WORKSPACE_NOT_FOUND",
    });
  });
  it("returns TEMPLATE_NOT_FOUND for an unknown id", async () => {
    await expect(createFormFromBuiltInTemplate(base("nope"))).rejects.toMatchObject({
      name: "TEMPLATE_NOT_FOUND",
    });
    expect(prismaMock.form.create).not.toHaveBeenCalled();
  });
});
describe("listTemplatesForWorkspace", () => {
  it("lists built-ins with counts, payment flag and poster tagline, then custom templates", async () => {
    prismaMock.formTemplate.findMany.mockResolvedValue([
      {
        id: "t1",
        name: "Mine",
        description: null,
        category: "General",
        schema: { version: 1, sections: [{ id: "s", title: "S", questions: [{ id: "q", label: "Q", type: "SHORT_TEXT", required: false }] }], settings: {} },
      },
    ]);
    const list = await listTemplatesForWorkspace("ws_1", "u1");
    expect(list).toHaveLength(TEMPLATES.length + 1);
    const hack = list.find((t) => t.id === "hackathon-registration");
    expect(hack).toMatchObject({ custom: false, hasPayment: true, posterTagline: "Build something great" });
    expect(hack?.questionCount).toBe(9);
    expect(list[list.length - 1]).toMatchObject({ id: "custom:t1", custom: true, questionCount: 1 });
  });
});
describe("getTemplatePreviewForWorkspace", () => {
  it("previews a built-in for a member without internal ids", async () => {
    const p = await getTemplatePreviewForWorkspace("ws_1", "fest-rsvp", "u1");
    expect(p.name).toBe("Fest RSVP");
    expect(JSON.stringify(p)).not.toContain("fest_q1");
  });
  it("previews a workspace template scoped to the workspace", async () => {
    prismaMock.formTemplate.findFirst.mockResolvedValue({
      id: "t1",
      name: "Mine",
      description: "d",
      category: "General",
      schema: { version: 1, sections: [{ id: "s", title: "S", questions: [{ id: "q", label: "Q", type: "SHORT_TEXT", required: true }] }], settings: {} },
    });
    const p = await getTemplatePreviewForWorkspace("ws_1", "custom:t1", "u1");
    expect(p).toMatchObject({ id: "custom:t1", custom: true, questionCount: 1 });
    expect(prismaMock.formTemplate.findFirst).toHaveBeenCalledWith({ where: { id: "t1", workspaceId: "ws_1" } });
  });
  it("404s for a non-member, an unknown built-in and a missing workspace template", async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValueOnce(null);
    await expect(getTemplatePreviewForWorkspace("ws_1", "fest-rsvp", "u1")).rejects.toMatchObject({
      name: "WORKSPACE_NOT_FOUND",
    });
    await expect(getTemplatePreviewForWorkspace("ws_1", "nope", "u1")).rejects.toMatchObject({
      name: "TEMPLATE_NOT_FOUND",
    });
    prismaMock.formTemplate.findFirst.mockResolvedValue(null);
    await expect(getTemplatePreviewForWorkspace("ws_1", "custom:x", "u1")).rejects.toMatchObject({
      name: "TEMPLATE_NOT_FOUND",
    });
  });
});
