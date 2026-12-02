/**
 * Integration tests for the organisation registration, approval workflow,
 * suspension gating and pass grant/revoke flows.
 *
 * Uses the throwaway pg_ctl cluster provisioned by globalSetup.ts.
 */
import { describe, expect, it } from "vitest";
import {
  as,
  buildPublishedForm,
  getPrisma,
  publicApi,
  signupUser,
} from "./helpers.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ADMIN_EMAIL = "orgadmin@it.test"; // matches globalSetup PLATFORM_ADMIN_EMAILS (second entry)
const ADMIN_PASSWORD = "admin-password-123";

// Cache the admin session across the entire test file to avoid hitting the
// auth rate limiter with repeated logins.
let _adminCache: { token: string; id: string } | undefined;

async function getAdmin() {
  if (_adminCache) {
    return { token: _adminCache.token, id: _adminCache.id, email: ADMIN_EMAIL, workspaceId: "" };
  }
  const { createHash, randomBytes } = await import("node:crypto");
  const bcrypt = await import("bcryptjs");
  const prismaDb = await getPrisma();

  // Create the admin user and workspace if they don't already exist, using
  // Prisma directly so the HTTP signup endpoint is never called (reports.test.ts
  // calls signupUser("admin@it.test") and that helper throws on 409).
  let adminUser = await prismaDb.user.findUnique({ where: { email: ADMIN_EMAIL } });
  if (!adminUser) {
    const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
    adminUser = await prismaDb.user.create({
      data: { name: "Admin User", email: ADMIN_EMAIL, passwordHash },
    });
    // Create the personal workspace separately now that we have the user id.
    const ws = await prismaDb.workspace.create({
      data: {
        name: "Admin",
        slug: `admin-workspace-${Date.now()}`,
        type: "PERSONAL",
        kind: "PERSONAL",
        ownerId: adminUser.id,
      },
    });
    await prismaDb.workspaceMember.create({
      data: { workspaceId: ws.id, userId: adminUser.id, role: "OWNER" },
    });
  }

  // Create a bearer token and session for the admin.
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  await prismaDb.session.create({
    data: {
      userId: adminUser.id,
      tokenHash,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  _adminCache = { token: rawToken, id: adminUser.id };
  return { token: rawToken, id: adminUser.id, email: ADMIN_EMAIL, workspaceId: "" };
}

function orgPayload(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    name: "Sunrise University",
    type: "UNIVERSITY",
    officialEmail: "admin@sunrise.edu",
    website: "https://sunrise.edu",
    phone: "+919876543210",
    city: "Pune",
    state: "Maharashtra",
    country: "IN",
    contactPersonName: "Dr. Patel",
    designation: "Registrar",
    description: "A leading institution in Maharashtra serving thousands of students.",
    consent: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Apply and query
// ---------------------------------------------------------------------------

describe("organisation registration", () => {
  it("creates a PENDING application and returns it in /mine", async () => {
    const user = await signupUser();
    const api = await as(user);
    const res = await api.post("/api/organisations", orgPayload());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.organisation.status).toBe("PENDING");

    const mine = await api.get("/api/organisations/mine");
    expect(mine.status).toBe(200);
    expect(mine.body.data.organisations).toHaveLength(1);
    // adminNotes must never be exposed to the applicant.
    expect(mine.body.data.organisations[0]).not.toHaveProperty("adminNotes");
  });

  it("blocks a second PENDING application from the same user", async () => {
    const user = await signupUser();
    const api = await as(user);
    await api.post("/api/organisations", orgPayload());
    const second = await api.post("/api/organisations", orgPayload());
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("ORG_APPLICATION_PENDING");
  });

  it("rate-limits to 3 applications per 24 h", async () => {
    const user = await signupUser();
    const prisma = await getPrisma();
    const api = await as(user);
    // Create three already-rejected rows directly so we don't have to run the
    // admin routes to reject them. APPLICATIONS_PER_DAY = 3 means 3 within
    // 24 h triggers the limit on the 4th attempt (recent >= 3).
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000); // within 24 h window
    await prisma.organisation.createMany({
      data: [
        {
          applicantUserId: user.id,
          name: "Org A Long Name",
          type: "UNIVERSITY",
          status: "REJECTED",
          officialEmail: "a@alphaorg.edu",
          phone: "+911234567890",
          city: "Delhi",
          state: "Delhi",
          country: "IN",
          contactPersonName: "Alpha Contact",
          description: "A long enough description for validation here.",
          createdAt: twoHoursAgo,
        },
        {
          applicantUserId: user.id,
          name: "Org B Long Name",
          type: "UNIVERSITY",
          status: "REJECTED",
          officialEmail: "b@betaorg.edu",
          phone: "+911234567891",
          city: "Delhi",
          state: "Delhi",
          country: "IN",
          contactPersonName: "Beta Contact",
          description: "B long enough description for validation here.",
          createdAt: twoHoursAgo,
        },
        {
          applicantUserId: user.id,
          name: "Org C Long Name",
          type: "UNIVERSITY",
          status: "REJECTED",
          officialEmail: "c@gammaorg.edu",
          phone: "+911234567892",
          city: "Delhi",
          state: "Delhi",
          country: "IN",
          contactPersonName: "Gamma Contact",
          description: "C long enough description for validation here.",
          createdAt: twoHoursAgo,
        },
      ],
    });
    // Now the fourth attempt (3 existing + 1 new) should hit the limit.
    const fourth = await api.post("/api/organisations", orgPayload());
    expect(fourth.status).toBe(429);
    expect(fourth.body.error.code).toBe("ORG_APPLICATION_RATE_LIMITED");
  });

  it("lists movable forms (owned, non-deleted, in personal workspace)", async () => {
    const user = await signupUser();
    await buildPublishedForm(user, [{ label: "Q", type: "SHORT_TEXT" }], {}, "My Form");
    const api = await as(user);
    const res = await api.get("/api/organisations/movable-forms");
    expect(res.status).toBe(200);
    expect(res.body.data.forms.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// Admin approval – happy path
// ---------------------------------------------------------------------------

describe("admin approval workflow", () => {
  it("approves an org: creates workspace, moves forms, keeps response/webhook intact", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const api = await as(user);
    const adminApi = await as(admin);
    const prisma = await getPrisma();

    // Publish a form with a webhook and a response so we can assert them intact.
    const form = await buildPublishedForm(user, [{ label: "Name", type: "SHORT_TEXT" }], {}, "Test Form");
    const webhook = await prisma.webhook.create({
      data: {
        formId: form.id,
        url: "https://hooks.invalid/test",
        secret: "whsec_test",
        createdById: user.id,
        events: ["response.created"],
      },
    });
    const pub = await publicApi();
    const submitRes = await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: { [form.questionIds[0]!]: "Alice" },
    });
    expect(submitRes.status).toBe(201);

    const originalSlug = form.slug;

    // Apply with form to move.
    const apply = await api.post("/api/organisations", {
      ...orgPayload(),
      formIdsToMove: [form.id],
    });
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;

    // Approve.
    const approval = await adminApi.post(`/api/admin/organisations/${orgId}/approve`, {
      waived: true,
    });
    expect(approval.status, JSON.stringify(approval.body)).toBe(200);
    expect(approval.body.data.moved).toBe(1);

    // Form slug must be unchanged.
    const updatedForm = await prisma.form.findUnique({ where: { id: form.id }, include: { workspace: true } });
    expect(updatedForm?.slug).toBe(originalSlug);
    expect(updatedForm?.workspace.kind).toBe("ORGANISATION");
    expect(updatedForm?.folderId).toBeNull();
    expect(updatedForm?.eventId).toBeNull();

    // Response count unchanged.
    const responses = await prisma.formResponse.count({ where: { formId: form.id } });
    expect(responses).toBe(1);

    // Webhook intact.
    const updatedWebhook = await prisma.webhook.findUnique({ where: { id: webhook.id } });
    expect(updatedWebhook).not.toBeNull();

    // Applicant is the workspace owner.
    const membership = await prisma.workspaceMember.findFirst({
      where: { userId: user.id, workspace: { kind: "ORGANISATION" } },
    });
    expect(membership?.role).toBe("OWNER");
  });

  it("blocks approving the same org a second time (409)", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const api = await as(user);
    const adminApi = await as(admin);

    const apply = await api.post("/api/organisations", orgPayload());
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;

    const first = await adminApi.post(`/api/admin/organisations/${orgId}/approve`, { waived: true });
    expect(first.status).toBe(200);

    const second = await adminApi.post(`/api/admin/organisations/${orgId}/approve`, { waived: true });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("ORG_INVALID_STATE");
  });

  it("rolls back when approval fails mid-transaction (org stays PENDING, no workspace)", async () => {
    // We inject a slug factory that always returns a string that already exists,
    // forcing the 500 SLUG_UNAVAILABLE path after 5 retries — which rolls back
    // the whole transaction.
    const user = await signupUser();
    const admin = await getAdmin();
    const api = await as(user);
    const prisma = await getPrisma();

    const apply = await api.post("/api/organisations", orgPayload());
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;

    // Create a workspace slug we'll force the factory to always return.
    const collidingSlug = `forced-collision-${Date.now()}`;
    await prisma.workspace.create({
      data: { name: "Collision", slug: collidingSlug, type: "PERSONAL", kind: "PERSONAL", ownerId: user.id },
    });

    const { approveOrganisation } = await import("../../src/modules/organisations/organisation.admin.service.js");
    const adminUser = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL }, select: { id: true, email: true, name: true } });
    expect(adminUser).not.toBeNull();
    const actor = { id: adminUser!.id, email: adminUser!.email, name: adminUser!.name ?? "Admin" };

    // Always return the colliding slug so all 5 retries fail.
    await expect(
      approveOrganisation(orgId, actor, { waived: true }, () => collidingSlug),
    ).rejects.toMatchObject({ code: "SLUG_UNAVAILABLE" });

    // Organisation must still be PENDING.
    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    expect(org?.status).toBe("PENDING");
    // No workspace created for this org.
    expect(org?.workspaceId).toBeNull();
  });

  it("foreign / deleted / other-workspace forms are skipped, not moved", async () => {
    const applicant = await signupUser();
    const other = await signupUser();
    const admin = await getAdmin();
    const prisma = await getPrisma();
    const api = await as(applicant);
    const adminApi = await as(admin);

    // A form owned by applicant (eligible).
    const ownedForm = await buildPublishedForm(applicant, [{ label: "Q", type: "SHORT_TEXT" }]);
    // A form owned by another user (ineligible).
    const foreignForm = await buildPublishedForm(other, [{ label: "Q", type: "SHORT_TEXT" }]);
    // A soft-deleted form owned by applicant (ineligible).
    const deletedResult = await (await as(applicant)).post("/api/forms", { workspaceId: applicant.workspaceId, title: "Gone" });
    const deletedFormId = deletedResult.body.data.form.id as string;
    await prisma.form.update({ where: { id: deletedFormId }, data: { deletedAt: new Date() } });

    const apply = await api.post("/api/organisations", {
      ...orgPayload(),
      formIdsToMove: [ownedForm.id, foreignForm.id, deletedFormId],
    });
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;

    const approval = await adminApi.post(`/api/admin/organisations/${orgId}/approve`, { waived: true });
    expect(approval.status, JSON.stringify(approval.body)).toBe(200);
    // Only the owned, non-deleted form in a personal workspace was moved.
    // The foreign and deleted forms were filtered out at apply time, so the
    // org's formIdsToMove only contains the eligible form; skipped = 0.
    expect(approval.body.data.moved).toBe(1);

    // The foreign form stays in its original workspace.
    const foreignFormRow = await prisma.form.findUnique({ where: { id: foreignForm.id } });
    expect(foreignFormRow?.workspaceId).toBe(other.workspaceId);
  });
});

