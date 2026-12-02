import { Prisma } from "../../generated/prisma/client.js";
import prisma from "../../db/prisma.js";
import { HttpError } from "../../utils/httpError.js";
import { logAction } from "../audit/audit.service.js";
import { createNotification } from "../notifications/notification.service.js";
import { sendEmail } from "../../services/email.js";
import {
  DEFAULT_TRIAL_DAYS,
  MS_PER_DAY,
  PLATFORM_AUDIT_WORKSPACE_ID,
  ORG_FORMS_TO_MOVE_MAX,
  ADMIN_PAGE_SIZE_MAX,
} from "../entitlements/entitlements.constants.js";
import { createWorkspaceSlug } from "../workspaces/workspace.service.js";
import { deriveOrgBilling } from "../entitlements/deriveOrgBilling.js";
import { domainMatch } from "./organisation.access.js";

type AdminActor = { id: string; email: string; name: string };

async function lockOrg(
  tx: Prisma.TransactionClient,
  orgId: string,
) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Organisation" WHERE id = ${orgId} FOR UPDATE`);
  const org = await tx.organisation.findUnique({ where: { id: orgId } });
  if (!org) throw new HttpError(404, "ORG_NOT_FOUND", "Organisation not found.");
  return org;
}

function parseFormIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string").slice(0, ORG_FORMS_TO_MOVE_MAX);
}

async function notifyApplicant(
  orgId: string,
  applicantUserId: string,
  title: string,
  message: string,
  applicantEmail?: string,
) {
  void createNotification({
    userId: applicantUserId,
    type: "ORGANISATION_STATUS",
    title,
    message,
    metadata: { organisationId: orgId },
  }).catch((err) => console.error("[org] applicant notification failed:", err));
  if (applicantEmail) {
    void sendEmail({
      to: applicantEmail,
      subject: title,
      html: `<p>${message}</p>`,
      text: message,
    }).catch((err) => console.error("[org] applicant email failed:", err));
  }
}

/**
 * Approves a PENDING application in one transaction: creates the organisation
 * workspace, moves the requested forms, flips the organisation to ACTIVE and
 * writes the audit rows. All-or-nothing. `slugFactory` is injectable so tests
 * can force slug collisions.
 */
