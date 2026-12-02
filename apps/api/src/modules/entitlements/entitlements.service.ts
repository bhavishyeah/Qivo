import prisma from "../../db/prisma.js";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import { HttpError } from "../../utils/httpError.js";
import { isPlatformAdminEmail } from "../../services/platformAdmin.js";
import { isPaymentsAllowedForOwnerEmail } from "../../services/paymentsAccess.js";
import {
  PLAN_NAMES,
  type AccountPlan,
  type Plan,
} from "./entitlements.constants.js";
import { deriveOrgBilling, type OrgBilling } from "./deriveOrgBilling.js";
import {
  computeEntitlements,
  type ComputedEntitlements,
  type Decision,
} from "./entitlements.compute.js";

export type Db = PrismaClient | Prisma.TransactionClient;
/** `email` may be omitted; it is then looked up so platform-admin bypass still works. */
export type Actor = { id: string; email?: string | undefined };

/** Injectable clock so tests (and the integration suite) can move time. */
export const clock: { now: () => Date } = { now: () => new Date() };

const SCHEDULED_ISO = "^\\d{4}-\\d{2}-\\d{2}T";

/** Serialises everything that can raise a workspace's active-form count. */
export async function lockActiveForms(tx: Db, workspaceId: string): Promise<void> {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${"active-forms:" + workspaceId}))`,
  );
}

/** Serialises workspace creation per user. */
export async function lockOwnedWorkspaces(tx: Db, userId: string): Promise<void> {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${"ws-owned:" + userId}))`,
  );
}

export async function countOwnedWorkspaces(db: Db, userId: string): Promise<number> {
  return db.workspace.count({ where: { ownerId: userId, kind: "PERSONAL" } });
}

/**
 * Active forms: PUBLISHED, or a not-yet-live form (DRAFT, APPROVED,
 * CHANGES_REQUESTED, PENDING_REVIEW) with an ISO scheduledPublishAt.
 */
