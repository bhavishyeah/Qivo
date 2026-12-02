import { HttpError } from "../../utils/httpError.js";
import type { Decision, FeatureKey } from "./entitlements.compute.js";
import {
  evaluateWorkspace,
  type Actor,
  type Db,
} from "./entitlements.service.js";

/** HTTP 403 raised when a plan limit, plan feature or organisation state blocks an action. */
export class EntitlementError extends HttpError {
  constructor(denied: Extract<Decision, { allowed: false }>) {
    super(403, denied.code, denied.message, {
      feature: denied.feature,
      requiredPlan: denied.requiredPlan,
      limit: denied.limit,
      usage: denied.usage,
    });
  }
}

function throwIfDenied(decision: Decision): void {
  if (!decision.allowed) throw new EntitlementError(decision);
}

/** Caller must hold the 'ws-owned' lock (lockOwnedWorkspaces) inside a transaction. */
export async function assertCanCreateWorkspace(db: Db, actor: Actor): Promise<void> {
  const { computed } = await evaluateWorkspace(db, { workspaceId: null, actor });
  throwIfDenied(computed.features.createWorkspace);
}

/**
 * Caller must hold the active-forms lock for this workspace inside the same
 * transaction. `formId` is excluded from the count so a form that already
 * counts is never double counted.
 */
export async function assertCanPublish(
  db: Db,
  input: { workspaceId: string; formId: string; actor: Actor | null; now?: Date },
): Promise<void> {
  const { computed } = await evaluateWorkspace(db, {
    workspaceId: input.workspaceId,
    actor: input.actor,
    excludeFormId: input.formId,
    now: input.now,
    withActiveForms: true,
  });
  throwIfDenied(computed.features.publishForm);
}

/** Plan/state check for enabling manual UPI, Razorpay or webhooks. */
export async function assertCanUseFeature(
  db: Db,
  workspaceId: string,
  feature: "manualUpi" | "razorpay" | "webhooks",
  actor: Actor | null,
): Promise<void> {
  const { computed } = await evaluateWorkspace(db, { workspaceId, actor });
  throwIfDenied(computed.features[feature]);
}

/** Blocks only organisation workspaces that are LAPSED or SUSPENDED. */
export async function assertWorkspaceWritable(
  db: Db,
  workspaceId: string,
  actor: Actor | null,
  feature: Extract<FeatureKey, "createForm" | "inviteMember"> = "createForm",
): Promise<void> {
  const { computed } = await evaluateWorkspace(db, { workspaceId, actor });
  throwIfDenied(computed.features[feature]);
}