export async function approveOrganisation(
  orgId: string,
  admin: AdminActor,
  input: { paidUntil?: string | undefined; waived?: boolean | undefined },
  slugFactory: (name: string) => string = createWorkspaceSlug,
): Promise<{ organisation: unknown; moved: number; skipped: number }> {
  let paidUntil: Date | null = null;
  let waived = input.waived === true;
  const now = new Date();
  if (input.paidUntil && waived) {
    throw new HttpError(400, "VALIDATION_ERROR", "Provide either a trial date or waive, not both.");
  }
  if (input.paidUntil) {
    paidUntil = new Date(input.paidUntil);
    if (Number.isNaN(paidUntil.getTime()) || paidUntil <= now || paidUntil > new Date(now.getTime() + 5 * 365 * MS_PER_DAY)) {
      throw new HttpError(400, "VALIDATION_ERROR", "Trial date must be in the future, within 5 years.");
    }
  } else if (!waived) {
    paidUntil = new Date(now.getTime() + DEFAULT_TRIAL_DAYS * MS_PER_DAY);
  }

  const result = await prisma.$transaction(
    async (tx) => {
      const org = await lockOrg(tx, orgId);
      if (org.status !== "PENDING") {
        throw new HttpError(409, "ORG_INVALID_STATE", "This application has already been decided.");
      }

      // Slug collisions: pre-check loop (a unique violation inside the tx is
      // not retryable), up to 5 candidates, then a typed 500.
      let slug: string | undefined;
      for (let i = 0; i < 5; i++) {
        slug = slugFactory(org.name);
        const clash = await tx.workspace.findUnique({ where: { slug }, select: { id: true } });
        if (!clash) break;
        slug = undefined;
      }
      if (!slug) {
        throw new HttpError(500, "SLUG_UNAVAILABLE", "Could not generate a unique workspace slug. Please retry the approval.");
      }

      const workspace = await tx.workspace.create({
        data: {
          name: org.name,
          slug,
          type: "TEAM",
          kind: "ORGANISATION",
          ownerId: org.applicantUserId,
          members: { create: { userId: org.applicantUserId, role: "OWNER" } },
        },
      });

      // Resolve the forms to move against the CURRENT state; anything that no
      // longer qualifies is skipped and counted.
      const requested = parseFormIds(org.formIdsToMove);
      const eligible = requested.length
        ? await tx.form.findMany({
            where: {
              id: { in: requested },
              ownerId: org.applicantUserId,
              deletedAt: null,
              workspace: { ownerId: org.applicantUserId, kind: "PERSONAL" },
            },
            select: { id: true },
          })
        : [];
      const movedIds = eligible.map((f) => f.id);
      const skipped = requested.length - movedIds.length;
      if (movedIds.length) {
        await tx.form.updateMany({
          where: { id: { in: movedIds } },
          data: { workspaceId: workspace.id, folderId: null, eventId: null },
        });
      }

      const updated = await tx.organisation.update({
        where: { id: org.id },
        data: {
          status: "ACTIVE",
          workspaceId: workspace.id,
          approvedAt: now,
          approvedById: admin.id,
          billingStatus: waived ? "WAIVED" : "TRIAL",
          paidUntil: waived ? null : paidUntil,
          verifiedBadge: true,
          rejectionReason: null,
          suspensionReason: null,
        },
      });

      // Audit rows live in the transaction so a failure rolls back the move.
      await tx.auditLog.create({
        data: {
          workspaceId: workspace.id,
          userId: admin.id,
          action: "ORG_APPROVED",
          entityType: "organisation",
          entityId: org.id,
          metadata: {
            organisationId: org.id,
            waived,
            paidUntil: paidUntil ? paidUntil.toISOString() : null,
          },
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId: workspace.id,
          userId: admin.id,
          action: "FORMS_MOVED",
          entityType: "organisation",
          entityId: org.id,
          metadata: { organisationId: org.id, moved: movedIds.length, skipped },
        },
      });

      return { organisation: updated, moved: movedIds.length, skipped, workspaceId: workspace.id, applicantUserId: org.applicantUserId, name: org.name, email: org.officialEmail };
    },
    { timeout: 30_000 },
  );

  notifyApplicant(
    orgId,
    result.applicantUserId,
    "Institution approved",
    `Your institution workspace "${result.name}" is ready. ${result.moved} form(s) were moved into it.`,
    result.email,
  );

  return { organisation: result.organisation, moved: result.moved, skipped: result.skipped };
}

export async function rejectOrganisation(orgId: string, admin: AdminActor, reason: string) {
  const org = await prisma.$transaction(async (tx) => {
    const row = await lockOrg(tx, orgId);
    if (row.status !== "PENDING") {
      throw new HttpError(409, "ORG_INVALID_STATE", "Only pending applications can be rejected.");
    }
    const applicantEmail = await tx.user
      .findUnique({ where: { id: row.applicantUserId }, select: { email: true } })
      .then((u) => u?.email);
    return tx.organisation.update({
      where: { id: orgId },
      data: { status: "REJECTED", rejectionReason: reason },
    }).then((updated) => ({ updated, name: row.name, applicantUserId: row.applicantUserId, applicantEmail }));
  });
  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "ORG_REJECTED",
    entityType: "organisation",
    entityId: orgId,
    metadata: { organisationId: orgId, reasonLength: reason.length },
  }).catch((err) => console.error("[org] audit failed:", err));
  notifyApplicant(orgId, org.applicantUserId, "Application declined", `Your application "${org.name}" was declined. Reason: ${reason}`, org.applicantEmail);
  return org.updated;
}

