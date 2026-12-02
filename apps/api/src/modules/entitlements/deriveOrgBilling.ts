import { GRACE_DAYS, MS_PER_DAY } from "./entitlements.constants.js";

export type OrgBillingState =
  | "NONE"
  | "TRIAL"
  | "ACTIVE"
  | "GRACE"
  | "LAPSED"
  | "WAIVED"
  | "SUSPENDED";

export interface OrgBillingInput {
  status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
  billingStatus: "TRIAL" | "ACTIVE" | "GRACE" | "LAPSED" | "WAIVED";
  paidUntil: Date | null;
}

export interface OrgBilling {
  state: OrgBillingState;
  paidUntil: Date | null;
  graceEndsAt: Date | null;
  /** Milliseconds until paidUntil (negative once past). null when no date. */
  msToDue: number | null;
  /** True when the organisation workspace is allowed to do everything. */
  fullAccess: boolean;
}

/**
 * Pure: turns the stored organisation row into a billing state. The stored
 * `billingStatus` is only a label (TRIAL / ACTIVE / WAIVED are meaningful;
 * GRACE and LAPSED are never trusted). Evaluation order, first match wins:
 * not approved -> NONE; SUSPENDED; WAIVED; null paidUntil -> open TRIAL;
 * now <= paidUntil -> TRIAL/ACTIVE; now <= paidUntil + GRACE_DAYS -> GRACE;
 * otherwise LAPSED.
 */
export function deriveOrgBilling(org: OrgBillingInput, now: Date): OrgBilling {
  const paidUntil = org.paidUntil ?? null;
  const graceEndsAt = paidUntil
    ? new Date(paidUntil.getTime() + GRACE_DAYS * MS_PER_DAY)
    : null;
  const msToDue = paidUntil ? paidUntil.getTime() - now.getTime() : null;
  const make = (state: OrgBillingState, fullAccess: boolean): OrgBilling => ({
    state,
    paidUntil,
    graceEndsAt,
    msToDue,
    fullAccess,
  });

  if (org.status === "PENDING" || org.status === "REJECTED") return make("NONE", false);
  if (org.status === "SUSPENDED") return make("SUSPENDED", false);
  if (org.billingStatus === "WAIVED") return make("WAIVED", true);
  if (!paidUntil || !graceEndsAt) return make("TRIAL", true);
  const t = now.getTime();
  if (t <= paidUntil.getTime()) {
    return make(org.billingStatus === "TRIAL" ? "TRIAL" : "ACTIVE", true);
  }
  if (t <= graceEndsAt.getTime()) return make("GRACE", true);
  return make("LAPSED", false);
}
