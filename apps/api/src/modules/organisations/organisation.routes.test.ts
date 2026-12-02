import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  organisation: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    groupBy: vi.fn(),
    count: vi.fn(),
  },
  workspace: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    groupBy: vi.fn(),
    count: vi.fn(),
  },
  workspaceMember: { findMany: vi.fn(), groupBy: vi.fn(), count: vi.fn() },
  form: { findMany: vi.fn(), updateMany: vi.fn(), groupBy: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  formResponse: { count: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
  session: { findUnique: vi.fn() },
  auditLog: { create: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../notifications/notification.service.js", () => ({
  createNotification: vi.fn(async () => ({})),
  notifyFormEvent: vi.fn(),
}));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn(async () => ({})) }));
vi.mock("../../services/email.js", () => ({
  sendEmail: vi.fn(async () => undefined),
  sendBillingNoticeEmail: vi.fn(async () => undefined),
}));

const { default: organisationRouter } = await import("./organisation.routes.js");
const { default: adminRouter } = await import("../admin/admin.routes.js");
const { csrfProtection } = await import("../../middleware/csrf.js");
const { HttpError } = await import("../../utils/httpError.js");
const { ZodError } = await import("zod");

const errorHandlerForTests: express.ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({
      success: false,
      error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
    });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({ success: false, error: { code: "VALIDATION_ERROR" } });
    return;
  }
  res.status(500).json({ success: false, error: { code: "INTERNAL", message: error?.message } });
};

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(csrfProtection(["http://localhost:5173"]));
  app.use("/api/organisations", organisationRouter);
  app.use("/api/admin", adminRouter);
  app.use(errorHandlerForTests);
  return app;
}

const AUTH = { Authorization: "Bearer test-token" };
// Bearer-authenticated helper: requireAuth's session mock resolves by token
// hash, and the CSRF middleware lets Bearer requests through.
function api() {
  return {
    get: (p: string) => request(makeApp()).get(p).set(AUTH),
    post: (p: string) => request(makeApp()).post(p).set(AUTH),
    patch: (p: string) => request(makeApp()).patch(p).set(AUTH),
  };
}
const ADMIN = { id: "admin1", name: "Admin", email: "admin@it.test" };
const USER = { id: "u1", name: "User", email: "user@it.test" };
const FUTURE = new Date(Date.now() + 90 * 24 * 3600 * 1000);

function loginAs(user: typeof ADMIN) {
  prismaMock.session.findUnique.mockResolvedValue({ user, expiresAt: FUTURE });
}

const APPLY = {
  name: "Springfield College",
  type: "COLLEGE",
  officialEmail: "office@springfield.edu",
  phone: "+91 98765 43210",
  city: "Springfield",
  state: "Karnataka",
  contactPersonName: "Asha Rao",
  designation: "Registrar",
  description: "A college of arts and sciences with 4000 students.",
  consent: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  process.env.PLATFORM_ADMIN_EMAILS = "admin@it.test";
  prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(prismaMock));
  prismaMock.$executeRaw.mockResolvedValue(1);
  prismaMock.$queryRaw.mockResolvedValue([]);
  prismaMock.organisation.findMany.mockResolvedValue([]);
  prismaMock.organisation.create.mockImplementation(async (a: { data: Record<string, unknown> }) => ({
    id: "org1",
    ...a.data,
  }));
  prismaMock.form.findMany.mockResolvedValue([]);
  prismaMock.organisation.groupBy.mockResolvedValue([]);
  prismaMock.organisation.update.mockResolvedValue({ id: "org1" });
  prismaMock.workspace.create.mockResolvedValue({ id: "w_new" });
  prismaMock.auditLog.create.mockResolvedValue({});
  prismaMock.user.findMany.mockResolvedValue([]);
});

afterEach(() => {
  delete process.env.PLATFORM_ADMIN_EMAILS;
});