export async function suspendOrganisation(orgId: string, admin: AdminActor, reason: string) {
  const org = await prisma.$transaction(async (tx) => {
    const row = await lockOrg(tx, orgId);
    if (row.status !== "ACTIVE") {
      throw new HttpError(409, "ORG_INVALID_STATE", "Only active organisations can be suspended.");
    }
    const applicantEmail = await tx.user
      .findUnique({ where: { id: row.applicantUserId }, select: { email: true } })
      .then((u) => u?.email);
    return tx.organisation
      .update({
        where: { id: orgId },
        data: { status: "SUSPENDED", suspensionReason: reason, suspendedAt: new Date() },
      })
      .then((updated) => ({ updated, name: row.name, applicantUserId: row.applicantUserId, applicantEmail }));
  });
  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "ORG_SUSPENDED",
    entityType: "organisation",
    entityId: orgId,
    metadata: { organisationId: orgId, reasonLength: reason.length },
  }).catch((err) => console.error("[org] audit failed:", err));
  notifyApplicant(orgId, org.applicantUserId, "Institution suspended", `Your institution "${org.name}" was suspended. Reason: ${reason}`, org.applicantEmail);
  return org.updated;
}

export async function unsuspendOrganisation(orgId: string, admin: AdminActor) {
  const org = await prisma.$transaction(async (tx) => {
    const row = await lockOrg(tx, orgId);
    if (row.status !== "SUSPENDED") {
      throw new HttpError(409, "ORG_INVALID_STATE", "Only suspended organisations can be reactivated.");
    }
    return tx.organisation.update({
      where: { id: orgId },
      data: { status: "ACTIVE", suspensionReason: null, suspendedAt: null },
    }).then((updated) => ({ updated, name: row.name, applicantUserId: row.applicantUserId, applicantEmail: row.officialEmail }));
  });
  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "ORG_UNSUSPENDED",
    entityType: "organisation",
    entityId: orgId,
    metadata: { organisationId: orgId },
  }).catch((err) => console.error("[org] audit failed:", err));
  notifyApplicant(orgId, org.applicantUserId, "Institution reactivated", `Your institution "${org.name}" is active again.`, org.applicantEmail);
  return org.updated;
}

export async function updateOrganisationBilling(
  orgId: string,
  admin: AdminActor,
  input: { extendDays?: number; paidUntil?: string; waived?: boolean },
) {
  const now = new Date();
  const keys = Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined);
  if (keys.length !== 1) {
    throw new HttpError(400, "VALIDATION_ERROR", "Provide exactly one of extendDays, paidUntil or waived.");
  }

  const org = await prisma.$transaction(async (tx) => {
    const row = await lockOrg(tx, orgId);
    if (row.status !== "ACTIVE" && row.status !== "SUSPENDED") {
      throw new HttpError(409, "ORG_INVALID_STATE", "Billing applies to active or suspended organisations only.");
    }
    const data: Prisma.OrganisationUncheckedUpdateInput = {
      lastBillingNoticeKind: null,
    };
    let newPaidUntil: Date | null = null;
    if (input.extendDays !== undefined) {
      const base = row.paidUntil && row.paidUntil > now ? row.paidUntil : now;
      newPaidUntil = new Date(base.getTime() + input.extendDays * MS_PER_DAY);
      data.paidUntil = newPaidUntil;
    } else if (input.paidUntil !== undefined) {
      newPaidUntil = new Date(input.paidUntil);
      const min = new Date(now.getTime() - 5 * 365 * MS_PER_DAY);
      const max = new Date(now.getTime() + 5 * 365 * MS_PER_DAY);
      if (Number.isNaN(newPaidUntil.getTime()) || newPaidUntil < min || newPaidUntil > max) {
        throw new HttpError(400, "VALIDATION_ERROR", "paidUntil must be a date within 5 years of today.");
      }
      data.paidUntil = newPaidUntil;
    } else if (input.waived !== undefined) {
      data.billingStatus = input.waived ? "WAIVED" : "TRIAL";
      if (input.waived) data.paidUntil = null;
      else if (!row.paidUntil) data.paidUntil = new Date(now.getTime() + 365 * MS_PER_DAY);
    }
    return tx.organisation.update({ where: { id: orgId }, data }).then((updated) => ({ updated, newPaidUntil }));
  });

  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "ORG_BILLING_UPDATED",
    entityType: "organisation",
    entityId: orgId,
    metadata: {
      organisationId: orgId,
      ...((input.extendDays !== undefined ? { days: input.extendDays } : {}) as Record<string, unknown>),
      ...(org.newPaidUntil ? { paidUntil: org.newPaidUntil.toISOString() } : {}),
      ...(input.waived !== undefined ? { waived: input.waived } : {}),
    },
  }).catch((err) => console.error("[org] audit failed:", err));
  return org.updated;
}

