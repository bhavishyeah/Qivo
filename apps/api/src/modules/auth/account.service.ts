import bcrypt from "bcryptjs";

import prisma from "../../db/prisma.js";
import { logAction } from "../audit/audit.service.js";
import {
  destroyAssets,
  extractCloudinaryAssets,
  type CloudinaryAsset,
} from "../../services/cloudinary.js";
import { sendAccountDeletedEmail } from "../../services/email.js";
import { hasNoPassword } from "./auth.service.js";
import { HttpError } from "../../utils/httpError.js";
import { stripRichText } from "../../utils/stripRichText.js";

function namedError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/**
 * Permanently delete a user and everything they solely own.
 *
 * Order matters: Workspace.ownerId, Form.ownerId, FormTemplate.createdById,
 * FormShare.invitedById and Webhook.createdById have no cascade, so rows the
 * user created in workspaces owned by someone else are handed to that
 * workspace's owner, owned workspaces are deleted (cascading their forms,
 * responses, templates and members), and only then the user row (cascading
 * sessions, memberships and notifications).
 */
export async function deleteAccount(
  userId: string,
  input: { email: string; password?: string | undefined },
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw namedError("USER_NOT_FOUND", "User not found.");
  }

  if (input.email.trim().toLowerCase() !== user.email.toLowerCase()) {
    throw namedError("EMAIL_MISMATCH", "The email you typed does not match your account.");
  }

  if (!hasNoPassword(user.passwordHash)) {
    if (!input.password) {
      throw namedError("PASSWORD_REQUIRED", "Enter your password to delete your account.");
    }
    const ok = await bcrypt.compare(input.password, user.passwordHash as string);
    if (!ok) {
      throw namedError("PASSWORD_INVALID", "Incorrect password.");
    }
  }

  // An active institution lives in a workspace owned by the applicant; deleting
  // the account would cascade away its forms and responses, so ask first.
  const liveOrganisation = await prisma.organisation.findFirst({
    where: { applicantUserId: userId, status: { in: ["ACTIVE", "SUSPENDED"] } },
    select: { id: true },
  });
  if (liveOrganisation) {
    throw new HttpError(
      409,
      "ORG_OWNER_BLOCKED",
      "Your institution is active on Qivo. Contact support before deleting your account.",
    );
  }

  const assets: CloudinaryAsset[] = [];
  let auditWorkspaceId = "none";
  let workspacesDeleted = 0;

  await prisma.$transaction(
    async (tx) => {
      const owned = await tx.workspace.findMany({
        where: { ownerId: userId },
        select: { id: true, logoUrl: true },
      });
      const ownedIds = owned.map((w) => w.id);

      for (const workspace of owned) {
        const others = await tx.workspaceMember.count({
          where: { workspaceId: workspace.id, userId: { not: userId } },
        });
        if (others > 0) {
          throw namedError(
            "SOLE_OWNER_BLOCKED",
            "You are the owner of a workspace that has other members. Transfer ownership or remove the members, then try again.",
          );
        }
      }

      if (ownedIds.length > 0) {
        auditWorkspaceId = ownedIds[0] as string;
        const forms = await tx.form.findMany({
          where: { workspaceId: { in: ownedIds } },
          select: { schema: true },
        });
        const responses = await tx.formResponse.findMany({
          where: { form: { workspaceId: { in: ownedIds } } },
          select: { answers: true },
        });
        for (const w of owned) assets.push(...extractCloudinaryAssets(w.logoUrl));
        for (const f of forms) assets.push(...extractCloudinaryAssets(f.schema));
        for (const r of responses) assets.push(...extractCloudinaryAssets(r.answers));
      }

      // Hand rows created in other people's workspaces to that workspace's owner.
      const notOwned = { notIn: ownedIds };
      const [forms, templates, webhooks, shares] = await Promise.all([
        tx.form.findMany({
          where: { ownerId: userId, workspaceId: notOwned },
          select: { workspaceId: true },
        }),
        tx.formTemplate.findMany({
          where: { createdById: userId, workspaceId: notOwned },
          select: { workspaceId: true },
        }),
        tx.webhook.findMany({
          where: { createdById: userId, form: { workspaceId: notOwned } },
          select: { form: { select: { workspaceId: true } } },
        }),
        tx.formShare.findMany({
          where: { invitedById: userId, form: { workspaceId: notOwned } },
          select: { form: { select: { workspaceId: true } } },
        }),
      ]);
      const otherWorkspaceIds = [
        ...new Set([
          ...forms.map((r) => r.workspaceId),
          ...templates.map((r) => r.workspaceId),
          ...webhooks.map((r) => r.form.workspaceId),
          ...shares.map((r) => r.form.workspaceId),
        ]),
      ];
      if (otherWorkspaceIds.length > 0) {
        const targets = await tx.workspace.findMany({
          where: { id: { in: otherWorkspaceIds } },
          select: { id: true, ownerId: true },
        });
        for (const target of targets) {
          await tx.form.updateMany({
            where: { ownerId: userId, workspaceId: target.id },
            data: { ownerId: target.ownerId },
          });
          await tx.formTemplate.updateMany({
            where: { createdById: userId, workspaceId: target.id },
            data: { createdById: target.ownerId },
          });
          await tx.webhook.updateMany({
            where: { createdById: userId, form: { workspaceId: target.id } },
            data: { createdById: target.ownerId },
          });
          await tx.formShare.updateMany({
            where: { invitedById: userId, form: { workspaceId: target.id } },
            data: { invitedById: target.ownerId },
          });
        }
      }

      if (ownedIds.length > 0) {
        await tx.workspace.deleteMany({ where: { id: { in: ownedIds } } });
        workspacesDeleted = ownedIds.length;
      }

      // Deleting the account unlinks identity from responses (respondentId is set
      // null by the relation) and clears the duplicate-control keys on them.
      await tx.formResponse.updateMany({
        where: { respondentId: userId },
        data: { accountKey: null, submissionKey: null },
      });
      await tx.user.delete({ where: { id: userId } });
    },
    { timeout: 30_000 },
  );

  // Post-commit, best effort. The audit entry carries ids and counts only.
  void logAction({
    workspaceId: auditWorkspaceId,
    userId,
    action: "account.delete",
    entityType: "user",
    entityId: userId,
    metadata: { workspacesDeleted },
  }).catch((err) => console.error("logAction account.delete failed:", err));

  void destroyAssets(assets).catch((err) =>
    console.error("destroyAssets failed:", err),
  );
  void sendAccountDeletedEmail(user.email).catch((err) =>
    console.error("account deleted email failed:", err),
  );

  return { deleted: true };
}

