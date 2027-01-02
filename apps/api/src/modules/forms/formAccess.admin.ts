import { z } from "zod";
import prisma from "../../db/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { HttpError } from "../../utils/httpError.js";
import { logAction } from "../audit/audit.service.js";
import { getEditableForm } from "./form.service.js";
import {
  ACCESS_CODE_MAX,
  ACCESS_CODE_MIN,
  ACCESS_DOMAINS_MAX,
  ACCESS_ENTRIES_MAX,
  getFormAccess,
  hashCode,
  isValidAccessEmail,
  normalizeDomain,
  normalizeEmail,
  normalizeRollKey,
  type EntryKind,
} from "./formAccess.js";

/**
 * Organiser side of the "Who can respond" gate. Every function authorises with
 * getEditableForm, so a viewer or non-member gets the same 404 as a missing
 * form. The access code is only ever written (as a salted hash); no function
 * here returns the code or its hash.
 */

const code = z.string().min(ACCESS_CODE_MIN).max(ACCESS_CODE_MAX);

export const setAccessSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("anyone") }),
  z.object({
    mode: z.literal("domain"),
    domains: z.array(z.string().min(1).max(253)).min(1).max(ACCESS_DOMAINS_MAX),
  }),
  z.object({ mode: z.literal("email_list") }),
  z.object({ mode: z.literal("roll_list") }),
  z.object({ mode: z.literal("code"), code: code.optional() }),
]);
export type SetAccessInput = z.infer<typeof setAccessSchema>;

export const replaceEntriesSchema = z.object({
  kind: z.enum(["email", "roll"]),
  entries: z.array(z.string().max(120)).max(ACCESS_ENTRIES_MAX),
});
export type ReplaceEntriesInput = z.infer<typeof replaceEntriesSchema>;

function listEmpty(kind: EntryKind): HttpError {
  return new HttpError(
    400,
    "ACCESS_LIST_EMPTY",
    kind === "email" ? "Add at least one approved email first." : "Add at least one roll number first.",
  );
}

async function lockForm(tx: Prisma.TransactionClient, formId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Form" WHERE id = ${formId} FOR UPDATE`;
}

/** Count entries of a kind that already have a stored response. */
async function respondedCount(formId: string, kind: EntryKind): Promise<number> {
  const rows =
    kind === "roll"
      ? await prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
          SELECT count(*)::int AS n FROM "FormAccessEntry" e
          WHERE e."formId" = ${formId} AND e."kind" = 'roll'
            AND EXISTS (SELECT 1 FROM "FormResponse" r WHERE r."formId" = e."formId" AND r."accountKey" = 'roll:' || e."key")`)
      : await prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
          SELECT count(*)::int AS n FROM "FormAccessEntry" e
          WHERE e."formId" = ${formId} AND e."kind" = 'email'
            AND EXISTS (SELECT 1 FROM "FormResponse" r WHERE r."formId" = e."formId" AND r."metadata"->'access'->>'email' = e."key")`);
  return rows[0]?.n ?? 0;
}

export async function getAccessConfig(formId: string, userId: string) {
  await getEditableForm(formId, userId);
  const access = await getFormAccess(formId);
  const [emailTotal, rollTotal, emailResponded, rollResponded] = await Promise.all([
    prisma.formAccessEntry.count({ where: { formId, kind: "email" } }),
    prisma.formAccessEntry.count({ where: { formId, kind: "roll" } }),
    respondedCount(formId, "email"),
    respondedCount(formId, "roll"),
  ]);
  return {
    mode: access.mode,
    domains: access.domains,
    codeSet: access.codeHash !== null,
    entries: { email: emailTotal, roll: rollTotal },
    responded: { email: emailResponded, roll: rollResponded },
    limits: { entriesMax: ACCESS_ENTRIES_MAX, domainsMax: ACCESS_DOMAINS_MAX },
  };
}