export async function updateOrganisationNotes(orgId: string, admin: AdminActor, adminNotes: string) {
  const org = await prisma.organisation.findUnique({ where: { id: orgId } });
  if (!org) throw new HttpError(404, "ORG_NOT_FOUND", "Organisation not found.");
  const updated = await prisma.organisation.update({
    where: { id: orgId },
    data: { adminNotes },
  });
  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "ORG_NOTES_UPDATED",
    entityType: "organisation",
    entityId: orgId,
    metadata: { organisationId: orgId, noteLength: adminNotes.length },
  }).catch((err) => console.error("[org] audit failed:", err));
  return updated;
}

/** Idempotent: granting to a Pass holder is a no-op that still returns 200. */
export async function grantPass(targetUserId: string, admin: AdminActor, note?: string) {
  const user = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, email: true, passGrantedAt: true } });
  if (!user) throw new HttpError(404, "USER_NOT_FOUND", "User not found.");
  const updated = await prisma.user.update({
    where: { id: targetUserId },
    data: {
      passGrantedAt: user.passGrantedAt ?? new Date(),
      ...(user.passGrantedAt ? {} : { passSource: "ADMIN_GRANT" as const }),
      tierNote: note ?? null,
    },
  });
  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "PASS_GRANTED",
    entityType: "user",
    entityId: targetUserId,
    metadata: { targetUserId, hasNote: Boolean(note) },
  }).catch((err) => console.error("[org] audit failed:", err));
  void createNotification({
    userId: targetUserId,
    type: "ORGANISATION_STATUS",
    title: "Qivo Pass granted",
    message: "The Qivo Pass was added to your account. Your limits are lifted immediately.",
    metadata: { targetUserId },
  }).catch((err) => console.error("[org] pass notification failed:", err));
  return updated;
}

export async function revokePass(targetUserId: string, admin: AdminActor, note?: string) {
  const user = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, passGrantedAt: true } });
  if (!user) throw new HttpError(404, "USER_NOT_FOUND", "User not found.");
  const updated = await prisma.user.update({
    where: { id: targetUserId },
    data: { passGrantedAt: null, passSource: null, tierNote: note ?? null },
  });
  await logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId: admin.id,
    action: "PASS_REVOKED",
    entityType: "user",
    entityId: targetUserId,
    metadata: { targetUserId, hasNote: Boolean(note) },
  }).catch((err) => console.error("[org] audit failed:", err));
  return updated;
}

// ── List/detail queries for the admin routes (batched, no N+1) ──────────────

const MAX_PAGE = ADMIN_PAGE_SIZE_MAX;

function pageBounds(page: number, pageSize: number) {
  const size = Math.min(pageSize, MAX_PAGE);
  return { take: size, skip: (page - 1) * size };
}

function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => "\\" + c);
}

