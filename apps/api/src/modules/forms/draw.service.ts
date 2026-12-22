import { randomInt } from "node:crypto";
import { z } from "zod";
import prisma from "../../db/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { HttpError } from "../../utils/httpError.js";
import { logAction } from "../audit/audit.service.js";
import { getEditableForm } from "./form.service.js";
import { assertRulesMatchQuestions, parseRuleFilterParams, rulesToSql, ruleFilterSchema } from "./answerRules.js";

/** Lucky draw: fair, auditable random winners among a form's responses. */

export const MAX_DRAW_WINNERS = 1000;

export const drawModeSchema = z.enum(["multiple", "once"]);
export type DrawMode = z.infer<typeof drawModeSchema>;
export const drawSettingsSchema = z.strictObject({ mode: drawModeSchema });

/** The form's draw mode. Absent or unknown reads as "multiple" (draw as often as you like). */
export function drawModeOf(schema: unknown): DrawMode {
  const mode = (schema as { settings?: { luckyDraw?: { mode?: unknown } } } | null)?.settings?.luckyDraw?.mode;
  return mode === "once" ? "once" : "multiple";
}

/** Throws a friendly 409 when the form is in "once" mode and already has a draw. */
export function assertDrawAllowed(existingDraws: number, mode: DrawMode): void {
  if (mode === "once" && existingDraws > 0) {
    throw new HttpError(
      409,
      "DRAW_ALREADY_DONE",
      "This form already has a lucky draw. Only one draw is allowed per form, so open the saved draw to see the winners.",
    );
  }
}

export const drawFiltersSchema = z.strictObject({
  verifiedPaymentOnly: z.boolean().optional(),
  excludePreviousWinners: z.boolean().optional(),
  oneEntryPerEmail: z.boolean().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  /** Reports-style answer rules (max 5, all/any); same shape as the report filter. */
  rules: ruleFilterSchema.optional(),
});
export type DrawFilters = z.infer<typeof drawFiltersSchema>;

export const createDrawSchema = z.strictObject({
  winnerCount: z.number().int().min(1).max(MAX_DRAW_WINNERS),
  filters: drawFiltersSchema.default({}),
});

export const replaceWinnerSchema = z.strictObject({ responseId: z.string().min(1).max(200) });

const flag = z
  .enum(["1", "0", "true", "false"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "1" || v === "true"));

/** Filters from a query string (GET /draws/eligible). */
export const drawFiltersQuerySchema = z
  .object({
    verifiedPaymentOnly: flag,
    excludePreviousWinners: flag,
    oneEntryPerEmail: flag,
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    rules: z.string().max(20_000).optional(),
    match: z.enum(["all", "any"]).optional(),
  })
  .transform((q): DrawFilters => {
    const out: DrawFilters = {};
    if (q.verifiedPaymentOnly) out.verifiedPaymentOnly = true;
    if (q.excludePreviousWinners) out.excludePreviousWinners = true;
    if (q.oneEntryPerEmail) out.oneEntryPerEmail = true;
    if (q.from) out.from = q.from;
    if (q.to) out.to = q.to;
    const rules = parseRuleFilterParams(q.rules, q.match);
    if (rules) out.rules = rules;
    return out;
  });

/** Randomness source. Tests replace `int` with a seeded generator; production uses crypto. */
export const drawRandom = {
  /** Uniform integer in [0, max). */
  int: (max: number): number => randomInt(max),
};

/**
 * Picks `count` items uniformly at random, in draw order: a partial Fisher-Yates shuffle,
 * so every k-subset (and order) is equally likely. Does not modify `items`.
 */
export function pickRandom<T>(items: readonly T[], count: number, rng: (max: number) => number = drawRandom.int): T[] {
  const pool = items.slice();
  const k = Math.min(count, pool.length);
  for (let i = 0; i < k; i++) {
    const j = i + rng(pool.length - i);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, k);
}

type Schema = {
  sections?: Array<{ questions?: Array<{ id: string; type: string; label?: string }> }>;
  settings?: { collectEmail?: boolean; payment?: { enabled?: boolean }; manualUpi?: { enabled?: boolean } };
};

function questionsOf(schema: unknown) {
  return ((schema as Schema)?.sections ?? []).flatMap((s) => s.questions ?? []);
}

