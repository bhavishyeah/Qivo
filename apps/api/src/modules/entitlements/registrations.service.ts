import prisma from "../../db/prisma.js";
import { HttpError } from "../../utils/httpError.js";
import { isResponseEditable } from "../forms/respondentGuards.js";

/**
 * "My registrations": the forms a signed-in user has responded to. Reads only
 * rows whose respondentId is the caller; never exposes form ids, organiser
 * identity or another respondent's data. Built so event tickets (QR) can later
 * hang off each registration.
 */

export type RegistrationPayment = {
  kind: "razorpay" | "manual";
  status: "paid" | "pending" | "failed" | "verified" | "rejected";
  amount: number | null;
  currency: string;
} | null;

type FormFields = {
  slug: string;
  title: string;
  status: string;
  deletedAt: Date | null;
  schema: unknown;
  workspace: { name: string; logoUrl: string | null };
};

type SettingsView = {
  settings: {
    responseEditing?: "disabled" | "timed" | "until_close";
    responseEditMinutes?: number;
    scheduledCloseAt?: string | null;
  };
  sections?: Array<{ questions?: Array<{ id: string; label?: string; type?: string }> }>;
};

function schemaOf(value: unknown): SettingsView {
  const candidate = (value ?? {}) as Partial<SettingsView>;
  return { settings: candidate.settings ?? {}, sections: candidate.sections ?? [] };
}

function formState(form: FormFields, now: number): "open" | "closed" {
  if (form.status !== "PUBLISHED" || form.deletedAt) return "closed";
  const closeAt = schemaOf(form.schema).settings.scheduledCloseAt;
  if (closeAt) {
    const closeMs = new Date(closeAt).getTime();
    if (!Number.isNaN(closeMs) && closeMs <= now) return "closed";
  }
  return "open";
}

type PaymentRow = {
  status: string;
  amount: number;
  currency: string;
} | null;

function paymentOf(payment: PaymentRow, metadata: unknown): RegistrationPayment {
  if (payment) {
    const status =
      payment.status === "verified" || payment.status === "paid"
        ? "paid"
        : payment.status === "failed"
          ? "failed"
          : "pending";
    return { kind: "razorpay", status, amount: payment.amount, currency: payment.currency };
  }
  const manual = (metadata as { manualPayment?: { status?: string; amount?: number } } | null)?.manualPayment;
  if (manual) {
    const status = manual.status === "verified" ? "verified" : manual.status === "rejected" ? "rejected" : "pending";
    return {
      kind: "manual",
      status,
      amount: typeof manual.amount === "number" ? manual.amount : null,
      currency: "INR",
    };
  }
  return null;
}

function summarise(
  row: {
    id: string;
    submittedAt: Date;
    metadata: unknown;
    form: FormFields;
    payment: PaymentRow;
  },
  now: number,
) {
  const schema = schemaOf(row.form.schema);
  return {
    responseId: row.id,
    submittedAt: row.submittedAt.toISOString(),
    form: {
      slug: row.form.slug,
      title: row.form.title,
      workspaceName: row.form.workspace.name,
      logoUrl: row.form.workspace.logoUrl,
      status: formState(row.form, now),
    },
    payment: paymentOf(row.payment, row.metadata),
    canEdit:
      !row.form.deletedAt &&
      isResponseEditable(schema, row.form.status, row.submittedAt, now),
  };
}

function encodeCursor(submittedAt: Date, id: string): string {
  return Buffer.from(`${submittedAt.toISOString()}|${id}`).toString("base64url");
}

function decodeCursor(cursor: string): { submittedAt: Date; id: string } {
  try {
    const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const submittedAt = new Date(iso ?? "");
    if (!id || Number.isNaN(submittedAt.getTime())) throw new Error("bad cursor");
    return { submittedAt, id };
  } catch {
    throw new HttpError(400, "VALIDATION_ERROR", "Invalid cursor.");
  }
}

const formSelect = {
  slug: true,
  title: true,
  status: true,
  deletedAt: true,
  schema: true,
  workspace: { select: { name: true, logoUrl: true } },
} as const;

export async function listMyRegistrations(
  userId: string,
  opts: { limit: number; cursor?: string | undefined },
) {
  const now = Date.now();
  const cursor = opts.cursor ? decodeCursor(opts.cursor) : null;
  const rows = await prisma.formResponse.findMany({
    where: {
      respondentId: userId,
      form: { deletedAt: null },
      ...(cursor
        ? {
            OR: [
              { submittedAt: { lt: cursor.submittedAt } },
              { submittedAt: cursor.submittedAt, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    select: {
      id: true,
      submittedAt: true,
      metadata: true,
      payment: { select: { status: true, amount: true, currency: true } },
      form: { select: formSelect },
    },
  });
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const last = page[page.length - 1];
  return {
    items: page.map((row) => summarise(row, now)),
    nextCursor: hasMore && last ? encodeCursor(last.submittedAt, last.id) : null,
  };
}

export async function getMyRegistration(userId: string, responseId: string) {
  const now = Date.now();
  const row = await prisma.formResponse.findFirst({
    // Another user's id and an unknown id are both 404 (never 403).
    where: { id: responseId, respondentId: userId },
    select: {
      id: true,
      submittedAt: true,
      metadata: true,
      answers: true,
      payment: { select: { status: true, amount: true, currency: true } },
      form: { select: formSelect },
    },
  });
  if (!row) throw new HttpError(404, "NOT_FOUND", "Registration not found.");
  const schema = schemaOf(row.form.schema);
  const questions = (schema.sections ?? [])
    .flatMap((section) => section.questions ?? [])
    .filter((q): q is { id: string; label?: string; type?: string } => typeof q?.id === "string")
    .map((q) => ({ id: q.id, label: q.label ?? "", type: q.type ?? "" }));
  const known = new Set(questions.map((q) => q.id));
  const stored = (row.answers ?? {}) as Record<string, unknown>;
  const answers: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stored)) {
    if (known.has(key)) answers[key] = value;
  }
  const summary = summarise(row, now);
  let editWindowEndsAt: string | null = null;
  if (summary.canEdit) {
    if (schema.settings.responseEditing === "timed") {
      const minutes = schema.settings.responseEditMinutes ?? 15;
      editWindowEndsAt = new Date(row.submittedAt.getTime() + minutes * 60_000).toISOString();
    } else if (schema.settings.scheduledCloseAt) {
      editWindowEndsAt = schema.settings.scheduledCloseAt;
    }
  }
  return { ...summary, questions, answers, editWindowEndsAt };
}
