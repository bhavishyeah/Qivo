import { Prisma } from "../../generated/prisma/client.js";
import prisma from "../../db/prisma.js";
import { deriveOrgBilling, type OrgBillingState } from "../entitlements/deriveOrgBilling.js";
import { GRACE_DAYS, MS_PER_DAY, ORG_MONTHLY_PRICE_INR } from "../entitlements/entitlements.constants.js";

/**
 * Founder billing view for the platform admin panel. All aggregates are single
 * queries (one raw GROUP BY for states, one count for Pass purchases, two
 * bounded lists that join the owner in the same query), so there is no N+1.
 */

export const RENEWAL_WINDOW_DAYS = 14;
export const PASS_PURCHASE_WINDOW_DAYS = 30;
export const BILLING_TABLE_LIMIT = 200;

export const BILLING_STATES = ["TRIAL", "ACTIVE", "GRACE", "LAPSED", "WAIVED"] as const;
export type BillingStateKey = (typeof BILLING_STATES)[number];

export interface BillingSummary {
  states: Record<BillingStateKey, number>;
  suspended: number;
  passHolders: number;
  /** Estimate only: ACTIVE institutions x the list price. Nothing is charged yet. */
  estimatedMrrInr: number;
  newPassPurchases30d: number;
}

export interface BillingRow {
  organisationId: string;
  organisation: string;
  ownerEmail: string;
  paidUntil: string;
  billingState: OrgBillingState;
  /** Whole days until paidUntil (renewals) or since it passed (lapsed). */
  days: number;
}

export interface BillingOverview {
  generatedAt: string;
  summary: BillingSummary;
  renewals: BillingRow[];
  lapsed: BillingRow[];
}

/**
 * One GROUP BY that mirrors deriveOrgBilling's evaluation order for approved
 * (ACTIVE or SUSPENDED) organisations.
 */
async function countStates(now: Date): Promise<{ states: Record<BillingStateKey, number>; suspended: number }> {
  const graceCutoff = new Date(now.getTime() - GRACE_DAYS * MS_PER_DAY);
  const rows = await prisma.$queryRaw<{ state: string; n: number }[]>(Prisma.sql`
    SELECT CASE
             WHEN "status" = 'SUSPENDED' THEN 'SUSPENDED'
             WHEN "billingStatus" = 'WAIVED' THEN 'WAIVED'
             WHEN "paidUntil" IS NULL THEN 'TRIAL'
             WHEN "paidUntil" >= ${now} AND "billingStatus" = 'TRIAL' THEN 'TRIAL'
             WHEN "paidUntil" >= ${now} THEN 'ACTIVE'
             WHEN "paidUntil" >= ${graceCutoff} THEN 'GRACE'
             ELSE 'LAPSED'
           END AS state,
           count(*)::int AS n
    FROM "Organisation"
    WHERE "status" IN ('ACTIVE', 'SUSPENDED')
    GROUP BY 1`);
  const states: Record<BillingStateKey, number> = { TRIAL: 0, ACTIVE: 0, GRACE: 0, LAPSED: 0, WAIVED: 0 };
  let suspended = 0;
  for (const row of rows) {
    if (row.state === "SUSPENDED") suspended = row.n;
    else if ((BILLING_STATES as readonly string[]).includes(row.state)) states[row.state as BillingStateKey] = row.n;
  }
  return { states, suspended };
}

const rowSelect = {
  id: true,
  name: true,
  status: true,
  billingStatus: true,
  paidUntil: true,
  applicant: { select: { email: true } },
} satisfies Prisma.OrganisationSelect;

type OrgRow = Prisma.OrganisationGetPayload<{ select: typeof rowSelect }>;

function toRow(org: OrgRow, now: Date, days: number): BillingRow {
  return {
    organisationId: org.id,
    organisation: org.name,
    ownerEmail: org.applicant.email,
    paidUntil: (org.paidUntil as Date).toISOString(),
    billingState: deriveOrgBilling(org, now).state,
    days,
  };
}

export async function getBillingOverview(now: Date = new Date()): Promise<BillingOverview> {
  const horizon = new Date(now.getTime() + RENEWAL_WINDOW_DAYS * MS_PER_DAY);
  const purchaseSince = new Date(now.getTime() - PASS_PURCHASE_WINDOW_DAYS * MS_PER_DAY);
  const billable = { status: "ACTIVE" as const, billingStatus: { not: "WAIVED" as const } };

  const [counts, passHolders, newPassPurchases30d, renewalOrgs, lapsedOrgs] = await Promise.all([
    countStates(now),
    prisma.user.count({ where: { passGrantedAt: { not: null } } }),
    prisma.user.count({ where: { passSource: "PURCHASE", passGrantedAt: { gte: purchaseSince } } }),
    prisma.organisation.findMany({
      where: { ...billable, paidUntil: { gte: now, lte: horizon } },
      select: rowSelect,
      orderBy: { paidUntil: "asc" },
      take: BILLING_TABLE_LIMIT,
    }),
    prisma.organisation.findMany({
      where: { ...billable, paidUntil: { lt: now } },
      select: rowSelect,
      orderBy: { paidUntil: "desc" },
      take: BILLING_TABLE_LIMIT,
    }),
  ]);

  return {
    generatedAt: now.toISOString(),
    summary: {
      ...counts,
      passHolders,
      estimatedMrrInr: counts.states.ACTIVE * ORG_MONTHLY_PRICE_INR,
      newPassPurchases30d,
    },
    renewals: renewalOrgs.map((o) =>
      toRow(o, now, Math.max(0, Math.ceil(((o.paidUntil as Date).getTime() - now.getTime()) / MS_PER_DAY))),
    ),
    lapsed: lapsedOrgs.map((o) =>
      toRow(o, now, Math.max(0, Math.floor((now.getTime() - (o.paidUntil as Date).getTime()) / MS_PER_DAY))),
    ),
  };
}