export function drawCapabilities(schema: unknown) {
  const s = schema as Schema;
  const questions = questionsOf(schema);
  return {
    collectsPayment: s?.settings?.payment?.enabled === true || s?.settings?.manualUpi?.enabled === true,
    collectsEmail: s?.settings?.collectEmail === true || questions.some((q) => q.type === "EMAIL"),
  };
}

/** Edit access (owner/admin/editor or an editor share). A viewer gets 403, a stranger 404. */
async function getDrawableForm(formId: string, userId: string) {
  try {
    return await getEditableForm(formId, userId);
  } catch (err) {
    const visible = await prisma.form.findFirst({
      where: {
        id: formId,
        deletedAt: null,
        OR: [{ workspace: { members: { some: { userId } } } }, { shares: { some: { userId } } }],
      },
      select: { id: true },
    });
    if (visible) throw new HttpError(403, "FORBIDDEN", "Only owners and editors can run a lucky draw.");
    throw err;
  }
}

type EligibleRow = { id: string; email: string | null };

/** Ids (plus a dedupe key) of the responses a draw may pick from. Ordered oldest first. */
async function eligibleRows(
  tx: Prisma.TransactionClient,
  form: { id: string; schema: unknown },
  filters: DrawFilters,
): Promise<EligibleRow[]> {
  const emailQuestionIds = questionsOf(form.schema)
    .filter((q) => q.type === "EMAIL")
    .map((q) => q.id);
  const emailParts = [
    Prisma.sql`NULLIF(lower(trim(r."metadata"->>'email')), '')`,
    ...emailQuestionIds.map((id) => Prisma.sql`NULLIF(lower(trim(r."answers"->>${id})), '')`),
    Prisma.sql`lower(u."email")`,
  ];
  const where: Prisma.Sql[] = [Prisma.sql`r."formId" = ${form.id}`];
  if (filters.from) where.push(Prisma.sql`r."submittedAt" >= ${new Date(filters.from)}`);
  if (filters.to) where.push(Prisma.sql`r."submittedAt" <= ${new Date(filters.to)}`);
  if (filters.rules) {
    assertRulesMatchQuestions(filters.rules, questionsOf(form.schema));
    where.push(rulesToSql(filters.rules, "r"));
  }
  if (filters.verifiedPaymentOnly) {
    where.push(Prisma.sql`(
      EXISTS (SELECT 1 FROM "Payment" p WHERE p."responseId" = r."id" AND p."status"::text IN ('verified', 'paid'))
      OR r."metadata"->'manualPayment'->>'status' = 'verified'
    )`);
  }
  const rows = await tx.$queryRaw<EligibleRow[]>`
    SELECT r."id", COALESCE(${Prisma.join(emailParts, ", ")}) AS "email"
    FROM "FormResponse" r
    LEFT JOIN "User" u ON u."id" = r."respondentId"
    WHERE ${Prisma.join(where, " AND ")}
    ORDER BY r."submittedAt" ASC, r."id" ASC`;

  let list = rows;
  if (filters.excludePreviousWinners) {
    const previous = await tx.formDraw.findMany({ where: { formId: form.id }, select: { winnerResponseIds: true } });
    const won = new Set(previous.flatMap((d) => (Array.isArray(d.winnerResponseIds) ? (d.winnerResponseIds as string[]) : [])));
    list = list.filter((r) => !won.has(r.id));
  }
  if (filters.oneEntryPerEmail) {
    // Earliest response per email wins the single entry; responses without an email each count.
    const seen = new Set<string>();
    list = list.filter((r) => {
      if (!r.email) return true;
      if (seen.has(r.email)) return false;
      seen.add(r.email);
      return true;
    });
  }
  return list;
}

