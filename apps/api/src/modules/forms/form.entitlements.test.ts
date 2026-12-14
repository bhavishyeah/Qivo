import { beforeEach, describe, expect, it, vi } from "vitest";

// Real entitlement rules over a mocked DB: proves each enforcement point in
// form.service.ts returns the right typed error and leaves grandfathered paths open.
const prismaMock = vi.hoisted(() => {
  const m = {
    form: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    formVersion: { create: vi.fn(), findFirst: vi.fn() },
    formTemplate: { findFirst: vi.fn() },
    workspace: { findUnique: vi.fn(), count: vi.fn() },
    workspaceMember: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return m;
});
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../notifications/notification.service.js", () => ({
  notifyFormEvent: vi.fn(() => Promise.resolve()),
  createNotification: vi.fn(() => Promise.resolve({})),
}));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn(() => Promise.resolve()) }));
vi.mock("../../services/webhookDelivery.js", () => ({
  sendWebhooksForResponse: vi.fn(),
  buildResponseCreatedPayload: vi.fn(),
  sendFormEventWebhooks: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../services/email.js", () => ({
  sendNewResponseNotificationEmail: vi.fn(),
  sendResponseConfirmationEmail: vi.fn(),
  sendResponseDigestEmail: vi.fn(),
}));
vi.mock("../../services/cloudinary.js", () => ({ signUpload: vi.fn() }));
vi.mock("../../services/responseEditToken.js", () => ({ signEditToken: vi.fn(), verifyEditToken: vi.fn() }));
vi.mock("../../services/razorpay.js", () => ({
  createRazorpayOrder: vi.fn(),
  getPublicKeyId: vi.fn(),
  isRazorpayConfigured: vi.fn(() => false),
  isValidAmountPaise: vi.fn(() => true),
  MIN_PAISE: 100,
  MAX_PAISE: 15_000_000,
  paiseToRupees: (p: number) => p / 100,
  verifyPaymentSignature: vi.fn(),
  verifyWebhookSignature: vi.fn(),
}));
vi.mock("../formShares/formShare.access.js", () => ({
  hasEditorShare: vi.fn(async () => false),
  hasResponseViewShare: vi.fn(),
}));

const service = await import("./form.service.js");
const { clock } = await import("../entitlements/entitlements.service.js");

const NOW = new Date("2026-06-10T00:00:00.000Z");
const DAY = 86_400_000;
const FUTURE = "2030-01-01T00:00:00.000Z";

type Over = Record<string, unknown>;
function schema(settings: Over = {}) {
  return {
    version: 1,
    sections: [
      { id: "s1", title: "S", questions: [{ id: "q1", label: "Q", type: "SHORT_TEXT", required: false }] },
    ],
    settings: { collectEmail: false, allowMultipleResponses: true, ...settings },
  };
}
function formRow(over: Over = {}, settings: Over = {}) {
  return {
    id: "form_1",
    workspaceId: "ws_1",
    ownerId: "u1",
    title: "My Form",
    slug: "my-form",
    description: null,
    status: "DRAFT",
    version: 1,
    folderId: null,
    deletedAt: null,
    schema: schema(settings),
    ...over,
  };
}
function workspaceRow(passGrantedAt: Date | null = null, organisation: Over | null = null) {
  return {
    id: "ws_1",
    name: "W",
    kind: organisation ? "ORGANISATION" : "PERSONAL",
    ownerId: "u1",
    owner: { email: "owner@example.com", passGrantedAt },
    organisation,
  };
}
const lapsedOrg = {
  id: "o1",
  name: "Org",
  status: "ACTIVE",
  billingStatus: "ACTIVE",
  paidUntil: new Date(NOW.getTime() - 10 * DAY),
  verifiedBadge: true,
};

function useWorkspace(row: ReturnType<typeof workspaceRow>) {
  prismaMock.workspace.findUnique.mockResolvedValue(row);
}

beforeEach(() => {
  vi.resetAllMocks();
  clock.now = () => NOW;
  prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
  prismaMock.$executeRaw.mockResolvedValue(1);
  prismaMock.$queryRaw.mockResolvedValue([{ count: 0 }]);
  prismaMock.user.findUnique.mockResolvedValue({ email: "owner@example.com", passGrantedAt: null });
  prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER" });
  prismaMock.workspaceMember.findMany.mockResolvedValue([]);
  prismaMock.workspace.count.mockResolvedValue(1);
  useWorkspace(workspaceRow());
  prismaMock.form.update.mockImplementation(async (a: { data: Over }) => ({ ...formRow(), ...a.data }));
  prismaMock.form.create.mockImplementation(async (a: { data: Over }) => ({ id: "new", ...a.data }));
  prismaMock.formVersion.create.mockResolvedValue({});
});

