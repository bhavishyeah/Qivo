import { neutralizeFormula } from "./manualUpi";

export type BillingStateKey = "TRIAL" | "ACTIVE" | "GRACE" | "LAPSED" | "WAIVED";

export type BillingRow = {
  organisationId: string;
  organisation: string;
  ownerEmail: string;
  paidUntil: string;
  billingState: string;
  days: number;
};

export type BillingOverview = {
  generatedAt: string;
  summary: {
    states: Record<BillingStateKey, number>;
    suspended: number;
    passHolders: number;
    estimatedMrrInr: number;
    newPassPurchases30d: number;
  };
  renewals: BillingRow[];
  lapsed: BillingRow[];
};

export const BILLING_STATE_ORDER: BillingStateKey[] = ["TRIAL", "ACTIVE", "GRACE", "LAPSED", "WAIVED"];

const STATE_LABELS: Record<string, string> = {
  TRIAL: "Trial",
  ACTIVE: "Active",
  GRACE: "Grace",
  LAPSED: "Lapsed",
  WAIVED: "Waived",
};

export function billingStateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}

function cell(value: unknown): string {
  return `"${neutralizeFormula(String(value ?? "")).replaceAll('"', '""')}"`;
}

function toCsv(header: string[], rows: (string | number)[][]): string {
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

/** CSV for the "Upcoming renewals" table. Formula-leading cells are neutralised. */
export function renewalsCsv(rows: BillingRow[]): string {
  return toCsv(
    ["Organisation", "Owner email", "Paid until", "Days left", "Billing state"],
    rows.map((r) => [r.organisation, r.ownerEmail, r.paidUntil.slice(0, 10), r.days, billingStateLabel(r.billingState)]),
  );
}

/** CSV for the "Lapsed and in grace" table. */
export function lapsedCsv(rows: BillingRow[]): string {
  return toCsv(
    ["Organisation", "Owner email", "Paid until", "Days overdue", "Billing state"],
    rows.map((r) => [r.organisation, r.ownerEmail, r.paidUntil.slice(0, 10), r.days, billingStateLabel(r.billingState)]),
  );
}

/** Both tables in one file, separated by a titled blank-line block. */
export function billingCsv(o: Pick<BillingOverview, "renewals" | "lapsed">): string {
  return `${cell("Upcoming renewals")}\r\n${renewalsCsv(o.renewals)}\r\n\r\n${cell("Lapsed and in grace")}\r\n${lapsedCsv(o.lapsed)}\r\n`;
}