export async function adminOverview() {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * MS_PER_DAY);
  const monthAgo = new Date(now.getTime() - 30 * MS_PER_DAY);
  const [
    usersTotal,
    orgMembers,
    passHolders,
    orgsByStatus,
    newUsers7d,
    newUsers30d,
    formsPublished,
    responses7d,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.workspaceMember.count({ where: { workspace: { kind: "ORGANISATION" } } }).catch(() => 0),
    prisma.user.count({ where: { passGrantedAt: { not: null } } }),
    prisma.organisation.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.user.count({ where: { createdAt: { gte: weekAgo } } }),
    prisma.user.count({ where: { createdAt: { gte: monthAgo } } }),
    prisma.form.count({ where: { status: "PUBLISHED", deletedAt: null } }),
    prisma.formResponse.count({ where: { submittedAt: { gte: weekAgo } } }),
  ]);
  const statusCounts: Record<string, number> = { PENDING: 0, ACTIVE: 0, SUSPENDED: 0, REJECTED: 0 };
  for (const row of orgsByStatus) statusCounts[row.status] = row._count._all;
  return {
    usersTotal,
    individuals: Math.max(usersTotal - orgMembers, 0),
    orgMembers,
    passHolders,
    organisations: statusCounts,
    newUsers7d,
    newUsers30d,
    formsPublished,
    responses7d,
  };
}

export async function listOrganisations(query: {
  status?: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED" | undefined;
  q?: string | undefined;
  sort: "created_desc" | "created_asc" | "name_asc" | "paidUntil_asc";
  page: number;
  pageSize: number;
}) {
  const where: Prisma.OrganisationWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.q
      ? {
          OR: [
            { name: { contains: escapeLike(query.q), mode: "insensitive" } },
            { officialEmail: { contains: escapeLike(query.q), mode: "insensitive" } },
            { applicant: { email: { contains: escapeLike(query.q), mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  // Pending defaults to oldest first (longest waiting on top). Under the
  // default and paidUntil_asc sorts, in tabs that mix states, Verified ACTIVE
  // organisations sort first.
  let orderBy: Prisma.OrganisationOrderByWithRelationInput[];
  const chosen =
    query.sort === "created_desc" && query.status === "PENDING" ? "created_asc" : query.sort;
  switch (chosen) {
    case "created_asc":
      orderBy = [{ createdAt: "asc" }];
      break;
    case "name_asc":
      orderBy = [{ name: "asc" }];
      break;
    case "paidUntil_asc":
      orderBy = [{ paidUntil: "asc" }];
      break;
    default:
      orderBy = [{ createdAt: "desc" }];
  }
  if (
    (chosen === "created_desc" || chosen === "paidUntil_asc") &&
    (!query.status || query.status === "ACTIVE" || query.status === "SUSPENDED")
  ) {
    orderBy = [{ verifiedBadge: "desc" }, ...orderBy];
  }

  const { take, skip } = pageBounds(query.page, query.pageSize);
  const [total, rows] = await Promise.all([
    prisma.organisation.count({ where }),
    prisma.organisation.findMany({
      where,
      orderBy,
      take,
      skip,
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        billingStatus: true,
        paidUntil: true,
        verifiedBadge: true,
        createdAt: true,
        approvedAt: true,
        rejectionReason: true,
        suspensionReason: true,
        officialEmail: true,
        city: true,
        state: true,
        website: true,
        contactPersonName: true,
        formIdsToMove: true,
        applicant: { select: { id: true, name: true, email: true } },
        workspace: { select: { id: true, name: true } },
      },
    }),
  ]);

  // Batched stats per workspace in the page.
  const wsIds = rows.map((r) => r.workspace?.id).filter((v): v is string => Boolean(v));
  const [memberCounts, formCounts, responseAgg] = await Promise.all([
    wsIds.length
      ? prisma.workspaceMember.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: wsIds } }, _count: { _all: true } })
      : Promise.resolve([]),
    wsIds.length
      ? prisma.form.groupBy({ by: ["workspaceId", "status"], where: { workspaceId: { in: wsIds }, deletedAt: null }, _count: { _all: true } })
      : Promise.resolve([]),
    wsIds.length
      ? prisma.$queryRaw<{ workspaceId: string; total: number; recent: number; last: Date | null }[]>(Prisma.sql`
          SELECT f."workspaceId",
                 count(*)::int AS total,
                 count(*) FILTER (WHERE r."submittedAt" >= ${new Date(Date.now() - 30 * MS_PER_DAY)})::int AS recent,
                 max(r."submittedAt") AS last
          FROM "FormResponse" r JOIN "Form" f ON f.id = r."formId"
          WHERE f."workspaceId" = ANY(${wsIds}::text[])
          GROUP BY f."workspaceId"`)
      : Promise.resolve([]),
  ]);
  const membersBy = new Map(memberCounts.map((m) => [m.workspaceId, m._count._all]));
  const formsBy = new Map<string, { active: number; total: number }>();
  for (const row of formCounts) {
    const cur = formsBy.get(row.workspaceId) ?? { active: 0, total: 0 };
    cur.total += row._count._all;
    if (row.status === "PUBLISHED") cur.active = row._count._all;
    formsBy.set(row.workspaceId, cur);
  }
  const respBy = new Map(responseAgg.map((r) => [r.workspaceId, r]));
  const lastActivityBy = new Map<string, Date | null>();
  if (wsIds.length) {
    const lastForm = await prisma.form.groupBy({
      by: ["workspaceId"],
      where: { workspaceId: { in: wsIds }, deletedAt: null },
      _max: { updatedAt: true },
    });
    for (const ws of wsIds) {
      const a = respBy.get(ws)?.last ?? null;
      const b = lastForm.find((f) => f.workspaceId === ws)?._max.updatedAt ?? null;
      lastActivityBy.set(ws, a && b ? (a > b ? a : b) : (a ?? b));
    }
  }

  const now = new Date();
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    organisations: rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      status: r.status,
      verifiedBadge: r.verifiedBadge,
      officialEmail: r.officialEmail,
      website: r.website,
      city: r.city,
      state: r.state,
      contactPersonName: r.contactPersonName,
      applicant: r.applicant,
      workspace: r.workspace,
      billing: r.status === "PENDING" || r.status === "REJECTED" ? null : deriveOrgBilling(r, now),
      paidUntil: r.paidUntil,
      createdAt: r.createdAt,
      approvedAt: r.approvedAt,
      rejectionReason: r.rejectionReason,
      suspensionReason: r.suspensionReason,
      formIdsToMoveCount: parseFormIds(r.formIdsToMove).length,
      stats: r.workspace
        ? {
            members: membersBy.get(r.workspace.id) ?? 0,
            forms: formsBy.get(r.workspace.id) ?? { active: 0, total: 0 },
            responses: {
              total: respBy.get(r.workspace.id)?.total ?? 0,
              last30d: respBy.get(r.workspace.id)?.recent ?? 0,
            },
            lastActivity: lastActivityBy.get(r.workspace.id) ?? null,
          }
        : null,
    })),
  };
}

