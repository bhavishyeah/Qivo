import prisma from "../../db/prisma.js";
import { createNotification } from "../notifications/notification.service.js";
import { sendBillingNoticeEmail } from "../../services/email.js";
import { BILLING_NOTICE_LEAD_DAYS, MS_PER_DAY } from "./entitlements.constants.js";
import { deriveOrgBilling } from "./deriveOrgBilling.js";
import { clock } from "./entitlements.service.js";

/**
 * Billing notice sweep. Runs on the 60 s scheduler tick but is throttled to
 * once per 10 minutes. One notice per organisation per phase; the claim is an
 * atomic conditional update keyed `${kind}:${paidUntil date}` so a renewal or
 * an admin billing edit (which resets the column) starts a fresh cycle.
 */

type NoticeKind = "DUE_SOON" | "GRACE" | "LAPSED";

interface NoticeCopy {
  title: string;
  message: string;
}

function copyFor(kind: NoticeKind, org: { paidUntil: Date | null; graceEndsAt: Date | null }, name: string): NoticeCopy {
  const d = (x: Date | null) =>
    x ? x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
  switch (kind) {
    case "DUE_SOON":
      return {
        title: "Institution plan due soon",
        message: `Your institution plan period for "${name}" ends on ${d(org.paidUntil)}. Please contact the Qivo team to extend it. Billing opens soon.`,
      };
    case "GRACE":
      return {
        title: "Institution plan past due",
        message: `Your institution plan for "${name}" is past due. Everything keeps working until ${d(org.graceEndsAt)}.`,
      };
    case "LAPSED":
      return {
        title: "Institution plan lapsed",
        message: `Your institution plan for "${name}" has lapsed. Creating new forms and enabling payments is paused. Your published forms are still live and your responses are safe.`,
      };
  }
}

export async function runBillingNoticeSweep(now: Date = clock.now()): Promise<number> {
  // Long-lapsed organisations already had their notice; only look 30 days back.
  const since = new Date(now.getTime() - 30 * MS_PER_DAY);
  const soon = new Date(now.getTime() + BILLING_NOTICE_LEAD_DAYS * MS_PER_DAY);

  const candidates = await prisma.organisation.findMany({
    where: {
      status: "ACTIVE",
      billingStatus: { not: "WAIVED" },
      paidUntil: { not: null, lte: soon, gte: since },
    },
    include: { workspace: { select: { id: true, name: true } } },
  });

  let sent = 0;
  for (const org of candidates) {
    try {
      const billing = deriveOrgBilling(org, now);
      let kind: NoticeKind | null = null;
      if (billing.state === "LAPSED") kind = "LAPSED";
      else if (billing.state === "GRACE") kind = "GRACE";
      else if (org.paidUntil && org.paidUntil <= soon) kind = "DUE_SOON";
      if (!kind || !org.paidUntil) continue;

      const key = `${kind}:${org.paidUntil.toISOString().slice(0, 10)}`;
      if (org.lastBillingNoticeKind === key) continue;

      // Atomic claim: only this sweep moves null/old-key -> key.
      const claim = await prisma.organisation.updateMany({
        where: {
          id: org.id,
          OR: [{ lastBillingNoticeKind: null }, { lastBillingNoticeKind: { not: key } }],
        },
        data: { lastBillingNoticeKind: key },
      });
      if (claim.count === 0) continue;

      const recipients = org.workspaceId
        ? await prisma.workspaceMember.findMany({
            where: { workspaceId: org.workspaceId, role: { in: ["OWNER", "ADMIN"] } },
            select: { user: { select: { id: true, email: true, name: true } } },
          })
        : [];
      if (recipients.length === 0) continue;

      const copy = copyFor(kind, { paidUntil: org.paidUntil, graceEndsAt: billing.graceEndsAt }, org.name);
      const results = await Promise.allSettled(
        recipients.map(async (r) => {
          await createNotification({
            userId: r.user.id,
            type: "BILLING_NOTICE",
            title: copy.title,
            message: copy.message,
            metadata: { organisationId: org.id, kind, paidUntil: org.paidUntil?.toISOString() ?? null },
          });
          await sendBillingNoticeEmail(r.user.email, {
            kind,
            orgName: org.name,
            paidUntil: org.paidUntil,
            graceEndsAt: billing.graceEndsAt,
          });
        }),
      );

      if (results.every((r) => r.status === "rejected")) {
        // Every insert failed: roll the claim back to the previous value so the
        // next tick retries. Conditional so a newer claim is never overwritten.
        await prisma.organisation.updateMany({
          where: { id: org.id, lastBillingNoticeKind: key },
          data: { lastBillingNoticeKind: org.lastBillingNoticeKind },
        });
        continue;
      }
      sent += 1;
    } catch (err) {
      // One bad organisation never stops the sweep.
      console.error(`[billing-notice] failed for org ${org.id}:`, err);
    }
  }
  return sent;
}

let lastRun = 0;
const THROTTLE_MS = 10 * 60 * 1000;

/** Called from the publish sweep tick; runs at most once per 10 minutes. */
export async function throttledBillingNoticeSweep(): Promise<number> {
  const t = Date.now();
  if (t - lastRun < THROTTLE_MS) return 0;
  lastRun = t;
  return runBillingNoticeSweep();
}