// ---------------------------------------------------------------------------
// Suspension gating on public paths
// ---------------------------------------------------------------------------

describe("suspended organisation – public form gating", () => {
  it("returns 403 FORM_UNAVAILABLE when the form is in a suspended org workspace", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const prisma = await getPrisma();
    const api = await as(user);
    const adminApi = await as(admin);

    // Apply with a form to move.
    const form = await buildPublishedForm(user, [{ label: "Q", type: "SHORT_TEXT" }]);
    const apply = await api.post("/api/organisations", {
      ...orgPayload(),
      formIdsToMove: [form.id],
    });
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;

    await adminApi.post(`/api/admin/organisations/${orgId}/approve`, { waived: true });

    // Form is now in the org workspace — should be accessible.
    const pub = await publicApi();
    const beforeSuspension = await pub.get(`/api/forms/public/${form.slug}`);
    expect(beforeSuspension.status).toBe(200);

    // Suspend the org.
    await adminApi.post(`/api/admin/organisations/${orgId}/suspend`, { reason: "Test suspension" });
    const afterSuspension = await pub.get(`/api/forms/public/${form.slug}`);
    expect(afterSuspension.status).toBe(403);
    expect(afterSuspension.body.error.code).toBe("FORM_UNAVAILABLE");

    // Owner can still export / view the form.
    const ownerView = await (await as(user)).get(`/api/forms/${form.id}`);
    expect(ownerView.status).toBe(200);
  });

  it("POST public response returns 403 for a form in a suspended org workspace", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const api = await as(user);
    const adminApi = await as(admin);

    const form = await buildPublishedForm(user, [{ label: "Q", type: "SHORT_TEXT" }]);
    const apply = await api.post("/api/organisations", {
      ...orgPayload(),
      formIdsToMove: [form.id],
    });
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;

    await adminApi.post(`/api/admin/organisations/${orgId}/approve`, { waived: true });
    await adminApi.post(`/api/admin/organisations/${orgId}/suspend`, { reason: "Test" });

    const pub = await publicApi();
    const res = await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: { [form.questionIds[0]!]: "Bob" },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORM_UNAVAILABLE");
  });
});