/** Per-form advisory lock so concurrent draws (and replacements) see each other's winners. */
async function lockDraws(tx: Prisma.TransactionClient, formId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`form-draw:${formId}`}))`;
}

export async function countEligible(formId: string, userId: string, filters: DrawFilters) {
  const form = await getDrawableForm(formId, userId);
  const rows = await prisma.$transaction((tx) => eligibleRows(tx, form, filters));
  return { eligibleCount: rows.length, ...drawCapabilities(form.schema) };
}

function drawSummary(d: {
  id: string;
  winnerCount: number;
  eligibleCount: number;
  filters: unknown;
  winnerResponseIds: unknown;
  createdAt: Date;
  createdBy?: { name: string } | null;
}) {
  return {
    id: d.id,
    winnerCount: d.winnerCount,
    eligibleCount: d.eligibleCount,
    filters: d.filters,
    winnerResponseIds: Array.isArray(d.winnerResponseIds) ? (d.winnerResponseIds as string[]) : [],
    createdAt: d.createdAt.toISOString(),
    drawnBy: d.createdBy?.name ?? null,
  };
}

export async function createDraw(
  formId: string,
  userId: string,
  input: { winnerCount: number; filters: DrawFilters },
) {
  const form = await getDrawableForm(formId, userId);
  const draw = await prisma.$transaction(
    async (tx) => {
      await lockDraws(tx, formId);
      const fresh = await tx.form.findUnique({ where: { id: formId }, select: { schema: true } });
      assertDrawAllowed(await tx.formDraw.count({ where: { formId } }), drawModeOf(fresh?.schema));
      const rows = await eligibleRows(tx, form, input.filters);
      if (rows.length === 0) {
        throw new HttpError(400, "DRAW_NO_ELIGIBLE", "No responses match these filters, so there is no one to draw.", {
          eligibleCount: 0,
        });
      }
      if (input.winnerCount > rows.length) {
        throw new HttpError(
          400,
          "DRAW_NOT_ENOUGH_ELIGIBLE",
          `Only ${rows.length} response${rows.length === 1 ? "" : "s"} can win. Lower the number of winners or draw all ${rows.length}.`,
          { eligibleCount: rows.length },
        );
      }
      const winners = pickRandom(rows.map((r) => r.id), input.winnerCount);
      return tx.formDraw.create({
        data: {
          formId,
          createdById: userId,
          winnerCount: winners.length,
          eligibleCount: rows.length,
          filters: input.filters as Prisma.InputJsonValue,
          winnerResponseIds: winners,
        },
        include: { createdBy: { select: { name: true } } },
      });
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_DRAW_CREATED",
    entityType: "form",
    entityId: formId,
    metadata: { drawId: draw.id, winnerCount: draw.winnerCount, eligibleCount: draw.eligibleCount },
  }).catch((err: unknown) => console.error("[draw] audit log failed:", err instanceof Error ? err.name : "error"));
  return getDrawDetails(form, draw.id);
}

export async function listDraws(formId: string, userId: string) {
  const form = await getDrawableForm(formId, userId);
  const draws = await prisma.formDraw.findMany({
    where: { formId },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { createdBy: { select: { name: true } } },
  });
  return { draws: draws.map(drawSummary), mode: drawModeOf(form.schema), ...drawCapabilities(form.schema) };
}
/** Sets the form's draw mode. Same access as running a draw (owner, admin, editor). */
export async function setDrawMode(formId: string, userId: string, mode: DrawMode) {
  const form = await getDrawableForm(formId, userId);
  await prisma.$transaction(
    async (tx) => {
      await lockDraws(tx, formId);
      const row = await tx.form.findUnique({ where: { id: formId }, select: { schema: true } });
      const schema = (row?.schema ?? {}) as { settings?: Record<string, unknown> };
      const next = { ...schema, settings: { ...(schema.settings ?? {}), luckyDraw: { mode } } };
      await tx.form.update({ where: { id: formId }, data: { schema: next as Prisma.InputJsonValue } });
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_DRAW_MODE_CHANGED",
    entityType: "form",
    entityId: formId,
    metadata: { from: drawModeOf(form.schema), to: mode },
  }).catch(() => undefined);
  return { mode };
}

async function getDrawDetails(form: { id: string; schema: unknown }, drawId: string) {
  const draw = await prisma.formDraw.findFirst({
    where: { id: drawId, formId: form.id },
    include: { createdBy: { select: { name: true } } },
  });
  if (!draw) throw new HttpError(404, "DRAW_NOT_FOUND", "Draw not found.");
  const summary = drawSummary(draw);
  const ids = summary.winnerResponseIds;
  const [rows, numbers] = await Promise.all([
    prisma.formResponse.findMany({
      where: { formId: form.id, id: { in: ids } },
      select: {
        id: true,
        answers: true,
        metadata: true,
        submittedAt: true,
        respondent: { select: { name: true, email: true } },
      },
    }),
    ids.length === 0
      ? Promise.resolve([] as Array<{ id: string; n: bigint }>)
      : prisma.$queryRaw<Array<{ id: string; n: bigint }>>`
          SELECT "id", "n" FROM (
            SELECT "id", ROW_NUMBER() OVER (ORDER BY "submittedAt" ASC, "id" ASC) AS "n"
            FROM "FormResponse" WHERE "formId" = ${form.id}
          ) t WHERE "id" IN (${Prisma.join(ids)})`,
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const numberOf = new Map(numbers.map((r) => [r.id, Number(r.n)]));
  const winners = ids.map((id, i) => {
    const r = byId.get(id);
    if (!r) return { position: i + 1, responseId: id, deleted: true as const };
    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    return {
      position: i + 1,
      responseId: id,
      deleted: false as const,
      responseNumber: numberOf.get(id) ?? null,
      submittedAt: r.submittedAt.toISOString(),
      name: r.respondent?.name ?? null,
      email: (typeof meta["email"] === "string" ? (meta["email"] as string) : null) ?? r.respondent?.email ?? null,
      answers: r.answers,
      metadata: r.metadata,
    };
  });
  return { draw: summary, winners };
}

export async function getDraw(formId: string, drawId: string, userId: string) {
  const form = await getDrawableForm(formId, userId);
  return getDrawDetails(form, drawId);
}

export async function deleteDraw(formId: string, drawId: string, userId: string) {
  const form = await getDrawableForm(formId, userId);
  const deleted = await prisma.formDraw.deleteMany({ where: { id: drawId, formId } });
  if (deleted.count === 0) throw new HttpError(404, "DRAW_NOT_FOUND", "Draw not found.");
  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_DRAW_DELETED",
    entityType: "form",
    entityId: formId,
    metadata: { drawId },
  }).catch(() => undefined);
  return { deleted: true };
}

/** Replaces one winner of a saved draw with a new random pick (same filters, same position). */
export async function replaceWinner(formId: string, drawId: string, userId: string, responseId: string) {
  const form = await getDrawableForm(formId, userId);
  await prisma.$transaction(
    async (tx) => {
      await lockDraws(tx, formId);
      const draw = await tx.formDraw.findFirst({ where: { id: drawId, formId } });
      if (!draw) throw new HttpError(404, "DRAW_NOT_FOUND", "Draw not found.");
      const fresh = await tx.form.findUnique({ where: { id: formId }, select: { schema: true } });
      assertDrawAllowed(1, drawModeOf(fresh?.schema));
      const winners = Array.isArray(draw.winnerResponseIds) ? (draw.winnerResponseIds as string[]) : [];
      const at = winners.indexOf(responseId);
      if (at < 0) throw new HttpError(400, "NOT_A_WINNER", "That response is not a winner of this draw.");
      const filters = drawFiltersSchema.catch({}).parse(draw.filters);
      const taken = new Set(winners);
      const pool = (await eligibleRows(tx, form, filters)).filter((r) => !taken.has(r.id)).map((r) => r.id);
      if (pool.length === 0) {
        throw new HttpError(400, "DRAW_NO_ELIGIBLE", "Everyone eligible has already won in this draw.", { eligibleCount: 0 });
      }
      const [pick] = pickRandom(pool, 1);
      const next = winners.slice();
      next[at] = pick!;
      await tx.formDraw.update({ where: { id: drawId }, data: { winnerResponseIds: next } });
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_DRAW_WINNER_REPLACED",
    entityType: "form",
    entityId: formId,
    metadata: { drawId },
  }).catch(() => undefined);
  return getDrawDetails(form, drawId);
}

/** All response ids that won any saved draw of the form (for the Winners badge / filter). */
export async function winnerIds(formId: string): Promise<string[]> {
  const draws = await prisma.formDraw.findMany({ where: { formId }, select: { winnerResponseIds: true } });
  return [...new Set(draws.flatMap((d) => (Array.isArray(d.winnerResponseIds) ? (d.winnerResponseIds as string[]) : [])))];
}