function activeFormCount(n: number) {
  prismaMock.$queryRaw.mockResolvedValue([{ count: n }]);
}

describe("publishForm enforcement", () => {
  function publishSetup(status: string) {
    prismaMock.form.findFirst.mockResolvedValue({
      ...formRow({ status }),
      workspace: { members: [{ role: "OWNER" }] },
    });
    prismaMock.form.findUnique.mockResolvedValue({ version: 1, status, deletedAt: null, workspaceId: "ws_1" });
  }

  it("takes the active-forms lock before counting and allows the 4th live form", async () => {
    publishSetup("DRAFT");
    activeFormCount(3);
    await service.publishForm("form_1", "u1");
    const lockOrder = prismaMock.$executeRaw.mock.invocationCallOrder[0] ?? 0;
    const countOrder = prismaMock.$queryRaw.mock.invocationCallOrder[0] ?? 0;
    expect(lockOrder).toBeGreaterThan(0);
    expect(lockOrder).toBeLessThan(countOrder);
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 10_000, maxWait: 5_000 });
  });

  it("blocks the 5th live form on Free with PLAN_LIMIT_REACHED and writes nothing", async () => {
    publishSetup("DRAFT");
    activeFormCount(4);
    await expect(service.publishForm("form_1", "u1")).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
      details: { feature: "publishForm", requiredPlan: "PASS", limit: 4, usage: 4 },
    });
    expect(prismaMock.formVersion.create).not.toHaveBeenCalled();
    expect(prismaMock.form.update).not.toHaveBeenCalled();
  });

  it("reopening a CLOSED form counts as a new activation", async () => {
    publishSetup("CLOSED");
    activeFormCount(4);
    await expect(service.publishForm("form_1", "u1")).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
  });

  it("re-publishing an already live form is never limited", async () => {
    publishSetup("PUBLISHED");
    activeFormCount(9);
    await expect(service.publishForm("form_1", "u1")).resolves.toBeDefined();
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("a grandfathered UPI form still publishes on Free (no settings check)", async () => {
    prismaMock.form.findFirst.mockResolvedValue({
      ...formRow({ status: "CLOSED" }, { manualUpi: { enabled: true, upiId: "a@b", payeeName: "A" } }),
      workspace: { members: [{ role: "OWNER" }] },
    });
    prismaMock.form.findUnique.mockResolvedValue({ version: 1, status: "CLOSED", deletedAt: null, workspaceId: "ws_1" });
    activeFormCount(1);
    await expect(service.publishForm("form_1", "u1")).resolves.toBeDefined();
  });

  it("a LAPSED organisation cannot publish", async () => {
    useWorkspace(workspaceRow(null, lapsedOrg));
    publishSetup("DRAFT");
    await expect(service.publishForm("form_1", "u1")).rejects.toMatchObject({ code: "ORG_LAPSED" });
  });

  it("a deleted form found inside the transaction is treated as not found", async () => {
    publishSetup("DRAFT");
    prismaMock.form.findUnique.mockResolvedValue({ version: 1, status: "DRAFT", deletedAt: new Date(), workspaceId: "ws_1" });
    await expect(service.publishForm("form_1", "u1")).rejects.toMatchObject({ name: "FORM_NOT_FOUND" });
  });
});