// ---------------------------------------------------------------------------
// Grant / revoke Pass
// ---------------------------------------------------------------------------

describe("admin grant and revoke pass", () => {
  it("grant pass changes limits immediately and audit row has platform workspaceId", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const adminApi = await as(admin);
    const prisma = await getPrisma();

    const before = await (await as(user)).get("/api/me/entitlements");
    expect(before.body.data.plan).toBe("FREE");

    const grant = await adminApi.post(`/api/admin/users/${user.id}/grant-pass`, { note: "test grant" });
    expect(grant.status, JSON.stringify(grant.body)).toBe(200);

    const after = await (await as(user)).get("/api/me/entitlements");
    expect(after.body.data.plan).toBe("PASS");

    // Audit row was created with workspaceId = 'platform'.
    const audit = await prisma.auditLog.findFirst({
      where: { action: "PASS_GRANTED", entityId: user.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.workspaceId).toBe("platform");
    expect((audit?.metadata as Record<string, unknown>)?.hasNote).toBe(true);
  });

  it("revoke pass removes limits and audit row has platform workspaceId", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const adminApi = await as(admin);
    const prisma = await getPrisma();

    // Grant first.
    await adminApi.post(`/api/admin/users/${user.id}/grant-pass`, {});
    const revoke = await adminApi.post(`/api/admin/users/${user.id}/revoke-pass`, {});
    expect(revoke.status).toBe(200);

    const ent = await (await as(user)).get("/api/me/entitlements");
    expect(ent.body.data.plan).toBe("FREE");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "PASS_REVOKED", entityId: user.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.workspaceId).toBe("platform");
  });

  it("grant is idempotent: second call does not change passGrantedAt", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const adminApi = await as(admin);
    const prisma = await getPrisma();

    await adminApi.post(`/api/admin/users/${user.id}/grant-pass`, {});
    const firstUser = await prisma.user.findUnique({ where: { id: user.id }, select: { passGrantedAt: true } });

    await adminApi.post(`/api/admin/users/${user.id}/grant-pass`, {});
    const secondUser = await prisma.user.findUnique({ where: { id: user.id }, select: { passGrantedAt: true } });

    expect(firstUser?.passGrantedAt?.toISOString()).toBe(secondUser?.passGrantedAt?.toISOString());
  });
});

