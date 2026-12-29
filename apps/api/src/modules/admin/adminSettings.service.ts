import { z } from "zod";
import prisma from "../../db/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { PLATFORM_AUDIT_WORKSPACE_ID } from "../entitlements/entitlements.constants.js";
import {
  RESPONDENT_SIGNIN_KEY,
  parsePlatformRespondentSignin,
  type PlatformRespondentSignin,
} from "../forms/respondentSignin.js";
import { getSigninFunnel } from "../forms/signinAnalytics.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Strict body: unknown keys are rejected and at least one field is required. */
export const respondentSigninPatchSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
    requireVerifiedEmail: z.boolean().optional(),
  })
  .refine((v) => v.enabled !== undefined || v.requireVerifiedEmail !== undefined, {
    message: "Provide at least one setting to change.",
  });

export type RespondentSigninPatch = z.infer<typeof respondentSigninPatchSchema>;

async function readState() {
  const row = await prisma.platformSetting.findUnique({ where: { key: RESPONDENT_SIGNIN_KEY } });
  const value = parsePlatformRespondentSignin(row?.value);
  let updatedBy: { email: string } | null = null;
  if (row?.updatedById) {
    const user = await prisma.user.findUnique({
      where: { id: row.updatedById },
      select: { email: true },
    });
    if (user) updatedBy = { email: user.email };
  }
  return { ...value, updatedAt: row ? row.updatedAt.toISOString() : null, updatedBy };
}

/** Switch state plus the 30-day sign-in funnel and respondent account totals. */
export async function getRespondentSigninAdmin(now: Date = new Date()) {
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const [state, funnel, respondentAccounts, respondentAccounts30d] = await Promise.all([
    readState(),
    getSigninFunnel({ from: since, now }),
    prisma.user.count({ where: { signupSource: "form" } }),
    prisma.user.count({ where: { signupSource: "form", createdAt: { gte: since } } }),
  ]);
  return { ...state, funnel30d: funnel, respondentAccounts, respondentAccounts30d };
}

/**
 * Updates the platform switch. One transaction: an advisory lock first (a row
 * lock cannot serialize writers while the row is absent), then the current
 * value is read for an accurate `before`, the upsert runs, and the audit entry
 * is written in the SAME transaction. A failed audit write fails the change,
 * so the switch can never change unlogged.
 */
export async function updateRespondentSigninAdmin(adminId: string, patch: RespondentSigninPatch) {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('platform-setting:respondentSignin'))`,
    );
    const existing = await tx.platformSetting.findUnique({ where: { key: RESPONDENT_SIGNIN_KEY } });
    const before: PlatformRespondentSignin = parsePlatformRespondentSignin(existing?.value);
    const after: PlatformRespondentSignin = {
      enabled: patch.enabled ?? before.enabled,
      requireVerifiedEmail: patch.requireVerifiedEmail ?? before.requireVerifiedEmail,
    };
    await tx.platformSetting.upsert({
      where: { key: RESPONDENT_SIGNIN_KEY },
      create: { key: RESPONDENT_SIGNIN_KEY, value: after, updatedById: adminId, updatedAt: new Date() },
      update: { value: after, updatedById: adminId, updatedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
        userId: adminId,
        action: "PLATFORM_RESPONDENT_SIGNIN_UPDATED",
        entityType: "PlatformSetting",
        entityId: RESPONDENT_SIGNIN_KEY,
        metadata: { before, after },
      },
    });
  });
  return getRespondentSigninAdmin();
}