describe("updateFormSettings enforcement", () => {
  const manualUpi = { enabled: true, upiId: "asha@okaxis", payeeName: "Asha", amount: 100 };

  it("enabling manual UPI on Free is FEATURE_NOT_IN_PLAN and saves nothing", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    await expect(service.updateFormSettings("form_1", "u1", { manualUpi } as never)).rejects.toMatchObject({
      status: 403,
      code: "FEATURE_NOT_IN_PLAN",
      details: { feature: "manualUpi", requiredPlan: "PASS" },
    });
    expect(prismaMock.form.update).not.toHaveBeenCalled();
  });

  it("enabling Razorpay payments on Free is FEATURE_NOT_IN_PLAN before the allow-list check", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    await expect(
      service.updateFormSettings("form_1", "u1", { payment: { enabled: true, mode: "fixed", amount: 100 } } as never),
    ).rejects.toMatchObject({ code: "FEATURE_NOT_IN_PLAN", details: { feature: "razorpay" } });
  });

  it("a Pass owner may enable manual UPI", async () => {
    useWorkspace(workspaceRow(new Date()));
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    await expect(service.updateFormSettings("form_1", "u1", { manualUpi } as never)).resolves.toBeDefined();
  });

  it("saving other settings with UPI already enabled is not gated (grandfathered)", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({}, { manualUpi: { ...manualUpi } }));
    await expect(
      service.updateFormSettings("form_1", "u1", { collectEmail: true } as never),
    ).resolves.toBeDefined();
    await expect(
      service.updateFormSettings("form_1", "u1", { manualUpi: { ...manualUpi, amount: 200 } } as never),
    ).resolves.toBeDefined();
  });

  it("disabling manual UPI on Free is never gated", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({}, { manualUpi: { ...manualUpi } }));
    await expect(
      service.updateFormSettings("form_1", "u1", { manualUpi: { ...manualUpi, enabled: false } } as never),
    ).resolves.toBeDefined();
  });

  it("scheduling a DRAFT counts toward the limit: blocked at 4 under the lock", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    prismaMock.form.findUnique.mockResolvedValue({ status: "DRAFT", deletedAt: null, schema: schema() });
    activeFormCount(4);
    await expect(
      service.updateFormSettings("form_1", "u1", { scheduledPublishAt: FUTURE } as never),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
    expect(prismaMock.$executeRaw).toHaveBeenCalled();
    expect(prismaMock.form.update).not.toHaveBeenCalled();
  });

  it("scheduling with room left saves, building the schema from the in-transaction read", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    prismaMock.form.findUnique.mockResolvedValue({
      status: "DRAFT",
      deletedAt: null,
      schema: schema({ collectEmail: true }),
    });
    activeFormCount(3);
    await service.updateFormSettings("form_1", "u1", { scheduledPublishAt: FUTURE } as never);
    const saved = (prismaMock.form.update.mock.calls[0]?.[0] as { data: { schema: { settings: Over } } }).data.schema
      .settings;
    expect(saved.scheduledPublishAt).toBe(FUTURE);
    // A concurrent save's change (collectEmail) survives because the fresh row was the base.
    expect(saved.collectEmail).toBe(true);
  });

  it("re-saving an existing schedule, clearing it, or scheduling a PUBLISHED/CLOSED form is not gated", async () => {
    activeFormCount(99);
    prismaMock.form.findFirst.mockResolvedValue(formRow({}, { scheduledPublishAt: FUTURE }));
    await expect(
      service.updateFormSettings("form_1", "u1", { scheduledPublishAt: FUTURE } as never),
    ).resolves.toBeDefined();
    await expect(
      service.updateFormSettings("form_1", "u1", { scheduledPublishAt: null } as never),
    ).resolves.toBeDefined();
    for (const status of ["PUBLISHED", "CLOSED", "ARCHIVED"]) {
      prismaMock.form.findFirst.mockResolvedValue(formRow({ status }));
      await expect(
        service.updateFormSettings("form_1", "u1", { scheduledPublishAt: FUTURE } as never),
      ).resolves.toBeDefined();
    }
    // Only the form-row lock ran; no active-forms count query.
    const countQueries = prismaMock.$queryRaw.mock.calls.filter(
      (call: unknown[]) => !(call[0] as string[]).join("?").includes("FOR UPDATE"),
    );
    expect(countQueries).toHaveLength(0);
  });

  it("gates PENDING_REVIEW forms too (they count once scheduled)", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ status: "PENDING_REVIEW" }));
    prismaMock.form.findUnique.mockResolvedValue({ status: "PENDING_REVIEW", deletedAt: null, schema: schema() });
    activeFormCount(4);
    await expect(
      service.updateFormSettings("form_1", "u1", { scheduledPublishAt: FUTURE } as never),
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
  });
});

