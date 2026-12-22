import prisma from "../../db/prisma.js";
import { createNotification } from "../notifications/notification.service.js";
import { sendAdminBillingDigestEmail } from "../../services/email.js";
import { getPlatformAdminEmails } from "../../services/platformAdmin.js";
import { clock } from "../entitlements/entitlements.service.js";
import { getBillingOverview, type BillingSummary } from "./adminBilling.service.js";

/**
 * Weekly billing digest for platform admins. Idempotent per ISO week: every
 * digest notification stores `digestKey` ("2026-W24") in its metadata and a
 * recipient who already has that key is skipped, so a restart, a second
 * instance or a retry never produces a duplicate. The email is best-effort.
 */

/** ISO 8601 week key in UTC, e.g. "2026-W24". */
export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export interface DigestCounts {
  summary: BillingSummary;
  renewals: number;
  lapsed: number;
}

export function digestCopy(c: DigestCounts): { title: string; message: string } {
  const s = c.summary.states;
  return {
    title: "Weekly billing digest",
    message:
      `${c.renewals} renewal(s) due in the next 14 days, ${s.GRACE} in grace, ${s.LAPSED} lapsed. ` +
      `${s.ACTIVE} active institution(s) (estimated Rs ${c.summary.estimatedMrrInr}/month), ` +
      `${c.summary.newPassPurchases30d} new Pass purchase(s) in the last 30 days.`,
  };
}

/** Sends this week's digest to every platform admin who has not had it yet. Returns recipients notified. */
export async function runWeeklyAdminDigest(now: Date = clock.now()): Promise<number> {
  const emails = getPlatformAdminEmails();
  if (emails.length === 0) return 0;
  const key = isoWeekKey(now);

  const admins = await prisma.user.findMany({
    where: { OR: emails.map((email) => ({ email: { equals: email, mode: "insensitive" as const } })) },
    select: { id: true, email: true },
  });
  if (admins.length === 0) return 0;

  const already = await prisma.notification.findMany({
    where: {
      userId: { in: admins.map((a) => a.id) },
      type: "ADMIN_DIGEST",
      metadata: { path: ["digestKey"], equals: key },
    },
    select: { userId: true },
  });
  const done = new Set(already.map((n) => n.userId));
  const pending = admins.filter((a) => !done.has(a.id));
  if (pending.length === 0) return 0;

  const overview = await getBillingOverview(now);
  const counts: DigestCounts = { summary: overview.summary, renewals: overview.renewals.length, lapsed: overview.lapsed.length };
  const copy = digestCopy(counts);

  let sent = 0;
  for (const admin of pending) {
    try {
      await createNotification({
        userId: admin.id,
        type: "ADMIN_DIGEST",
        title: copy.title,
        message: copy.message,
        metadata: { digestKey: key, states: overview.summary.states, renewals: counts.renewals, lapsed: counts.lapsed },
      });
      sent += 1;
    } catch (err) {
      console.error("[admin-digest] notification failed:", err);
      continue;
    }
    // Best-effort: never lets an email problem reach the worker.
    try {
      await sendAdminBillingDigestEmail(admin.email, counts);
    } catch (err) {
      console.error("[admin-digest] email failed:", err);
    }
  }
  return sent;
}

let lastRun = 0;
const THROTTLE_MS = 60 * 60 * 1000;

/** Called from the scheduler tick; checks at most once an hour. */
export async function throttledWeeklyAdminDigest(): Promise<number> {
  const t = Date.now();
  if (t - lastRun < THROTTLE_MS) return 0;
  lastRun = t;
  return runWeeklyAdminDigest();
}