export async function setAccessConfig(formId: string, userId: string, input: SetAccessInput) {
  const form = await getEditableForm(formId, userId);
  let domains: string[] | undefined;
  if (input.mode === "domain") {
    const cleaned = new Set<string>();
    for (const raw of input.domains) {
      const domain = normalizeDomain(raw);
      if (!domain) {
        throw new HttpError(400, "VALIDATION_ERROR", `"${raw.slice(0, 60)}" is not a valid domain. Use a name like college.edu.in.`);
      }
      cleaned.add(domain);
    }
    domains = [...cleaned];
  }
  const newCode = input.mode === "code" ? input.code : undefined;
  const hashed = newCode ? await hashCode(newCode) : null;

  await prisma.$transaction(async (tx) => {
    await lockForm(tx, formId);
    const current = await tx.formAccess.findUnique({ where: { formId } });
    if (input.mode === "email_list" || input.mode === "roll_list") {
      const kind: EntryKind = input.mode === "email_list" ? "email" : "roll";
      const count = await tx.formAccessEntry.count({ where: { formId, kind } });
      if (count === 0) throw listEmpty(kind);
    }
    if (input.mode === "code" && !hashed && !current?.codeHash) {
      throw new HttpError(400, "ACCESS_CODE_REQUIRED", `Set an access code first (${ACCESS_CODE_MIN} to ${ACCESS_CODE_MAX} characters).`);
    }
    const data = {
      mode: input.mode,
      ...(domains ? { domains } : {}),
      ...(hashed ? { codeHash: hashed.hash, codeSalt: hashed.salt } : {}),
    };
    await tx.formAccess.upsert({
      where: { formId },
      create: { formId, ...data },
      update: data,
    });
  });

  // The mode only. The code is never logged.
  await logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_ACCESS_CHANGED",
    entityType: "Form",
    entityId: formId,
    metadata: { mode: input.mode },
  });
  return getAccessConfig(formId, userId);
}

export async function replaceAccessEntries(formId: string, userId: string, input: ReplaceEntriesInput) {
  const form = await getEditableForm(formId, userId);
  const kind: EntryKind = input.kind;
  const seen = new Map<string, string>();
  const invalid: string[] = [];
  let invalidCount = 0;
  let duplicates = 0;
  for (const raw of input.entries) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let key: string;
    let label: string;
    if (kind === "email") {
      key = normalizeEmail(trimmed);
      label = key;
      if (!isValidAccessEmail(key)) {
        invalidCount += 1;
        if (invalid.length < 20) invalid.push(trimmed.slice(0, 120));
        continue;
      }
    } else {
      key = normalizeRollKey(trimmed);
      label = trimmed;
      if (!key) continue;
    }
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.set(key, label);
  }

  await prisma.$transaction(async (tx) => {
    await lockForm(tx, formId);
    const access = await tx.formAccess.findUnique({ where: { formId } });
    const usedBy = kind === "email" ? "email_list" : "roll_list";
    // An active list can never be emptied: that would lock everyone out.
    if (seen.size === 0 && access?.mode === usedBy) throw listEmpty(kind);
    await tx.formAccessEntry.deleteMany({ where: { formId, kind } });
    if (seen.size > 0) {
      await tx.formAccessEntry.createMany({
        data: [...seen].map(([key, label]) => ({ formId, kind, key, label })),
        skipDuplicates: true,
      });
    }
  });

  await logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_ACCESS_CHANGED",
    entityType: "Form",
    entityId: formId,
    metadata: { entries: kind, total: seen.size },
  });
  return { total: seen.size, duplicates, invalidCount, invalid };
}

/** Roll numbers on the list that have no response yet. */
export async function getRollAttendance(formId: string, userId: string) {
  await getEditableForm(formId, userId);
  const total = await prisma.formAccessEntry.count({ where: { formId, kind: "roll" } });
  const rows = await prisma.$queryRaw<Array<{ label: string }>>(Prisma.sql`
    SELECT e."label" FROM "FormAccessEntry" e
    WHERE e."formId" = ${formId} AND e."kind" = 'roll'
      AND NOT EXISTS (SELECT 1 FROM "FormResponse" r WHERE r."formId" = e."formId" AND r."accountKey" = 'roll:' || e."key")
    ORDER BY e."label" ASC`);
  return {
    total,
    responded: total - rows.length,
    notResponded: rows.map((row) => ({ label: row.label })),
  };
}