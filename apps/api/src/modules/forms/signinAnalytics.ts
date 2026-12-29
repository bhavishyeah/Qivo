import prisma from "../../db/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";

/**
 * Funnel events for the respondent sign-in prompt, stored in FormAnalytics with
 * `metadata.attemptId` (a random id minted by the browser, not linked to a
 * person). Counting is by DISTINCT attemptId, so repeated presses cannot inflate
 * any step. Client events are allow-listed; `signin_complete` is only ever
 * written here, by the server, from an auth endpoint.
 */
export const CLIENT_SIGNIN_EVENTS = ["signin_prompt", "signin_dismiss"] as const;
export type ClientSigninEvent = (typeof CLIENT_SIGNIN_EVENTS)[number];

async function findPublishedFormId(slug: string): Promise<string | null> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED" },
    select: { id: true },
  });
  return form?.id ?? null;
}

/** Fire-and-forget: analytics must never break a sign-in or a form load. */
export function recordSigninComplete(input: {
  formSlug?: string;
  attemptId?: string;
  method: "password" | "google" | "consent";
  newAccount: boolean;
}): void {
  if (!input.formSlug || !input.attemptId) return;
  const { formSlug, attemptId, method, newAccount } = input;
  void (async () => {
    const formId = await findPublishedFormId(formSlug);
    if (!formId) return;
    await prisma.formAnalytics.create({
      data: { formId, event: "signin_complete", metadata: { attemptId, method, newAccount } },
    });
  })().catch((err) => console.error("formAnalytics signin_complete tracking failed:", err));
}

export type SigninFunnel = {
  prompted: number;
  dismissed: number;
  completed: number;
  abandoned: number;
  inProgress: number;
};

/** Prompts younger than this are "in progress", never abandoned (pending-record lifetime). */
export const SIGNIN_MATURITY_MS = 6 * 60 * 60 * 1000;

/**
 * Sign-in funnel by DISTINCT attemptId. `abandoned` covers only a mature cohort
 * (first prompt at least 6 hours old) with no `signin_complete` at ANY later
 * time, so an active prompt or a completion just after a window edge is never
 * counted as abandoned. Pass no formId for platform-wide counts.
 */
export async function getSigninFunnel(opts: {
  formId?: string;
  from?: Date;
  to?: Date;
  now?: Date;
}): Promise<SigninFunnel> {
  const now = opts.now ?? new Date();
  const matureBefore = new Date(now.getTime() - SIGNIN_MATURITY_MS);
  const formFilter = opts.formId ? Prisma.sql`AND "formId" = ${opts.formId}` : Prisma.empty;
  const fromFilter = opts.from ? Prisma.sql`AND "createdAt" >= ${opts.from}` : Prisma.empty;
  const toFilter = opts.to ? Prisma.sql`AND "createdAt" <= ${opts.to}` : Prisma.empty;
  const rows = await prisma.$queryRaw<
    Array<{
      prompted: bigint;
      dismissed: bigint;
      completed: bigint;
      abandoned: bigint;
      in_progress: bigint;
    }>
  >(Prisma.sql`
    WITH prompts AS (
      SELECT "formId", metadata->>'attemptId' AS attempt, MIN("createdAt") AS first_at
      FROM "FormAnalytics"
      WHERE event = 'signin_prompt' AND metadata->>'attemptId' IS NOT NULL
        ${formFilter} ${fromFilter} ${toFilter}
      GROUP BY "formId", metadata->>'attemptId'
    ),
    done AS (
      SELECT DISTINCT "formId", metadata->>'attemptId' AS attempt
      FROM "FormAnalytics"
      WHERE event = 'signin_complete' AND metadata->>'attemptId' IS NOT NULL ${formFilter}
    ),
    dismissed AS (
      SELECT DISTINCT "formId", metadata->>'attemptId' AS attempt
      FROM "FormAnalytics"
      WHERE event = 'signin_dismiss' AND metadata->>'attemptId' IS NOT NULL
        ${formFilter} ${fromFilter} ${toFilter}
    )
    SELECT
      (SELECT count(*) FROM prompts)::bigint AS prompted,
      (SELECT count(*) FROM dismissed)::bigint AS dismissed,
      (SELECT count(*) FROM prompts p JOIN done d ON d."formId" = p."formId" AND d.attempt = p.attempt)::bigint AS completed,
      (SELECT count(*) FROM prompts p
         WHERE p.first_at <= ${matureBefore}
           AND NOT EXISTS (SELECT 1 FROM done d WHERE d."formId" = p."formId" AND d.attempt = p.attempt))::bigint AS abandoned,
      (SELECT count(*) FROM prompts p
         WHERE p.first_at > ${matureBefore}
           AND NOT EXISTS (SELECT 1 FROM done d WHERE d."formId" = p."formId" AND d.attempt = p.attempt))::bigint AS in_progress
  `);
  const row = rows[0];
  return {
    prompted: Number(row?.prompted ?? 0),
    dismissed: Number(row?.dismissed ?? 0),
    completed: Number(row?.completed ?? 0),
    abandoned: Number(row?.abandoned ?? 0),
    inProgress: Number(row?.in_progress ?? 0),
  };
}

/** Records an allow-listed client event. Unknown forms are ignored silently. */
export async function recordSigninClientEvent(
  slug: string,
  event: ClientSigninEvent,
  attemptId: string | undefined,
): Promise<void> {
  const formId = await findPublishedFormId(slug);
  if (!formId) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  // Rows without an attemptId cannot be counted, so they are not written.
  if (!attemptId) return;
  // Map through a literal so a client string is never written to the table.
  const eventName = event === "signin_prompt" ? "signin_prompt" : "signin_dismiss";
  void prisma.formAnalytics
    .create({ data: { formId, event: eventName, metadata: { attemptId } } })
    .catch((err) => console.error(`formAnalytics ${eventName} tracking failed:`, err));
}
