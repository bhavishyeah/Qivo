import {
  LIMITS,
  PLAN_NAMES,
  type AccountPlan,
  type Plan,
} from "./entitlements.constants.js";
import type { OrgBilling } from "./deriveOrgBilling.js";

export type FeatureKey =
  | "createWorkspace"
  | "createForm"
  | "publishForm"
  | "manualUpi"
  | "razorpay"
  | "webhooks"
  | "inviteMember";

export type DenyCode =
  | "PLAN_LIMIT_REACHED"
  | "FEATURE_NOT_IN_PLAN"
  | "ORG_LAPSED"
  | "ORG_SUSPENDED"
  | "PAYMENTS_NOT_ALLOWED";

export type RequiredPlan = "PASS" | "ORGANISATION" | null;

export type Decision =
  | { allowed: true }
  | {
      allowed: false;
      code: DenyCode;
      message: string;
      requiredPlan: RequiredPlan;
      feature: FeatureKey;
      limit: number | null;
      usage: number | null;
    };

export interface ComputeInput {
  /** The acting account's own plan (used for the account-level workspace limit). */
  accountPlan: AccountPlan;
  /** The plan that governs the evaluated workspace. */
  workspacePlan: Plan;
  /** Derived billing, present when workspacePlan is ORGANISATION. */
  org: OrgBilling | null;
  /** Platform admin (actor or workspace owner): every limit and plan check passes. */
  bypass: boolean;
  usage: { ownedWorkspaces: number; activeForms: number };
}

export interface ComputedEntitlements {
  limits: { ownedWorkspaces: number | null; activeForms: number | null };
  features: Record<FeatureKey, Decision>;
}

const ALLOW: Decision = { allowed: true };

function deny(
  feature: FeatureKey,
  code: DenyCode,
  message: string,
  requiredPlan: RequiredPlan,
  limit: number | null,
  usage: number | null,
): Decision {
  return { allowed: false, code, message, requiredPlan, feature, limit, usage };
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * Pure plan x feature x billing-state matrix. Check order: admin bypass, then
 * organisation state, then plan feature, then numeric limit.
 */
export function computeEntitlements(input: ComputeInput): ComputedEntitlements {
  const { accountPlan, workspacePlan, org, bypass, usage } = input;
  const wsLimits = LIMITS[workspacePlan];
  const acctLimits = LIMITS[accountPlan];

  const orgBlock = (feature: FeatureKey): Decision | null => {
    if (bypass || workspacePlan !== "ORGANISATION" || !org) return null;
    if (org.state === "SUSPENDED") {
      return deny(
        feature,
        "ORG_SUSPENDED",
        "This institution workspace is suspended. Your forms and responses are safe. Please contact Qivo support.",
        null,
        null,
        null,
      );
    }
    if (org.state === "LAPSED") {
      return deny(
        feature,
        "ORG_LAPSED",
        "Your institution plan has lapsed, so new forms, publishing, payments, webhooks and invites are paused. Your published forms are still live and your responses are safe.",
        "ORGANISATION",
        null,
        null,
      );
    }
    return null;
  };

  const planFeature = (feature: "manualUpi" | "razorpay" | "webhooks", label: string): Decision => {
    const blocked = orgBlock(feature);
    if (blocked) return blocked;
    if (bypass || wsLimits[feature]) return ALLOW;
    return deny(
      feature,
      "FEATURE_NOT_IN_PLAN",
      `${label} needs Qivo Pass or an institution account. Forms that already use it keep working.`,
      "PASS",
      null,
      null,
    );
  };

  const writable = (feature: FeatureKey): Decision => orgBlock(feature) ?? ALLOW;

  const publishForm = (): Decision => {
    const blocked = orgBlock("publishForm");
    if (blocked) return blocked;
    const limit = wsLimits.activeForms;
    if (bypass || limit === null || usage.activeForms < limit) return ALLOW;
    const message =
      workspacePlan === "FREE"
        ? `Free accounts can have ${limit} live forms. Qivo Pass lifts this. Your existing forms keep working.`
        : `This workspace has reached its limit of ${limit} live forms. Close or unpublish one to publish another.`;
    return deny(
      "publishForm",
      "PLAN_LIMIT_REACHED",
      message,
      workspacePlan === "FREE" ? "PASS" : null,
      limit,
      usage.activeForms,
    );
  };

  const createWorkspace = (): Decision => {
    const limit = acctLimits.ownedWorkspaces;
    if (bypass || limit === null || usage.ownedWorkspaces < limit) return ALLOW;
    const message =
      accountPlan === "FREE"
        ? `Free accounts include ${limit} ${plural(limit, "workspace", "workspaces")}. Qivo Pass lets you have more, and institutions get their own workspace. Your existing workspaces keep working.`
        : `You have reached the limit of ${limit} workspaces on ${PLAN_NAMES[accountPlan]}.`;
    return deny(
      "createWorkspace",
      "PLAN_LIMIT_REACHED",
      message,
      accountPlan === "FREE" ? "PASS" : null,
      limit,
      usage.ownedWorkspaces,
    );
  };

  return {
    limits: {
      ownedWorkspaces: bypass ? null : acctLimits.ownedWorkspaces,
      activeForms: bypass ? null : wsLimits.activeForms,
    },
    features: {
      createWorkspace: createWorkspace(),
      createForm: writable("createForm"),
      publishForm: publishForm(),
      manualUpi: planFeature("manualUpi", "Manual UPI payments"),
      razorpay: planFeature("razorpay", "Online payments"),
      webhooks: planFeature("webhooks", "Webhooks"),
      inviteMember: writable("inviteMember"),
    },
  };
}