describe("POST /api/organisations (apply)", () => {
  it("creates a PENDING application", async () => {
    loginAs(USER);
    const res = await api().post("/api/organisations").send(APPLY);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.success).toBe(true);
    expect(prismaMock.organisation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "PENDING", applicantUserId: "u1", officialEmail: "office@springfield.edu" }),
      }),
    );
  });

  it.each([
    ["missing consent", { ...APPLY, consent: false }],
    ["short name", { ...APPLY, name: "Sp" }],
    ["bad phone", { ...APPLY, phone: "office" }],
    ["bad email", { ...APPLY, officialEmail: "nope" }],
    ["short description", { ...APPLY, description: "too short" }],
    ["unknown field", { ...APPLY, extra: 1 }],
  ])("rejects %s with 400", async (_n, body) => {
    loginAs(USER);
    const res = await api().post("/api/organisations").send(body);
    expect(res.status).toBe(400);
    expect(prismaMock.organisation.create).not.toHaveBeenCalled();
  });

  it("drops form ids the applicant cannot move and reports the count", async () => {
    loginAs(USER);
    prismaMock.form.findMany.mockResolvedValue([{ id: "f1" }]);
    const res = await api().post("/api/organisations")
      .send({ ...APPLY, formIdsToMove: ["f1", "f2", "f3"] });
    expect(res.status).toBe(201);
    expect(res.body.data.droppedFormCount).toBe(2);
    expect(prismaMock.organisation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ formIdsToMove: ["f1"] }),
      }),
    );
  });

  it("returns 409 ORG_APPLICATION_PENDING when one is already in review", async () => {
    loginAs(USER);
    prismaMock.organisation.findMany.mockResolvedValue([{ status: "PENDING", createdAt: new Date() }]);
    const res = await api().post("/api/organisations").send(APPLY);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ORG_APPLICATION_PENDING");
  });

  it("returns 409 ORG_ALREADY_EXISTS for an active organisation", async () => {
    loginAs(USER);
    prismaMock.organisation.findMany.mockResolvedValue([{ status: "ACTIVE", createdAt: new Date() }]);
    const res = await api().post("/api/organisations").send(APPLY);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ORG_ALREADY_EXISTS");
  });

  it("returns 429 for the 4th application within 24 hours", async () => {
    loginAs(USER);
    const now = new Date();
    prismaMock.organisation.findMany.mockResolvedValue(
      Array.from({ length: 3 }, () => ({ status: "REJECTED", createdAt: new Date(now.getTime() - 3600_000) })),
    );
    const res = await api().post("/api/organisations").send(APPLY);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("ORG_APPLICATION_RATE_LIMITED");
  });

  it("requires authentication", async () => {
    prismaMock.session.findUnique.mockResolvedValue(null);
    const res = await request(makeApp())
      .post("/api/organisations")
      .set("Origin", "http://localhost:5173")
      .send(APPLY);
    expect(res.status).toBe(401);
  });
});

describe("GET /api/organisations/mine", () => {
  it("returns applications without adminNotes", async () => {
    loginAs(USER);
    prismaMock.organisation.findMany.mockResolvedValue([
      { id: "org1", name: "Springfield College", status: "PENDING", rejectionReason: null },
    ]);
    const res = await api().get("/api/organisations/mine");
    expect(res.status).toBe(200);
    expect(res.body.data.organisations).toHaveLength(1);
    const select = prismaMock.organisation.findMany.mock.calls[0]?.[0].select;
    expect(Object.keys(select)).not.toContain("adminNotes");
    expect(JSON.stringify(res.body)).not.toContain("adminNotes");
  });
});

describe("GET /api/organisations/movable-forms", () => {
  it("lists at most 100 candidate forms", async () => {
    loginAs(USER);
    prismaMock.form.findMany.mockResolvedValue([{ id: "f1", title: "Admission form", status: "PUBLISHED", workspace: { name: "Personal" } }]);
    const res = await api().get("/api/organisations/movable-forms");
    expect(res.status).toBe(200);
    expect(res.body.data.forms).toHaveLength(1);
    expect(res.body.data.limit).toBe(100);
  });
});