export async function countActiveForms(
  db: Db,
  workspaceId: string,
  excludeFormId: string | null = null,
): Promise<number> {
  const rows = await db.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT count(*)::int AS count FROM "Form"
    WHERE "workspaceId" = ${workspaceId}
      AND "deletedAt" IS NULL
      AND (${excludeFormId}::text IS NULL OR id <> ${excludeFormId}::text)
      AND (
        status = 'PUBLISHED'
        OR (
          status IN ('DRAFT', 'APPROVED', 'CHANGES_REQUESTED', 'PENDING_REVIEW')
          AND (schema->'settings'->>'scheduledPublishAt') ~ ${SCHEDULED_ISO}
        )
      )`);
  return Number(rows[0]?.count ?? 0);
}

export function accountPlanOf(user: { passGrantedAt: Date | null } | null | undefined): AccountPlan {
  return user?.passGrantedAt ? "PASS" : "FREE";
}

interface WorkspaceContext {
  id: string;
  name: string;
  kind: "PERSONAL" | "ORGANISATION";
  ownerId: string;
  ownerEmail: string;
  ownerPassGrantedAt: Date | null;
  organisation: {
    id: string;
    name: string;
    status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
    billingStatus: "TRIAL" | "ACTIVE" | "GRACE" | "LAPSED" | "WAIVED";
    paidUntil: Date | null;
    verifiedBadge: boolean;
  } | null;
}

async function loadWorkspace(db: Db, workspaceId: string): Promise<WorkspaceContext> {
  const ws = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      name: true,
      kind: true,
      ownerId: true,
      owner: { select: { email: true, passGrantedAt: true } },
      organisation: {
        select: {
          id: true,
          name: true,
          status: true,
          billingStatus: true,
          paidUntil: true,
          verifiedBadge: true,
        },
      },
    },
  });
  if (!ws) throw new HttpError(404, "WORKSPACE_NOT_FOUND", "Workspace not found.");
  return {
    id: ws.id,
    name: ws.name,
    kind: ws.kind,
    ownerId: ws.ownerId,
    ownerEmail: ws.owner.email,
    ownerPassGrantedAt: ws.owner.passGrantedAt,
    organisation: ws.organisation,
  };
}

export interface EvaluateOptions {
  workspaceId: string | null;
  actor: Actor | null;
  now?: Date | undefined;
  excludeFormId?: string | undefined;
  withActiveForms?: boolean | undefined;
  /** Also load the actor's own plan and owned-workspace usage (account level). */
  withAccount?: boolean | undefined;
}

export interface Evaluation {
  computed: ComputedEntitlements;
  workspace: WorkspaceContext | null;
  workspacePlan: Plan;
  accountPlan: AccountPlan;
  org: OrgBilling | null;
  bypass: boolean;
  usage: { ownedWorkspaces: number; activeForms: number };
}

export async function evaluateWorkspace(db: Db, opts: EvaluateOptions): Promise<Evaluation> {
  const now = opts.now ?? clock.now();
  const workspace = opts.workspaceId ? await loadWorkspace(db, opts.workspaceId) : null;
  const needAccount = opts.withAccount === true || workspace === null;

  let accountPlan: AccountPlan = "FREE";
  let ownedWorkspaces = 0;
  let actorEmail = opts.actor?.email;
  if (opts.actor && (needAccount || actorEmail === undefined)) {
    const user = await db.user.findUnique({
      where: { id: opts.actor.id },
      select: { email: true, passGrantedAt: true },
    });
    actorEmail = actorEmail ?? user?.email;
    if (needAccount) {
      accountPlan = accountPlanOf(user);
      ownedWorkspaces = await countOwnedWorkspaces(db, opts.actor.id);
    }
  }

  let workspacePlan: Plan = workspace ? accountPlanOf({ passGrantedAt: workspace.ownerPassGrantedAt }) : accountPlan;
  let org: OrgBilling | null = null;
  const o = workspace?.organisation;
  if (workspace && workspace.kind === "ORGANISATION" && o && (o.status === "ACTIVE" || o.status === "SUSPENDED")) {
    workspacePlan = "ORGANISATION";
    org = deriveOrgBilling(o, now);
  }

  const bypass =
    isPlatformAdminEmail(actorEmail) || isPlatformAdminEmail(workspace?.ownerEmail);

  const activeForms =
    workspace && opts.withActiveForms
      ? await countActiveForms(db, workspace.id, opts.excludeFormId ?? null)
      : 0;

  const usage = { ownedWorkspaces, activeForms };
  const computed = computeEntitlements({ accountPlan, workspacePlan, org, bypass, usage });
  return { computed, workspace, workspacePlan, accountPlan, org, bypass, usage };
}

/** Plan/state view of the gated payment features, used to sanitise copied settings. */
export async function getGatedAllowance(
  db: Db,
  workspaceId: string,
  actor: Actor | null,
): Promise<{ manualUpi: boolean; razorpay: boolean }> {
  const { computed } = await evaluateWorkspace(db, { workspaceId, actor });
  return {
    manualUpi: computed.features.manualUpi.allowed,
    razorpay: computed.features.razorpay.allowed,
  };
}

export interface EntitlementsResponse {
  plan: Plan;
  planName: string;
  accountPlan: AccountPlan;
  isPlatformAdmin: boolean;
  bypass: boolean;
  workspace: { id: string; name: string; kind: "PERSONAL" | "ORGANISATION" } | null;
  organisation: { id: string; name: string; status: string; verified: boolean } | null;
  billing: {
    state: string;
    paidUntil: string | null;
    graceEndsAt: string | null;
    daysUntilDue: number | null;
  } | null;
  limits: { ownedWorkspaces: number | null; activeForms: number | null };
  usage: { ownedWorkspaces: number; activeForms: number };
  features: Record<string, { allowed: true } | { allowed: false; code: string; message: string; requiredPlan: string | null }>;
}

function publicDecision(d: Decision) {
  return d.allowed
    ? ({ allowed: true } as const)
    : ({ allowed: false, code: d.code, message: d.message, requiredPlan: d.requiredPlan } as const);
}

/**
 * Computed on every request, nothing cached. `workspaceId` must already be
 * verified as a workspace the user belongs to (the route does this); when
 * omitted the user's signup workspace is used.
 */
export async function getEntitlements(input: {
  user: Actor;
  workspaceId?: string | null | undefined;
  now?: Date | undefined;
  db?: Db | undefined;
}): Promise<EntitlementsResponse> {
  const db = input.db ?? prisma;
  const now = input.now ?? clock.now();

  let workspaceId = input.workspaceId ?? null;
  if (!workspaceId) {
    const signup = await db.workspace.findFirst({
      where: { ownerId: input.user.id, type: "PERSONAL" },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    workspaceId = signup?.id ?? null;
  }

  const ev = await evaluateWorkspace(db, {
    workspaceId,
    actor: input.user,
    now,
    withActiveForms: true,
    withAccount: true,
  });

  const features: EntitlementsResponse["features"] = {};
  for (const [key, decision] of Object.entries(ev.computed.features)) {
    features[key] = publicDecision(decision);
  }

  // Razorpay additionally needs the owner allow-list, an unchanged separate gate.
  const razorpay = ev.computed.features.razorpay;
  if (razorpay.allowed && ev.workspace && !isPaymentsAllowedForOwnerEmail(ev.workspace.ownerEmail)) {
    features.razorpay = {
      allowed: false,
      code: "PAYMENTS_NOT_ALLOWED",
      message:
        "Online payments aren't available for your workspace. You can collect payments with the manual UPI option instead.",
      requiredPlan: null,
    };
  }

  const o = ev.workspace?.organisation ?? null;
  return {
    plan: ev.workspacePlan,
    planName: PLAN_NAMES[ev.workspacePlan],
    accountPlan: ev.accountPlan,
    isPlatformAdmin: isPlatformAdminEmail(input.user.email),
    bypass: ev.bypass,
    workspace: ev.workspace
      ? { id: ev.workspace.id, name: ev.workspace.name, kind: ev.workspace.kind }
      : null,
    organisation: o
      ? { id: o.id, name: o.name, status: o.status, verified: o.status === "ACTIVE" && o.verifiedBadge }
      : null,
    billing: ev.org
      ? {
          state: ev.org.state,
          paidUntil: ev.org.paidUntil ? ev.org.paidUntil.toISOString() : null,
          graceEndsAt: ev.org.graceEndsAt ? ev.org.graceEndsAt.toISOString() : null,
          daysUntilDue:
            ev.org.msToDue === null ? null : Math.ceil(ev.org.msToDue / 86_400_000),
        }
      : null,
    limits: ev.computed.limits,
    usage: ev.usage,
    features,
  };
}
