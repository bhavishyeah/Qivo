/**
 * Every plan number and name lives here so a limit change is a one-line edit.
 * `null` means unlimited.
 */
export const GRACE_DAYS = 3;
export const MS_PER_DAY = 86_400_000;
export const BILLING_NOTICE_LEAD_DAYS = 7;
export const DEFAULT_TRIAL_DAYS = 30;
export const EXTEND_PRESET_DAYS = [30, 365] as const;

// Display only. Billing is not live; nothing charges these amounts yet.
export const PASS_PRICE_INR = 99;
export const ORG_MONTHLY_PRICE_INR = 99;

export type AccountPlan = "FREE" | "PASS";
export type Plan = AccountPlan | "ORGANISATION";

export const PLAN_NAMES: Record<Plan, string> = {
  FREE: "Qivo Free",
  PASS: "Qivo Pass",
  ORGANISATION: "Qivo for Institutions",
};

export interface PlanLimits {
  ownedWorkspaces: number | null;
  activeForms: number | null;
  manualUpi: boolean;
  razorpay: boolean;
  webhooks: boolean;
  members: number | null;
}

export const LIMITS: Record<Plan, PlanLimits> = {
  FREE: { ownedWorkspaces: 1, activeForms: 4, manualUpi: false, razorpay: false, webhooks: false, members: null },
  PASS: { ownedWorkspaces: 3, activeForms: 200, manualUpi: true, razorpay: true, webhooks: true, members: null },
  ORGANISATION: { ownedWorkspaces: null, activeForms: 1000, manualUpi: true, razorpay: true, webhooks: true, members: null },
};

export const APPLICATIONS_PER_DAY = 3;
export const ORG_FORMS_TO_MOVE_MAX = 100;
export const ADMIN_PAGE_SIZE_MAX = 50;
export const PLATFORM_AUDIT_WORKSPACE_ID = "platform";