describe("admin routes", () => {
  it("answers 401 without a session", async () => {
    prismaMock.session.findUnique.mockResolvedValue(null);
    const res = await request(makeApp()).get("/api/admin/overview");
    expect(res.status).toBe(401);
  });

  it("answers 403 for a non-admin", async () => {
    loginAs(USER);
    const res = await api().get("/api/admin/overview");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("answers 403 for everyone when the env var is unset (fails closed)", async () => {
    loginAs(ADMIN);
    process.env.PLATFORM_ADMIN_EMAILS = "";
    const res = await api().get("/api/admin/overview");
    expect(res.status).toBe(403);
  });

  it("answers 200 for an admin with overview counts", async () => {
    loginAs(ADMIN);
    prismaMock.user.count.mockResolvedValue(10);
    prismaMock.workspaceMember.count.mockResolvedValue(3);
    prismaMock.formResponse.count.mockResolvedValue(7);
    prismaMock.form.count.mockResolvedValue(12);
    prismaMock.organisation.groupBy.mockResolvedValue([{ status: "PENDING", _count: { _all: 2 } }]);
    const res = await api().get("/api/admin/overview");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ usersTotal: 10, individuals: 7, orgMembers: 3 });
  });

  it("gives each admin an independent rate-limit bucket", async () => {
    const bucketAdmin = { id: "admin-bucket", name: "Bucket", email: "bucket@it.test" };
    process.env.PLATFORM_ADMIN_EMAILS = "admin@it.test,bucket@it.test,second@it.test";
    prismaMock.session.findUnique.mockResolvedValue({ user: bucketAdmin, expiresAt: FUTURE });
    prismaMock.user.count.mockResolvedValue(0);
    prismaMock.workspaceMember.count.mockResolvedValue(0);
    prismaMock.formResponse.count.mockResolvedValue(0);
    prismaMock.form.count.mockResolvedValue(0);
    prismaMock.organisation.groupBy.mockResolvedValue([]);
    for (let i = 0; i < 120; i++) {
      const res = await api().get("/api/admin/overview");
      expect(res.status).toBeLessThan(400);
    }
    const blocked = await api().get("/api/admin/overview");
    expect(blocked.status).toBe(429);

    const adminB = { id: "admin2", name: "B", email: "second@it.test" };
    process.env.PLATFORM_ADMIN_EMAILS = "admin@it.test,second@it.test";
    prismaMock.session.findUnique.mockResolvedValue({ user: adminB, expiresAt: FUTURE });
    const other = await api().get("/api/admin/overview");
    expect(other.status).toBe(200);
  }, 60_000);
});

describe("admin approval", () => {
  const PENDING_ORG = {
    id: "org1",
    applicantUserId: "u1",
    name: "Springfield College",
    status: "PENDING",
    formIdsToMove: ["f1", "f2", "f3"],
    officialEmail: "office@springfield.edu",
    billingStatus: "TRIAL",
    paidUntil: null,
  };

  it("creates the workspace, moves eligible forms and reports skipped", async () => {
    loginAs(ADMIN);
    prismaMock.organisation.findUnique.mockResolvedValue(PENDING_ORG);
    prismaMock.workspace.findUnique.mockResolvedValue(null);
    prismaMock.workspace.create.mockResolvedValue({ id: "w_new", slug: "springfield-college-x1" });
    prismaMock.form.findMany.mockResolvedValue([{ id: "f1" }]);
    prismaMock.form.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.auditLog.create.mockResolvedValue({});
    const res = await api().post("/api/admin/organisations/org1/approve")
      .send({ paidUntil: "2027-03-01T00:00:00.000Z" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ moved: 1, skipped: 2 });
    expect(prismaMock.form.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workspaceId: "w_new", folderId: null, eventId: null }) }),
    );
    const orgUpdate = prismaMock.organisation.update.mock.calls[0]?.[0];
    expect(orgUpdate.data).toMatchObject({ status: "ACTIVE", workspaceId: "w_new", verifiedBadge: true, billingStatus: "TRIAL" });
  });

  it("rejects both a date and waived at once", async () => {
    loginAs(ADMIN);
    const res = await api().post("/api/admin/organisations/org1/approve")
      .send({ paidUntil: "2027-03-01T00:00:00.000Z", waived: true });
    expect(res.status).toBe(400);
  });

  it("answers 409 when the application is no longer pending", async () => {
    loginAs(ADMIN);
    prismaMock.organisation.findUnique.mockResolvedValue({ ...PENDING_ORG, status: "ACTIVE" });
    const res = await api().post("/api/admin/organisations/org1/approve").send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ORG_INVALID_STATE");
  });
});