type QuestionLike = { id?: unknown; label?: unknown };

function questionLabels(schema: unknown): Map<string, string> {
  const labels = new Map<string, string>();
  const sections = (schema as { sections?: unknown })?.sections;
  if (!Array.isArray(sections)) return labels;
  for (const section of sections) {
    const questions = (section as { questions?: unknown })?.questions;
    if (!Array.isArray(questions)) continue;
    for (const q of questions as QuestionLike[]) {
      if (typeof q?.id === "string") {
        labels.set(q.id, typeof q.label === "string" ? stripRichText(q.label).trim() || q.id : q.id);
      }
    }
  }
  return labels;
}

const EXPORT_RESPONSE_LIMIT = 50_000;

/** Portable JSON copy of the user's own data. Explicit selects only: no password hash, tokens or sessions. */
export async function exportAccountData(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      avatarUrl: true,
      createdAt: true,
      consentAt: true,
      consentVersion: true,
      signupSource: true,
    },
  });
  if (!user) {
    throw namedError("USER_NOT_FOUND", "User not found.");
  }

  // The user's own institution applications (never the private admin notes).
  const organisations = await prisma.organisation.findMany({
    where: { applicantUserId: userId },
    select: {
      name: true,
      type: true,
      status: true,
      createdAt: true,
      approvedAt: true,
      rejectionReason: true,
      suspensionReason: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const [memberships, forms, submitted] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { userId },
      select: {
        role: true,
        joinedAt: true,
        workspace: { select: { id: true, name: true, slug: true, type: true } },
      },
    }),
    prisma.form.findMany({
      where: { ownerId: userId, deletedAt: null },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        description: true,
        slug: true,
        status: true,
        schema: true,
        version: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.formResponse.findMany({
      where: { respondentId: userId },
      select: { id: true, formId: true, answers: true, submittedAt: true },
      take: EXPORT_RESPONSE_LIMIT,
    }),
  ]);

  const formIds = forms.map((f) => f.id);
  const received = formIds.length
    ? await prisma.formResponse.findMany({
        where: { formId: { in: formIds } },
        select: {
          id: true,
          formId: true,
          respondentEmail: true,
          answers: true,
          submittedAt: true,
        },
        orderBy: { submittedAt: "asc" },
        take: EXPORT_RESPONSE_LIMIT,
      })
    : [];

  const labelsByForm = new Map(forms.map((f) => [f.id, questionLabels(f.schema)]));

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    profile: user,
    memberships: memberships.map((m) => ({
      role: m.role,
      joinedAt: m.joinedAt,
      workspace: m.workspace,
    })),
    organisations,
    forms,
    responses: received.map((r) => {
      const labels = labelsByForm.get(r.formId);
      const answers = (r.answers ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        formId: r.formId,
        respondentEmail: r.respondentEmail,
        submittedAt: r.submittedAt,
        answers: Object.entries(answers).map(([questionId, value]) => ({
          questionId,
          question: labels?.get(questionId) ?? questionId,
          value,
        })),
      };
    }),
    responsesSubmittedByYou: submitted,
  };
}