// ---------------------------------------------------------------------------
// deleteAccount blocked for active org applicant
// ---------------------------------------------------------------------------

describe("deleteAccount for org applicant", () => {
  it("blocks deletion while applicant of an ACTIVE organisation", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const api = await as(user);
    const adminApi = await as(admin);
    const { PASSWORD } = await import("./helpers.js");

    const apply = await api.post("/api/organisations", orgPayload());
    expect(apply.status, JSON.stringify(apply.body)).toBe(201);
    const orgId = apply.body.data.organisation.id as string;
    await adminApi.post(`/api/admin/organisations/${orgId}/approve`, { waived: true });

    const del = await api.delete("/api/auth/me", { email: user.email, password: PASSWORD });
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe("ORG_OWNER_BLOCKED");
  });
});

// ---------------------------------------------------------------------------
// re-apply after rejection
// ---------------------------------------------------------------------------

describe("re-apply after rejection", () => {
  it("allows a new application after rejection", async () => {
    const user = await signupUser();
    const admin = await getAdmin();
    const api = await as(user);
    const adminApi = await as(admin);

    const first = await api.post("/api/organisations", orgPayload());
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const orgId = first.body.data.organisation.id as string;

    await adminApi.post(`/api/admin/organisations/${orgId}/reject`, { reason: "Incomplete information" });

    const second = await api.post("/api/organisations", orgPayload());
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.data.organisation.status).toBe("PENDING");
  });
});
