import { Prisma } from "../../generated/prisma/client.js";
import prisma from "../../db/prisma.js";
import { HttpError } from "../../utils/httpError.js";
import { logAction } from "../audit/audit.service.js";
import { createNotification } from "../notifications/notification.service.js";
import { sendEmail } from "../../services/email.js";
import { getPlatformAdminEmails } from "../../services/platformAdmin.js";
import {
  APPLICATIONS_PER_DAY,
  ORG_FORMS_TO_MOVE_MAX,
  PLATFORM_AUDIT_WORKSPACE_ID,
} from "../entitlements/entitlements.constants.js";
import type { CreateOrganisationInput } from "./organisation.schemas.js";

const DAY_MS = 86_400_000;

/** The caller's applications, newest first. `adminNotes` never leaves this file. */
export async function getMyOrganisations(userId: string) {
  const rows = await prisma.organisation.findMany({
    where: { applicantUserId: userId },
    orderBy: { createdAt: "desc" },
    take: 10,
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
      workspaceId: true,
      contactPersonName: true,
      officialEmail: true,
    },
  });
  return { organisations: rows };
}

/**
 * The caller's forms that could move into the organisation workspace at
 * approval: forms they own in a PERSONAL workspace they own. Max 100, newest
 * updated first. The list is advisory; eligibility is re-checked at approval.
 */
export async function getMovableForms(userId: string) {
  const forms = await prisma.form.findMany({
    where: {
      ownerId: userId,
      deletedAt: null,
      workspace: { ownerId: userId, kind: "PERSONAL" },
    },
    orderBy: { updatedAt: "desc" },
    take: ORG_FORMS_TO_MOVE_MAX,
    select: {
      id: true,
      title: true,
      status: true,
      updatedAt: true,
      workspace: { select: { name: true } },
    },
  });
  return { forms, total: forms.length, limit: ORG_FORMS_TO_MOVE_MAX };
}

export async function applyForOrganisation(
  userId: string,
  input: CreateOrganisationInput,
): Promise<{ organisation: unknown; droppedFormCount: number }> {
  const now = new Date();

  const { organisation, droppedFormCount } = await prisma.$transaction(async (tx) => {
    // One application in flight, one organisation per account; the lock makes
    // double clicks race-safe.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${"org-apply:" + userId}))`,
    );

    const existing = await tx.organisation.findMany({
      where: { applicantUserId: userId },
      select: { status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    if (existing.some((o) => o.status === "PENDING")) {
      throw new HttpError(409, "ORG_APPLICATION_PENDING", "You already have an application in review.");
    }
    if (existing.some((o) => o.status === "ACTIVE" || o.status === "SUSPENDED")) {
      throw new HttpError(
        409,
        "ORG_ALREADY_EXISTS",
        "This account already has an institution workspace.",
      );
    }

    // Rate limit by data (survives deploys): at most 3 rows per 24 h.
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const recent = existing.filter((o) => o.createdAt >= since).length;
    if (recent >= APPLICATIONS_PER_DAY) {
      throw new HttpError(
        429,
        "ORG_APPLICATION_RATE_LIMITED",
        "You can send up to 3 applications per day. Please wait before applying again.",
        {
          feature: "apply",
          requiredPlan: null,
          limit: APPLICATIONS_PER_DAY,
          usage: recent,
          retryAfterHours: 24,
        },
      );
    }

    // Only forms the applicant owns in a workspace they own can move.
    let formIds: string[] = [];
    if (input.formIdsToMove && input.formIdsToMove.length > 0) {
      const requested = [...new Set(input.formIdsToMove)].slice(0, ORG_FORMS_TO_MOVE_MAX);
      const eligible = await tx.form.findMany({
        where: {
          id: { in: requested },
          ownerId: userId,
          deletedAt: null,
          workspace: { ownerId: userId, kind: "PERSONAL" },
        },
        select: { id: true },
      });
      formIds = eligible.map((f) => f.id);
    }
    const droppedFormCount = input.formIdsToMove
      ? new Set(input.formIdsToMove).size - formIds.length
      : 0;

    const created = await tx.organisation.create({
      data: {
        applicantUserId: userId,
        name: input.name.trim(),
        type: input.type,
        officialEmail: input.officialEmail,
        website: input.website ?? null,
        phone: input.phone,
        city: input.city.trim(),
        state: input.state.trim(),
        country: input.country,
        contactPersonName: input.contactPersonName.trim(),
        designation: input.designation ?? null,
        description: input.description.trim(),
        ...(formIds.length ? { formIdsToMove: formIds as Prisma.InputJsonValue } : {}),
        status: "PENDING",
      },
    });
    return { organisation: created, droppedFormCount };
  });

  // Best effort, never failing the request: audit, notify admins, email.
  void logAction({
    workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
    userId,
    action: "ORG_APPLIED",
    entityType: "organisation",
    entityId: organisation && (organisation as { id: string }).id,
    metadata: { organisationId: (organisation as { id: string }).id, formIdsToMoveCount: input.formIdsToMove?.length ?? 0 },
  }).catch((err) => console.error("[org] audit failed:", err));

  const adminEmails = getPlatformAdminEmails();
  if (adminEmails.length) {
    const admins = await prisma.user.findMany({
      where: { email: { in: adminEmails } },
      select: { id: true, email: true },
    }).catch(() => []);
    for (const admin of admins) {
      void createNotification({
        userId: admin.id,
        type: "ORGANISATION_APPLICATION",
        title: "New institution application",
        message: `${input.name.trim()} applied for an institution workspace.`,
        metadata: { organisationId: (organisation as { id: string }).id },
      }).catch((err) => console.error("[org] admin notification failed:", err));
      void sendEmail({
        to: admin.email,
        subject: "New institution application on Qivo",
        html: `<p>${escapeHtml(input.name.trim())} applied for an institution workspace. Review it in the admin panel.</p>`,
        text: `${input.name.trim()} applied for an institution workspace. Review it in the admin panel.`,
      }).catch((err) => console.error("[org] admin email failed:", err));
    }
  }

  return { organisation, droppedFormCount };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export { DAY_MS };