describe("form creation and copies", () => {
  it("createForm works on Free and in healthy organisations, is blocked in a LAPSED one", async () => {
    await expect(
      service.createForm({ workspaceId: "ws_1", ownerId: "u1", title: "Hello" }),
    ).resolves.toBeDefined();
    useWorkspace(workspaceRow(null, lapsedOrg));
    await expect(
      service.createForm({ workspaceId: "ws_1", ownerId: "u1", title: "Hello" }),
    ).rejects.toMatchObject({ code: "ORG_LAPSED" });
  });

  it("createForm in a SUSPENDED organisation is ORG_SUSPENDED", async () => {
    useWorkspace(workspaceRow(null, { ...lapsedOrg, status: "SUSPENDED" }));
    await expect(
      service.createForm({ workspaceId: "ws_1", ownerId: "u1", title: "Hello" }),
    ).rejects.toMatchObject({ code: "ORG_SUSPENDED" });
  });

  it("duplicateForm returns a DRAFT with UPI off and no schedule on Free", async () => {
    prismaMock.form.findFirst.mockResolvedValue(
      formRow(
        { status: "PUBLISHED" },
        { manualUpi: { enabled: true, upiId: "a@b", payeeName: "A" }, scheduledPublishAt: FUTURE },
      ),
    );
    await service.duplicateForm("form_1", "u1");
    const data = (prismaMock.form.create.mock.calls[0]?.[0] as { data: { status: string; schema: { settings: Over } } })
      .data;
    expect(data.status).toBe("DRAFT");
    expect(data.schema.settings).not.toHaveProperty("scheduledPublishAt");
    expect(data.schema.settings.manualUpi).toMatchObject({ enabled: false });
    // The rest of the UPI config is kept so re-enabling later needs no retyping.
    expect(Object.keys(data.schema.settings.manualUpi as object).length).toBeGreaterThan(1);
  });

  it("duplicateForm keeps UPI on for a Pass workspace but still drops the schedule", async () => {
    useWorkspace(workspaceRow(new Date()));
    prismaMock.form.findFirst.mockResolvedValue(
      formRow({}, { manualUpi: { enabled: true, upiId: "a@b", payeeName: "A" }, scheduledPublishAt: FUTURE }),
    );
    await service.duplicateForm("form_1", "u1");
    const settings = (prismaMock.form.create.mock.calls[0]?.[0] as { data: { schema: { settings: Over } } }).data.schema
      .settings;
    expect(settings.manualUpi).toMatchObject({ enabled: true });
    expect(settings).not.toHaveProperty("scheduledPublishAt");
  });

  it("duplicateForm is blocked in a LAPSED organisation", async () => {
    useWorkspace(workspaceRow(null, lapsedOrg));
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    await expect(service.duplicateForm("form_1", "u1")).rejects.toMatchObject({ code: "ORG_LAPSED" });
  });

  it("createFormFromCustomTemplate is blocked in a LAPSED organisation", async () => {
    useWorkspace(workspaceRow(null, lapsedOrg));
    await expect(
      service.createFormFromCustomTemplate({ templateId: "t1", workspaceId: "ws_1", ownerId: "u1", title: "X" }),
    ).rejects.toMatchObject({ code: "ORG_LAPSED" });
  });

  it("createFormFromCustomTemplate switches Razorpay off on Free but keeps the config", async () => {
    prismaMock.formTemplate.findFirst.mockResolvedValue({
      id: "t1",
      schema: schema({ payment: { enabled: true, mode: "fixed", amount: 100 } }),
    });
    await service.createFormFromCustomTemplate({ templateId: "t1", workspaceId: "ws_1", ownerId: "u1", title: "X" });
    const settings = (prismaMock.form.create.mock.calls[0]?.[0] as { data: { schema: { settings: Over } } }).data.schema
      .settings;
    expect(settings.payment).toMatchObject({ enabled: false, mode: "fixed", amount: 100 });
  });
});

describe("restoreFormVersion", () => {
  it("never throws an entitlement error: UPI off, schedule dropped, status DRAFT", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ status: "PUBLISHED" }));
    prismaMock.formVersion.findFirst.mockResolvedValue({
      title: "Old",
      description: null,
      schema: schema({ manualUpi: { enabled: true, upiId: "a@b", payeeName: "A" }, scheduledPublishAt: FUTURE }),
    });
    await expect(service.restoreFormVersion("form_1", 1, "u1")).resolves.toBeDefined();
    const data = (prismaMock.form.update.mock.calls[0]?.[0] as { data: { status: string; schema: { settings: Over } } })
      .data;
    expect(data.status).toBe("DRAFT");
    expect(data.schema.settings).not.toHaveProperty("scheduledPublishAt");
    expect(data.schema.settings.manualUpi).toMatchObject({ enabled: false });
  });

  it("restores fine even in a LAPSED organisation", async () => {
    useWorkspace(workspaceRow(null, lapsedOrg));
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    prismaMock.formVersion.findFirst.mockResolvedValue({ title: "Old", description: null, schema: schema() });
    await expect(service.restoreFormVersion("form_1", 1, "u1")).resolves.toBeDefined();
  });
});

describe("actions that are never gated", () => {
  it("updateForm, closeForm and deleteForm do not consult entitlements even over every limit", async () => {
    activeFormCount(999);
    useWorkspace(workspaceRow(null, lapsedOrg));
    prismaMock.form.findFirst.mockResolvedValue({ ...formRow({ status: "PUBLISHED" }), workspace: { members: [{ role: "OWNER" }] } });
    await service.updateForm("form_1", "u1", { title: "Renamed" } as never).catch(() => undefined);
    await service.closeForm("form_1", "u1").catch(() => undefined);
    await service.deleteForm("form_1", "u1").catch(() => undefined);
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    expect(prismaMock.workspace.findUnique).not.toHaveBeenCalled();
  });
});