describe("admin billing and notes", () => {
  it("rejects a null paidUntil", async () => {
    loginAs(ADMIN);
    const res = await api().patch("/api/admin/organisations/org1/billing")
      .send({ paidUntil: null });
    expect(res.status).toBe(400);
  });

  it("rejects an out-of-range paidUntil", async () => {
    loginAs(ADMIN);
    prismaMock.organisation.findUnique.mockResolvedValue({
      id: "org1",
      status: "ACTIVE",
      paidUntil: new Date(),
    });
    const res = await api().patch("/api/admin/organisations/org1/billing")
      .send({ paidUntil: "2101-01-01T00:00:00.000Z" });
    expect(res.status).toBe(400);
  });

  it("accepts +30 days and resets the notice cycle", async () => {
    loginAs(ADMIN);
    prismaMock.organisation.findUnique.mockResolvedValue({
      id: "org1",
      status: "ACTIVE",
      paidUntil: new Date(Date.now() + 10 * 24 * 3600 * 1000),
    });
    prismaMock.organisation.update.mockResolvedValue({ id: "org1" });
    const res = await api().patch("/api/admin/organisations/org1/billing")
      .send({ extendDays: 30 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(prismaMock.organisation.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastBillingNoticeKind: null }) }),
    );
  });

  it("saves private notes", async () => {
    loginAs(ADMIN);
    prismaMock.organisation.findUnique.mockResolvedValue({ id: "org1" });
    prismaMock.organisation.update.mockResolvedValue({ id: "org1" });
    const res = await api().patch("/api/admin/organisations/org1/notes")
      .send({ adminNotes: "called the registrar" });
    expect(res.status).toBe(200);
  });
});

describe("admin pass grant and revoke", () => {
  it("grants the pass, writes a platform audit row and is idempotent", async () => {
    loginAs(ADMIN);
    prismaMock.user.findUnique.mockResolvedValue({ id: "u9", email: "user9@it.test", passGrantedAt: null });
    prismaMock.user.update.mockResolvedValue({ id: "u9", passGrantedAt: new Date() });
    const res = await api().post("/api/admin/users/u9/grant-pass").send({});
    expect(res.status).toBe(200);
    const { logAction } = await import("../audit/audit.service.js");
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "platform",
        action: "PASS_GRANTED",
        metadata: expect.objectContaining({ targetUserId: "u9" }),
      }),
    );
    prismaMock.user.findUnique.mockResolvedValue({ id: "u9", email: "user9@it.test", passGrantedAt: new Date() });
    const again = await api().post("/api/admin/users/u9/grant-pass").send({});
    expect(again.status).toBe(200);
  });

  it("revokes the pass", async () => {
    loginAs(ADMIN);
    prismaMock.user.findUnique.mockResolvedValue({ id: "u9", email: "user9@it.test", passGrantedAt: new Date() });
    prismaMock.user.update.mockResolvedValue({ id: "u9", passGrantedAt: null });
    const res = await api().post("/api/admin/users/u9/revoke-pass").send({ note: "refund pending" });
    expect(res.status).toBe(200);
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ passGrantedAt: null }) }),
    );
  });

  it("answers 404 USER_NOT_FOUND for an unknown target", async () => {
    loginAs(ADMIN);
    prismaMock.user.findUnique.mockResolvedValue(null);
    const res = await api().post("/api/admin/users/nope/grant-pass").send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("USER_NOT_FOUND");
  });
});