export async function getOrganisationDetail(orgId: string) {
  const org = await prisma.organisation.findUnique({
    where: { id: orgId },
    include: {
      applicant: { select: { id: true, name: true, email: true } },
      workspace: { select: { id: true, name: true, slug: true } },
    },
  });
  if (!org) throw new HttpError(404, "ORG_NOT_FOUND", "Organisation not found.");

  const workspaceId = org.workspaceId;
  const [members, forms, audit, totalForms] = await Promise.all([
    workspaceId
      ? prisma.workspaceMember.findMany({
          where: { workspaceId },
          take: 200,
          orderBy: { joinedAt: "asc" },
          select: { id: true, role: true, joinedAt: true, user: { select: { id: true, name: true, email: true } } },
        })
      : Promise.resolve([]),
    workspaceId
      ? prisma.form.findMany({
          where: { workspaceId, deletedAt: null },
          take: 100,
          orderBy: { updatedAt: "desc" },
          select: { id: true, title: true, status: true, updatedAt: true, _count: { select: { responses: true } } },
        })
      : Promise.resolve([]),
    prisma.auditLog.findMany({
      where: {
        OR: [
          ...(workspaceId ? [{ workspaceId }] : []),
          { entityType: "organisation", entityId: org.id },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    workspaceId
      ? prisma.form.count({ where: { workspaceId, deletedAt: null } })
      : Promise.resolve(0),
  ]);

  const { adminNotes, formIdsToMove, ...rest } = org;
  void formIdsToMove;
  // Admin display names for the activity feed (AuditLog has no user relation).
  const adminIds = [...new Set(audit.map((a) => a.userId))];
  const adminUsers2 = adminIds.length
    ? await prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true } })
    : [];
  const adminNames = new Map(adminUsers2.map((u) => [u.id, u.name]));
  return {
    organisation: { ...rest, adminNotes, formIdsToMoveCount: parseFormIds(org.formIdsToMove).length },
    domainMatch: domainMatch(org.officialEmail, org.website),
    billing: deriveOrgBilling(org, new Date()),
    members,
    forms: forms.map((f) => ({ id: f.id, title: f.title, status: f.status, updatedAt: f.updatedAt, responses: f._count.responses })),
    totalForms,
    audit: audit.map((a) => ({ ...a, userName: adminNames.get(a.userId) ?? "Unknown" })),
  };
}

export async function listAdminUsers(query: {
  q?: string | undefined;
  plan?: "FREE" | "PASS" | "ORG_MEMBER" | undefined;
  page: number;
  pageSize: number;
}) {
  const { take, skip } = pageBounds(query.page, query.pageSize);
  const where: Prisma.UserWhereInput = {
    ...(query.q
      ? {
          OR: [
            { email: { contains: escapeLike(query.q), mode: "insensitive" } },
            { name: { contains: escapeLike(query.q), mode: "insensitive" } },
          ],
        }
      : {}),
  };

  // Plan filter precedence: ORG_MEMBER, then PASS, then FREE.
  if (query.plan === "PASS") where.passGrantedAt = { not: null };
  if (query.plan === "FREE") {
    where.passGrantedAt = null;
    where.memberships = { none: { workspace: { kind: "ORGANISATION" } } };
  }
  if (query.plan === "ORG_MEMBER") where.memberships = { some: { workspace: { kind: "ORGANISATION" } } };

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
        passGrantedAt: true,
        tierNote: true,
        memberships: { where: { workspace: { kind: "ORGANISATION" } }, take: 1, select: { id: true } },
      },
    }),
  ]);

  const ids = users.map((u) => u.id);
  const [ownedWs, activeForms, responseAgg, lastSessions] = await Promise.all([
    ids.length
      ? prisma.workspace.groupBy({ by: ["ownerId"], where: { ownerId: { in: ids }, kind: "PERSONAL" }, _count: { _all: true } })
      : Promise.resolve([]),
    ids.length
      ? prisma.form.groupBy({ by: ["ownerId"], where: { ownerId: { in: ids }, status: "PUBLISHED", deletedAt: null }, _count: { _all: true } })
      : Promise.resolve([]),
    ids.length
      ? prisma.$queryRaw<{ ownerId: string; total: number }[]>(Prisma.sql`
          SELECT f."ownerId", count(*)::int AS total
          FROM "FormResponse" r JOIN "Form" f ON f.id = r."formId"
          WHERE f."ownerId" = ANY(${ids}::text[])
          GROUP BY f."ownerId"`)
      : Promise.resolve([]),
    ids.length
      ? prisma.session.groupBy({ by: ["userId"], where: { userId: { in: ids } }, _max: { createdAt: true } })
      : Promise.resolve([]),
  ]);

  const wsBy = new Map(ownedWs.map((w) => [w.ownerId, w._count._all]));
  const formsBy = new Map(activeForms.map((f) => [f.ownerId, f._count._all]));
  const respBy = new Map(responseAgg.map((r) => [r.ownerId, r.total]));
  const sessBy = new Map(lastSessions.map((s) => [s.userId, s._max.createdAt]));

  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      createdAt: u.createdAt,
      plan: u.memberships.length > 0 ? "ORG_MEMBER" : u.passGrantedAt ? "PASS" : "FREE",
      passGrantedAt: u.passGrantedAt,
      tierNote: u.tierNote,
      workspacesOwned: wsBy.get(u.id) ?? 0,
      activeForms: formsBy.get(u.id) ?? 0,
      responses: respBy.get(u.id) ?? 0,
      lastSession: sessBy.get(u.id) ?? null,
    })),
  };
}
