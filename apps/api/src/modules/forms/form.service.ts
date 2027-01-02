import { randomBytes } from "node:crypto";

import { customAlphabet } from "nanoid";

import { z } from "zod";

import { Prisma } from "../../generated/prisma/client.js";
import prisma from "../../db/prisma.js";
import { logAction } from "../audit/audit.service.js";
import { notifyFormEvent, createNotification } from "../notifications/notification.service.js";
import {
  EntitlementError,
  assertCanPublish,
  assertCanUseFeature,
  assertWorkspaceWritable,
} from "../entitlements/entitlements.assert.js";
import { PLATFORM_AUDIT_WORKSPACE_ID } from "../entitlements/entitlements.constants.js";
import { HttpError } from "../../utils/httpError.js";
import { CURRENT_CONSENT_VERSION } from "../auth/consent.js";
import {
  getPlatformRespondentSignin,
  guardsOneResponsePerAccount,
  resolveRespondentSignin,
  type ResolvedRespondentSignin,
} from "./respondentSignin.js";
import {
  PaymentLinkConflict,
  ReplaySignal,
  alreadyResponded,
  assertSigninSatisfied,
  classifyInsertConflict,
  findOwnedPaymentReplay,
  isResponseEditable,
  isUniqueViolation,
  paymentMismatchError,
  submissionKeyConflict,
  type SubmitCaller,
} from "./respondentGuards.js";
import { getSigninFunnel } from "./signinAnalytics.js";
import {
  accessAccountKey,
  assertAccessSatisfied,
  getFormAccess,
  publicAccessBlock,
  rollAlreadyUsed,
  type AccessSupplied,
} from "./formAccess.js";
import { getGatedAllowance, lockActiveForms } from "../entitlements/entitlements.service.js";
import { sanitizeSettingsForEntitlements } from "../entitlements/entitlements.sanitize.js";
import { signUpload, type CloudinarySignature } from "../../services/cloudinary.js";
import {
  signEditToken,
  verifyEditToken,
} from "../../services/responseEditToken.js";
import {
  createRazorpayOrder,
  getPublicKeyId,
  isRazorpayConfigured,
  isValidAmountPaise,
  MIN_PAISE,
  MAX_PAISE,
  paiseToRupees,
  verifyPaymentSignature,
  verifyWebhookSignature,
} from "../../services/razorpay.js";
import {
  isAllowListConfigured,
  isPaymentsAllowedForOwnerEmail,
} from "../../services/paymentsAccess.js";
import {
  sendNewResponseNotificationEmail,
  sendResponseConfirmationEmail,
  sendResponseDigestEmail,
  sendPassActivationEmail,
} from "../../services/email.js";
import {
  hasEditorShare,
  hasResponseViewShare,
} from "../formShares/formShare.access.js";
import {
  sendWebhooksForResponse,
  buildResponseCreatedPayload,
  sendFormEventWebhooks,
} from "../../services/webhookDelivery.js";
import { QUESTION_DESCRIPTION_MAX, SECTIONS_PER_FORM_MAX } from "./limits.js";
import { stripPipingTokens } from "../../utils/pipingTokens.js";
import { plainQuestionLabel } from "../../utils/stripRichText.js";
import { assertQuestionsTitled, labelForStatus } from "./questionTitles.js";
import { assertSectionJumpsPublishable, orderSectionsByIds } from "./sectionOrder.js";
import {
  assertConditionRefs,
  assertConditionsPublishable,
  isQuestionVisible as isConditionVisible,
  type ConditionGroup,
} from "./conditions.js";
import {
  buildManualPaymentRecord,
  getActiveManualUpi,
  isValidInstructions,
  isValidManualAmountPaise,
  isValidPayeeName,
  isValidUpiId,
  isValidUtr,
  normalizeManualUpiInput,
  normalizeUtr,
  readManualPayment,
  stripReservedMetadata,
  type ManualPaymentRecord,
  type ManualPaymentStatus,
} from "./manualPayment.js";
import { TEMPLATES, buildTemplatePreview, getBuiltInTemplate } from "./templates.js";
import { winnerIds as drawWinnerIds } from "./draw.service.js";
import {
  assertRulesMatchQuestions,
  matchesRules,
  rulesToSql,
  schemaRuleQuestions,
  type RuleFilter,
} from "./answerRules.js";
import { CLOUDINARY_DELIVERY_HOSTS } from "./questionImage.js";
import { answerableQuestions, isAnswerableQuestion } from "./questionKinds.js";
import {
  formatOtherAnswer,
  isOtherAnswer,
  otherText,
  questionAllowsOther,
  validateOtherAnswer,
} from "./otherOption.js";
import {
  isGridAnswerMissing,
  isGridType,
  isValidScaleAnswer,
  isValidTime,
  parseGridConfig,
  scaleBounds,
  validateGridAnswer,
  validateQuestionSettings,
} from "./questionTypes.js";
import { sanitizePoster, type PosterSettings } from "./poster.js";
import type {
  UpdateFormPosterInput,
  UpdateFormSettingsInput,
  SaveDraftInput,
} from "./form.schemas.js";

export type QuestionType =
  | "SHORT_TEXT"
  | "LONG_TEXT"
  | "EMAIL"
  | "NUMBER"
  | "DATE"
  | "SINGLE_CHOICE"
  | "MULTIPLE_CHOICE"
  | "DROPDOWN"
  | "RATING"
  | "YES_NO"
  | "PHONE"
  | "URL"
  | "FILE_UPLOAD"
  | "SIGNATURE"
  | "LINEAR_SCALE"
  | "MULTI_ENTRY"
  | "TIME"
  | "MULTIPLE_CHOICE_GRID"
  | "CHECKBOX_GRID"
  | "TEXT_BLOCK"
  | "IMAGE_BLOCK";

type FormQuestionOption = {
  value: string;
  label: string;
};

type FormQuestion = {
  id: string;
  label: string;
  description?: string | null;
  type: QuestionType;
  required: boolean;
  options?: FormQuestionOption[];
  settings?: Record<string, unknown>;
  conditions?: Array<{ questionId: string; operator: string; value?: string | undefined }>;
  conditionGroup?: ConditionGroup;
  imageUrl?: string | null;
  imageAlign?: "LEFT" | "CENTER" | "RIGHT";
  imageWidth?: number;
  imageCaption?: string | null;
};

type SectionJumpRule = {
  questionId: string;
  operator: "equals" | "not_equals" | "contains" | "not_empty";
  value?: string | undefined;
  target: string;
};

type FormSection = {
  id: string;
  title: string;
  questions: FormQuestion[];
  jumpRules?: SectionJumpRule[];
};

// Sentinel target meaning "end the form / go to submit". Mirrors the web copy
// (JUMP_TARGET_SUBMIT in apps/web/src/types). Never collides with a real id
// because createSectionId() always emits `section_<hex>`.
const JUMP_TARGET_SUBMIT = "__submit__";

/**
 * A single navigation step: move to the section at `index`, or submit (end).
 */
export type JumpStep = { kind: "section"; index: number } | { kind: "submit" };

/**
 * Single step of the jump replay: given the index of the section just
 * completed and the answers, return the next section to show or "submit". First
 * matching rule wins; malformed targets (unknown id, self, backward) fall
 * through to the linear next section. Byte-identical in behavior to the web
 * copy in apps/web/src/lib/sectionJumps.ts; inlines the operator evaluation the
 * way isQuestionVisibleFor already does.
 */
export function nextSectionAfter(
  sections: FormSection[],
  currentIndex: number,
  answers: Record<string, unknown>,
): JumpStep {
  const section = sections[currentIndex];
  const rules = section?.jumpRules ?? [];

  for (const rule of rules) {
    if (!matchesJumpRule(rule, answers)) continue;
    if (rule.target === JUMP_TARGET_SUBMIT) return { kind: "submit" };
    const targetIndex = sections.findIndex((s) => s.id === rule.target);
    if (targetIndex > currentIndex) return { kind: "section", index: targetIndex };
    // else: malformed/backward/self — fall through to the next rule.
  }

  const next = currentIndex + 1;
  if (next >= sections.length) return { kind: "submit" };
  return { kind: "section", index: next };
}

/**
 * Evaluate a single jump rule against answers. Mirrors evaluateConditions with a
 * one-element array — the exact operator semantics used by isQuestionVisibleFor.
 */
function matchesJumpRule(
  rule: SectionJumpRule,
  answers: Record<string, unknown>,
): boolean {
  return matchesAnswerFilter(answers[rule.questionId], rule.operator, rule.value);
}

import { matchesAnswerFilter, type AnswerFilterOperator } from "./answerMatch.js";
export { matchesAnswerFilter, type AnswerFilterOperator };
/**
 * Full replay: walk from section 0 following nextSectionAfter until submit,
 * collecting every reached section id. Pure, terminating, loop-free (forward
 * targets strictly increase the index). This is the authoritative source of
 * truth for which sections' required questions to enforce — never trust a
 * client-supplied reached list.
 */
export function computeReachedSections(
  sections: FormSection[],
  answers: Record<string, unknown>,
): Set<string> {
  const reached = new Set<string>();
  if (sections.length === 0) return reached;

  let index = 0;
  const seenIndexes = new Set<number>();
  while (index >= 0 && index < sections.length) {
    if (seenIndexes.has(index)) break; // impossible with forward-only, but safe.
    seenIndexes.add(index);
    const section = sections[index];
    if (section) reached.add(section.id);

    const step = nextSectionAfter(sections, index, answers);
    if (step.kind === "submit") break;
    index = step.index;
  }
  return reached;
}

type FormTheme = {
  coverImageUrl?: string;
  accentColor?: string;
  backgroundColor?: string;
  fontFamily?: string;
};

// Zod infers theme fields as `string | undefined`, which can't assign to
// FormTheme under exactOptionalPropertyTypes. Rebuild via conditional-spread so
// only defined fields are present (an absent field clears, matching the
// whole-object replace semantics).
function normalizeTheme(theme: {
  coverImageUrl?: string | undefined;
  accentColor?: string | undefined;
  backgroundColor?: string | undefined;
  fontFamily?: string | undefined;
}): FormTheme {
  return {
    ...(theme.coverImageUrl !== undefined
      ? { coverImageUrl: theme.coverImageUrl }
      : {}),
    ...(theme.accentColor !== undefined
      ? { accentColor: theme.accentColor }
      : {}),
    ...(theme.backgroundColor !== undefined
      ? { backgroundColor: theme.backgroundColor }
      : {}),
    ...(theme.fontFamily !== undefined
      ? { fontFamily: theme.fontFamily }
      : {}),
  };
}

export type FormSchema = {
  version: number;
  sections: FormSection[];
  settings: {
    collectEmail: boolean;
    allowMultipleResponses: boolean;
    allowPartialSave: boolean;
    /** Ask respondents to sign in before submitting. Missing = on. */
    requireRespondentSignin?: boolean;
    shuffleQuestions?: boolean;
    scheduledPublishAt?: string | null;
    scheduledCloseAt?: string | null;
    quizMode?: boolean;
    showScore?: boolean;
    responseNotification?: "off" | "immediate" | "daily";
    sendConfirmationEmail?: boolean;
    theme?: FormTheme;
    responseEditing?: "disabled" | "timed" | "until_close";
    responseEditMinutes?: number;
    payment?:
      | {
          enabled: boolean;
          mode: "fixed";
          amount: number; // PAISE
          description?: string;
        }
      | {
          enabled: boolean;
          mode: "respondent";
          minAmount?: number; // PAISE
          maxAmount?: number; // PAISE
          description?: string;
        };
    // Response capacity ("seats left"). Absent = unlimited (off by default). When
    // enabled, the form stops accepting SUBMITTED responses once `limit` is hit.
    // `limit` is a plain integer count (1..1_000_000), not paise.
    capacity?: {
      enabled: boolean;
      limit: number;
    };
    // Lucky draw mode. Absent = "multiple" (draw as often as you like). "once"
    // locks further draws once a draw exists. Set only via PATCH /draws/settings.
    luckyDraw?: {
      mode: "multiple" | "once";
    };
    // Share-card poster details. Absent = defaults. Set only via PATCH /:formId/poster.
    poster?: PosterSettings;
    // Manual UPI (owner-collected payments). Absent = off. See manualPayment.ts.
    manualUpi?: {
      enabled: boolean;
      upiId?: string;
      payeeName?: string;
      amount?: number; // PAISE
      instructions?: string;
      requireScreenshot: boolean;
    };
  };
  confirmationMessage?: string;
};

function toPrismaJson(
  value: FormSchema,
): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(value),
  ) as Prisma.InputJsonValue;
}

function getFormSchema(value: unknown): FormSchema {
  const candidate = value as Partial<FormSchema> | null;

  return {
    version: candidate?.version ?? 1,
    sections: candidate?.sections ?? [],
    settings: {
      collectEmail:
        candidate?.settings?.collectEmail ?? false,
      allowMultipleResponses:
        candidate?.settings?.allowMultipleResponses ?? true,
      allowPartialSave:
        candidate?.settings?.allowPartialSave ?? false,
      ...(typeof candidate?.settings?.requireRespondentSignin === "boolean"
        ? { requireRespondentSignin: candidate.settings.requireRespondentSignin }
        : {}),
      ...(candidate?.settings?.shuffleQuestions !== undefined
        ? { shuffleQuestions: candidate.settings.shuffleQuestions }
        : {}),
      ...(candidate?.settings?.scheduledPublishAt !== undefined
        ? { scheduledPublishAt: candidate.settings.scheduledPublishAt }
        : {}),
      ...(candidate?.settings?.scheduledCloseAt !== undefined
        ? { scheduledCloseAt: candidate.settings.scheduledCloseAt }
        : {}),
      ...(candidate?.settings?.quizMode !== undefined
        ? { quizMode: candidate.settings.quizMode }
        : {}),
      ...(candidate?.settings?.showScore !== undefined
        ? { showScore: candidate.settings.showScore }
        : {}),
      responseNotification:
        candidate?.settings?.responseNotification ?? "off",
      sendConfirmationEmail:
        candidate?.settings?.sendConfirmationEmail ?? false,
      ...(candidate?.settings?.theme !== undefined
        ? { theme: candidate.settings.theme }
        : {}),
      responseEditing:
        candidate?.settings?.responseEditing ?? "disabled",
      responseEditMinutes:
        candidate?.settings?.responseEditMinutes ?? 15,
      // Carry payment through only when present and well-formed (same
      // defensive, default-omitted posture as `theme`). A corrupt/partial
      // payment object degrades to "no payment" rather than throwing.
      //
      // Mode-aware entry guard (back-compat): `enabled` must be boolean. A
      // numeric `amount` is required ONLY for fixed/legacy (mode absent) forms;
      // a respondent form has NO `amount` and must still survive the round-trip
      // (otherwise the whole payment block would silently drop). Missing `mode`
      // defaults to "fixed". amount/minAmount/maxAmount are spread only when
      // numeric; description only when a string.
      ...(() => {
        const pay = candidate?.settings?.payment as
          | {
              enabled?: unknown;
              mode?: unknown;
              amount?: unknown;
              minAmount?: unknown;
              maxAmount?: unknown;
              description?: unknown;
            }
          | null
          | undefined;

        const payOk =
          pay != null &&
          typeof pay === "object" &&
          typeof pay.enabled === "boolean" &&
          (((pay.mode === "fixed" || pay.mode === undefined) &&
            typeof pay.amount === "number") ||
            pay.mode === "respondent");

        if (!payOk) return {};

        return {
          payment: {
            enabled: pay.enabled as boolean,
            mode: (typeof pay.mode === "string" ? pay.mode : "fixed") as
              | "fixed"
              | "respondent",
            ...(typeof pay.amount === "number" ? { amount: pay.amount } : {}),
            ...(typeof pay.minAmount === "number"
              ? { minAmount: pay.minAmount }
              : {}),
            ...(typeof pay.maxAmount === "number"
              ? { maxAmount: pay.maxAmount }
              : {}),
            ...(typeof pay.description === "string"
              ? { description: pay.description }
              : {}),
          } as NonNullable<FormSchema["settings"]["payment"]>,
        };
      })(),
      // Carry capacity through only when present and well-formed (same
      // defensive, default-omitted posture as `theme`/`payment`). A corrupt or
      // partial block degrades to "no capacity" (unlimited) rather than
      // throwing. Absent = unlimited, so existing forms are unchanged.
      ...(() => {
        const cap = candidate?.settings?.capacity as
          | { enabled?: unknown; limit?: unknown }
          | null
          | undefined;
        const capOk =
          cap != null &&
          typeof cap === "object" &&
          typeof cap.enabled === "boolean" &&
          typeof cap.limit === "number" &&
          Number.isInteger(cap.limit) &&
          cap.limit >= 1 &&
          cap.limit <= 1_000_000;
        return capOk
          ? {
              capacity: {
                enabled: cap.enabled as boolean,
                limit: cap.limit as number,
              },
            }
          : {};
      })(),
      // Carry the lucky draw mode only when it is a known value; anything else
      // reads as the default ("multiple").
      ...(() => {
        const mode = (candidate?.settings?.luckyDraw as { mode?: unknown } | null | undefined)?.mode;
        return mode === "once" || mode === "multiple" ? { luckyDraw: { mode } } : {};
      })(),
      // Poster details (share card). Each field is re-validated on read; this
      // whitelist must carry `poster` or it would be dropped on every write.
      ...(() => {
        const poster = sanitizePoster(candidate?.settings?.poster);
        return poster ? { poster } : {};
      })(),
      // Carry manualUpi through only when well-formed; each optional field is
      // spread only when it passes its validator, so a corrupt block degrades
      // (getActiveManualUpi then returns null) rather than throwing.
      ...(() => {
        const m = candidate?.settings?.manualUpi as
          | {
              enabled?: unknown;
              upiId?: unknown;
              payeeName?: unknown;
              amount?: unknown;
              instructions?: unknown;
              requireScreenshot?: unknown;
            }
          | null
          | undefined;
        if (m == null || typeof m !== "object" || typeof m.enabled !== "boolean") {
          return {};
        }
        return {
          manualUpi: {
            enabled: m.enabled,
            requireScreenshot:
              typeof m.requireScreenshot === "boolean"
                ? m.requireScreenshot
                : true,
            ...(typeof m.upiId === "string" && isValidUpiId(m.upiId)
              ? { upiId: m.upiId }
              : {}),
            ...(typeof m.payeeName === "string" && isValidPayeeName(m.payeeName)
              ? { payeeName: m.payeeName }
              : {}),
            ...(isValidManualAmountPaise(m.amount) ? { amount: m.amount } : {}),
            ...(typeof m.instructions === "string" &&
            m.instructions.length > 0 &&
            isValidInstructions(m.instructions)
              ? { instructions: m.instructions }
              : {}),
          },
        };
      })(),
    },
    ...(candidate?.confirmationMessage !== undefined
      ? {
          confirmationMessage:
            candidate.confirmationMessage,
        }
      : {}),
  };
}

function createQuestionId(): string {
  return `question_${randomBytes(8).toString("hex")}`;
}

function createSectionId(): string {
  return `section_${randomBytes(8).toString("hex")}`;
}

function createFormSlug(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return `${
    base || "form"
  }-${randomBytes(5).toString("hex")}`;
}

function formNotFoundError(
  message = "Form not found.",
) {
  const error = new Error(message);
  error.name = "FORM_NOT_FOUND";
  return error;
}

function forbiddenError(message: string) {
  const error = new Error(message);
  error.name = "FORBIDDEN";
  return error;
}

// Consolidated money-path amount error. `name` maps to HTTP 400 in app.ts. Used
// by createPaymentOrder for both fixed (corrupt settings) and respondent
// (out-of-range proposal) rejections so the name/code can never drift.
function amountInvalid(message: string): Error {
  const error = new Error(message);
  error.name = "PAYMENT_AMOUNT_INVALID";
  return error;
}

function templateNotFoundError(message = "Template not found.") {
  const error = new Error(message);
  error.name = "TEMPLATE_NOT_FOUND";
  return error;
}

function questionNotFoundError() {
  const error = new Error("Question not found.");
  error.name = "QUESTION_NOT_FOUND";
  return error;
}

async function getMembership(
  workspaceId: string,
  userId: string,
) {
  return prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId,
        userId,
      },
    },
  });
}

/**
 * Locks the form row (SELECT ... FOR UPDATE) inside a transaction and returns the fresh row,
 * so concurrent read-modify-write edits of the schema JSON serialize instead of losing updates.
 * Callers check edit access first (getEditableForm); this only re-reads under the lock.
 */
async function lockFormRow(tx: Prisma.TransactionClient, formId: string) {
  await tx.$queryRaw`SELECT id FROM "Form" WHERE id = ${formId} FOR UPDATE`;
  const row = await tx.form.findFirst({ where: { id: formId, deletedAt: null } });
  if (!row) throw formNotFoundError("Form not found or not editable.");
  return row;
}

export async function getEditableForm(
  formId: string,
  userId: string,
) {
  // 1) existing workspace path — UNCHANGED
  const form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: {
            userId,
            role: {
              not: "VIEWER",
            },
          },
        },
      },
    },
  });

  if (form) return form;

  // 2) NEW fallback: per-form EDITOR share grants edit access to this one form.
  if (await hasEditorShare(formId, userId)) {
    const shared = await prisma.form.findFirst({
      where: { id: formId, deletedAt: null },
    });
    if (shared) return shared;
  }

  throw formNotFoundError(
    "Form not found or not editable.",
  );
}

export async function createForm(input: {
  workspaceId: string;
  ownerId: string;
  title: string;
  description?: string | undefined;
}) {
  const membership = await getMembership(
    input.workspaceId,
    input.ownerId,
  );

  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }

  if (membership.role === "VIEWER") {
    throw forbiddenError(
      "You do not have permission to create forms.",
    );
  }

  // Lapsed or suspended organisation workspaces cannot create new forms.
  await assertWorkspaceWritable(prisma, input.workspaceId, { id: input.ownerId });

  const form = await prisma.form.create({
    data: {
      workspaceId: input.workspaceId,
      ownerId: input.ownerId,
      title: input.title.trim(),
      description:
        input.description?.trim() || null,
      slug: createFormSlug(input.title),
      status: "DRAFT",
      schema: {
        version: 1,
        sections: [],
        settings: {
          collectEmail: false,
          allowMultipleResponses: true,
          requireRespondentSignin: true,
        },
      },
    },
  });

  void logAction({
    workspaceId: input.workspaceId,
    userId: input.ownerId,
    action: "FORM_CREATED",
    entityType: "form",
    entityId: form.id,
    metadata: { title: form.title },
  }).catch((err) => console.error("logAction FORM_CREATED failed:", err));

  return form;
}

export async function listForms(
  workspaceId: string,
  userId: string,
) {
  const membership = await getMembership(
    workspaceId,
    userId,
  );

  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }

  return prisma.form.findMany({
    where: {
      workspaceId,
      deletedAt: null,
    },
    orderBy: {
      updatedAt: "desc",
    },
  });
}

/**
 * Aggregate stats for a workspace's admin dashboard, computed server-side in a
 * handful of queries instead of one HTTP request per form (former N+1).
 */
export async function getWorkspaceStats(
  workspaceId: string,
  userId: string,
) {
  const membership = await getMembership(workspaceId, userId);

  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }

  // Forms grouped by status (one query), member count, and recent forms.
  const [statusGroups, totalMembers, recentForms] = await Promise.all([
    prisma.form.groupBy({
      by: ["status"],
      where: { workspaceId, deletedAt: null },
      _count: { _all: true },
    }),
    prisma.workspaceMember.count({ where: { workspaceId } }),
    prisma.form.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, title: true, status: true, createdAt: true },
    }),
  ]);

  const countByStatus = new Map(
    statusGroups.map((g) => [g.status, g._count._all]),
  );
  const publishedForms = countByStatus.get("PUBLISHED") ?? 0;
  const draftForms = countByStatus.get("DRAFT") ?? 0;
  const totalForms = statusGroups.reduce((sum, g) => sum + g._count._all, 0);

  // Total responses across all non-deleted forms in the workspace — a single
  // count with a relational filter, not one count per form.
  const totalResponses = await prisma.formResponse.count({
    where: { form: { workspaceId, deletedAt: null } },
  });

  return {
    totalForms,
    publishedForms,
    draftForms,
    totalMembers,
    totalResponses,
    recentForms,
  };
}

/**
 * Whether Razorpay payments are permitted for a workspace: its OWNER account
 * email must be in PAYMENTS_ALLOWED_OWNER_EMAILS. Fails closed: with no valid
 * allow-list this returns false without touching the DB, and a missing
 * workspace/owner is treated as not allowed. Boolean only; never exposes emails.
 */
export async function isWorkspacePaymentsAllowed(
  workspaceId: string,
): Promise<boolean> {
  if (!isAllowListConfigured()) return false;
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { owner: { select: { email: true } } },
  });
  return isPaymentsAllowedForOwnerEmail(workspace?.owner?.email);
}

export async function getForm(
  formId: string,
  userId: string,
) {
  // 1) existing workspace path — UNCHANGED (any member may read the definition)
  const form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: {
            userId,
          },
        },
      },
    },
  });

  if (form) return form;

  // 2) NEW fallback: an EDITOR/VIEWER share may load the form document.
  //    RESPONDER may NOT (that is why this is hasResponseViewShare, not
  //    getAcceptedShareRole !== null — RESPONDER reaches the form via /f/<slug>).
  if (await hasResponseViewShare(formId, userId)) {
    const shared = await prisma.form.findFirst({
      where: { id: formId, deletedAt: null },
    });
    if (shared) return shared;
  }

  throw formNotFoundError();
}

/**
 * Load a form for reading its RESPONSES/analytics. Submitted responses contain
 * respondent emails and answers, so a plain workspace membership is not enough
 * — VIEWERs must not see response data. Requires EDITOR/ADMIN/OWNER.
 */
async function getFormForResponseAccess(
  formId: string,
  userId: string,
) {
  const form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: { userId, role: { not: "VIEWER" } },
        },
      },
    },
  });

  if (!form) {
    // NEW fallback: an ACCEPTED EDITOR/VIEWER share may read this form's
    // responses. Runs before the 404-vs-403 disambiguation so a share grantee
    // is never wrongly rejected.
    if (await hasResponseViewShare(formId, userId)) {
      const shared = await prisma.form.findFirst({
        where: { id: formId, deletedAt: null },
      });
      if (shared) return shared;
    }

    // Distinguish "not a member at all" (404) from "member but not allowed" (403).
    const isMember = await prisma.form.findFirst({
      where: {
        id: formId,
        deletedAt: null,
        workspace: { members: { some: { userId } } },
      },
      select: { id: true },
    });
    if (isMember) {
      throw forbiddenError("You do not have permission to view responses for this form.");
    }
    throw formNotFoundError();
  }

  return form;
}

export async function updateForm(
  formId: string,
  userId: string,
  input: {
    title?: string | undefined;
    description?: string | null | undefined;
  },
) {
  // 1) workspace path: a NON-VIEWER member (the VIEWER -> FORBIDDEN check is
  //    folded into the query, so a VIEWER no longer matches here and instead
  //    falls through to the share fallback below).
  let form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: {
            userId,
            role: { not: "VIEWER" },
          },
        },
      },
    },
  });

  // 2) NEW fallback: per-form EDITOR share. Runs for BOTH the non-member case
  //    (external HOD/principal) AND the VIEWER-member case — both leave `form`
  //    null above.
  if (!form && (await hasEditorShare(formId, userId))) {
    form = await prisma.form.findFirst({
      where: { id: formId, deletedAt: null },
    });
  }

  if (!form) {
    throw formNotFoundError();
  }

  return prisma.form.update({
    where: {
      id: formId,
    },
    data: {
      ...(input.title !== undefined
        ? {
            title: input.title.trim(),
          }
        : {}),
      ...(input.description !== undefined
        ? {
            description:
              input.description?.trim() || null,
          }
        : {}),
    },
  });
}

export async function updateFormSettings(
  formId: string,
  userId: string,
  input: UpdateFormSettingsInput,
) {
  const form = await getEditableForm(
    formId,
    userId,
  );

  // Plan gates fire only on the false/absent -> true transition, so a form that
  // already has manual UPI or Razorpay enabled keeps saving other settings.
  const storedSettings = getFormSchema(form.schema).settings;
  if (input.manualUpi?.enabled === true && storedSettings.manualUpi?.enabled !== true) {
    await assertCanUseFeature(prisma, form.workspaceId, "manualUpi", { id: userId });
  }
  if (input.payment?.enabled === true && storedSettings.payment?.enabled !== true) {
    await assertCanUseFeature(prisma, form.workspaceId, "razorpay", { id: userId });
  }

  // Razorpay uses the platform owner's keys: only allow-listed workspace owners
  // may switch payments ON. Disabling and every other setting stay open to all.
  if (
    input.payment?.enabled === true &&
    !(await isWorkspacePaymentsAllowed(form.workspaceId))
  ) {
    const error = new Error(
      "Online payments aren't available for your workspace. You can collect payments with the manual UPI option instead.",
    );
    error.name = "PAYMENTS_NOT_ALLOWED";
    throw error;
  }

  const schema = getFormSchema(form.schema);

  // A form can use only one payment method. Compute the resulting state from
  // the input + stored settings (only the service sees stored settings).
  const nextPaymentEnabled = input.payment
    ? input.payment.enabled
    : schema.settings.payment?.enabled === true;
  const nextManualEnabled = input.manualUpi
    ? input.manualUpi.enabled
    : schema.settings.manualUpi?.enabled === true;
  if (nextPaymentEnabled && nextManualEnabled) {
    const error = new Error(
      "Turn off online payments before enabling manual UPI (or the other way round). A form can use only one payment method.",
    );
    error.name = "PAYMENT_METHODS_CONFLICT";
    throw error;
  }

  if (input.requireRespondentSignin !== undefined) {
    const from = storedSettings.requireRespondentSignin !== false;
    if (from !== input.requireRespondentSignin) {
      void logAction({
        workspaceId: form.workspaceId,
        userId,
        action: "FORM_SETTINGS_RESPONDENT_SIGNIN",
        entityType: "form",
        entityId: form.id,
        metadata: { from, to: input.requireRespondentSignin },
      }).catch((err) => console.error("logAction FORM_SETTINGS_RESPONDENT_SIGNIN failed:", err));
    }
  }
  const buildUpdatedSchema = (base: FormSchema): FormSchema => ({
    ...base,
    settings: {
      ...base.settings,
      ...(input.requireRespondentSignin !== undefined
        ? { requireRespondentSignin: input.requireRespondentSignin }
        : {}),
      ...(input.collectEmail !== undefined
        ? {
            collectEmail:
              input.collectEmail,
          }
        : {}),
      ...(input.allowMultipleResponses !==
      undefined
        ? {
            allowMultipleResponses:
              input.allowMultipleResponses,
          }
        : {}),
      ...(input.allowPartialSave !== undefined
        ? { allowPartialSave: input.allowPartialSave }
        : {}),
      ...(input.shuffleQuestions !== undefined
        ? { shuffleQuestions: input.shuffleQuestions }
        : {}),
      ...(input.scheduledPublishAt !== undefined
        ? { scheduledPublishAt: input.scheduledPublishAt }
        : {}),
      ...(input.scheduledCloseAt !== undefined
        ? { scheduledCloseAt: input.scheduledCloseAt }
        : {}),
      ...(input.quizMode !== undefined
        ? { quizMode: input.quizMode }
        : {}),
      ...(input.showScore !== undefined
        ? { showScore: input.showScore }
        : {}),
      ...(input.responseNotification !== undefined
        ? { responseNotification: input.responseNotification }
        : {}),
      ...(input.sendConfirmationEmail !== undefined
        ? { sendConfirmationEmail: input.sendConfirmationEmail }
        : {}),
      ...(input.theme !== undefined
        ? { theme: normalizeTheme(input.theme) }
        : {}),
      ...(input.responseEditing !== undefined
        ? { responseEditing: input.responseEditing }
        : {}),
      ...(input.responseEditMinutes !== undefined
        ? { responseEditMinutes: input.responseEditMinutes }
        : {}),
      ...(input.payment !== undefined
        ? {
            // Per-arm merge: persist `mode` always; write only the fields the
            // selected mode owns (never a cross-mode field). The input has
            // already passed the Zod discriminated union, so narrowing on
            // `mode` is sound.
            payment:
              input.payment.mode === "respondent"
                ? {
                    enabled: input.payment.enabled,
                    mode: "respondent" as const,
                    ...(input.payment.minAmount !== undefined
                      ? { minAmount: input.payment.minAmount }
                      : {}),
                    ...(input.payment.maxAmount !== undefined
                      ? { maxAmount: input.payment.maxAmount }
                      : {}),
                    ...(input.payment.description !== undefined
                      ? { description: input.payment.description }
                      : {}),
                  }
                : {
                    enabled: input.payment.enabled,
                    mode: "fixed" as const,
                    amount: input.payment.amount,
                    ...(input.payment.description !== undefined
                      ? { description: input.payment.description }
                      : {}),
                  },
          }
        : {}),
      ...(input.capacity !== undefined
        ? { capacity: input.capacity }
        : {}),
      ...(input.manualUpi !== undefined
        ? { manualUpi: normalizeManualUpiInput(input.manualUpi) }
        : {}),
    },
    ...(input.confirmationMessage !== undefined
      ? {
          confirmationMessage:
            input.confirmationMessage.trim(),
        }
      : {}),
  });

  // Setting a schedule on a not-yet-live form makes it count as an active form,
  // so that one transition runs under the active-forms lock and builds the new
  // schema from a fresh in-transaction read. Everything else is a plain update.
  if (typeof input.scheduledPublishAt === "string" && input.scheduledPublishAt !== "") {
    assertQuestionsTitled(answerableQuestions(schema.sections.flatMap((section) => section.questions)));
    assertConditionsPublishable(schema);
    assertSectionJumpsPublishable(schema);
  }
  const COUNTED_BEFORE_LIVE = ["DRAFT", "APPROVED", "CHANGES_REQUESTED", "PENDING_REVIEW"];
  const schedulesNow =
    typeof input.scheduledPublishAt === "string" &&
    input.scheduledPublishAt !== "" &&
    COUNTED_BEFORE_LIVE.includes(form.status) &&
    !schema.settings.scheduledPublishAt;

  if (!schedulesNow) {
    // Rebuild from a locked, fresh read so a question edit saved meanwhile is not overwritten.
    return prisma.$transaction(async (tx) => {
      const fresh = await lockFormRow(tx, formId);
      return tx.form.update({
        where: {
          id: formId,
        },
        data: {
          schema: toPrismaJson(buildUpdatedSchema(getFormSchema(fresh.schema))),
        },
      });
    });
  }

  return prisma.$transaction(async (tx) => {
    await lockActiveForms(tx, form.workspaceId);
    const fresh = await tx.form.findUnique({
      where: { id: formId },
      select: { status: true, deletedAt: true, schema: true },
    });
    if (!fresh || fresh.deletedAt) {
      throw formNotFoundError("Form not found or not editable.");
    }
    const freshSchema = getFormSchema(fresh.schema);
    if (
      COUNTED_BEFORE_LIVE.includes(fresh.status) &&
      !freshSchema.settings.scheduledPublishAt
    ) {
      await assertCanPublish(tx, {
        workspaceId: form.workspaceId,
        formId,
        actor: { id: userId },
      });
    }
    return tx.form.update({
      where: { id: formId },
      data: { schema: toPrismaJson(buildUpdatedSchema(freshSchema)) },
    });
  }, { timeout: 10_000, maxWait: 5_000 });
}

/**
 * Replace the form's poster (share card) details. Whole-object semantics: `{}`
 * clears them. Rebuilt from a locked fresh read so concurrent edits survive.
 */
export async function updateFormPoster(
  formId: string,
  userId: string,
  input: UpdateFormPosterInput,
) {
  await getEditableForm(formId, userId);

  const poster = sanitizePoster(input);

  return prisma.$transaction(async (tx) => {
    const fresh = await lockFormRow(tx, formId);
    const base = getFormSchema(fresh.schema);
    const { poster: previous, ...otherSettings } = base.settings;
    void previous;
    const next: FormSchema = {
      ...base,
      settings: { ...otherSettings, ...(poster ? { poster } : {}) },
    };
    return tx.form.update({
      where: { id: formId },
      data: { schema: toPrismaJson(next) },
    });
  });
}

export async function deleteForm(
  formId: string,
  userId: string,
) {
  const form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: {
            userId,
          },
        },
      },
    },
    include: {
      workspace: {
        include: {
          members: {
            where: {
              userId,
            },
          },
        },
      },
    },
  });

  if (!form) {
    throw formNotFoundError();
  }

  const membership = form.workspace.members[0];

  if (
    !membership ||
    membership.role === "VIEWER"
  ) {
    throw forbiddenError(
      "You do not have permission to delete this form.",
    );
  }

  return prisma.form.update({
    where: {
      id: formId,
    },
    data: {
      deletedAt: new Date(),
      status: "ARCHIVED",
    },
  });
}

export async function listQuestions(
  formId: string,
  userId: string,
) {
  const form = await getForm(
    formId,
    userId,
  );

  const schema = getFormSchema(form.schema);

  return schema.sections.flatMap((section) =>
    section.questions.map((question, index) => ({
      ...question,
      sectionId: section.id,
      position: index,
    })),
  );
}

export async function createQuestion(
  formId: string,
  userId: string,
  input: {
    label: string;
    description?: string | undefined;
    type: QuestionType;
    required: boolean;
    options?:
      | FormQuestionOption[]
      | undefined;
    settings?:
      | Record<string, unknown>
      | undefined;
    sectionId?: string | undefined;
    imageUrl?: string | undefined;
    imageAlign?: "LEFT" | "CENTER" | "RIGHT" | undefined;
    imageWidth?: number | undefined;
    imageCaption?: string | undefined;
  },
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);

  const schema = getFormSchema(form.schema);

  if (schema.sections.length === 0) {
    schema.sections.push({
      id: createSectionId(),
      title: "Default section",
      questions: [],
    });
  }

  // Target the requested section, else the last section (so a question added
  // right after creating a new section lands in it), else the first.
  const targetSection = input.sectionId
    ? schema.sections.find((s) => s.id === input.sectionId)
    : schema.sections[schema.sections.length - 1];

  if (!targetSection) {
    const error = new Error(
      "Form has no section.",
    );
    error.name = "FORM_SCHEMA_INVALID";
    throw error;
  }

  const question: FormQuestion = {
    id: createQuestionId(),
    label: labelForStatus(input.label, form.status, input.type),
    description:
      input.description?.trim() ?? null,
    type: input.type,
    required: isAnswerableQuestion({ type: input.type }) ? input.required : false,
    ...(input.options !== undefined
      ? {
          options: input.options,
        }
      : {}),
    ...(input.settings !== undefined
      ? {
          settings: input.settings,
        }
      : {}),
    ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
    ...(input.imageAlign !== undefined ? { imageAlign: input.imageAlign } : {}),
    ...(input.imageWidth !== undefined ? { imageWidth: input.imageWidth } : {}),
    ...(input.imageCaption !== undefined
      ? { imageCaption: input.imageCaption.trim() }
      : {}),
  };

  targetSection.questions.push(question);

  const updatedForm = await tx.form.update({
    where: {
      id: formId,
    },
    data: {
      schema: toPrismaJson(schema),
    },
  });

  return {
    form: updatedForm,
    question,
  };
  });
}

export async function createSection(
  formId: string,
  userId: string,
  input: { title?: string | undefined; afterQuestionId?: string | undefined },
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);
  const schema = getFormSchema(form.schema);

  if (schema.sections.length >= SECTIONS_PER_FORM_MAX) {
    throw new z.ZodError([
      { code: "too_big", origin: "array", maximum: SECTIONS_PER_FORM_MAX, inclusive: true, input: schema.sections, path: ["sections"], message: "Too big" },
    ]);
  }

  const section = {
    id: createSectionId(),
    title: input.title?.trim() || `Section ${schema.sections.length + 1}`,
    questions: [] as FormQuestion[],
  };
  if (input.afterQuestionId !== undefined) {
    // Split: the new section goes right after the selected question's section
    // and takes over the questions that followed the selected question.
    const sectionIndex = schema.sections.findIndex((s) =>
      s.questions.some((q) => q.id === input.afterQuestionId),
    );
    const host = schema.sections[sectionIndex];
    if (!host) {
      const error = new Error("Question not found.");
      error.name = "QUESTION_NOT_FOUND";
      throw error;
    }
    const questionIndex = host.questions.findIndex((q) => q.id === input.afterQuestionId);
    section.questions = host.questions.splice(questionIndex + 1);
    schema.sections.splice(sectionIndex + 1, 0, section);
  } else {
    schema.sections.push(section);
  }

  const updatedForm = await tx.form.update({
    where: { id: formId },
    data: { schema: toPrismaJson(schema) },
  });

  return { form: updatedForm, section };
  });
}

export async function updateSection(
  formId: string,
  sectionId: string,
  userId: string,
  input: { title: string; jumpRules?: SectionJumpRule[] },
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);
  const schema = getFormSchema(form.schema);

  const section = schema.sections.find((s) => s.id === sectionId);
  if (!section) {
    const error = new Error("Section not found.");
    error.name = "QUESTION_NOT_FOUND";
    throw error;
  }
  section.title = input.title.trim();

  if (input.jumpRules !== undefined) {
    // Mirror how updateQuestion handles conditions: store a non-empty array,
    // delete the key when empty so a cleared ruleset round-trips as absent.
    if (input.jumpRules.length > 0) {
      section.jumpRules = input.jumpRules;
    } else {
      delete section.jumpRules;
    }
  }

  return tx.form.update({
    where: { id: formId },
    data: { schema: toPrismaJson(schema) },
  });
  });
}

export async function deleteSection(
  formId: string,
  sectionId: string,
  userId: string,
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);
  const schema = getFormSchema(form.schema);

  if (schema.sections.length <= 1) {
    const error = new Error("A form must keep at least one section.");
    error.name = "FORM_SCHEMA_INVALID";
    throw error;
  }

  const index = schema.sections.findIndex((s) => s.id === sectionId);
  if (index === -1) {
    const error = new Error("Section not found.");
    error.name = "QUESTION_NOT_FOUND";
    throw error;
  }

  // Move the removed section's questions into the previous (or next) section
  // rather than deleting them along with the section.
  const [removed] = schema.sections.splice(index, 1);
  const fallback = schema.sections[Math.max(0, index - 1)];
  if (removed && fallback) {
    fallback.questions.push(...removed.questions);
  }

  return tx.form.update({
    where: { id: formId },
    data: { schema: toPrismaJson(schema) },
  });
  });
}

/**
 * Apply image fields from an update to a stored question. Removing the image
 * (imageUrl: null) also drops imageAlign/imageWidth/imageCaption so they can't go stale.
 */
export function applyImageFieldUpdates(
  question: FormQuestion,
  input: {
    imageUrl?: string | null | undefined;
    imageAlign?: "LEFT" | "CENTER" | "RIGHT" | undefined;
    imageWidth?: number | null | undefined;
    imageCaption?: string | null | undefined;
  },
): void {
  if (input.imageUrl === null) {
    delete question.imageUrl;
    delete question.imageAlign;
    delete question.imageWidth;
    delete question.imageCaption;
    return;
  }

  if (input.imageUrl !== undefined) {
    question.imageUrl = input.imageUrl;
  }

  if (input.imageAlign !== undefined) {
    question.imageAlign = input.imageAlign;
  }

  if (input.imageWidth !== undefined) {
    if (input.imageWidth === null) {
      delete question.imageWidth;
    } else {
      question.imageWidth = input.imageWidth;
    }
  }

  if (input.imageCaption !== undefined) {
    if (input.imageCaption === null) {
      delete question.imageCaption;
    } else {
      question.imageCaption = input.imageCaption.trim();
    }
  }
}

export async function updateQuestion(
  formId: string,
  questionId: string,
  userId: string,
  input: {
    label?: string | undefined;
    description?:
      | string
      | null
      | undefined;
    type?: QuestionType | undefined;
    required?: boolean | undefined;
    options?:
      | FormQuestionOption[]
      | null
      | undefined;
    settings?:
      | Record<string, unknown>
      | undefined;
    conditions?:
      | Array<{ questionId: string; operator: string; value?: string | undefined }>
      | null
      | undefined;
    conditionGroup?: ConditionGroup | null | undefined;
    imageUrl?: string | null | undefined;
    imageAlign?: "LEFT" | "CENTER" | "RIGHT" | undefined;
    imageWidth?: number | null | undefined;
    imageCaption?: string | null | undefined;
  },
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);

  const schema = getFormSchema(form.schema);

  let found = false;

  for (const section of schema.sections) {
    const question = section.questions.find(
      (item) => item.id === questionId,
    );

    if (!question) {
      continue;
    }

    found = true;

    // The route schema cannot see the stored type on a description-only PATCH, so enforce the hint cap here.
    const effectiveType = input.type ?? question.type;
    if (
      typeof input.description === "string" &&
      effectiveType !== "TEXT_BLOCK" &&
      input.description.trim().length > QUESTION_DESCRIPTION_MAX
    ) {
      throw new z.ZodError([
        { code: "too_big", origin: "string", maximum: QUESTION_DESCRIPTION_MAX, inclusive: true, input: input.description, path: ["description"], message: "Too big" },
      ]);
    }

    if (input.label !== undefined) {
      question.label = labelForStatus(input.label, form.status, effectiveType);
    }

    if (input.description !== undefined) {
      question.description =
        input.description?.trim() ?? null;
    }

    if (input.type !== undefined) {
      question.type = input.type;
    }

    if (input.required !== undefined) {
      question.required = input.required;
    }

    if (input.options !== undefined) {
      if (input.options === null) {
        delete question.options;
      } else {
        question.options = input.options;
      }
    }

    if (input.settings !== undefined) {
      question.settings = input.settings;
    }

    if (input.conditions !== undefined) {
      if (input.conditions === null) {
        delete question.conditions;
      } else {
        question.conditions = input.conditions;
        // A non-empty legacy write wins: keep one representation.
        if (input.conditions.length > 0 && input.conditionGroup === undefined) {
          delete question.conditionGroup;
        }
      }
    }

    if (input.conditionGroup !== undefined) {
      if (input.conditionGroup === null) {
        delete question.conditionGroup;
      } else {
        // Reference rules need the whole form; only changed groups are checked.
        if (JSON.stringify(question.conditionGroup) !== JSON.stringify(input.conditionGroup)) {
          assertConditionRefs(schema, questionId, input.conditionGroup);
        }
        question.conditionGroup = input.conditionGroup;
        delete question.conditions;
      }
    }

    applyImageFieldUpdates(question, input);

    if (!isAnswerableQuestion(question)) {
      question.required = false;
    }

    break;
  }

  if (!found) {
    throw questionNotFoundError();
  }

  const updatedForm = await tx.form.update({
    where: {
      id: formId,
    },
    data: {
      schema: toPrismaJson(schema),
    },
  });

  const updatedQuestion = schema.sections
    .flatMap((section) => section.questions)
    .find(
      (question) => question.id === questionId,
    );

  return {
    form: updatedForm,
    question: updatedQuestion,
  };
  });
}

export async function deleteQuestion(
  formId: string,
  questionId: string,
  userId: string,
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);

  const schema = getFormSchema(form.schema);

  let found = false;

  for (const section of schema.sections) {
    const originalLength =
      section.questions.length;

    section.questions = section.questions.filter(
      (question) => question.id !== questionId,
    );

    if (
      section.questions.length !==
      originalLength
    ) {
      found = true;
    }
  }

  if (!found) {
    throw questionNotFoundError();
  }

  return tx.form.update({
    where: {
      id: formId,
    },
    data: {
      schema: toPrismaJson(schema),
    },
  });
  });
}

export async function reorderSections(
  formId: string,
  userId: string,
  sectionIds: string[],
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);
  const schema = getFormSchema(form.schema);

  // Whole section objects move, so questions, ids and jump rules stay intact.
  const ordered = orderSectionsByIds(schema.sections, sectionIds);
  if (!ordered) {
    const error = new Error("sectionIds must contain every section exactly once.");
    error.name = "INVALID_QUESTION_ORDER";
    throw error;
  }
  schema.sections = ordered;

  return tx.form.update({
    where: { id: formId },
    data: { schema: toPrismaJson(schema) },
  });
  });
}

export async function reorderQuestions(
  formId: string,
  userId: string,
  questionIds: string[],
) {
  await getEditableForm(formId, userId);
  return prisma.$transaction(async (tx) => {
  const form = await lockFormRow(tx, formId);

  const schema = getFormSchema(form.schema);

  // Map every question (across ALL sections) to the section it belongs to, so
  // reordering works for multi-section forms instead of only sections[0].
  const questionsById = new Map<string, FormQuestion>();
  for (const section of schema.sections) {
    for (const question of section.questions) {
      questionsById.set(question.id, question);
    }
  }

  const totalQuestions = questionsById.size;

  if (
    questionIds.length !== totalQuestions ||
    new Set(questionIds).size !== questionIds.length ||
    questionIds.some((id) => !questionsById.has(id))
  ) {
    const error = new Error(
      "questionIds must contain every question exactly once.",
    );
    error.name = "INVALID_QUESTION_ORDER";
    throw error;
  }

  // The desired global order comes from questionIds. Within each section, keep
  // that section's questions but reorder them by their index in questionIds.
  const globalOrder = new Map(questionIds.map((id, index) => [id, index]));
  for (const section of schema.sections) {
    section.questions.sort(
      (a, b) => (globalOrder.get(a.id) ?? 0) - (globalOrder.get(b.id) ?? 0),
    );
  }

  return tx.form.update({
    where: {
      id: formId,
    },
    data: {
      schema: toPrismaJson(schema),
    },
  });
  });
}

export async function publishForm(
  formId: string,
  userId: string,
) {
  const form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: {
            userId,
          },
        },
      },
    },
    include: {
      workspace: {
        include: {
          members: {
            where: {
              userId,
            },
          },
        },
      },
    },
  });

  if (!form) {
    throw formNotFoundError();
  }

  const membership = form.workspace.members[0];

  if (
    !membership ||
    membership.role === "VIEWER"
  ) {
    throw forbiddenError(
      "You do not have permission to publish this form.",
    );
  }

  const schema = getFormSchema(form.schema);

  const questions = answerableQuestions(
    schema.sections.flatMap((section) => section.questions),
  );

  if (questions.length === 0) {
    const error = new Error(
      "A form must contain at least one question before publishing.",
    );
    error.name = "FORM_NOT_READY";
    throw error;
  }
  assertQuestionsTitled(questions);
  assertConditionsPublishable(schema);
  assertSectionJumpsPublishable(schema);
  for (const question of questions) {
    const problem = validateQuestionSettings(question.type, question.settings);
    if (problem) {
      const error = new Error(`Question "${plainQuestionLabel(question.label)}": ${problem}`);
      error.name = "FORM_NOT_READY";
      throw error;
    }
  }
  // Reopening a closed form whose scheduled close date has already passed
  // would be closed again by the next sweep, so ask the owner to fix it first.
  if (form.status === "CLOSED" && schema.settings.scheduledCloseAt) {
    if (new Date(schema.settings.scheduledCloseAt) <= new Date()) {
      const error = new Error(
        "The scheduled close date has passed. Update or clear it in Settings before reopening.",
      );
      error.name = "FORM_NOT_READY";
      throw error;
    }
  }

  // Snapshot the version and flip status to PUBLISHED atomically, so we can
  // never end up with an orphaned version row and a still-DRAFT form. The
  // version number is re-read inside the transaction to shrink the race window
  // between concurrent publishes.
  const { updatedForm, newVersion } = await prisma.$transaction(async (tx) => {
    // Active-form limit: take the per-workspace lock FIRST, then decide from a
    // fresh read inside the transaction. Re-publishing a live form is not a new
    // activation, and no settings check is made (already-enabled UPI/Razorpay
    // forms keep working).
    await lockActiveForms(tx, form.workspaceId);
    const current = await tx.form.findUnique({
      where: { id: formId },
      select: { version: true, status: true, deletedAt: true, workspaceId: true },
    });
    if (current?.deletedAt) {
      throw formNotFoundError();
    }
    // A concurrent approval moved the form to another workspace between the
    // pre-lock read and the lock: the lock was taken on the old key, so stop
    // (the caller retries) rather than count against the wrong workspace.
    if (current?.workspaceId !== form.workspaceId) {
      throw formNotFoundError("Form not found or not editable.");
    }
    if (current?.status !== "PUBLISHED") {
      await assertCanPublish(tx, {
        workspaceId: form.workspaceId,
        formId,
        actor: { id: userId },
      });
    }
    const nextVersion = (current?.version ?? form.version) + 1;

    await tx.formVersion.create({
      data: {
        formId: form.id,
        versionNumber: nextVersion,
        schema: toPrismaJson(schema),
        title: form.title,
        description: form.description,
        createdBy: userId,
        publishedAt: new Date(),
      },
    });

    const updated = await tx.form.update({
      where: { id: formId },
      data: {
        status: "PUBLISHED",
        version: nextVersion,
      },
    });

    return { updatedForm: updated, newVersion: nextVersion };
  }, { timeout: 10_000, maxWait: 5_000 });

  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_PUBLISHED",
    entityType: "form",
    entityId: form.id,
    metadata: { title: form.title, version: newVersion },
  }).catch((err) => console.error("logAction FORM_PUBLISHED failed:", err));

  // Notify workspace owners/admins that a form went live (the FORM_PUBLISHED
  // notification type existed but was never emitted). notifyFormEvent filters
  // out the actor, so the publisher won't notify themselves.
  void (async () => {
    const managers = await prisma.workspaceMember.findMany({
      where: {
        workspaceId: form.workspaceId,
        role: { in: ["OWNER", "ADMIN"] },
      },
      select: { userId: true },
    });
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    await notifyFormEvent({
      formId: form.id,
      formTitle: form.title,
      actorId: userId,
      actorName: actor?.name ?? "Someone",
      type: "FORM_PUBLISHED",
      targetUserIds: managers.map((m) => m.userId),
    });
  })().catch((err) => console.error("FORM_PUBLISHED notification failed:", err));

  // Outbound webhooks (form.published). Fire-and-forget so a webhook can never
  // break publishing.
  void (async () => {
    await sendFormEventWebhooks(
      {
        id: updatedForm.id,
        title: updatedForm.title,
        slug: updatedForm.slug,
        status: updatedForm.status,
      },
      "form.published",
    );
  })().catch((err) => console.error("form.published webhook trigger failed:", err));

  return updatedForm;
}

/**
 * Where-clause fragment for silent public lookups (start tracking, duplicate
 * pre-check, partial-save drafts): a suspended organisation's forms behave
 * exactly like missing forms (generic 404, no analytics noise, no leak).
 */
const NOT_ORG_SUSPENDED = {
  NOT: { workspace: { organisation: { is: { status: "SUSPENDED" as const } } } },
} as const;

export async function getPublicForm(
  slug: string,
  opts: { analytics?: boolean } = {},
) {
  // Only PUBLISHED forms are ever publicly reachable. Fetching DRAFT/APPROVED/
  // CHANGES_REQUESTED forms here would leak unpublished form structure to anyone
  // who guesses a slug, so we scope strictly to PUBLISHED.
  //
  // Scheduled publishing (scheduledPublishAt) is handled by publishDueForms(),
  // which runs on a timer — NOT lazily on this read path. Mutating form state
  // inside an unauthenticated GET is both an HTTP-semantics violation and a way
  // for an anonymous visitor to trigger a permanent publish, so we don't do it.
  const form = await prisma.form.findFirst({
    where: {
      slug,
      deletedAt: null,
      status: "PUBLISHED",
    },
    include: {
      workspace: {
        select: {
          name: true,
          logoUrl: true,
          primaryColor: true,
          organisation: { select: { status: true } },
        },
      },
    },
  });

  if (!form) {
    const error = new Error(
      "Published form not found.",
    );
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  if (form.workspace.organisation?.status === "SUSPENDED") {
    throw new HttpError(403, "FORM_UNAVAILABLE", "This form is temporarily unavailable.");
  }

  // Track view (fire-and-forget; never let analytics failure break form load)
  // `analytics: false` (the respondent rejected optional analytics) skips the count.
  if (opts.analytics !== false) {
    void prisma.formAnalytics
      .create({ data: { formId: form.id, event: "view" } })
      .catch((err) => console.error("formAnalytics view tracking failed:", err));
  }

  const schema = getFormSchema(form.schema);

  // Strip owner-only settings (email engagement toggles) from the public
  // payload so anonymous respondents never see them. Mirrors stripAnswerKeys'
  // destructure-and-`void` pattern for intentional omission.
  // Also strip `payment` from the public settings: it is re-exposed only via
  // the derived top-level `payment` block below, so the client has a single
  // source of truth (no duplicated shape). The secret is never read here.
  const {
    responseNotification,
    sendConfirmationEmail,
    payment,
    capacity,
    manualUpi,
    luckyDraw,
    poster,
    requireRespondentSignin,
    ...publicSettings
  } = schema.settings;
  void poster;
  void luckyDraw;
  void requireRespondentSignin;
  // Effective sign-in requirement (platform switch AND form switch), computed here
  // so the public page and the submit endpoint agree.
  const access = await getFormAccess(form.id);
  const respondentSignin = resolveRespondentSignin(
    await getPlatformRespondentSignin(),
    schema.settings,
    access,
  );
  void responseNotification;
  void sendConfirmationEmail;
  void payment;
  void capacity;
  void manualUpi;
  const activeManualUpi = getActiveManualUpi(schema.settings);

  // Count submitted responses ONLY when capacity is enabled (zero cost for the
  // overwhelming majority of forms, which have no capacity block). Drafts live
  // in a separate table (FormDraft) so they are structurally excluded — only
  // submitted FormResponse rows count toward a seat.
  const submitted = capacity?.enabled
    ? await prisma.formResponse.count({ where: { formId: form.id } })
    : 0;

  // Owner allow-list lookup only when payments are on (no extra query otherwise).
  const paymentsAllowed = payment?.enabled
    ? await isWorkspacePaymentsAllowed(form.workspaceId)
    : false;

  return {
    id: form.id,
    slug: form.slug,
    title: form.title,
    description: form.description,
    // Boolean only: respondents see a neutral warning, never report details.
    flagged: form.flaggedAt !== null,
    respondentSignin: {
      required: respondentSignin.required,
      requireVerifiedEmail: respondentSignin.requireVerifiedEmail,
      consentVersion: CURRENT_CONSENT_VERSION,
    },
    // Derived "who can respond" block: the mode and (for the domain mode) the
    // domain names only. Never the approved list, the code or its hash.
    access: publicAccessBlock(access),
    branding: {
      workspaceName: form.workspace.name,
      logoUrl: form.workspace.logoUrl,
      primaryColor: form.workspace.primaryColor,
    },
    // Derived payment block, sibling of `schema` (matches PublicForm.payment).
    // Guarded with isValidAmountPaise so the public label never advertises an
    // amount the order endpoint would reject. Only the public key id is ever
    // exposed; the secret and webhook secret are never read here.
    payment: (() => {
      if (!payment?.enabled) return { required: false as const };
      // `configured` also requires the workspace owner to be allow-listed, so a
      // legacy payment-enabled form in a non-allowed workspace blocks submit.
      const configured = isRazorpayConfigured() && paymentsAllowed;
      // Narrow on `payment.mode` directly so the discriminated union resolves
      // per-mode fields. A legacy form carries `mode: "fixed"` from the
      // normalizer, so the fixed branch covers it too.
      if (payment.mode === "respondent") {
        // respondent: resolve concrete bounds (defaults to the global range) so
        // the client always has an explicit range to display and validate.
        return {
          required: true as const,
          mode: "respondent" as const,
          minAmount: payment.minAmount ?? MIN_PAISE,
          maxAmount: payment.maxAmount ?? MAX_PAISE,
          currency: "INR" as const,
          description: payment.description ?? null,
          keyId: getPublicKeyId(),
          configured,
        };
      }
      if (!isValidAmountPaise(payment.amount)) {
        return { required: false as const };
      }
      return {
        required: true as const,
        mode: "fixed" as const,
        amount: payment.amount,
        currency: "INR" as const,
        description: payment.description ?? null,
        keyId: getPublicKeyId(),
        configured,
      };
    })(),
    // Derived capacity block, sibling of `schema` (matches PublicForm.capacity).
    // Exposes only respondent-relevant data (limit, submitted, seatsLeft); the
    // raw owner setting is stripped above. seatsLeft is clamped at 0 so a stale
    // or over-count can never display a negative number.
    capacity: (() => {
      if (!capacity?.enabled) return { enabled: false as const };
      const seatsLeft = Math.max(0, capacity.limit - submitted);
      return {
        enabled: true as const,
        limit: capacity.limit,
        submitted,
        seatsLeft,
      };
    })(),
    // Derived manual-UPI block (explicit field picking, never a spread of the
    // stored setting). Raw `manualUpi` is stripped from schema.settings above.
    manualUpi: activeManualUpi
      ? {
          enabled: true as const,
          upiId: activeManualUpi.upiId,
          payeeName: activeManualUpi.payeeName,
          requireScreenshot: activeManualUpi.requireScreenshot,
          ...(activeManualUpi.amount !== undefined
            ? { amount: activeManualUpi.amount }
            : {}),
          ...(activeManualUpi.instructions
            ? { instructions: activeManualUpi.instructions }
            : {}),
        }
      : { enabled: false as const },
    schema: {
      version: schema.version,
      // Strip answer-key fields (correctAnswer/points) from every question so
      // quiz respondents can't read the answers out of the public payload.
      sections: stripAnswerKeys(schema.sections),
      settings: publicSettings,
      ...(schema.confirmationMessage !==
      undefined
        ? {
            confirmationMessage:
              schema.confirmationMessage,
          }
        : {}),
    },
  };
}

/**
 * Create a Razorpay order for a payment-enabled published form. The amount is
 * computed server-side from stored settings and never trusted from the client.
 * Inserts a `Payment` row (status `created`) bound to the form/order before
 * returning, so the verified-submit path and the webhook can both look it up.
 */
export async function createPaymentOrder(
  slug: string,
  input: {
    answers: Record<string, unknown>;
    email?: string | undefined;
    requestedAmount?: number | undefined;
    access?: AccessSupplied;
  },
  caller?: SubmitCaller,
) {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED" },
    include: { workspace: { select: { organisation: { select: { status: true } } } } },
  });
  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  if (form.workspace?.organisation?.status === "SUSPENDED") {
    throw new HttpError(403, "FORM_UNAVAILABLE", "This form is temporarily unavailable.");
  }

  const schema = getFormSchema(form.schema);
  const payment = schema.settings.payment;
  // Sign-in gate BEFORE validation, Razorpay or any Payment row, so every
  // payment is tied to an account when sign-in is required.
  const access = await getFormAccess(form.id);
  const signin = resolveRespondentSignin(await getPlatformRespondentSignin(), schema.settings, access);
  assertSigninSatisfied(signin, caller);
  // Access gate (also before the payment.enabled check): a rejected person never
  // gets an order, a Payment row or any validation feedback.
  await assertAccessSatisfied(access, form.id, caller, input.access);
  if (caller && guardsOneResponsePerAccount(signin, schema.settings, access)) {
    const prior = await prisma.formResponse.findFirst({
      where: { formId: form.id, respondentId: caller.id },
      select: { id: true },
    });
    // Money is never taken for a response that cannot be created.
    if (prior) throw alreadyResponded(prior.id);
  }
  if (!payment?.enabled) {
    const error = new Error("This form does not require payment.");
    error.name = "PAYMENT_NOT_REQUIRED";
    throw error;
  }

  if (!isRazorpayConfigured()) {
    const error = new Error("Payments are not configured.");
    error.name = "PAYMENTS_NOT_CONFIGURED";
    throw error;
  }

  // Non-allow-listed workspace: same generic error as "unconfigured", raised
  // BEFORE any validation, Razorpay call or Payment row.
  if (!(await isWorkspacePaymentsAllowed(form.workspaceId))) {
    const error = new Error("Payments are not configured.");
    error.name = "PAYMENTS_NOT_CONFIGURED";
    throw error;
  }

  // Non-persisting pre-check, run BEFORE any order exists so a payer is never
  // charged for a submission the real submit would reject. Same rules as
  // submitFormResponse (which remains the authoritative gate).
  const normalizedEmail = input.email?.trim().toLowerCase();
  if (schema.settings.collectEmail && !normalizedEmail) {
    const error = new Error("Email address is required.");
    error.name = "EMAIL_REQUIRED";
    throw error;
  }
  validateSubmission(schema, input.answers);
  if (
    normalizedEmail &&
    (await hasDuplicateResponse(form.id, schema, normalizedEmail))
  ) {
    const error = new Error("You have already submitted a response.");
    error.name = "DUPLICATE_RESPONSE";
    throw error;
  }

  // Capacity pre-order re-check: if the form is already full, reject BEFORE any
  // Razorpay order or Payment row is created, so a payer is never charged for a
  // seat that no longer exists. The authoritative atomic gate still runs at
  // verified-submit (see submitFormResponse); this is a courtesy pre-check.
  if (schema.settings.capacity?.enabled) {
    const submitted = await prisma.formResponse.count({
      where: { formId: form.id },
    });
    if (submitted >= schema.settings.capacity.limit) {
      const error = new Error(
        "This form is fully booked — no more responses are being accepted.",
      );
      error.name = "FORM_FULL";
      throw error;
    }
  }

  // Resolve the authoritative amount server-side. The client proposal
  // (requestedAmount) is consulted ONLY in respondent mode, and only after
  // bounds validation. This runs BEFORE createRazorpayOrder and payment.create,
  // so a rejected amount produces no order and no Payment row.
  let amountPaise: number;

  // Narrow on `payment.mode` directly. The normalizer (getFormSchema) always
  // sets `mode` ("fixed" for legacy forms), so a missing mode never reaches
  // here; the fixed branch is the back-compat path.
  if (payment.mode === "respondent") {
    const requested = input.requestedAmount;
    if (requested == null) {
      throw amountInvalid("Please enter an amount to pay.");
    }
    const min = payment.minAmount ?? MIN_PAISE; // floor at ₹1
    const max = payment.maxAmount ?? MAX_PAISE; // cap at ₹1,50,000
    if (!isValidAmountPaise(requested) || requested < min || requested > max) {
      console.warn(
        `[razorpay] PAYMENT_AMOUNT_INVALID form=${form.id} requested=${String(
          requested,
        )} min=${min} max=${max}`,
      );
      const minRs = paiseToRupees(min).toLocaleString("en-IN");
      const maxRs = paiseToRupees(max).toLocaleString("en-IN");
      throw amountInvalid(`Amount must be between ₹${minRs} and ₹${maxRs}.`);
    }
    amountPaise = requested;
  } else {
    // fixed: ignore any client amount entirely (existing behavior, existing
    // guard preserved).
    if (!isValidAmountPaise(payment.amount)) {
      console.warn(
        `[razorpay] PAYMENT_AMOUNT_INVALID form=${form.id} amount=${String(
          payment.amount,
        )}`,
      );
      throw amountInvalid("The configured payment amount is invalid.");
    }
    amountPaise = payment.amount;
  }

  const order = await createRazorpayOrder({ amountPaise, slug });

  await prisma.payment.create({
    data: {
      formId: form.id,
      razorpayOrderId: order.id,
      amount: amountPaise,
      currency: "INR",
      status: "created",
      notes: { slug },
      // Only when sign-in is required: the payer account owns this order.
      ...(signin.required && caller ? { userId: caller.id } : {}),
    },
  });

  return {
    orderId: order.id,
    amount: amountPaise,
    currency: "INR" as const,
    keyId: getPublicKeyId(),
  };
}

/**
 * Pre-Checkout duplicate pre-check. Returns a boolean ONLY (never any response
 * data or stored emails), and performs a DB lookup only when the form actually
 * applies a duplicate guard (collectEmail && !allowMultipleResponses). Used so a
 * known-duplicate respondent is not charged and then rejected on submit (FR31).
 */
export async function checkAlreadyResponded(
  slug: string,
  email: string,
): Promise<{ alreadyResponded: boolean }> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED", ...NOT_ORG_SUSPENDED },
  });
  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }

  const schema = getFormSchema(form.schema);
  // Normalize identically to the submit-path duplicate guard (trim + lowercase).
  const normalized = email.trim().toLowerCase();
  return {
    alreadyResponded: await hasDuplicateResponse(form.id, schema, normalized),
  };
}

/**
 * True when this (already normalized) email has a stored response AND the form
 * applies a duplicate guard (collectEmail && !allowMultipleResponses). Shared by
 * the response-check route and the payment-order pre-check; only hits the DB
 * when the guard applies.
 */
async function hasDuplicateResponse(
  formId: string,
  schema: FormSchema,
  normalizedEmail: string,
): Promise<boolean> {
  const { collectEmail, allowMultipleResponses } = schema.settings;
  if (!(collectEmail && !allowMultipleResponses)) return false;
  const found = await prisma.formResponse.findFirst({
    where: { formId, respondentEmail: normalizedEmail },
    select: { id: true },
  });
  return Boolean(found);
}

/**
 * Razorpay webhook handler (reconciliation; never the primary save path). It is
 * `res`-free and returns Promise<void>: a bad/absent signature THROWS
 * WEBHOOK_SIGNATURE_INVALID (the route maps it to 400); every other condition
 * returns normally (the route acks 200). It never creates a FormResponse (it
 * has no answers) and is idempotent.
 */
export async function handleRazorpayWebhook(
  rawBody: Buffer | string | undefined,
  signature: string,
  parsedEvent: unknown,
): Promise<void> {
  // 1. Unconfigured: ack with a no-op but WARN on EVERY occurrence so a deploy
  //    that forgot RAZORPAY_WEBHOOK_SECRET leaves a durable, greppable signal.
  if (!isRazorpayConfigured() || !process.env.RAZORPAY_WEBHOOK_SECRET) {
    console.warn(
      "[razorpay] WEBHOOK_SECRET_UNSET — dropping webhook; reconciliation disabled",
    );
    return;
  }

  // 2. Signature check (fail-closed). Absent/empty body or a mismatch throws.
  if (!rawBody || rawBody.length === 0) {
    const error = new Error("Invalid signature.");
    error.name = "WEBHOOK_SIGNATURE_INVALID";
    throw error;
  }
  if (!verifyWebhookSignature(rawBody, signature)) {
    const error = new Error("Invalid signature.");
    error.name = "WEBHOOK_SIGNATURE_INVALID";
    throw error;
  }

  // 3. Allow-list the handled events; everything else is acknowledged + ignored.
  const event = (parsedEvent as { event?: unknown } | null)?.event;
  if (event !== "payment.captured" && event !== "order.paid") {
    return;
  }

  // 4. Per-event entity extraction (the two events nest differently).
  const payload = (parsedEvent as { payload?: unknown } | null)?.payload as
    | {
        payment?: {
          entity?: { id?: string; order_id?: string; amount?: number; notes?: Record<string, string> };
        };
        order?: { entity?: { id?: string; amount?: number } };
      }
    | undefined;
  const paymentEntity = payload?.payment?.entity;
  const orderEntity = payload?.order?.entity;

  // 4a. Pass purchase: payment.captured with notes.passUserId → grant pass, return early.
  if (event === "payment.captured" && paymentEntity?.notes?.passUserId) {
    const passUserId = paymentEntity.notes.passUserId;
    const passUser = await prisma.user.findUnique({
      where: { id: passUserId },
      select: { passGrantedAt: true, email: true },
    });
    if (!passUser) {
      console.warn(`[razorpay] pass activation: user not found passUserId=${passUserId}`);
      return;
    }
    if (passUser.passGrantedAt !== null) {
      console.log(`[razorpay] pass already activated userId=${passUserId} — idempotency skip`);
      return;
    }
    await prisma.user.update({
      where: { id: passUserId },
      data: { passGrantedAt: new Date(), passSource: "PURCHASE" },
    });
    void createNotification({
      userId: passUserId,
      type: "BILLING_NOTICE",
      title: "Qivo Pass activated",
      message: "Your Qivo Pass is now active. Your limits are lifted.",
    }).catch((err: unknown) => console.error("[razorpay] pass notification failed:", err));
    void sendPassActivationEmail(passUser.email, { activationDate: new Date() }).catch(
      (err: unknown) => console.error("[razorpay] pass activation email failed:", err),
    );
    void logAction({
      workspaceId: PLATFORM_AUDIT_WORKSPACE_ID,
      userId: passUserId,
      action: "PASS_GRANTED",
      entityType: "user",
      entityId: passUserId,
      metadata: { source: "PURCHASE", paymentId: paymentEntity?.id },
    }).catch((err: unknown) => console.error("[razorpay] pass audit log failed:", err));
    console.log(`[razorpay] pass activated userId=${passUserId} paymentId=${paymentEntity?.id ?? "unknown"}`);
    return;
  }

  const orderId = paymentEntity?.order_id ?? orderEntity?.id;
  const paymentId = paymentEntity?.id ?? null;
  const observedAmount = paymentEntity?.amount ?? orderEntity?.amount ?? null;

  if (!orderId) {
    console.warn(
      `[razorpay] WEBHOOK_ORDER_UNRESOLVED event=${String(event)} — no order id; skipping`,
    );
    return;
  }

  // 5. Idempotent reconciliation keyed by razorpayOrderId.
  const existing = await prisma.payment.findUnique({
    where: { razorpayOrderId: orderId },
  });

  if (!existing) {
    // order-create always inserts the row first, so this should never run.
    // Payment.formId is NOT NULL — never fabricate a formId-less row.
    console.warn(
      `[razorpay] WEBHOOK_PAYMENT_NOT_FOUND order=${orderId} — no Payment row; skipping`,
    );
    return;
  }

  // Amount reconciliation: the ONLY amount cross-check in the system. Never
  // throw, never overwrite the authoritative snapshot; WARN-log on mismatch.
  if (observedAmount != null && observedAmount !== existing.amount) {
    console.warn(
      `[razorpay] WEBHOOK_AMOUNT_MISMATCH order=${orderId} snapshot=${existing.amount} observed=${observedAmount}`,
    );
  }

  // Merge reconciliation context into notes (last-writer-wins is acceptable).
  const baseNotes =
    existing.notes && typeof existing.notes === "object"
      ? (existing.notes as Record<string, unknown>)
      : {};
  const mergedNotes = {
    ...baseNotes,
    webhookEvent: event,
    observedAmount,
  } satisfies Record<string, unknown>;

  if (existing.status === "verified") {
    // Response already exists; just record the reconciliation context.
    await prisma.payment.update({
      where: { razorpayOrderId: orderId },
      data: { notes: mergedNotes as Prisma.InputJsonValue },
    });
    return;
  }

  if (existing.status === "created") {
    try {
      await prisma.payment.update({
        where: { razorpayOrderId: orderId },
        data: {
          ...(paymentId && !existing.razorpayPaymentId
            ? { razorpayPaymentId: paymentId }
            : {}),
          status: "paid",
          notes: mergedNotes as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      // A concurrent verified submit may have claimed this payment id first.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        console.warn(
          `[razorpay] WEBHOOK_PAYMENT_ID_CLAIMED order=${orderId} — concurrent claim; skipping`,
        );
        return;
      }
      throw err;
    }
    return;
  }

  // Any other status (paid/failed): only refresh the reconciliation notes.
  await prisma.payment.update({
    where: { razorpayOrderId: orderId },
    data: { notes: mergedNotes as Prisma.InputJsonValue },
  });
}

/**
 * Validate a single submitted answer against its question definition. Returns a
 * human-readable problem string if invalid, or null if the answer is acceptable.
 * Called server-side on submit so a crafted request can't bypass the UI's
 * checks. Assumes the value is non-empty (empties are filtered by the caller).
 */
const MAX_TEXT_LEN = 10_000;

// Max number of entries allowed in a MULTI_ENTRY answer. Mirrored client-side in
// apps/web/src/pages/PublicFormPage.tsx (MAX_MULTI_ENTRY_COUNT) — keep both in sync.
const MAX_MULTI_ENTRY_COUNT = 50;

// ─── FILE_UPLOAD / SIGNATURE url enforcement (M1 hardening) ───────────────────
// Every FILE_UPLOAD/SIGNATURE answer is a Cloudinary `secure_url` delivery URL,
// served from the default secure delivery host below. We host-match with the
// built-in URL parser's `.hostname` (never a regex over the raw string), so
// bypass tricks like `res.cloudinary.com.evil.com` or userinfo
// (`https://res.cloudinary.com@evil.com/…`) are correctly rejected.
// (The host set lives in questionImage.ts so form.schemas.ts can share it.)

// Pinned MIME → allowed-extension map covering the builder's allow-list
// vocabulary (MIME_TO_EXT / MIME_FRIENDLY in PublicFormPage.tsx) plus the
// browser-compression reality that FILE_UPLOAD images are re-encoded to .jpg.
// The `image/*` wildcard's extension list is identical to isImageUrl's imageExts
// in apps/web/src/lib/upload.ts so server and client agree on "what is an image".
const MIME_EXTENSIONS: Record<string, string[]> = {
  "image/*": ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"],
  "application/pdf": ["pdf"],
  // Office — OpenXML
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["pptx"],
  // Office — legacy binary
  "application/msword": ["doc"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.ms-powerpoint": ["ppt"],
};

/**
 * Comma-separated extension list for Cloudinary's `allowed_formats` from a
 * question's allowed MIME list, or undefined when no restriction applies.
 */
export function allowedFormatsForTypes(types: unknown): string | undefined {
  if (!Array.isArray(types)) return undefined;
  const exts = new Set<string>();
  for (const mime of types) {
    if (typeof mime !== "string") continue;
    for (const e of MIME_EXTENSIONS[mime] ?? []) exts.add(e);
  }
  return exts.size > 0 ? [...exts].join(",") : undefined;
}

// Extensions treated as a valid signature image (strict subset of image/*).
const SIGNATURE_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);

/**
 * Validate a FILE_UPLOAD/SIGNATURE answer URL. Returns a user-facing error
 * message, or null when the value is acceptable. Pure (no DB/IO) so it is unit
 * tested directly. The host check is the security floor and always runs; the
 * type check is best-effort tightening on top (an unknown/extensionless URL
 * passes the type check once the host check succeeds).
 */
export function isAllowedUploadUrl(
  value: unknown,
  opts: { kind: "file" | "signature"; allowedTypes: string[] },
): string | null {
  if (typeof value !== "string") return "expected a file URL";

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "expected a file URL";
  }

  if (url.protocol !== "https:") return "expected a file URL";
  if (!CLOUDINARY_DELIVERY_HOSTS.has(url.hostname)) {
    return "file must be uploaded to this form";
  }

  // Extension from the pathname's last segment only (never query/fragment).
  const lastSeg = url.pathname.split("/").pop() ?? "";
  const dot = lastSeg.lastIndexOf(".");
  const ext = dot > 0 ? lastSeg.slice(dot + 1).toLowerCase() : "";

  if (opts.kind === "signature") {
    // SIGNATURE is never subject to allowedTypes; it is implicitly an image.
    if (ext !== "" && !SIGNATURE_EXTENSIONS.has(ext)) {
      return "signature must be an image";
    }
    return null;
  }

  // kind === "file": only restrict when an allow-list is configured.
  if (opts.allowedTypes.length === 0) return null;

  const allowedExts = new Set<string>();
  for (const mime of opts.allowedTypes) {
    const exts = MIME_EXTENSIONS[mime];
    if (exts) for (const e of exts) allowedExts.add(e);
  }

  // Unknown (extensionless) → accept via fallback; known-but-not-allowed → reject.
  if (ext !== "" && !allowedExts.has(ext)) return "file type not allowed";
  return null;
}

/**
 * Validate a manual-UPI payment screenshot URL. Returns a user-facing reason,
 * or null when acceptable. Wraps isAllowedUploadUrl (https + Cloudinary host +
 * image extension) and tightens the extensionless fallback: the path must be an
 * image upload and, when CLOUDINARY_CLOUD_NAME is set, belong to this app's cloud.
 */
export function validateProofUrl(url: string): string | null {
  const reason = isAllowedUploadUrl(url, {
    kind: "file",
    allowedTypes: ["image/*"],
  });
  if (reason) {
    return "The screenshot must be an image uploaded through this form.";
  }
  const { pathname } = new URL(url);
  if (!pathname.includes("/image/upload/")) {
    return "The screenshot must be an image uploaded through this form.";
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  if (cloudName && !pathname.startsWith(`/${cloudName}/`)) {
    return "The screenshot must be an image uploaded through this form.";
  }
  return null;
}

/**
 * Lenient phone rule: only digits, spaces, `+`, `-`, `(`, `)`, `.` and 7-15
 * digits in total (E.164 max). Rejects obvious garbage without blocking
 * international formats. Keep identical to isValidPhone in
 * apps/web/src/lib/validation.ts.
 */
export function isValidPhoneNumber(value: string): boolean {
  if (!/^[0-9\s+\-().]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}

function validateAnswerAgainstQuestion(
  question: FormQuestion,
  value: unknown,
): string | null {
  const isString = typeof value === "string";
  const isArray = Array.isArray(value);

  // Cap any string (and each array member) to guard against giant blobs even
  // within the 1MB body limit.
  if (isString && value.length > MAX_TEXT_LEN) {
    return "answer is too long";
  }
  if (isArray) {
    for (const item of value) {
      if (typeof item !== "string") return "invalid selection";
      if (item.length > MAX_TEXT_LEN) return "answer is too long";
    }
  }

  const allowedOptionValues = new Set(
    (question.options ?? []).map((o) => o.value),
  );

  switch (question.type) {
    case "SHORT_TEXT":
    case "LONG_TEXT":
      if (!isString) return "expected text";
      return null;

    case "PHONE":
      if (!isString) return "expected text";
      if (!isValidPhoneNumber(value)) return "invalid phone number";
      return null;

    case "EMAIL":
      if (!isString) return "expected text";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "invalid email";
      return null;

    case "URL":
      if (!isString) return "expected text";
      try {
        new URL(value);
        return null;
      } catch {
        return "invalid URL";
      }

    case "NUMBER": {
      const num = typeof value === "number" ? value : Number(value);
      if (Number.isNaN(num)) return "expected a number";
      return null;
    }
    case "RATING":
    case "LINEAR_SCALE": {
      if (!isValidScaleAnswer(question.type, question.settings, value)) {
        const { min, max } = scaleBounds(question.type, question.settings);
        return `expected a whole number from ${min} to ${max}`;
      }
      return null;
    }
    case "TIME":
      if (!isValidTime(value)) return "invalid time (expected HH:MM)";
      return null;
    case "MULTIPLE_CHOICE_GRID":
    case "CHECKBOX_GRID": {
      const config = parseGridConfig(question.settings);
      if (!config) return "grid is not configured";
      return validateGridAnswer(question.type, config, value);
    }

    case "DATE":
      if (!isString || Number.isNaN(new Date(value).getTime())) {
        return "invalid date";
      }
      return null;

    case "YES_NO":
      if (value !== "yes" && value !== "no" && typeof value !== "boolean") {
        return "expected yes or no";
      }
      return null;

    case "SINGLE_CHOICE":
    case "DROPDOWN":
      if (!isString) return "expected a single selection";
      if (isOtherAnswer(value) && !allowedOptionValues.has(value)) {
        return validateOtherAnswer(value, questionAllowsOther(question));
      }
      if (allowedOptionValues.size > 0 && !allowedOptionValues.has(value)) {
        return "selection is not an available option";
      }
      return null;

    case "MULTIPLE_CHOICE": {
      const selections = isArray ? value : [value];
      let otherCount = 0;
      for (const sel of selections) {
        if (isOtherAnswer(sel) && !allowedOptionValues.has(sel)) {
          otherCount += 1;
          if (otherCount > 1) return "only one Other entry is allowed";
          const problem = validateOtherAnswer(sel, questionAllowsOther(question));
          if (problem) return problem;
        } else if (
          allowedOptionValues.size > 0 &&
          (typeof sel !== "string" || !allowedOptionValues.has(sel))
        ) {
          return "selection is not an available option";
        }
      }
      return null;
    }

    case "FILE_UPLOAD": {
      // Answer is the delivered Cloudinary file URL. Enforce host + (when an
      // allow-list is configured) file type server-side; the client accept/size
      // checks are UX-only and not trusted.
      const allowedTypes = Array.isArray(question.settings?.allowedFileTypes)
        ? (question.settings!.allowedFileTypes as unknown[]).filter(
            (t): t is string => typeof t === "string",
          )
        : [];
      return isAllowedUploadUrl(value, { kind: "file", allowedTypes });
    }

    case "SIGNATURE":
      // Answer is the delivered Cloudinary signature image URL. Host-checked and
      // constrained to an image type; never subject to allowedFileTypes.
      return isAllowedUploadUrl(value, { kind: "signature", allowedTypes: [] });

    case "MULTI_ENTRY":
      if (!isArray) return "expected an array of text entries";
      if (value.length > MAX_MULTI_ENTRY_COUNT) return "too many entries";
      for (const item of value) {
        if (typeof item !== "string") return "expected an array of text entries";
        if (item.trim() === "") return "entries must not be blank";
        if (item.length > MAX_TEXT_LEN) return "answer is too long";
      }
      return null;

    default:
      return null;
  }
}

/**
 * Compare a submitted answer against a question's stored correct answer for quiz
 * scoring. Handles both single-value answers (SHORT_TEXT/SINGLE_CHOICE/etc.) and
 * multiple-choice array answers. For arrays, the response is correct only if the
 * selected set exactly matches the correct set (order-independent). The stored
 * correctAnswer may be a single value or a comma-separated list for multi-select.
 */
function isAnswerCorrect(userAnswer: unknown, correctAnswer: unknown): boolean {
  // An "Other" answer is free text and is never a correct choice.
  if (isOtherAnswer(userAnswer)) return false;
  if (Array.isArray(userAnswer) && userAnswer.some(isOtherAnswer)) return false;

  const correctSet = new Set(
    String(correctAnswer)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

  if (Array.isArray(userAnswer)) {
    const userSet = new Set(
      userAnswer.map((v) => String(v).trim()).filter(Boolean),
    );
    if (userSet.size !== correctSet.size) return false;
    for (const v of userSet) {
      if (!correctSet.has(v)) return false;
    }
    return true;
  }

  // Single-value answer: correct if it matches the (single) correct value, or is
  // the sole member of a one-item correct set.
  const user = String(userAnswer ?? "").trim();
  return correctSet.size === 1 && correctSet.has(user);
}

/**
 * Evaluate a question's conditional-visibility rules against a set of answers.
 * Mirrors the evaluateConditions logic from the frontend so hidden questions are
 * never flagged as missing.
 */
function isQuestionVisibleFor(
  question: FormQuestion,
  answers: Record<string, unknown>,
): boolean {
  return isConditionVisible(question, answers);
}

/**
 * Shared answer-validation gate run byte-identically by submit and edit. It
 * contains ONLY the three answer rules — unknown-question rejection, the
 * visibility-aware required check (incl. the MULTI_ENTRY empty-array
 * special-case), and the per-answer validateAnswerAgainstQuestion loop. It does
 * NOT check email-required or duplicates: those are submit-only concerns
 * (identity + email are fixed at first submit). Throws INVALID_RESPONSE on the
 * first problem.
 */
export function validateSubmission(
  schema: FormSchema,
  answers: Record<string, unknown>,
): void {
  const questions = answerableQuestions(
    schema.sections.flatMap((section) => section.questions),
  );

  const questionIds = new Set(questions.map((question) => question.id));

  const unknownQuestionId = Object.keys(answers).find(
    (questionId) => !questionIds.has(questionId),
  );

  if (unknownQuestionId) {
    const error = new Error(`Unknown question ID: ${unknownQuestionId}`);
    error.name = "INVALID_RESPONSE";
    throw error;
  }

  // Recompute reached sections server-side. Never trust the client. A required
  // question is only enforced when its section was reached by the jump replay
  // AND the question is visible by its own per-question conditions.
  const reached = computeReachedSections(schema.sections, answers);

  let missingRequiredQuestion: FormQuestion | undefined;
  for (const section of schema.sections) {
    if (!reached.has(section.id)) continue; // skipped section: don't enforce.
    for (const question of answerableQuestions(section.questions)) {
      if (!question.required) continue;
      if (!isQuestionVisibleFor(question, answers)) continue;
      const answer = answers[question.id];
      const isMissing =
        question.type === "MULTI_ENTRY"
          ? !Array.isArray(answer) ||
            (answer as unknown[]).every(
              (v) => v === "" || v === null || v === undefined,
            )
          : isGridType(question.type)
          ? isGridAnswerMissing(parseGridConfig(question.settings), answer)
          : answer === undefined || answer === null || answer === "";
      if (isMissing) {
        missingRequiredQuestion = question;
        break;
      }
    }
    if (missingRequiredQuestion) break;
  }

  if (missingRequiredQuestion) {
    const error = new Error(
      `Answer required for question: ${plainQuestionLabel(missingRequiredQuestion.label)}`,
    );
    error.name = "INVALID_RESPONSE";
    throw error;
  }

  for (const question of questions) {
    const value = answers[question.id];
    if (value === undefined || value === null || value === "") continue;
    const problem = validateAnswerAgainstQuestion(question, value);
    if (problem) {
      const error = new Error(
        `Invalid answer for "${plainQuestionLabel(question.label)}": ${problem}`,
      );
      error.name = "INVALID_RESPONSE";
      throw error;
    }
  }
}

/**
 * Compute a quiz score from answers using the same rules as submit. Returns null
 * when the form is not in quiz mode. Shared by submit + edit so a corrected quiz
 * answer yields the correct on-screen score.
 */
export function computeQuizScore(
  schema: FormSchema,
  answers: Record<string, unknown>,
): { earned: number; total: number; percentage: number } | null {
  if (!schema.settings.quizMode) return null;

  const scoringQuestions = answerableQuestions(
    schema.sections.flatMap((s) => s.questions),
  );
  let earned = 0;
  let total = 0;
  for (const q of scoringQuestions) {
    const correct = q.settings?.correctAnswer;
    if (correct === undefined) continue;

    const rawPoints = (q.settings as { points?: unknown } | undefined)?.points;
    const points = typeof rawPoints === "number" ? rawPoints : 1;
    total += points;

    if (isAnswerCorrect(answers[q.id], correct)) {
      earned += points;
    }
  }
  return {
    earned,
    total,
    percentage: total > 0 ? Math.round((earned / total) * 100) : 0,
  };
}

/**
 * Remove quiz answer-key fields from question settings before sending a form to
 * public respondents. `correctAnswer` and `points` are needed only server-side
 * (for scoring in submitFormResponse) and must never reach the client.
 */
function stripAnswerKeys(sections: FormSection[]): FormSection[] {
  return sections.map((section) => ({
    ...section,
    questions: section.questions.map((q) => {
      if (!q.settings) return q;
      const { correctAnswer, points, ...safeSettings } = q.settings as Record<
        string,
        unknown
      >;
      // Reference the extracted fields so the linter knows they're intentionally
      // dropped (they carry the answer key).
      void correctAnswer;
      void points;
      return { ...q, settings: safeSettings };
    }),
  }));
}

/**
 * HTML-escape a respondent-supplied string so it can't break or inject markup
 * into the confirmation email body.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Build a defensive `label: value` list from a form's questions and a submitted
 * answers record, for the respondent confirmation email. Tolerant by design —
 * never throws; awkward or empty answers are simply omitted. Every value is
 * HTML-escaped so it is safe to interpolate into the email HTML.
 */
export function buildConfirmationAnswerList(
  questions: FormQuestion[],
  answers: Record<string, unknown>,
): Array<{ label: string; value: string }> {
  const list: Array<{ label: string; value: string }> = [];

  // Map of question id -> raw label, so piping tokens in one label can resolve
  // to the referenced question's label (display-only; stored labels untouched).
  const labelsById = new Map<string, string>();
  for (const q of questions) labelsById.set(q.id, plainQuestionLabel(q.label));

  for (const question of questions) {
    const raw = answers[question.id];
    if (raw === undefined || raw === null || raw === "") continue;

    let rendered: string | null = null;

    if (Array.isArray(raw)) {
      const parts = raw
        .map((item) =>
          item == null
            ? ""
            : isOtherAnswer(item)
              ? formatOtherAnswer(item)
              : String(item).trim(),
        )
        .filter((item) => item !== "");
      rendered = parts.length > 0 ? parts.join(", ") : null;
    } else if (question.type === "YES_NO") {
      if (raw === true || raw === "yes") rendered = "Yes";
      else if (raw === false || raw === "no") rendered = "No";
      else rendered = String(raw);
    } else if (typeof raw === "number") {
      rendered = String(raw);
    } else if (typeof raw === "string") {
      rendered = isOtherAnswer(raw) ? formatOtherAnswer(raw) : raw;
    } else if (typeof raw === "boolean") {
      rendered = raw ? "Yes" : "No";
    } else {
      // Unknown shape — skip rather than risk awkward output.
      continue;
    }

    if (rendered === null || rendered.trim() === "") continue;

    list.push({
      label: escapeHtml(stripPipingTokens(plainQuestionLabel(question.label), labelsById)),
      value: escapeHtml(rendered),
    });
  }

  return list;
}

/**
 * Publish any forms whose scheduledPublishAt has passed. Intended to be called
 * from a scheduled task (e.g. a timer/cron), NOT from a request handler. This
 * replaces the previous lazy-publish-on-GET behaviour, which mutated state on an
 * unauthenticated read.
 */
export async function publishDueForms(now: Date = new Date()): Promise<number> {
  // Candidate forms: not published yet, not deleted, in a state that a schedule
  // could legitimately advance from.
  const candidates = await prisma.form.findMany({
    where: {
      deletedAt: null,
      status: { in: ["DRAFT", "APPROVED", "CHANGES_REQUESTED"] },
    },
    select: { id: true, schema: true, title: true, description: true, version: true },
  });

  const dueIds = candidates
    .filter((f) => {
      const scheduledAt = getFormSchema(f.schema).settings.scheduledPublishAt;
      if (!scheduledAt) return false;
      const when = new Date(scheduledAt);
      return !Number.isNaN(when.getTime()) && when <= now;
    })
    .map((f) => f.id);

  if (dueIds.length === 0) return 0;

  let count = 0;
  for (const form of dueIds.map((id) => candidates.find((c) => c.id === id)!)) {
    try {
      let published = true;
      await prisma.$transaction(async (tx) => {
        const target = await tx.form.findUnique({
          where: { id: form.id },
          select: { workspaceId: true },
        });
        if (!target) {
          published = false;
          return;
        }
        // Lock first, then re-read: the form may have been published, closed,
        // deleted or rescheduled since the candidate list was loaded.
        await lockActiveForms(tx, target.workspaceId);
        const current = await tx.form.findUnique({
          where: { id: form.id },
          select: { version: true, status: true, deletedAt: true, schema: true, title: true, workspaceId: true, ownerId: true },
        });
        const stillDue = (() => {
          if (!current || current.deletedAt) return false;
          if (!["DRAFT", "APPROVED", "CHANGES_REQUESTED"].includes(current.status)) return false;
          const at = getFormSchema(current.schema).settings.scheduledPublishAt;
          if (!at) return false;
          const when = new Date(at);
          return !Number.isNaN(when.getTime()) && when <= now;
        })();
        if (!current || !stillDue) {
          published = false;
          return;
        }
        // Same title check as a manual publish: a scheduled form must not go live with an untitled question
        // (the title may have been cleared after the schedule was set). Keep it as a draft and clear the schedule.
        try {
          assertQuestionsTitled(
            answerableQuestions(getFormSchema(current.schema).sections.flatMap((section) => section.questions)),
          );
          assertConditionsPublishable(getFormSchema(current.schema));
          assertSectionJumpsPublishable(getFormSchema(current.schema));
        } catch (err) {
          if (!(err instanceof Error) || err.name !== "FORM_NOT_READY") throw err;
          const stored = getFormSchema(current.schema);
          const { scheduledPublishAt, ...restSettings } = stored.settings;
          void scheduledPublishAt;
          await tx.form.update({
            where: { id: form.id },
            data: { schema: toPrismaJson({ ...stored, settings: restSettings }) },
          });
          await createNotification({
            userId: current.ownerId,
            type: "PUBLISH_BLOCKED",
            title: "Scheduled publishing skipped",
            message: `Scheduled publishing for "${current.title}" was skipped: ${err.message}`,
            metadata: { formId: form.id, code: "FORM_NOT_READY" },
          }).catch((nErr) => console.error("PUBLISH_BLOCKED notification failed:", nErr));
          console.warn(`[publishDueForms] skipped form ${form.id}: FORM_NOT_READY`);
          published = false;
          return;
        }
        try {
          await assertCanPublish(tx, {
            workspaceId: current.workspaceId,
            formId: form.id,
            actor: null,
            now,
          });
        } catch (err) {
          if (!(err instanceof EntitlementError)) throw err;
          // Over the plan limit (or org lapsed): do not publish. Clear the
          // schedule so it stops retrying and stops counting, and tell the owner.
          const stored = getFormSchema(current.schema);
          const { scheduledPublishAt, ...restSettings } = stored.settings;
          void scheduledPublishAt;
          await tx.form.update({
            where: { id: form.id },
            data: { schema: toPrismaJson({ ...stored, settings: restSettings }) },
          });
          await createNotification({
            userId: current.ownerId,
            type: "PUBLISH_BLOCKED",
            title: "Scheduled publishing skipped",
            message: `Scheduled publishing for "${current.title}" was skipped: ${err.message}`,
            metadata: { formId: form.id, code: err.code },
          }).catch((nErr) => console.error("PUBLISH_BLOCKED notification failed:", nErr));
          console.warn(`[publishDueForms] skipped form ${form.id}: ${err.code}`);
          published = false;
          return;
        }
        const nextVersion = (current.version ?? form.version) + 1;
        await tx.formVersion.create({
          data: {
            formId: form.id,
            versionNumber: nextVersion,
            schema: toPrismaJson(getFormSchema(current.schema)),
            title: current.title,
            description: form.description,
            createdBy: "system",
            publishedAt: new Date(),
          },
        });
        await tx.form.update({
          where: { id: form.id },
          data: { status: "PUBLISHED", version: nextVersion },
        });
      }, { timeout: 10_000, maxWait: 5_000 });
      if (published) count++;
    } catch (err) {
      console.error(`[publishDueForms] failed for form ${form.id}:`, err);
    }
  }
  return count;
}

/**
 * Close any published forms whose scheduledCloseAt has passed. Intended to be
 * called from a scheduled task (e.g. a timer/cron), mirroring publishDueForms.
 * The per-request close check in submitFormResponse remains as a safety net.
 */
export async function closeDueForms(now: Date = new Date()): Promise<number> {
  const candidates = await prisma.form.findMany({
    where: {
      deletedAt: null,
      status: "PUBLISHED",
    },
    select: { id: true, schema: true },
  });

  const dueIds = candidates
    .filter((f) => {
      const scheduledAt = getFormSchema(f.schema).settings.scheduledCloseAt;
      if (!scheduledAt) return false;
      const when = new Date(scheduledAt);
      return !Number.isNaN(when.getTime()) && when <= now;
    })
    .map((f) => f.id);

  if (dueIds.length === 0) return 0;

  const result = await prisma.form.updateMany({
    where: { id: { in: dueIds } },
    data: { status: "CLOSED" },
  });

  // Outbound webhooks (form.closed) for each just-closed form. Fire-and-forget
  // in one try/catch so a webhook failure never breaks the sweep.
  void (async () => {
    const closed = await prisma.form.findMany({
      where: { id: { in: dueIds } },
      select: { id: true, title: true, slug: true, status: true },
    });
    await Promise.allSettled(
      closed.map((f) =>
        sendFormEventWebhooks(
          { id: f.id, title: f.title, slug: f.slug, status: f.status },
          "form.closed",
        ),
      ),
    );
  })().catch((err) => console.error("form.closed sweep webhook trigger failed:", err));

  // In-app FORM_CLOSED notifications to workspace managers. Fire-and-forget.
  void (async () => {
    const closedForms = await prisma.form.findMany({
      where: { id: { in: dueIds } },
      select: { id: true, title: true, workspaceId: true },
    });
    for (const f of closedForms) {
      const managers = await prisma.workspaceMember.findMany({
        where: {
          workspaceId: f.workspaceId,
          role: { in: ["OWNER", "ADMIN"] },
        },
        select: { userId: true },
      });
      await notifyFormEvent({
        formId: f.id,
        formTitle: f.title,
        actorId: "system",
        actorName: "Qivo",
        type: "FORM_CLOSED",
        targetUserIds: managers.map((m) => m.userId),
      });
    }
  })().catch((err) => console.error("FORM_CLOSED sweep notification failed:", err));

  return result.count;
}

/**
 * Send the daily response digest to owners of forms with
 * responseNotification === "daily". Called from the same scheduled sweep as
 * publishDueForms/closeDueForms. Idempotent via the persisted lastDigestSentAt
 * stamp: a form is only due when it was never digested or its last digest is
 * ~24h old, so the per-form send rate is independent of the 60s sweep cadence.
 * Returns the number of digests actually sent.
 */
export async function sendResponseDigests(now: Date = new Date()): Promise<number> {
  const DIGEST_INTERVAL_MS = 24 * 60 * 60 * 1000;
  const DIGEST_TOLERANCE_MS = 60_000;

  const candidates = await prisma.form.findMany({
    where: {
      deletedAt: null,
      status: { in: ["PUBLISHED", "CLOSED"] },
    },
    select: {
      id: true,
      title: true,
      ownerId: true,
      schema: true,
      lastDigestSentAt: true,
    },
  });

  const due = candidates.filter((f) => {
    if (getFormSchema(f.schema).settings.responseNotification !== "daily") {
      return false;
    }
    if (f.lastDigestSentAt == null) return true;
    return (
      f.lastDigestSentAt.getTime() <=
      now.getTime() - (DIGEST_INTERVAL_MS - DIGEST_TOLERANCE_MS)
    );
  });

  let sent = 0;

  for (const f of due) {
    try {
      const since =
        f.lastDigestSentAt ?? new Date(now.getTime() - DIGEST_INTERVAL_MS);

      const count = await prisma.formResponse.count({
        where: { formId: f.id, submittedAt: { gt: since, lte: now } },
      });

      // Zero new responses: don't send and don't stamp, so the window doesn't
      // slide past un-notified responses.
      if (count === 0) continue;

      const owner = await prisma.user.findUnique({
        where: { id: f.ownerId },
        select: { email: true, name: true },
      });
      if (!owner?.email) continue;

      await sendResponseDigestEmail(owner.email, {
        formTitle: f.title,
        formId: f.id,
        count,
      });

      // Stamp AFTER a successful send attempt (at-least-once: a rare duplicate
      // on a stamp-update failure is safer than silently dropping a digest).
      await prisma.form.update({
        where: { id: f.id },
        data: { lastDigestSentAt: now },
      });

      sent += 1;
    } catch (err) {
      console.error(`response digest failed for form ${f.id}:`, err);
    }
  }

  return sent;
}

/**
 * Produce a short-lived Cloudinary upload signature for a respondent uploading
 * a file to a published form. Verifies the form exists + is published so we
 * don't hand out signatures for arbitrary/unpublished forms. Files are foldered
 * per form for tidiness.
 */
export async function getUploadSignatureForForm(
  slug: string,
  questionId?: string,
): Promise<CloudinarySignature> {
  const form = await prisma.form.findFirst({
    where: { slug, status: "PUBLISHED", deletedAt: null },
    select: { id: true, schema: true, workspace: { select: { organisation: { select: { status: true } } } } },
  });

  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  if (form.workspace?.organisation?.status === "SUSPENDED") {
    throw new HttpError(403, "FORM_UNAVAILABLE", "This form is temporarily unavailable.");
  }

  // When the upload is for a FILE_UPLOAD question with an allow-list, sign
  // allowed_formats so Cloudinary itself rejects other file types.
  let allowedFormats: string | undefined;
  if (questionId) {
    const question = getFormSchema(form.schema)
      .sections.flatMap((s) => s.questions)
      .find((q) => q.id === questionId);
    if (question?.type === "FILE_UPLOAD") {
      allowedFormats = allowedFormatsForTypes(question.settings?.allowedFileTypes);
    }
  }

  return signUpload(`qivo/forms/${form.id}`, allowedFormats ? { allowedFormats } : undefined);
}

/**
 * Upload signature for the form editor (works for DRAFT forms, unlike the
 * public route). Requires edit permission; same per-form folder.
 */
export async function getEditorUploadSignature(
  formId: string,
  userId: string,
): Promise<CloudinarySignature> {
  const form = await getEditableForm(formId, userId);
  return signUpload(`qivo/forms/${form.id}`);
}

// Collision-free id generator for the raw capacity insert. `FormResponse.id` is
// `@default(cuid())`, applied by Prisma IN THE CLIENT, not the DB — a raw INSERT
// must supply the id itself. There is no cuid generator exported from the
// generated client, so we mint a 24-char lowercase-alnum nanoid prefixed with
// "c" (keeps a leading letter, cuid-shaped). Documented divergence from cuid for
// this one column; ids are opaque and never parsed. 36^24 keyspace is ample.
const newResponseId = customAlphabet(
  "0123456789abcdefghijklmnopqrstuvwxyz",
  24,
);

// Atomic capacity-guarded insert. Replaces `formResponse.create` on both the
// free and paid paths when capacity is enabled, so concurrent submits can never
// oversell the cap. Mechanism (design §2):
//  1. pg_advisory_xact_lock(hashtext(formId)) serializes all capacity inserts
//     for THIS form (different forms rarely contend; a hashtext collision only
//     adds extra serialization, never incorrectness). Released at tx end.
//  2. A guarded INSERT ... SELECT ... WHERE (count < limit) ... ON CONFLICT DO
//     NOTHING RETURNING * performs the count-and-insert as one statement inside
//     the lock, so count(*) is authoritative.
//  3. 0 rows returned ⇒ disambiguate by re-reading the count: count >= limit is
//     FORM_FULL; otherwise the ON CONFLICT (formId, respondentEmail) fired and
//     it is a DUPLICATE_RESPONSE (preserving today's duplicate mapping without
//     relying on P2002/meta.target from raw SQL).
// MUST be called inside a `prisma.$transaction` so the advisory lock is held
// for the insert. Returns the created FormResponse row (RETURNING *).
type FormResponseRow = Awaited<
  ReturnType<typeof prisma.formResponse.create>
>;

/**
 * Duplicate-UTR guard for manual UPI. MUST run inside the per-form advisory-lock
 * transaction so concurrent submits of the same UTR serialize. Rejected
 * responses do not block reuse. Application-level only (no DB unique index).
 */
async function assertUtrUnique(
  tx: Prisma.TransactionClient,
  formId: string,
  utr: string,
): Promise<void> {
  const hits = await tx.$queryRaw<Array<{ hit: number }>>(
    Prisma.sql`
      SELECT 1 AS hit FROM "FormResponse"
      WHERE "formId" = ${formId}
        AND "metadata"->'manualPayment'->>'utr' = ${utr}
        AND COALESCE("metadata"->'manualPayment'->>'status', 'pending') <> 'rejected'
      LIMIT 1
    `,
  );
  if (hits.length > 0) {
    const error = new Error(
      "This UTR has already been used on this form. Check the reference number from your payment app.",
    );
    error.name = "MANUAL_PAYMENT_DUPLICATE_UTR";
    throw error;
  }
}

async function insertResponseWithCapacity(
  tx: Prisma.TransactionClient,
  form: { id: string },
  data: {
    formId: string;
    respondentId?: string;
    accountKey?: string | null | undefined;
    submissionKey?: string | null | undefined;
    respondentEmail: string | null;
    answers: Prisma.InputJsonValue;
    metadata: Prisma.InputJsonValue;
  },
  limit: number,
  opts?: { manualUtr?: string },
): Promise<FormResponseRow> {
  // (1) Per-form advisory lock for the duration of this transaction.
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${form.id}))`,
  );

  // Manual UPI: duplicate-UTR check under the same lock, before the insert.
  if (opts?.manualUtr) {
    await assertUtrUnique(tx, form.id, opts.manualUtr);
  }

  const id = `c${newResponseId()}`;
  const respondentId = data.respondentId ?? null;
  const answersJson = JSON.stringify(data.answers);
  const metadataJson = JSON.stringify(data.metadata);

  // (2) Guarded conditional insert. seatsLeft is evaluated as count(*) < limit
  // inside the locked tx, so no concurrent submit can slip between the count and
  // the insert for this form.
  const rows = await tx.$queryRaw<FormResponseRow[]>(
    Prisma.sql`
      INSERT INTO "FormResponse" ("id", "formId", "respondentId", "accountKey", "submissionKey", "respondentEmail", "answers", "metadata", "submittedAt")
      SELECT ${id}, ${data.formId}, ${respondentId}, ${data.accountKey ?? null}, ${data.submissionKey ?? null}, ${data.respondentEmail}, ${answersJson}::jsonb, ${metadataJson}::jsonb, now()
      WHERE (SELECT count(*) FROM "FormResponse" WHERE "formId" = ${form.id}) < ${limit}
      ON CONFLICT DO NOTHING
      RETURNING *
    `,
  );

  if (rows.length === 0) {
    // (3a) Keyed conflicts first, under the same lock and BEFORE the capacity
    // count, so a lost-success retry of the last seat gets its response back
    // instead of FORM_FULL.
    await classifyInsertConflict(tx, {
      formId: data.formId,
      respondentId: data.respondentId ?? null,
      submissionKey: data.submissionKey,
      accountKey: data.accountKey,
    });
    // (3) Disambiguate full vs. duplicate. Re-read the count under the same lock.
    const countRows = await tx.$queryRaw<Array<{ count: bigint }>>(
      Prisma.sql`SELECT count(*)::bigint AS count FROM "FormResponse" WHERE "formId" = ${form.id}`,
    );
    const current = Number(countRows[0]?.count ?? 0n);
    if (current >= limit) {
      const error = new Error(
        "This form is fully booked — no more responses are being accepted.",
      );
      error.name = "FORM_FULL";
      throw error;
    }
    // The seat was available, so the 0-row result must be the ON CONFLICT
    // (formId, respondentEmail) firing → duplicate submission.
    const error = new Error("You have already submitted a response.");
    error.name = "DUPLICATE_RESPONSE";
    throw error;
  }

  return rows[0]!;
}

export async function submitFormResponse(
  slug: string,
  input: {
    answers: Record<string, unknown>;
    email?: string | undefined;
    metadata?:
      | Record<string, unknown>
      | undefined;
    payment?:
      | {
          razorpayOrderId: string;
          razorpayPaymentId: string;
          razorpaySignature: string;
        }
      | undefined;
    manualPayment?:
      | { utr: string; proofUrl?: string | undefined }
      | undefined;
    submissionKey?: string | undefined;
    access?: AccessSupplied;
  },
  caller?: SubmitCaller,
) {
  const form = await prisma.form.findFirst({
    where: {
      slug,
      status: "PUBLISHED",
      deletedAt: null,
    },
    include: { workspace: { select: { organisation: { select: { status: true } } } } },
  });

  if (!form) {
    const error = new Error(
      "Published form not found.",
    );
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  if (form.workspace?.organisation?.status === "SUSPENDED") {
    throw new HttpError(403, "FORM_UNAVAILABLE", "This form is temporarily unavailable.");
  }

  const schema = getFormSchema(form.schema);

  // Check if form has been closed by schedule
  if (schema.settings.scheduledCloseAt) {
    const closeDate = new Date(schema.settings.scheduledCloseAt);
    if (closeDate <= new Date()) {
      const error = new Error("This form is no longer accepting responses.");
      error.name = "FORM_CLOSED";
      throw error;
    }
  }

  // ── Payment gate (paid forms only) ──
  // Placed after the form load + schedule-close check and BEFORE creating the
  // response. On a free form this whole block is skipped and behavior is
  // unchanged. On a paid form the signature must verify before any response is
  // ever persisted (save-only-after-verified-payment).
  const paymentEnabled = schema.settings.payment?.enabled === true;
  let paidPayment: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  } | null = null;
  // Respondent sign-in gate. The server recomputes the requirement from the
  // database on every call; the client never decides. Runs before any payment
  // verification, payment lookup or answer validation.
  const access = await getFormAccess(form.id);
  const resolvedSignin: ResolvedRespondentSignin = resolveRespondentSignin(
    await getPlatformRespondentSignin(),
    schema.settings,
    access,
  );
  assertSigninSatisfied(resolvedSignin, caller);
  // Access gate, authoritative: runs before payment verification, validation
  // and any write. The "roll already used" check is done below, after the
  // idempotent replay lookup, so a retry of a stored response still replays.
  const verifiedAccess = await assertAccessSatisfied(access, form.id, caller, input.access, {
    skipUsedCheck: true,
  });
  // The account is stored on the response ONLY when the requirement is effective.
  const respondentId = resolvedSignin.required && caller ? caller.id : undefined;
  const oneResponsePerAccount = Boolean(
    caller && guardsOneResponsePerAccount(resolvedSignin, schema.settings, access),
  );
  const rollAccountKey = accessAccountKey(access, input.access);
  const accountKey = rollAccountKey ?? (oneResponsePerAccount && caller ? caller.id : null);
  const replayResult = (row: Awaited<ReturnType<typeof prisma.formResponse.create>>) => ({
    ...row,
    quizScore: computeQuizScore(schema, row.answers as Record<string, unknown>),
    editToken: computeEditToken(schema, row.id),
    replayed: true as const,
  });
  if (paymentEnabled) {
    if (!input.payment) {
      const error = new Error("Payment is required to submit this form.");
      error.name = "PAYMENT_REQUIRED";
      throw error;
    }
    if (
      !isRazorpayConfigured() ||
      !(await isWorkspacePaymentsAllowed(form.workspaceId))
    ) {
      // Always throws: a payment-enabled form never falls through to a free save.
      const error = new Error("Payments are not configured.");
      error.name = "PAYMENTS_NOT_CONFIGURED";
      throw error;
    }

    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } =
      input.payment;

    // Bind the order to this form FIRST: the Payment row must exist (created at
    // order time) and belong to this formId. The order snapshot is the
    // authoritative amount; no submit-time amount comparison is done.
    // This check precedes the idempotency short-circuit so a caller who never
    // paid (and holds no valid signature) can never reach a known
    // razorpayPaymentId's linked response — the payment id is an identifier,
    // not a secret, so it must not alone unlock a response + edit token.
    const orderPayment = await prisma.payment.findUnique({
      where: { razorpayOrderId },
    });
    if (!orderPayment || orderPayment.formId !== form.id) {
      console.warn(
        `[razorpay] PAYMENT_ORDER_MISMATCH slug=${slug} order=${razorpayOrderId}`,
      );
      const error = new Error("This payment could not be matched to the form.");
      error.name = "PAYMENT_ORDER_MISMATCH";
      throw error;
    }

    // Verify the signature BEFORE the idempotency short-circuit. A legitimate
    // retry resends the same valid signature and still matches, so idempotent
    // success is preserved; an unauthenticated/wrong-form caller is rejected
    // with PAYMENT_VERIFICATION_FAILED and receives nothing (no response id,
    // no edit token) — closing the IDOR / payment-and-signature bypass.
    if (
      !verifyPaymentSignature({
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
      })
    ) {
      console.warn(
        `[razorpay] PAYMENT_VERIFICATION_FAILED slug=${slug} order=${razorpayOrderId}`,
      );
      const error = new Error("Payment verification failed.");
      error.name = "PAYMENT_VERIFICATION_FAILED";
      throw error;
    }

    // Owner check, only when sign-in is required: an order created by another
    // account can never be used by this caller.
    if (
      resolvedSignin.required &&
      caller &&
      orderPayment.userId !== null &&
      orderPayment.userId !== caller.id
    ) {
      throw paymentMismatchError();
    }
    // Idempotency short-circuit: now that the order is bound to this form AND
    // the signature is verified, if this payment id already linked a response,
    // return the IDENTICAL shape the first submit returned (not a bare row).
    const claimed = await prisma.payment.findUnique({
      where: { razorpayPaymentId },
    });
    if (claimed?.responseId) {
      // Step 0: only the owner (or an anonymous legacy payment) gets the replay.
      const existingResponse = await findOwnedPaymentReplay(claimed, caller);
      if (existingResponse) {
        // quizScore from the STORED answers (what was actually persisted),
        // not the retry's input.answers; editToken minted fresh (matches a
        // first submit).
        return replayResult(existingResponse);
      }
    }

    // Claim committed but create crashed before link (made unreachable by the
    // transaction below); treat as a conflict.
    if (
      orderPayment.status === "verified" &&
      orderPayment.responseId === null
    ) {
      const error = new Error("This payment could not be matched to the form.");
      error.name = "PAYMENT_ORDER_MISMATCH";
      throw error;
    }

    paidPayment = {
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    };
  }
  // If payment is NOT enabled but input.payment is present, it is ignored.

  // -- Manual UPI gate --
  // Client metadata can never carry `manualPayment` (stripped on every form);
  // the only stored record is the server-built one below, status "pending".
  const clientMeta = stripReservedMetadata(input.metadata);
  if (clientMeta.stripped) {
    console.warn(`[manualUpi] ignored client metadata.manualPayment slug=${slug}`);
  }

  const rawManual = schema.settings.manualUpi;
  const activeManual = getActiveManualUpi(schema.settings);
  let manualRecord: ManualPaymentRecord | undefined;

  if (rawManual?.enabled === true && !paymentEnabled && !activeManual) {
    console.error(`[manualUpi] enabled but invalid settings formId=${form.id}`);
    const error = new Error(
      "Payment details for this form aren't available right now. Please contact the organiser.",
    );
    error.name = "MANUAL_PAYMENT_UNAVAILABLE";
    throw error;
  }

  const manualError = (name: string, message: string) => {
    const error = new Error(message);
    error.name = name;
    return error;
  };

  if (!activeManual) {
    if (input.manualPayment) {
      console.warn(`[manualUpi] manualPayment sent to non-manual form slug=${slug}`);
      throw manualError(
        "MANUAL_PAYMENT_NOT_ENABLED",
        "This form doesn't accept UPI payment details.",
      );
    }
  } else {
    if (!input.manualPayment) {
      throw manualError(
        "MANUAL_PAYMENT_REQUIRED",
        "Enter the UTR of your UPI payment to submit this form.",
      );
    }
    const utr = normalizeUtr(input.manualPayment.utr);
    if (!isValidUtr(utr)) {
      throw manualError(
        "MANUAL_PAYMENT_INVALID",
        "Enter the UTR from your payment app (8-35 letters or digits).",
      );
    }
    const proofUrl = input.manualPayment.proofUrl;
    if (activeManual.requireScreenshot && !proofUrl) {
      throw manualError(
        "MANUAL_PAYMENT_INVALID",
        "Upload a screenshot of your payment.",
      );
    }
    if (proofUrl) {
      const reason = validateProofUrl(proofUrl);
      if (reason) throw manualError("MANUAL_PAYMENT_INVALID", reason);
    }
    manualRecord = buildManualPaymentRecord({
      utr,
      ...(proofUrl ? { proofUrl } : {}),
      config: activeManual,
      now: new Date(),
    });
  }

  if (schema.settings.collectEmail) {
    if (!input.email?.trim()) {
      const error = new Error(
        "Email address is required.",
      );
      error.name = "EMAIL_REQUIRED";
      throw error;
    }
  }

  const questions = answerableQuestions(
    schema.sections.flatMap((section) => section.questions),
  );

  // Shared answer-only validation (unknown-question, visibility-aware required,
  // per-answer type checks). Submit wraps its EMAIL_REQUIRED / DUPLICATE gates
  // around this; edit calls the same helper so answer rules never drift.
  validateSubmission(schema, input.answers);

const normalizedEmail = input.email
  ?.trim()
  .toLowerCase();

if (schema.settings.collectEmail) {
  if (!normalizedEmail) {
    const error = new Error(
      "Email address is required.",
    );
    error.name = "EMAIL_REQUIRED";
    throw error;
  }
}

if (
  !schema.settings.allowMultipleResponses &&
  normalizedEmail
) {
  // Fast pre-check against the indexed respondentEmail column for a friendly
  // error. The DB unique index (formId, respondentEmail) is the airtight guard
  // that also covers the concurrent-submission race (handled on create below).
  const existingResponse = await prisma.formResponse.findFirst({
    where: {
      formId: form.id,
      respondentEmail: normalizedEmail,
    },
    select: { id: true },
  });

  if (existingResponse) {
    const error = new Error(
      "You have already submitted a response.",
    );
    error.name = "DUPLICATE_RESPONSE";
    throw error;
  }
}

// Idempotent replay and one-response-per-account pre-check (friendly fast
// path; the unique indexes below are the real arbiters under a race).
if (respondentId !== undefined) {
  if (!paidPayment && input.submissionKey) {
    const keyed = await prisma.formResponse.findUnique({
      where: { formId_submissionKey: { formId: form.id, submissionKey: input.submissionKey } },
    });
    if (keyed) {
      if (keyed.respondentId === respondentId) return replayResult(keyed);
      throw submissionKeyConflict();
    }
  }
  if (oneResponsePerAccount) {
    const prior = await prisma.formResponse.findFirst({
      where: { formId: form.id, respondentId },
      select: { id: true },
    });
    if (prior) {
      if (paidPayment) {
        console.warn(
          `[razorpay] ALREADY_RESPONDED after verified payment order=${paidPayment.razorpayOrderId} form=${form.id}`,
        );
      }
      throw alreadyResponded(prior.id);
    }
  }
}
if (rollAccountKey !== null) {
  const usedRoll = await prisma.formResponse.findUnique({
    where: { formId_accountKey: { formId: form.id, accountKey: rollAccountKey } },
    select: { id: true },
  });
  if (usedRoll) throw rollAlreadyUsed();
}
const responseMetadata: Record<
  string,
  unknown
> = {
  ...clientMeta.metadata,
  ...(normalizedEmail
    ? {
        email: normalizedEmail,
      }
    : {}),
  // Server-built, spread LAST so nothing from the client can override it.
  ...(manualRecord ? { manualPayment: manualRecord } : {}),
  ...(verifiedAccess.mode !== "anyone" ? { access: verifiedAccess } : {}),
};

// For single-response forms, set respondentEmail so the DB unique index
// (formId, respondentEmail) enforces one-per-email even under a race. Leave it
// null for multi-response/anonymous forms (NULLs don't collide in Postgres).
const respondentEmail =
  !schema.settings.allowMultipleResponses && normalizedEmail
    ? normalizedEmail
    : null;

const submissionKey =
  respondentId !== undefined && !paidPayment ? (input.submissionKey ?? null) : null;
const responseCreateData = {
  formId: form.id,
  ...(respondentId !== undefined ? { respondentId } : {}),
  ...(accountKey !== null ? { accountKey } : {}),
  ...(submissionKey !== null ? { submissionKey } : {}),
  respondentEmail,
  answers: input.answers as Prisma.InputJsonValue,
  metadata: responseMetadata as Prisma.InputJsonValue,
};

// Disambiguate the two P2002 origins now in play on the paid path:
//  - (formId, respondentEmail)      → duplicate email → DUPLICATE_RESPONSE
//  - razorpayPaymentId / responseId → concurrent verified submit → idempotent
function duplicateResponseError(): Error {
  const error = new Error("You have already submitted a response.");
  error.name = "DUPLICATE_RESPONSE";
  return error;
}

// A unique violation outside the paid transaction: classify by lookup in a
// fixed order (replay, foreign key, account, then the email duplicate).
const conflictFormId = form.id;
async function throwForUniqueViolation(): Promise<never> {
  await classifyInsertConflict(prisma, {
    formId: conflictFormId,
    respondentId: respondentId ?? null,
    submissionKey,
    accountKey,
  });
  throw duplicateResponseError();
}
let response;
try {
if (paidPayment) {
  // Paid path: claim → create → link in ONE transaction so a crash can never
  // strand a `verified` Payment with no linked response (all-or-nothing).
  const { razorpayOrderId, razorpayPaymentId } = paidPayment;
  response = await prisma.$transaction(async (tx) => {
    // (a) Conditional claim of the idempotency key. The OR makes
    // "already set to this same payment id" a successful no-conflict claim
    // (e.g. the webhook set it first), not a P2002.
    const claim = await tx.payment.updateMany({
      where: {
        razorpayOrderId,
        OR: [
          { razorpayPaymentId: null },
          { razorpayPaymentId },
        ],
      },
      data: { razorpayPaymentId, status: "verified" },
    });

    if (claim.count === 0) {
      // Another writer claimed this payment id on a different row. If it
      // already linked a response, return that (idempotent success);
      // otherwise it is mid-flight — surface a mismatch.
      // Roll back and let step 0 (outside the transaction) apply the ownership
      // rules: an owner gets an early replay with no side effects, anyone else
      // gets PAYMENT_ORDER_MISMATCH.
      throw new PaymentLinkConflict();
    }

    // (b) Create the response. When capacity is enabled, use the atomic
    // guarded insert (advisory lock + conditional insert) so the capacity gate
    // and the payment claim/link are ONE atomic unit — a FORM_FULL here rolls
    // back the whole tx, leaving the payment unlinked and NOT visibly verified.
    let created: FormResponseRow;
    if (schema.settings.capacity?.enabled) {
      const capacityLimit = schema.settings.capacity.limit;
      try {
        created = await insertResponseWithCapacity(
          tx,
          form,
          responseCreateData,
          capacityLimit,
        );
      } catch (err) {
        if (err instanceof Error && err.name === "FORM_FULL") {
          // Rare: payer passed the pre-order check but lost the last seat at
          // verified-submit. The tx rolls back (payment stays unlinked); the
          // client surfaces the existing "payment received but we couldn't save
          // your response" message. Log for operator follow-up.
          console.warn(
            `[capacity] FORM_FULL after verified payment slug=${slug} order=${razorpayOrderId} payment=${razorpayPaymentId}`,
          );
        }
        throw err;
      }
    } else {
      try {
        created = await tx.formResponse.create({ data: responseCreateData });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002"
        ) {
          const target = err.meta?.target;
          const targetStr = Array.isArray(target)
            ? target.join(",")
            : String(target ?? "");
          if (targetStr.includes("respondentEmail")) {
            throw duplicateResponseError();
          }
          // razorpayPaymentId / responseId: a concurrent verified submit linked
          // first. The failed statement aborted this transaction, so the error
          // propagates and step 0 runs outside it (ownership check, early
          // replay, no side effects).
        }
        throw err;
      }
    }

    // (c) Link the payment to the created response (status already verified).
    // Conditional link: only an unlinked payment that is unowned or owned by
    // this caller. Zero rows means a concurrent submit linked it first; the
    // sentinel rolls this transaction back and step 0 re-runs outside it.
    const linked = await tx.payment.updateMany({
      where:
        resolvedSignin.required && caller
          ? {
              razorpayOrderId,
              responseId: null,
              OR: [{ userId: null }, { userId: caller.id }],
            }
          : { razorpayOrderId, responseId: null },
      data:
        resolvedSignin.required && caller
          ? { userId: caller.id, responseId: created.id }
          : { responseId: created.id },
    });
    if (linked.count === 0) throw new PaymentLinkConflict();
    return created;
  });
} else if (schema.settings.capacity?.enabled) {
  // Free path with capacity: route the insert through the atomic guarded insert
  // inside a transaction (advisory lock + conditional insert). 0-rows → FORM_FULL
  // or DUPLICATE_RESPONSE (disambiguated in the helper). The schedule-close check
  // above already ran, so FORM_CLOSED keeps precedence over FORM_FULL.
  const capacityLimit = schema.settings.capacity.limit;
  response = await prisma.$transaction((tx) =>
    insertResponseWithCapacity(
      tx,
      form,
      responseCreateData,
      capacityLimit,
      manualRecord ? { manualUtr: manualRecord.utr } : undefined,
    ),
  );
} else if (manualRecord) {
  // Manual UPI without capacity: same per-form advisory lock as the capacity
  // path so concurrent submits of one UTR serialize.
  const manualUtr = manualRecord.utr;
  try {
    response = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${form.id}))`,
      );
      await assertUtrUnique(tx, form.id, manualUtr);
      return tx.formResponse.create({ data: responseCreateData });
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      await throwForUniqueViolation();
    }
    throw err;
  }
} else {
  // Free path (capacity off): unchanged, non-transactional create.
  try {
    response = await prisma.formResponse.create({ data: responseCreateData });
  } catch (err) {
    // Unique violation on (formId, respondentEmail) → duplicate submission that
    // slipped past the pre-check due to a concurrent request.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      await throwForUniqueViolation();
    }
    throw err;
  }
}

} catch (err) {
  if (err instanceof ReplaySignal) return replayResult(err.row);
  if (paidPayment && (err instanceof PaymentLinkConflict || isUniqueViolation(err))) {
    // Step 0 again, outside the aborted transaction.
    const fresh = await prisma.payment.findUnique({
      where: { razorpayOrderId: paidPayment.razorpayOrderId },
    });
    const owned = fresh ? await findOwnedPaymentReplay(fresh, caller) : null;
    if (owned) {
      return replayResult(owned);
    }
    if (err instanceof PaymentLinkConflict) throw paymentMismatchError();
    console.warn(
      `[razorpay] unique violation after verified payment order=${paidPayment.razorpayOrderId}`,
    );
    try {
      await classifyInsertConflict(prisma, {
        formId: form.id,
        respondentId: respondentId ?? null,
        accountKey,
      });
    } catch (classified) {
      if (classified instanceof HttpError && classified.code === "ALREADY_RESPONDED") {
        console.warn(
          `[razorpay] ALREADY_RESPONDED after verified payment order=${paidPayment.razorpayOrderId} form=${form.id}`,
        );
      }
      throw classified;
    }
  }
  // Any other unique violation: lookup in the fixed order, else the email duplicate.
  if (isUniqueViolation(err)) await throwForUniqueViolation();
  throw err;
}
// Track submission analytics + milestone notification (fire-and-forget, but
// with a .catch so a failure can't surface as an unhandled rejection).
void (async () => {
  await prisma.formAnalytics.create({ data: { formId: form.id, event: "submission" } });

  const MILESTONES = [10, 50, 100, 250, 500, 1000];
  const count = await prisma.formResponse.count({ where: { formId: form.id } });
  if (MILESTONES.includes(count)) {
    await notifyFormEvent({
      formId: form.id,
      formTitle: form.title,
      actorId: form.ownerId,
      actorName: "Qivo",
      type: "RESPONSE_MILESTONE",
      targetUserIds: [form.ownerId],
    });
  }
})().catch((err) => console.error("submission analytics/milestone failed:", err));

// Feature A (immediate): notify the form OWNER of the new response. Independent
// fire-and-forget so an email failure can't break submission or the milestone
// logic, and no-ops without Resend (sendEmail handles that).
if (schema.settings.responseNotification === "immediate") {
  void (async () => {
    const owner = await prisma.user.findUnique({
      where: { id: form.ownerId },
      select: { email: true, name: true },
    });
    if (!owner?.email) return;
    await sendNewResponseNotificationEmail(owner.email, {
      formTitle: form.title,
      formId: form.id,
    });
  })().catch((err) => console.error("response notification email failed:", err));
}

// Feature B: respondent confirmation email. Only when the owner enabled it AND
// email collection is on AND we actually have the respondent's email (reuse the
// normalized email already computed for duplicate detection).
if (
  schema.settings.sendConfirmationEmail === true &&
  schema.settings.collectEmail === true &&
  normalizedEmail
) {
  const confirmationAnswers = buildConfirmationAnswerList(questions, input.answers);
  void (async () => {
    await sendResponseConfirmationEmail(normalizedEmail, {
      formTitle: form.title,
      formId: form.id,
      slug: form.slug,
      answers: confirmationAnswers,
    });
  })().catch((err) => console.error("confirmation email failed:", err));
}

// Outbound webhooks (response.created). Fire-and-forget so a webhook can never
// break submission. Reuses the in-scope `questions` local (schema questions
// with ids + labels) for the payload's id→label map.
void (async () => {
  await sendWebhooksForResponse(
    form.id,
    buildResponseCreatedPayload({
      formId: form.id,
      formTitle: form.title,
      responseId: response.id,
      submittedAt: response.submittedAt,
      answers: input.answers,
      questions,
      ...(manualRecord
        ? {
            manualPayment: {
              utr: manualRecord.utr,
              ...(manualRecord.proofUrl
                ? { proofUrl: manualRecord.proofUrl }
                : {}),
              status: manualRecord.status,
            },
          }
        : {}),
    }),
  );
})().catch((err) => console.error("webhook trigger failed:", err));

// Calculate quiz score if quiz mode is enabled (shared with the edit path).
const quizScore = computeQuizScore(schema, input.answers);

// Issue a same-session edit token when editing is enabled. The expiry is
// derived from the mode; the server re-checks the live window on edit, so this
// is a cap, not the authoritative guard.
const editToken = computeEditToken(schema, response.id);

return { ...response, quizScore, editToken };
}

const UNTIL_CLOSE_CAP_MS = 24 * 60 * 60 * 1000;

/**
 * Derive the edit-token expiry from the form's responseEditing mode and sign a
 * stateless token for `responseId`. Returns null when editing is disabled.
 */
function computeEditToken(
  schema: FormSchema,
  responseId: string,
): string | null {
  const mode = schema.settings.responseEditing ?? "disabled";
  if (mode === "disabled") return null;

  const now = Date.now();
  let expiresAtMs: number;

  if (mode === "timed") {
    const minutes = schema.settings.responseEditMinutes ?? 15;
    expiresAtMs = now + minutes * 60_000;
  } else {
    // until_close: cap at 24h; when a close date is set, use the earlier of the
    // close time and now+24h so editing never outlives the form.
    const cap = now + UNTIL_CLOSE_CAP_MS;
    if (schema.settings.scheduledCloseAt) {
      const closeMs = new Date(schema.settings.scheduledCloseAt).getTime();
      expiresAtMs = Number.isNaN(closeMs) ? cap : Math.min(closeMs, cap);
    } else {
      expiresAtMs = cap;
    }
  }

  return signEditToken(responseId, new Date(expiresAtMs));
}

/**
 * Overwrite a respondent's own just-submitted response within the edit window,
 * authorized by a stateless HMAC edit token. The server is the single owner of
 * every guard: token signature + rid-matches-path binding, a decoupled
 * PUBLISHED-or-CLOSED form lookup, response scoping by formId, and a live
 * mode/window re-check that ignores a stale token's optimistic expiry. No
 * emails, no analytics submission event, and no respondentEmail/duplicate
 * changes — an edit is a correction, not a new submission.
 */
// Access gate (plan decision 9): deliberately NOT re-checked here. The signed
// edit token is bound to a response that already passed the gate, and the
// verified roll key / account key are never writable from the edit body.
export async function editFormResponse(
  slug: string,
  responseId: string,
  input: {
    answers: Record<string, unknown>;
    email?: string | undefined;
    metadata?: Record<string, unknown> | undefined;
  },
  editToken: string,
) {
  // 1) Verify the token signature (constant-time) + parse payload.
  const verified = verifyEditToken(editToken);
  if (!verified) {
    const error = new Error("This edit link is no longer valid.");
    error.name = "INVALID_EDIT_TOKEN";
    throw error;
  }

  // 2) The token's rid MUST match the path responseId — a client can't present
  //    a token for response A to edit response B. A mismatch is a tamper signal.
  if (verified.responseId !== responseId) {
    console.warn(
      `[editFormResponse] token rid (${verified.responseId}) !== path responseId (${responseId}) — possible tampering`,
    );
    const error = new Error("This edit link is no longer valid.");
    error.name = "INVALID_EDIT_TOKEN";
    throw error;
  }

  // 3) Dedicated lookup accepting PUBLISHED or CLOSED (decoupled from the
  //    PUBLISHED-only submit lookup) so the until_close CLOSED branch below is
  //    reachable and returns EDIT_WINDOW_EXPIRED, not FORM_CLOSED.
  const form = await prisma.form.findFirst({
    where: {
      slug,
      deletedAt: null,
      status: { in: ["PUBLISHED", "CLOSED"] },
    },
  });

  if (!form) {
    const error = new Error("Form not available.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }

  // 4) Load the response, scoped by formId so a guessed id from another form
  //    can't be edited through this form's slug.
  const existing = await prisma.formResponse.findFirst({
    where: { id: responseId, formId: form.id },
  });

  if (!existing) {
    const error = new Error("Response not found.");
    error.name = "RESPONSE_NOT_FOUND";
    throw error;
  }

  const schema = getFormSchema(form.schema);
  const mode = schema.settings.responseEditing ?? "disabled";
  const now = Date.now();

  // 5) Re-check mode + window against live state (authoritative).
  if (mode === "disabled") {
    const error = new Error("Editing is no longer allowed.");
    error.name = "EDITING_DISABLED";
    throw error;
  }

  if (mode === "timed") {
    const minutes = schema.settings.responseEditMinutes ?? 15;
    const windowEnd = existing.submittedAt.getTime() + minutes * 60_000;
    if (now > windowEnd) {
      const error = new Error("Your edit window has closed.");
      error.name = "EDIT_WINDOW_EXPIRED";
      throw error;
    }
  } else {
    // until_close: closed form OR an elapsed scheduledCloseAt both end the
    // window. NEVER throw FORM_CLOSED here (that maps to 410 and mis-signals
    // the client, which maps EDIT_WINDOW_EXPIRED to "edit window closed").
    if (form.status === "CLOSED") {
      const error = new Error("Your edit window has closed.");
      error.name = "EDIT_WINDOW_EXPIRED";
      throw error;
    }
    if (schema.settings.scheduledCloseAt) {
      const closeMs = new Date(schema.settings.scheduledCloseAt).getTime();
      if (!Number.isNaN(closeMs) && now > closeMs) {
        const error = new Error("Your edit window has closed.");
        error.name = "EDIT_WINDOW_EXPIRED";
        throw error;
      }
    }
  }

  // Token exp as an upper bound (belt-and-suspenders; live recompute wins).
  if (now > verified.exp * 1000) {
    const error = new Error("Your edit window has closed.");
    error.name = "EDIT_WINDOW_EXPIRED";
    throw error;
  }

  // 6) Re-run the SAME answer validation as submit (no email/duplicate gates).
  validateSubmission(schema, input.answers);

  // 7) Overwrite answers + stamp metadata.editedAt (merge existing metadata).
  //    submittedAt is NOT written, so the original submit time is preserved.
  //    Client metadata is ignored; any stored manualPayment is re-asserted so
  //    a respondent can never change UTR/proof/amount/status via edit.
  const existingMeta =
    (existing.metadata as Record<string, unknown> | null) ?? {};
  const mergedMetadata = {
    ...existingMeta,
    editedAt: new Date().toISOString(),
    ...(existingMeta.manualPayment !== undefined
      ? { manualPayment: existingMeta.manualPayment }
      : {}),
  };

  const updated = await prisma.formResponse.update({
    where: { id: responseId },
    data: {
      answers: input.answers as Prisma.InputJsonValue,
      metadata: mergedMetadata as Prisma.InputJsonValue,
    },
    select: { id: true, submittedAt: true },
  });

  // Recompute the quiz score from the edited answers (display-only; no emails).
  const quizScore = computeQuizScore(schema, input.answers);

  return { id: updated.id, submittedAt: updated.submittedAt, quizScore };
}

/**
 * Review a manual UPI payment (pending/verified/rejected). Editor-only: reuses
 * getEditableForm, so a VIEWER gets FORM_NOT_FOUND. Read-merge-write on the
 * metadata column (same style as editFormResponse); utr/proofUrl/amount/
 * submittedAt are never touched. Known limitation: a respondent edit landing in
 * the same few milliseconds could write back a stale status.
 */
export async function setManualPaymentStatus(
  formId: string,
  responseId: string,
  userId: string,
  status: ManualPaymentStatus,
) {
  const form = await getEditableForm(formId, userId);

  const existing = await prisma.formResponse.findFirst({
    where: { id: responseId, formId: form.id },
  });
  if (!existing) {
    const error = new Error("Response not found.");
    error.name = "RESPONSE_NOT_FOUND";
    throw error;
  }

  const current = readManualPayment(existing.metadata);
  if (!current) {
    const error = new Error("This response has no UPI payment to review.");
    error.name = "MANUAL_PAYMENT_NOT_FOUND";
    throw error;
  }

  const existingMeta =
    (existing.metadata as Record<string, unknown> | null) ?? {};
  // Spread the raw stored record so unknown keys survive; drop review fields
  // first, then re-add them for non-pending statuses.
  const rawRecord = {
    ...((existingMeta.manualPayment as Record<string, unknown>) ?? {}),
  };
  delete rawRecord.reviewedAt;
  delete rawRecord.reviewedBy;
  const newRecord = {
    ...rawRecord,
    status,
    ...(status === "pending"
      ? {}
      : { reviewedAt: new Date().toISOString(), reviewedBy: userId }),
  };

  const updated = await prisma.formResponse.update({
    where: { id: responseId },
    data: {
      metadata: {
        ...existingMeta,
        manualPayment: newRecord,
      } as Prisma.InputJsonValue,
    },
  });

  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "MANUAL_PAYMENT_REVIEWED",
    entityType: "FormResponse",
    entityId: responseId,
    metadata: { formId: form.id, from: current.status, to: status },
  }).catch((err) =>
    console.error("logAction MANUAL_PAYMENT_REVIEWED failed:", err),
  );

  return updated;
}

/**
 * True counts per status and duplicate UTRs across ALL responses of a form
 * (not just the loaded page). Read-only; same access as listFormResponses.
 */
export async function getManualPaymentSummary(
  formId: string,
  userId: string,
) {
  const form = await getFormForResponseAccess(formId, userId);

  const countRows = await prisma.$queryRaw<
    Array<{ status: string; count: number }>
  >(Prisma.sql`
    SELECT COALESCE("metadata"->'manualPayment'->>'status', 'pending') AS status, count(*)::int AS count
    FROM "FormResponse"
    WHERE "formId" = ${form.id} AND jsonb_typeof("metadata"->'manualPayment') = 'object'
    GROUP BY 1
  `);

  const dupRows = await prisma.$queryRaw<Array<{ utr: string }>>(Prisma.sql`
    SELECT "metadata"->'manualPayment'->>'utr' AS utr
    FROM "FormResponse"
    WHERE "formId" = ${form.id} AND jsonb_typeof("metadata"->'manualPayment') = 'object'
      AND COALESCE("metadata"->'manualPayment'->>'status', 'pending') <> 'rejected'
    GROUP BY 1 HAVING count(*) > 1 LIMIT 200
  `);

  const counts = { pending: 0, verified: 0, rejected: 0 };
  for (const row of countRows) {
    if (row.status === "verified") counts.verified += Number(row.count);
    else if (row.status === "rejected") counts.rejected += Number(row.count);
    else counts.pending += Number(row.count);
  }

  return { counts, duplicateUtrs: dupRows.map((r) => r.utr) };
}

export async function listFormResponses(
  formId: string,
  userId: string,
  input: {
    limit: number;
    cursor?: string;
    manualStatus?: ManualPaymentStatus;
    winnersOnly?: boolean;
    from?: Date;
    to?: Date;
    ruleFilter?: RuleFilter;
  },
) {
  const form = await getFormForResponseAccess(
    formId,
    userId,
  );

  const pageSize = input.limit + 1;
  const winnerFilter = input.winnersOnly ? await drawWinnerIds(form.id) : null;
  // Rule filter: one SQL query picks the matching ids for this page (keyset paging),
  // then the normal findMany loads the rows by id.
  let ruleIds: string[] | null = null;
  if (input.ruleFilter) {
    assertRulesMatchQuestions(input.ruleFilter, schemaRuleQuestions(form.schema));
    const where: Prisma.Sql[] = [Prisma.sql`r."formId" = ${form.id}`, rulesToSql(input.ruleFilter, "r")];
    if (input.from) where.push(Prisma.sql`r."submittedAt" >= ${input.from}`);
    if (input.to) where.push(Prisma.sql`r."submittedAt" <= ${input.to}`);
    if (input.manualStatus !== undefined) {
      where.push(Prisma.sql`r."metadata" #>> '{manualPayment,status}' = ${input.manualStatus}`);
    }
    if (winnerFilter) {
      where.push(winnerFilter.length > 0 ? Prisma.sql`r."id" IN (${Prisma.join(winnerFilter)})` : Prisma.sql`FALSE`);
    }
    if (input.cursor !== undefined) {
      where.push(
        Prisma.sql`(r."submittedAt", r."id") < ((SELECT c."submittedAt" FROM "FormResponse" c WHERE c."id" = ${input.cursor} AND c."formId" = ${form.id}), ${input.cursor})`,
      );
    }
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT r."id" FROM "FormResponse" r WHERE ${Prisma.join(where, " AND ")}
        ORDER BY r."submittedAt" DESC, r."id" DESC LIMIT ${pageSize}`,
    );
    ruleIds = rows.map((r) => r.id);
  }

  const responses =
    await prisma.formResponse.findMany({
      where: {
        formId: form.id,
        ...(ruleIds
          ? { id: { in: ruleIds } }
          : winnerFilter
            ? { id: { in: winnerFilter } }
            : {}),
        ...(!ruleIds && (input.from || input.to)
          ? {
              submittedAt: {
                ...(input.from ? { gte: input.from } : {}),
                ...(input.to ? { lte: input.to } : {}),
              },
            }
          : {}),
        ...(input.manualStatus !== undefined
          ? {
              metadata: {
                path: ["manualPayment", "status"],
                equals: input.manualStatus,
              },
            }
          : {}),
      },
      // id is a stable tiebreaker so cursor paging can't skip/repeat rows
      // that share the same submittedAt timestamp.
      include: { respondent: { select: { name: true, email: true, emailVerified: true } } },
      orderBy: [
        { submittedAt: "desc" },
        { id: "desc" },
      ],
      take: pageSize,
      ...(input.cursor !== undefined && !ruleIds
        ? {
            cursor: {
              id: input.cursor,
            },
            skip: 1,
          }
        : {}),
    });

  const hasMore =
    responses.length > input.limit;

  const items = hasMore
    ? responses.slice(0, input.limit)
    : responses;

  const nextCursor = hasMore
    ? items[items.length - 1]?.id ?? null
    : null;

  // Stable submission-order number (oldest = 1), the same numbering the lucky
  // draw shows, so the list can say "Response #N" without exposing the raw id.
  const numbers =
    items.length === 0
      ? []
      : await prisma.$queryRaw<Array<{ id: string; n: bigint }>>`
          SELECT "id", "n" FROM (
            SELECT "id", ROW_NUMBER() OVER (ORDER BY "submittedAt" ASC, "id" ASC) AS "n"
            FROM "FormResponse" WHERE "formId" = ${form.id}
          ) t WHERE "id" IN (${Prisma.join(items.map((r) => r.id))})`;
  const numberOf = new Map(numbers.map((r) => [r.id, Number(r.n)]));

  return {
    responses: items.map((r) => withoutRespondentKeys({ ...r, responseNumber: numberOf.get(r.id) ?? null })),
    nextCursor,
  };
}

/** The organiser never needs the duplicate-control keys (accountKey is an account id). */
function withoutRespondentKeys<T extends { accountKey?: unknown; submissionKey?: unknown }>(
  row: T,
): Omit<T, "accountKey" | "submissionKey"> {
  const { accountKey, submissionKey, ...rest } = row;
  void accountKey;
  void submissionKey;
  return rest;
}
export async function getFormResponse(
  formId: string,
  responseId: string,
  userId: string,
) {
  const form = await getFormForResponseAccess(
    formId,
    userId,
  );

  const response =
    await prisma.formResponse.findFirst({
      where: {
        id: responseId,
        formId: form.id,
      },
      include: { respondent: { select: { name: true, email: true, emailVerified: true } } },
    });
  if (!response) {
    const error = new Error(
      "Response not found.",
    );
    error.name = "RESPONSE_NOT_FOUND";
    throw error;
  }
  return withoutRespondentKeys(response);
}

export async function duplicateForm(
  formId: string,
  userId: string,
) {
  // Duplicating creates a new form the caller will own, so require edit rights
  // (a VIEWER must not be able to fork a form and become its owner).
  const form = await getEditableForm(formId, userId);

  await assertWorkspaceWritable(prisma, form.workspaceId, { id: userId });

  const schema = getFormSchema(form.schema);

  // A copy is always a DRAFT and never inherits the schedule, so it cannot enter
  // the active-form count at creation. Gated payment features the target
  // workspace may not use are switched off (config kept).
  // The poster layout/size/tagline/venue are reusable; its date is not (a copy is
  // usually a new date, and a stale date on a poster is harmful).
  const { scheduledPublishAt, poster: sourcePoster, ...otherSettings } = schema.settings;
  void scheduledPublishAt;
  const { startsAt: sourceStartsAt, ...posterWithoutDate } = sourcePoster ?? {};
  void sourceStartsAt;
  const carriedSettings: FormSchema["settings"] = {
    ...otherSettings,
    ...(Object.keys(posterWithoutDate).length > 0 ? { poster: posterWithoutDate } : {}),
  };
  const allowance = await getGatedAllowance(prisma, form.workspaceId, { id: userId });
  const copySchema: FormSchema = {
    ...schema,
    settings: sanitizeSettingsForEntitlements(carriedSettings, allowance),
  };

  return prisma.form.create({
    data: {
      workspaceId: form.workspaceId,
      ownerId: userId,
      title: `${form.title} (copy)`,
      description: form.description,
      slug: createFormSlug(form.title),
      status: "DRAFT",
      folderId: form.folderId,
      schema: toPrismaJson(copySchema),
    },
  });
}

// ─── Custom form templates ───────────────────────────────────────────────────

// Custom templates are surfaced with a `custom:` prefix on their id so they can
// never collide with built-in string ids (cuids and built-in ids never contain
// a colon). The API serialization layer adds the prefix; the resolution/delete
// paths strip it.
const CUSTOM_TEMPLATE_PREFIX = "custom:";

/** Prefix a raw FormTemplate cuid for wire/UI exposure. */
export function addCustomTemplatePrefix(id: string): string {
  return `${CUSTOM_TEMPLATE_PREFIX}${id}`;
}

/** Strip a leading `custom:` prefix if present; otherwise return the input. */
export function stripCustomTemplatePrefix(id: string): string {
  return id.startsWith(CUSTOM_TEMPLATE_PREFIX)
    ? id.slice(CUSTOM_TEMPLATE_PREFIX.length)
    : id;
}

/** True when a templateId references a custom (workspace) template. */
export function isCustomTemplateId(id: string): boolean {
  return id.startsWith(CUSTOM_TEMPLATE_PREFIX);
}

/** Count every question across all sections of a snapshot schema. */
function countSnapshotQuestions(schema: FormSchema): number {
  return schema.sections.reduce(
    (sum, section) => sum + answerableQuestions(section.questions).length,
    0,
  );
}

/**
 * Clone a snapshot schema assigning fresh ids to every section and question,
 * then rewrite all id references (per-question `conditions[].questionId`,
 * section `jumpRules[].questionId` and `jumpRules[].target`) through the remap.
 * The `__submit__` jump target sentinel is preserved verbatim. References that
 * don't resolve in the remap are dropped defensively (matching the jump
 * engine's tolerance for malformed targets). Pure — no DB, no mutation of the
 * input. Exported for unit testing like the other pure helpers.
 */
export function rebuildSchemaWithFreshIds(snapshot: FormSchema): FormSchema {
  const sectionIdMap = new Map<string, string>();
  const questionIdMap = new Map<string, string>();

  for (const section of snapshot.sections) {
    sectionIdMap.set(section.id, createSectionId());
    for (const question of section.questions) {
      questionIdMap.set(question.id, createQuestionId());
    }
  }

  const sections: FormSection[] = snapshot.sections.map((section) => {
    const questions: FormQuestion[] = section.questions.map((question) => {
      const newQuestion: FormQuestion = {
        ...question,
        id: questionIdMap.get(question.id) as string,
      };

      if (question.conditionGroup) {
        const rules = question.conditionGroup.rules
          .map((rule) => {
            const mapped = questionIdMap.get(rule.questionId);
            return mapped === undefined ? null : { ...rule, questionId: mapped };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        if (rules.length > 0) {
          newQuestion.conditionGroup = { ...question.conditionGroup, rules };
        } else {
          delete newQuestion.conditionGroup;
        }
      }

      if (question.conditions) {
        const remappedConditions = question.conditions
          .map((condition) => {
            const mapped = questionIdMap.get(condition.questionId);
            if (mapped === undefined) return null;
            return { ...condition, questionId: mapped };
          })
          .filter(
            (c): c is NonNullable<typeof c> => c !== null,
          );
        if (remappedConditions.length > 0) {
          newQuestion.conditions = remappedConditions;
        } else {
          delete newQuestion.conditions;
        }
      }

      return newQuestion;
    });

    const newSection: FormSection = {
      ...section,
      id: sectionIdMap.get(section.id) as string,
      questions,
    };

    if (section.jumpRules) {
      const remappedRules = section.jumpRules
        .map((rule) => {
          const mappedQuestionId = questionIdMap.get(rule.questionId);
          if (mappedQuestionId === undefined) return null;

          let target: string;
          if (rule.target === JUMP_TARGET_SUBMIT) {
            target = JUMP_TARGET_SUBMIT;
          } else {
            const mappedTarget = sectionIdMap.get(rule.target);
            if (mappedTarget === undefined) return null;
            target = mappedTarget;
          }

          return { ...rule, questionId: mappedQuestionId, target };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      if (remappedRules.length > 0) {
        newSection.jumpRules = remappedRules;
      } else {
        delete newSection.jumpRules;
      }
    }

    return newSection;
  });

  return {
    ...snapshot,
    sections,
  };
}

/**
 * Save a SNAPSHOT of a form's current schema as a workspace-scoped custom
 * template. Requires edit rights on the source form (reuses getEditableForm, so
 * a VIEWER cannot and a per-form EDITOR share can). The snapshot is independent
 * — later edits to the source form do not change the template.
 */
export async function saveFormAsTemplate(
  formId: string,
  userId: string,
  input: {
    name: string;
    description?: string | undefined;
    category?: string | undefined;
  },
) {
  const form = await getEditableForm(formId, userId);

  const fullSnapshot = getFormSchema(form.schema);
  // A template must not carry an event's date, venue or tagline.
  const { poster: snapshotPoster, ...snapshotSettings } = fullSnapshot.settings;
  void snapshotPoster;
  const snapshot: FormSchema = { ...fullSnapshot, settings: snapshotSettings };

  const template = await prisma.formTemplate.create({
    data: {
      workspaceId: form.workspaceId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      category: input.category?.trim() || null,
      schema: toPrismaJson(snapshot),
      createdById: userId,
    },
  });

  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "TEMPLATE_CREATED",
    entityType: "form_template",
    entityId: template.id,
    metadata: { name: template.name },
  }).catch((err) => console.error("logAction TEMPLATE_CREATED failed:", err));

  return {
    id: addCustomTemplatePrefix(template.id),
    name: template.name,
    description: template.description,
    category: template.category,
    questionCount: countSnapshotQuestions(snapshot),
    custom: true as const,
  };
}

/**
 * List templates visible to a workspace for the picker: built-ins first (with
 * `custom: false`), then the workspace's custom templates ordered newest-first
 * (`custom: true`). Any workspace role may list; a non-member gets
 * WORKSPACE_NOT_FOUND.
 */
export async function listTemplatesForWorkspace(
  workspaceId: string,
  userId: string,
) {
  const membership = await getMembership(workspaceId, userId);
  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }

  const builtIns = TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    category: t.category,
    questionCount: countSnapshotQuestions(t.schema),
    hasPayment: t.hasPayment,
    posterTagline: t.schema.settings.poster?.tagline ?? null,
    custom: false as const,
  }));

  const customRows = await prisma.formTemplate.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
  });

  const custom = customRows.map((row) => ({
    id: addCustomTemplatePrefix(row.id),
    name: row.name,
    description: row.description,
    category: row.category,
    // A corrupt snapshot degrades to 0 via getFormSchema tolerance (defaults
    // sections to []), so the row still lists rather than throwing.
    questionCount: countSnapshotQuestions(getFormSchema(row.schema)),
    custom: true as const,
  }));

  return [...builtIns, ...custom];
}

/**
 * Create a new DRAFT form from a custom template's stored snapshot, with fresh
 * section/question ids and a fresh slug, owned by the caller. The custom path
 * uses prisma.form.create directly (to carry the snapshot schema) and therefore
 * does NOT inherit createForm's VIEWER gate — so it enforces its own membership
 * + VIEWER check here. The template lookup is scoped to the target workspace,
 * which also prevents instantiating another workspace's template. Responses are
 * not copied (a template has none).
 */
export async function createFormFromCustomTemplate(input: {
  templateId: string;
  workspaceId: string;
  ownerId: string;
  title: string;
  description?: string | undefined;
}) {
  const membership = await getMembership(input.workspaceId, input.ownerId);
  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }
  if (membership.role === "VIEWER") {
    throw forbiddenError("You do not have permission to create forms.");
  }

  await assertWorkspaceWritable(prisma, input.workspaceId, { id: input.ownerId });

  const template = await prisma.formTemplate.findFirst({
    where: { id: input.templateId, workspaceId: input.workspaceId },
  });
  if (!template) {
    throw templateNotFoundError();
  }

  const snapshot = getFormSchema(template.schema);
  const rebuilt = rebuildSchemaWithFreshIds(snapshot);

  // Clear time-bound scheduling: it is meaningless on a fresh draft. Omit the
  // keys rather than copy them forward.
  // A personal UPI ID must not travel with a shared template: drop manualUpi.
  const {
    scheduledPublishAt,
    scheduledCloseAt,
    manualUpi,
    luckyDraw,
    poster,
    ...carriedSettings
  } = rebuilt.settings;
  // Belt and braces: a poster found in an older or hand-edited template is dropped.
  void poster;
  void scheduledPublishAt;
  void scheduledCloseAt;
  void manualUpi;
  // A fresh form from a template starts in the default draw mode ("multiple").
  void luckyDraw;

  const templateAllowance = await getGatedAllowance(prisma, input.workspaceId, { id: input.ownerId });
  const rebuiltSchema: FormSchema = {
    ...rebuilt,
    settings: sanitizeSettingsForEntitlements(carriedSettings, templateAllowance),
  };

  const form = await prisma.form.create({
    data: {
      workspaceId: input.workspaceId,
      ownerId: input.ownerId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      slug: createFormSlug(input.title),
      status: "DRAFT",
      schema: toPrismaJson(rebuiltSchema),
    },
  });

  void logAction({
    workspaceId: input.workspaceId,
    userId: input.ownerId,
    action: "FORM_CREATED",
    entityType: "form",
    entityId: form.id,
    metadata: { title: form.title },
  }).catch((err) => console.error("logAction FORM_CREATED failed:", err));

  return form;
}

const BUILT_IN_PAYMENT_NOTICE =
  "This template has a registration fee. Payments are off on your plan, so the fee is kept as text only. Turn payments on later in the form settings.";
/**
 * Create a new DRAFT form from a built-in template. Mirrors
 * createFormFromCustomTemplate: membership, VIEWER block, workspace writable,
 * fresh ids, plan entitlements. Razorpay also needs the payments allow-list;
 * when the fee ends up switched off the result carries a `notice`. The form is a
 * DRAFT, so the active-form cap still applies when it is published.
 */
export async function createFormFromBuiltInTemplate(input: {
  templateId: string;
  workspaceId: string;
  ownerId: string;
  title: string;
  description?: string | undefined;
}): Promise<{ form: Awaited<ReturnType<typeof prisma.form.create>>; notice?: string }> {
  const membership = await getMembership(input.workspaceId, input.ownerId);
  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }
  if (membership.role === "VIEWER") {
    throw forbiddenError("You do not have permission to create forms.");
  }
  await assertWorkspaceWritable(prisma, input.workspaceId, { id: input.ownerId });
  const template = getBuiltInTemplate(input.templateId);
  if (!template) {
    throw templateNotFoundError();
  }
  const rebuilt = rebuildSchemaWithFreshIds(template.schema);
  const allowance = await getGatedAllowance(prisma, input.workspaceId, { id: input.ownerId });
  const paymentsAllowed = await isWorkspacePaymentsAllowed(input.workspaceId);
  const schema: FormSchema = {
    ...rebuilt,
    settings: sanitizeSettingsForEntitlements(rebuilt.settings, {
      manualUpi: allowance.manualUpi,
      razorpay: allowance.razorpay && paymentsAllowed,
    }),
  };
  const form = await prisma.form.create({
    data: {
      workspaceId: input.workspaceId,
      ownerId: input.ownerId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      slug: createFormSlug(input.title),
      status: "DRAFT",
      schema: toPrismaJson(schema),
    },
  });
  void logAction({
    workspaceId: input.workspaceId,
    userId: input.ownerId,
    action: "FORM_CREATED",
    entityType: "form",
    entityId: form.id,
    metadata: { title: form.title },
  }).catch((err) => console.error("logAction FORM_CREATED failed:", err));
  const paymentOff = template.hasPayment && schema.settings.payment?.enabled !== true;
  return paymentOff ? { form, notice: BUILT_IN_PAYMENT_NOTICE } : { form };
}
/**
 * Read-only preview of a built-in or workspace template for a member of the
 * workspace. A non-member gets WORKSPACE_NOT_FOUND; an unknown id or one from
 * another workspace gets TEMPLATE_NOT_FOUND.
 */
export async function getTemplatePreviewForWorkspace(
  workspaceId: string,
  rawId: string,
  userId: string,
) {
  const membership = await getMembership(workspaceId, userId);
  if (!membership) {
    const error = new Error("Workspace not found.");
    error.name = "WORKSPACE_NOT_FOUND";
    throw error;
  }
  if (!isCustomTemplateId(rawId)) {
    const builtIn = getBuiltInTemplate(rawId);
    if (!builtIn) throw templateNotFoundError();
    return buildTemplatePreview({
      id: builtIn.id,
      name: builtIn.name,
      description: builtIn.description,
      category: builtIn.category,
      custom: false,
      paymentNote: builtIn.paymentNote,
      schema: builtIn.schema,
    });
  }
  const row = await prisma.formTemplate.findFirst({
    where: { id: stripCustomTemplatePrefix(rawId), workspaceId },
  });
  if (!row) throw templateNotFoundError();
  return buildTemplatePreview({
    id: addCustomTemplatePrefix(row.id),
    name: row.name,
    description: row.description,
    category: row.category ?? "Custom",
    custom: true,
    schema: getFormSchema(row.schema),
  });
}
/**
 * Delete a custom template. Only non-VIEWER members of the template's own
 * workspace may delete. A non-member gets TEMPLATE_NOT_FOUND (no cross-workspace
 * existence leak). Built-in ids never match a row, so attempting to delete a
 * built-in yields TEMPLATE_NOT_FOUND (built-ins are undeletable by construction).
 */
export async function deleteTemplate(templateId: string, userId: string) {
  const id = stripCustomTemplatePrefix(templateId);

  const template = await prisma.formTemplate.findUnique({ where: { id } });
  if (!template) {
    throw templateNotFoundError();
  }

  const membership = await getMembership(template.workspaceId, userId);
  if (!membership) {
    // Don't reveal that a template exists in another workspace.
    throw templateNotFoundError();
  }
  if (membership.role === "VIEWER") {
    throw forbiddenError("You do not have permission to delete templates.");
  }

  await prisma.formTemplate.delete({ where: { id } });
}

export async function closeForm(
  formId: string,
  userId: string,
) {
  const form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      status: "PUBLISHED",
      workspace: {
        members: {
          some: { userId, role: { not: "VIEWER" } },
        },
      },
    },
  });

  if (!form) {
    throw formNotFoundError("Published form not found or not editable.");
  }

  const updatedForm = await prisma.form.update({
    where: { id: formId },
    data: { status: "CLOSED" },
  });

  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_CLOSED",
    entityType: "form",
    entityId: form.id,
    metadata: { title: form.title },
  }).catch((err) => console.error("logAction FORM_CLOSED failed:", err));

  // Outbound webhooks (form.closed). Fire-and-forget so a webhook can never
  // break closing.
  void (async () => {
    await sendFormEventWebhooks(
      {
        id: updatedForm.id,
        title: updatedForm.title,
        slug: updatedForm.slug,
        status: updatedForm.status,
      },
      "form.closed",
    );
  })().catch((err) => console.error("form.closed webhook trigger failed:", err));

  return updatedForm;
}

export async function listFormVersions(
  formId: string,
  userId: string,
) {
  const form = await getForm(formId, userId);

  return prisma.formVersion.findMany({
    where: { formId: form.id },
    orderBy: { versionNumber: "desc" },
    select: {
      id: true,
      versionNumber: true,
      title: true,
      createdBy: true,
      createdAt: true,
      publishedAt: true,
    },
  });
}

/** Fetch a single version snapshot (including its full schema) for preview. */
export async function getFormVersion(
  formId: string,
  versionNumber: number,
  userId: string,
) {
  const form = await getForm(formId, userId);

  const version = await prisma.formVersion.findFirst({
    where: { formId: form.id, versionNumber },
  });

  if (!version) {
    const error = new Error("Version not found.");
    error.name = "FORM_NOT_FOUND";
    throw error;
  }

  const schema = getFormSchema(version.schema);
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    title: version.title,
    description: version.description,
    createdAt: version.createdAt,
    publishedAt: version.publishedAt,
    schema,
  };
}

/**
 * Restore a past version: copy its schema/title/description back onto the form
 * as the current DRAFT so the user can review and re-publish. Does not itself
 * publish — it reverts the working copy.
 */
export async function restoreFormVersion(
  formId: string,
  versionNumber: number,
  userId: string,
) {
  const form = await getEditableForm(formId, userId);

  const version = await prisma.formVersion.findFirst({
    where: { formId: form.id, versionNumber },
  });

  if (!version) {
    const error = new Error("Version not found.");
    error.name = "FORM_NOT_FOUND";
    throw error;
  }

  const versionSchema = getFormSchema(version.schema);

  // Restoring is an edit and is never refused: gated payment features the plan
  // no longer allows are switched off (config kept) and the schedule is dropped
  // (the form becomes a DRAFT, so it must not silently count as scheduled).
  const { scheduledPublishAt, poster: versionPoster, ...restoredSettings } = versionSchema.settings;
  void scheduledPublishAt;
  void versionPoster;
  // The poster is share presentation, not form content: keep the CURRENT one.
  const currentPoster = getFormSchema(form.schema).settings.poster;
  const restoreAllowance = await getGatedAllowance(prisma, form.workspaceId, { id: userId });
  // requireRespondentSignin is a current form control, not versioned content:
  // restoring never changes who must sign in.
  const currentRequireSignin =
    getFormSchema(form.schema).settings.requireRespondentSignin ?? true;
  const schema: FormSchema = {
    ...versionSchema,
    settings: {
      ...sanitizeSettingsForEntitlements(restoredSettings, restoreAllowance),
      ...(currentPoster ? { poster: currentPoster } : {}),
      requireRespondentSignin: currentRequireSignin,
    },
  };

  const updated = await prisma.form.update({
    where: { id: form.id },
    data: {
      schema: toPrismaJson(schema),
      title: version.title,
      description: version.description,
      status: "DRAFT",
    },
  });

  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "FORM_VERSION_RESTORED",
    entityType: "form",
    entityId: form.id,
    metadata: { title: version.title, restoredFrom: versionNumber },
  }).catch((err) => console.error("logAction FORM_VERSION_RESTORED failed:", err));

  return updated;
}

async function assertCanDeleteResponses(formId: string, userId: string) {
  // 1) Workspace path: a NON-VIEWER member may delete responses.
  let form = await prisma.form.findFirst({
    where: {
      id: formId,
      deletedAt: null,
      workspace: {
        members: {
          some: { userId, role: { not: "VIEWER" } },
        },
      },
    },
  });

  // 2) Per-form EDITOR share fallback (mirrors updateForm / getFormForResponseAccess).
  if (!form && (await hasEditorShare(formId, userId))) {
    form = await prisma.form.findFirst({
      where: { id: formId, deletedAt: null },
    });
  }

  if (!form) {
    // Distinguish "VIEWER member" (403) from "not a member at all" (404).
    const isMember = await prisma.form.findFirst({
      where: {
        id: formId,
        deletedAt: null,
        workspace: { members: { some: { userId } } },
      },
      select: { id: true },
    });
    if (isMember) {
      throw forbiddenError("You do not have permission to delete responses.");
    }
    throw formNotFoundError();
  }

  return form;
}

export async function deleteFormResponse(
  formId: string,
  responseId: string,
  userId: string,
) {
  const form = await assertCanDeleteResponses(formId, userId);

  const response = await prisma.formResponse.findFirst({
    where: { id: responseId, formId },
  });

  if (!response) {
    const error = new Error("Response not found.");
    error.name = "RESPONSE_NOT_FOUND";
    throw error;
  }

  const deleted = await prisma.formResponse.delete({ where: { id: responseId } });

  // Audit only. Deleting a response never fires a webhook.
  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "response.delete",
    entityType: "formResponse",
    entityId: responseId,
    metadata: { formId },
  }).catch((err) => console.error("logAction response.delete failed:", err));

  return deleted;
}

export async function deleteFormResponses(
  formId: string,
  responseIds: string[],
  userId: string,
) {
  const form = await assertCanDeleteResponses(formId, userId);
  const ids = [...new Set(responseIds)];

  const result = await prisma.formResponse.deleteMany({
    where: { formId, id: { in: ids } },
  });

  void logAction({
    workspaceId: form.workspaceId,
    userId,
    action: "response.bulkDelete",
    entityType: "form",
    entityId: formId,
    metadata: { count: result.count },
  }).catch((err) => console.error("logAction response.bulkDelete failed:", err));

  return { deleted: result.count };
}

export async function getFormResponseCount(
  formId: string,
  userId: string,
) {
  await getFormForResponseAccess(formId, userId);
  return prisma.formResponse.count({ where: { formId } });
}

export async function getFormAnalytics(
  formId: string,
  userId: string,
) {
  await getFormForResponseAccess(formId, userId);

  const [views, submissions] = await Promise.all([
    prisma.formAnalytics.count({ where: { formId, event: "view" } }),
    prisma.formAnalytics.count({ where: { formId, event: "submission" } }),
  ]);

  // Conversion rate
  const conversionRate = views > 0 ? Math.round((submissions / views) * 100) : 0;

  const signin = await getSigninFunnel({ formId });
  return { views, submissions, conversionRate, signin };
}

// ─── Reports aggregation ────────────────────────────────────────────────────
//
// Server-side per-question aggregation for the reports page. Previously the
// client fetched every response (up to 5000 rows) and aggregated in the browser.
// This computes the same breakdowns on the server in a single DB read.

type ChoiceReport = {
  kind: "choice";
  options: Array<{
    name: string;
    count: number;
    percentage: number;
    /** True for the aggregated "Other" bucket. */
    isOther?: boolean;
  }>;
  /** Free-text "Other" answers (most recent first, capped). */
  otherAnswers?: string[];
};

type RatingReport = {
  kind: "rating";
  min: number;
  max: number;
  average: number | null;
  distribution: Array<{ rating: number; count: number }>;
};

type NumberReport = {
  kind: "number";
  average: number | null;
  min: number | null;
  max: number | null;
  sum: number;
};

type TextReport = {
  kind: "text";
  sample: string[]; // up to 20 non-empty answers
};

type GridReport = {
  kind: "grid";
  rows: Array<{ row: string; cells: Array<{ column: string; count: number }> }>;
};
type QuestionReport = {
  questionId: string;
  label: string;
  type: QuestionType;
  answered: number;
  skipped: number;
} & (ChoiceReport | RatingReport | NumberReport | TextReport | GridReport);

function isAnswered(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value) && value.length === 0) return false;
  return true;
}

// ─── Pure report-aggregation helpers (unit-tested in form.service.test.ts) ────

/**
 * Inclusive date-range predicate. Returns true when `at` falls within
 * [from, to] (either bound optional). Shared by the in-memory response scoping
 * so the same semantics apply as the DB `where`.
 */
export function isWithinRange(
  at: Date,
  from?: Date,
  to?: Date,
): boolean {
  const t = at.getTime();
  if (from && t < from.getTime()) return false;
  if (to && t > to.getTime()) return false;
  return true;
}

export type FunnelMetrics = {
  views: number;
  starts: number;
  completions: number;
  viewToStart: number | null;
  startToCompletion: number | null;
  viewToCompletion: number | null;
  filterAffectsCompletionsOnly: boolean;
};

/**
 * Funnel math. When a cross-question filter is active we must NOT emit any
 * conversion percentage (they would divide a filtered completion numerator by
 * an unfiltered view/start denominator — mixed-population nonsense), so every
 * rate is null and `filterAffectsCompletionsOnly` is true. Percentages are
 * null whenever their denominator is 0. `starts > views` is possible (reloads);
 * we report the true counts and let the UI clamp the drawn width.
 */
export function computeFunnel(
  views: number,
  starts: number,
  completions: number,
  filterActive: boolean,
): FunnelMetrics {
  const pct = (num: number, den: number): number | null =>
    den > 0 ? Math.round((num / den) * 100) : null;
  return {
    views,
    starts,
    completions,
    viewToStart: filterActive ? null : pct(starts, views),
    startToCompletion: filterActive ? null : pct(completions, starts),
    viewToCompletion: filterActive ? null : pct(completions, views),
    filterAffectsCompletionsOnly: filterActive,
  };
}

/**
 * Funnel completions selector. With no active cross-question filter we report
 * the TRUE range-scoped FormResponse count (not the capped in-memory sample),
 * so completions aren't silently clamped at REPORT_SAMPLE_CAP on large forms.
 * When a filter IS active we keep the sampled count (the filter runs in memory
 * over the already-capped sample) — computeFunnel nulls the conversion %s then.
 */
export function selectCompletions(
  rangeScopedTotal: number,
  sampledResponses: number,
  filterActive: boolean,
): number {
  return filterActive ? sampledResponses : rangeScopedTotal;
}

/**
 * Whether the report's per-question aggregates were computed over a sample
 * rather than the full population. With no filter this is a straight compare of
 * the true range-scoped total against the cap; with a filter active the sample
 * ran over the already-capped in-memory rows, so we detect saturation by the
 * sampled length hitting the cap.
 */
export function deriveSampled(
  rangeScopedTotal: number,
  sampledLen: number,
  cap: number,
  filterActive: boolean,
): boolean {
  return filterActive ? sampledLen === cap : rangeScopedTotal > cap;
}

export type AvgTimeMetrics = {
  medianSeconds: number | null;
  meanSeconds: number | null;
  sampleSize: number;
};

/**
 * Average time-to-complete from client-measured `elapsedSeconds` values. Keeps
 * only finite, strictly positive, sane values (< 24h) to discard
 * tab-left-open outliers, then reports median (headline, robust) + mean +
 * sampleSize. Empty set → nulls with sampleSize 0.
 */
export function computeAvgTime(elapsedValues: unknown[]): AvgTimeMetrics {
  const usable = elapsedValues
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n > 0 && n < 86_400)
    .sort((a, b) => a - b);
  const sampleSize = usable.length;
  if (sampleSize === 0) {
    return { medianSeconds: null, meanSeconds: null, sampleSize: 0 };
  }
  const mid = Math.floor(sampleSize / 2);
  const median =
    sampleSize % 2 === 0
      ? ((usable[mid - 1] as number) + (usable[mid] as number)) / 2
      : (usable[mid] as number);
  const mean = usable.reduce((a, b) => a + b, 0) / sampleSize;
  return {
    medianSeconds: Math.round(median),
    meanSeconds: Math.round(mean),
    sampleSize,
  };
}

export type SectionCompleteness = {
  sectionId: string;
  title: string;
  percentage: number;
};

/**
 * Section-completeness proxy (multi-section forms only): for each section, the
 * share of in-scope submitted responses that answered at least one question in
 * that section. Not true drop-off (partials aren't stored) — labeled as such in
 * the UI. Single-section forms get null (the caller hides the card).
 */
export function computeSectionCompleteness(
  sections: Array<{
    id: string;
    title: string;
    questions: Array<{ id: string; type?: string }>;
  }>,
  answerRows: Array<Record<string, unknown>>,
): SectionCompleteness[] | null {
  if (sections.length <= 1) return null;
  const total = answerRows.length;
  return sections.map((section) => {
    const questionIds = section.questions
      .filter((q) => q.type === undefined || isAnswerableQuestion({ type: q.type }))
      .map((q) => q.id);
    const withAnswer = answerRows.filter((row) =>
      questionIds.some((qid) => isAnswered(row[qid])),
    ).length;
    return {
      sectionId: section.id,
      title: section.title,
      percentage: total > 0 ? Math.round((withAnswer / total) * 100) : 0,
    };
  });
}

/**
 * Peak submission day from a daily series: the single day with the most
 * submissions. Null when the series is empty or every day is 0.
 */
export function computePeakDay(
  series: Array<{ date: string; submissions: number }>,
): { date: string; count: number } | null {
  let best: { date: string; count: number } | null = null;
  for (const point of series) {
    if (point.submissions > 0 && (!best || point.submissions > best.count)) {
      best = { date: point.date, count: point.submissions };
    }
  }
  return best;
}

export type GetFormReportOptions = {
  from?: Date;
  to?: Date;
  filter?: { questionId: string; operator: AnswerFilterOperator; value?: string };
  /** Up to 5 rules combined with all (AND) or any (OR). Unknown question ids are a 400. */
  ruleFilter?: RuleFilter;
};

export async function getFormReport(
  formId: string,
  userId: string,
  options?: GetFormReportOptions,
) {
  const form = await getFormForResponseAccess(formId, userId);
  const schema = getFormSchema(form.schema);
  const questions = answerableQuestions(
    schema.sections.flatMap((s) => s.questions),
  );

  const from = options?.from;
  const to = options?.to;

  // Validate the cross-question filter against the real schema. An unknown
  // questionId (stale bookmarked URL after a question was deleted) is ignored
  // rather than throwing, surfaced via warnings so the UI can tell the user.
  const warnings: string[] = [];
  let filter = options?.filter;
  if (filter && !questions.some((q) => q.id === filter!.questionId)) {
    warnings.push("UNKNOWN_FILTER_QUESTION");
    filter = undefined;
  }
  const ruleFilter = options?.ruleFilter;
  if (ruleFilter) assertRulesMatchQuestions(ruleFilter, questions);
  const filterApplied = Boolean(filter) || Boolean(ruleFilter);

  // Date-range where fragments (index-backed). Spread conditionally so
  // exactOptionalPropertyTypes doesn't choke on undefined bounds.
  const rangeBounds = {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  };
  const hasRange = Boolean(from || to);
  const responseWhere = {
    formId: form.id,
    ...(hasRange ? { submittedAt: rangeBounds } : {}),
  };
  const analyticsWhere = (event: string) => ({
    formId: form.id,
    event,
    ...(hasRange ? { createdAt: rangeBounds } : {}),
  });

  // Single read of all responses for this form. Ordered newest-first so text
  // samples show recent answers.
  //
  // Cap how many rows we pull into memory: aggregating hundreds of thousands of
  // responses at once could OOM the process. We still report the true total via
  // a separate count; the per-question aggregates are computed over the most
  // recent REPORT_SAMPLE_CAP responses when a form exceeds that size.
  const REPORT_SAMPLE_CAP = 5000;
  const [responses, totalResponses, rangeScopedTotal, views, starts, submissions] =
    await Promise.all([
      prisma.formResponse.findMany({
        where: responseWhere,
        orderBy: { submittedAt: "desc" },
        select: { answers: true, submittedAt: true, metadata: true },
        take: REPORT_SAMPLE_CAP,
      }),
      prisma.formResponse.count({ where: { formId: form.id } }),
      // True range-scoped completions count: responseWhere already folds in the
      // submittedAt date range when hasRange, so this is range-correct and not
      // clamped by REPORT_SAMPLE_CAP.
      prisma.formResponse.count({ where: responseWhere }),
      prisma.formAnalytics.count({ where: analyticsWhere("view") }),
      prisma.formAnalytics.count({ where: analyticsWhere("start") }),
      prisma.formAnalytics.count({ where: analyticsWhere("submission") }),
    ]);

  // Apply the cross-question filter in memory BEFORE aggregation so
  // completions, per-question charts, completion rate, avg time, and section
  // completeness all reflect only matching responses. Views/starts stay
  // unfiltered (they have no answers to match).
  const scopedResponses =
    filter || ruleFilter
      ? responses.filter((r) => {
          const row = (r.answers ?? {}) as Record<string, unknown>;
          if (filter && !matchesAnswerFilter(row[filter.questionId], filter.operator, filter.value)) return false;
          return !ruleFilter || matchesRules(row, ruleFilter);
        })
      : responses;

  const sampledResponses = scopedResponses.length;

  const answerRows = scopedResponses.map(
    (r) => (r.answers ?? {}) as Record<string, unknown>,
  );

  const questionReports: QuestionReport[] = questions.map((question) => {
    const values = answerRows.map((row) => row[question.id]);
    const answers = values.filter(isAnswered);
    const answered = answers.length;
    // skipped is relative to the sampled rows the aggregates were computed over.
    const skipped = sampledResponses - answered;

    const base = {
      questionId: question.id,
      label: question.label,
      type: question.type,
      answered,
      skipped,
    };

    if (
      question.type === "SINGLE_CHOICE" ||
      question.type === "DROPDOWN" ||
      question.type === "MULTIPLE_CHOICE" ||
      question.type === "YES_NO"
    ) {
      const counts = new Map<string, number>();
      // "Other" answers are free text: count them in one bucket and keep the
      // typed text separately instead of making one bar per typed value.
      const otherTexts: string[] = [];
      const tally = (item: unknown) => {
        if (isOtherAnswer(item)) {
          const text = otherText(item);
          if (text !== "") otherTexts.push(text);
          return;
        }
        const key = String(item);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      };
      for (const answer of answers) {
        if (Array.isArray(answer)) {
          for (const item of answer) tally(item);
        } else {
          tally(answer);
        }
      }
      const pct = (count: number) =>
        answered > 0 ? Math.round((count / answered) * 100) : 0;
      const options: ChoiceReport["options"] = Array.from(counts.entries())
        .map(([name, count]) => ({ name, count, percentage: pct(count) }))
        .sort((a, b) => b.count - a.count);
      if (otherTexts.length > 0) {
        options.push({
          name: "Other",
          count: otherTexts.length,
          percentage: pct(otherTexts.length),
          isOther: true,
        });
        options.sort((a, b) => b.count - a.count);
        return {
          ...base,
          kind: "choice",
          options,
          otherAnswers: otherTexts.slice(0, 50),
        };
      }
      return { ...base, kind: "choice", options };
    }

    if (isGridType(question.type)) {
      const config = parseGridConfig(question.settings);
      const rows = (config?.rows ?? []).map((row) => ({
        row: row.label,
        cells: (config?.columns ?? []).map((col) => ({
          column: col.label,
          count: answers.filter((answer) => {
            const cell = (answer as Record<string, unknown> | null)?.[row.value];
            return Array.isArray(cell) ? cell.includes(col.value) : cell === col.value;
          }).length,
        })),
      }));
      return { ...base, kind: "grid", rows };
    }
    if (question.type === "RATING" || question.type === "LINEAR_SCALE") {
      const min = Number(question.settings?.["min"] ?? 1);
      const max = Number(question.settings?.["max"] ?? 5);
      const counts = new Map<number, number>();
      for (let i = min; i <= max; i++) counts.set(i, 0);
      let sum = 0;
      let n = 0;
      for (const answer of answers) {
        const num = Number(answer);
        if (!Number.isNaN(num)) {
          counts.set(num, (counts.get(num) ?? 0) + 1);
          sum += num;
          n += 1;
        }
      }
      const distribution = Array.from(counts.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([rating, count]) => ({ rating, count }));
      return {
        ...base,
        kind: "rating",
        min,
        max,
        average: n > 0 ? Math.round((sum / n) * 10) / 10 : null,
        distribution,
      };
    }

    if (question.type === "NUMBER") {
      const numbers = answers
        .map(Number)
        .filter((n) => !Number.isNaN(n));
      const sum = numbers.reduce((a, b) => a + b, 0);
      return {
        ...base,
        kind: "number",
        average: numbers.length > 0 ? Math.round((sum / numbers.length) * 10) / 10 : null,
        min: numbers.length > 0 ? Math.min(...numbers) : null,
        max: numbers.length > 0 ? Math.max(...numbers) : null,
        sum,
      };
    }

    // MULTI_ENTRY: each answer is a string[]; flatten to individual entries so
    // the report shows one entry per row rather than "Name1,Name2" as a single
    // concatenated string.
    if (question.type === "MULTI_ENTRY") {
      const entries: string[] = [];
      for (const answer of answers) {
        if (Array.isArray(answer)) {
          for (const entry of answer) {
            const s = String(entry).trim();
            if (s) entries.push(s);
          }
        } else {
          const s = String(answer).trim();
          if (s) entries.push(s);
        }
      }
      const sample = entries.slice(0, 20);
      return { ...base, kind: "text", sample };
    }

    // Text-based (SHORT_TEXT, LONG_TEXT, EMAIL, DATE, PHONE, URL, FILE_UPLOAD,
    // SIGNATURE). URL answers (FILE_UPLOAD / SIGNATURE) render as thumbnails
    // downstream via isImageUrl.
    const sample = answers.slice(0, 20).map((a) => String(a));
    return { ...base, kind: "text", sample };
  });

  const conversionRate = views > 0 ? Math.round((submissions / views) * 100) : 0;

  // Daily views/submissions. Range-aware: the active window when from/to are
  // set, else the last-30-days default (unchanged behavior).
  const { series: timeSeries, warnings: seriesWarnings } =
    await getFormDailyTimeSeries(
      form.id,
      hasRange ? { ...(from ? { from } : {}), ...(to ? { to } : {}) } : undefined,
    );
  for (const w of seriesWarnings) warnings.push(w);

  // Completions: with no filter use the TRUE range-scoped FormResponse count
  // (not clamped at REPORT_SAMPLE_CAP); with a filter active use the sampled
  // count (filter runs in memory over the capped sample). The funnel clamps
  // display and nulls conversion %s when a filter is active.
  const completions = selectCompletions(
    rangeScopedTotal,
    sampledResponses,
    filterApplied,
  );

  const sampled = deriveSampled(
    rangeScopedTotal,
    responses.length,
    REPORT_SAMPLE_CAP,
    filterApplied,
  );

  const funnel = computeFunnel(views, starts, completions, filterApplied);

  const avgTime = computeAvgTime(
    scopedResponses.map((r) => {
      const meta = (r.metadata ?? {}) as Record<string, unknown>;
      return meta["elapsedSeconds"];
    }),
  );

  const sectionCompleteness = computeSectionCompleteness(
    schema.sections,
    answerRows,
  );

  const peakDay = computePeakDay(timeSeries);

  return {
    totalResponses,
    sampled,
    sampleCap: REPORT_SAMPLE_CAP,
    sampledCount: sampledResponses,
    analytics: { views, submissions, conversionRate },
    signin: await getSigninFunnel({
      formId: form.id,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    }),
    funnel,
    metrics: {
      completionRateViews: funnel.viewToCompletion,
      completionRateStarts: funnel.startToCompletion,
      avgTime,
      peakDay,
      sectionCompleteness,
    },
    range: {
      from: from ? from.toISOString() : null,
      to: to ? to.toISOString() : null,
    },
    filterApplied,
    filter: filter
      ? {
          questionId: filter.questionId,
          operator: filter.operator,
          ...(filter.value !== undefined ? { value: filter.value } : {}),
        }
      : null,
    ruleFilter: ruleFilter ?? null,
    warnings,
    timeSeries,
    questions: questionReports,
  };
}

export type DailyTimeSeriesPoint = {
  date: string;
  views: number;
  submissions: number;
};

// Zero-filled span is capped so a hostile/huge custom range can't allocate an
// unbounded array; beyond this the range is clamped and a warning is returned.
const DAILY_SERIES_MAX_DAYS = 366;

/**
 * Views and submissions grouped by calendar day (server-side group-by-day).
 * Range-aware: with no opts it reproduces the last-30-days behavior; with
 * { from, to } it scopes the SQL to `createdAt BETWEEN` and zero-fills across
 * the requested window. Returns a contiguous (zero-filled) series so charts
 * don't have gaps, plus any warnings (e.g. RANGE_TRUNCATED_SERIES).
 */
export async function getFormDailyTimeSeries(
  formId: string,
  opts?: { from?: Date; to?: Date },
): Promise<{ series: DailyTimeSeriesPoint[]; warnings: string[] }> {
  const warnings: string[] = [];

  // Resolve the inclusive [startDay, endDay] window (both truncated to a UTC
  // calendar day) that the zero-fill walks over.
  const dayFloorUTC = (d: Date): Date => {
    const copy = new Date(d);
    copy.setUTCHours(0, 0, 0, 0);
    return copy;
  };

  let endDay: Date;
  let startDay: Date;
  if (opts?.from || opts?.to) {
    endDay = dayFloorUTC(opts.to ?? new Date());
    startDay = dayFloorUTC(
      opts.from ??
        new Date(endDay.getTime() - 29 * 24 * 60 * 60 * 1000),
    );
    // Clamp a window wider than the cap to the most recent DAILY_SERIES_MAX_DAYS.
    const maxSpanMs = (DAILY_SERIES_MAX_DAYS - 1) * 24 * 60 * 60 * 1000;
    if (endDay.getTime() - startDay.getTime() > maxSpanMs) {
      startDay = new Date(endDay.getTime() - maxSpanMs);
      warnings.push("RANGE_TRUNCATED_SERIES");
    }
  } else {
    endDay = dayFloorUTC(new Date());
    startDay = new Date(endDay.getTime() - 29 * 24 * 60 * 60 * 1000);
  }

  // Inclusive upper bound for the SQL scan (end of the end day).
  const endExclusive = new Date(endDay.getTime() + 24 * 60 * 60 * 1000);

  const rows = await prisma.$queryRaw<
    Array<{ day: Date; event: string; count: bigint }>
  >`
    SELECT date_trunc('day', "createdAt") AS day, "event", COUNT(*) AS count
    FROM "FormAnalytics"
    WHERE "formId" = ${formId}
      AND "createdAt" >= ${startDay}
      AND "createdAt" < ${endExclusive}
    GROUP BY 1, 2
    ORDER BY 1 ASC
  `;

  // Index counts by "YYYY-MM-DD" + event.
  const byKey = new Map<string, number>();
  for (const r of rows) {
    const key = `${new Date(r.day).toISOString().slice(0, 10)}:${r.event}`;
    byKey.set(key, Number(r.count));
  }

  // Zero-fill each day in the window.
  const series: DailyTimeSeriesPoint[] = [];
  for (
    let d = new Date(startDay);
    d.getTime() <= endDay.getTime();
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000)
  ) {
    const date = d.toISOString().slice(0, 10);
    series.push({
      date,
      views: byKey.get(`${date}:view`) ?? 0,
      submissions: byKey.get(`${date}:submission`) ?? 0,
    });
  }

  return { series, warnings };
}

/**
 * Record a respondent "start" event for a published form. Resolves the slug to
 * a PUBLISHED, not-deleted form (same gate as getPublicForm) and throws
 * PUBLIC_FORM_NOT_FOUND if absent, so we never write a start row for a formId
 * that does not exist. The analytics insert is fire-and-forget: a DB hiccup
 * must never surface to the respondent (the form still works).
 */
export async function recordFormStart(slug: string): Promise<void> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED", ...NOT_ORG_SUSPENDED },
    select: { id: true },
  });

  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }

  void prisma.formAnalytics
    .create({ data: { formId: form.id, event: "start" } })
    .catch((err) => console.error("formAnalytics start tracking failed:", err));
}

// ---------------------------------------------------------------------------
// Partial save / resume later — drafts
//
// A FormDraft is pre-submission scratch data: a snapshot of the respondent's
// in-progress answers (plus the entered email + the current section index),
// keyed by an unguessable random token. Drafts never create a payment, never
// participate in the duplicate-email guard, and are deliberately separate from
// FormResponse. They expire after 30 days and are swept by the scheduler.
// ---------------------------------------------------------------------------

const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const DRAFT_SEED_KEY = "__shuffleSeed";

// Resolve a slug to a PUBLISHED, non-deleted form that has allowPartialSave on.
// Collapses "no such form" and "feature off" into the same PUBLIC_FORM_NOT_FOUND
// / PARTIAL_SAVE_DISABLED pair — both map to a generic 404 so an anonymous
// caller can't probe which forms exist or which have the feature enabled.
async function getPartialSaveForm(slug: string): Promise<{ id: string }> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED", ...NOT_ORG_SUSPENDED },
    select: { id: true, schema: true },
  });

  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }

  const schema = getFormSchema(form.schema);
  if (!schema.settings.allowPartialSave) {
    const error = new Error("Partial save is not enabled for this form.");
    error.name = "PARTIAL_SAVE_DISABLED";
    throw error;
  }

  return { id: form.id };
}

/**
 * Create or update a draft. With no token (or a stale/foreign/expired token) a
 * fresh draft is created and a new token returned; with a valid token for this
 * form the existing row is updated (answers/email/currentSection overwritten,
 * expiresAt extended). Only on a PUBLISHED form with allowPartialSave on.
 */
export async function saveDraft(
  slug: string,
  input: SaveDraftInput,
  caller?: SubmitCaller,
): Promise<{ token: string; expiresAt: Date }> {
  const form = await getPartialSaveForm(slug);
  // Outsiders cannot use the draft storage of a restricted form. The access
  // values are checked here and never stored with the draft.
  const access = await getFormAccess(form.id);
  await assertAccessSatisfied(access, form.id, caller, input.access);

  // The shuffle seed rides inside the stored answers JSON under a reserved key
  // (no migration). loadDraft strips it; it is never a real answer.
  const cleanAnswers = JSON.parse(JSON.stringify(input.answers)) as Record<
    string,
    unknown
  >;
  delete cleanAnswers[DRAFT_SEED_KEY];
  if (input.shuffleSeed) cleanAnswers[DRAFT_SEED_KEY] = input.shuffleSeed;
  const answers = cleanAnswers as Prisma.InputJsonValue;
  const email = input.email ?? null;
  const currentSection = input.currentSection ?? null;
  const now = Date.now();
  const expiresAt = new Date(now + DRAFT_TTL_MS);

  if (input.token) {
    const existing = await prisma.formDraft.findUnique({
      where: { token: input.token },
    });
    if (
      existing &&
      existing.formId === form.id &&
      existing.expiresAt.getTime() > now
    ) {
      const updated = await prisma.formDraft.update({
        where: { token: input.token },
        data: { answers, email, currentSection, expiresAt },
      });
      return { token: updated.token, expiresAt: updated.expiresAt };
    }
    // found-but-expired → prune it; then fall through to create a fresh draft.
    if (existing && existing.formId === form.id) {
      await prisma.formDraft
        .deleteMany({ where: { token: input.token } })
        .catch(() => {});
    }
  }

  const token = randomBytes(32).toString("base64url");
  const created = await prisma.formDraft.create({
    data: {
      formId: form.id,
      token,
      answers,
      email,
      currentSection,
      expiresAt,
    },
  });
  return { token: created.token, expiresAt: created.expiresAt };
}

/**
 * Load a draft for a valid, unexpired token belonging to the given published
 * opted-in form. Unknown / wrong-form / expired tokens all throw DRAFT_NOT_FOUND
 * (→ 404); an expired row is deleted on read. Returns only the respondent-facing
 * snapshot.
 */
export async function loadDraft(
  slug: string,
  token: string,
): Promise<{
  answers: unknown;
  email: string | null;
  currentSection: number | null;
  shuffleSeed: string | null;
}> {
  const form = await getPartialSaveForm(slug);

  const draft = await prisma.formDraft.findUnique({ where: { token } });
  if (!draft || draft.formId !== form.id) {
    const error = new Error("Draft not found.");
    error.name = "DRAFT_NOT_FOUND";
    throw error;
  }
  if (draft.expiresAt.getTime() <= Date.now()) {
    await prisma.formDraft
      .deleteMany({ where: { token } })
      .catch(() => {});
    const error = new Error("Draft not found.");
    error.name = "DRAFT_NOT_FOUND";
    throw error;
  }

  const stored =
    draft.answers && typeof draft.answers === "object" && !Array.isArray(draft.answers)
      ? { ...(draft.answers as Record<string, unknown>) }
      : null;
  let shuffleSeed: string | null = null;
  if (stored) {
    const seed = stored[DRAFT_SEED_KEY];
    if (typeof seed === "string" && seed) shuffleSeed = seed;
    delete stored[DRAFT_SEED_KEY];
  }

  return {
    answers: stored ?? draft.answers,
    email: draft.email,
    currentSection: draft.currentSection,
    shuffleSeed,
  };
}

/**
 * Best-effort delete of a draft by token, scoped to the form. Uses deleteMany so
 * a missing row is a no-op (never a P2025 throw) — the delete-on-submit path is
 * idempotent. Throws PUBLIC_FORM_NOT_FOUND only when the form itself is gone.
 */
export async function deleteDraftByToken(
  slug: string,
  token: string,
): Promise<void> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED" },
    select: { id: true },
  });
  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  await prisma.formDraft.deleteMany({ where: { token, formId: form.id } });
}

/**
 * Delete every expired draft. Wired into the scheduler sweep in server.ts; its
 * failure there is logged and never fatal. Returns the number of rows removed.
 */
export async function deleteExpiredDrafts(): Promise<number> {
  const { count } = await prisma.formDraft.deleteMany({
    where: { expiresAt: { lte: new Date() } },
  });
  return count;
}

// ---------------------------------------------------------------------------
// Respondent sign-in: public state and "my response" lookups.
// ---------------------------------------------------------------------------

/**
 * Effective sign-in requirement for a published form, so an already-open page
 * can learn that a switch changed. Same 404 as the public payload.
 */
export async function getRespondentSigninState(slug: string): Promise<{ required: boolean }> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED", ...NOT_ORG_SUSPENDED },
    select: { id: true, schema: true },
  });
  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  const schema = getFormSchema(form.schema);
  const access = await getFormAccess(form.id);
  const resolved = resolveRespondentSignin(await getPlatformRespondentSignin(), schema.settings, access);
  return { required: resolved.required };
}

/**
 * Pre-check for the respondent page: runs the same sign-in and access gates as
 * submit (without creating anything) so the page can ask for the code or roll
 * number before the form is filled. Returns `{ ok: true }` or throws the same
 * 401/403/409 errors.
 */
export async function checkFormAccess(
  slug: string,
  supplied: AccessSupplied,
  caller?: SubmitCaller,
): Promise<{ ok: true }> {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: "PUBLISHED", ...NOT_ORG_SUSPENDED },
    select: { id: true, schema: true },
  });
  if (!form) {
    const error = new Error("Published form not found.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  const schema = getFormSchema(form.schema);
  const access = await getFormAccess(form.id);
  const resolved = resolveRespondentSignin(await getPlatformRespondentSignin(), schema.settings, access);
  assertSigninSatisfied(resolved, caller);
  await assertAccessSatisfied(access, form.id, caller, supplied);
  return { ok: true };
}

/**
 * The signed-in respondent's own response to a form. Without responseId it
 * returns the account's response only when one-per-account applies. With
 * responseId it returns that response only if the caller owns it (404 otherwise),
 * whatever the current switches say. An edit token is minted only while the
 * response is still editable.
 */
export async function getMyResponse(slug: string, userId: string, responseId?: string) {
  const form = await prisma.form.findFirst({
    where: { slug, deletedAt: null, status: { in: ["PUBLISHED", "CLOSED"] } },
  });
  if (!form) {
    const error = new Error("Form not available.");
    error.name = "PUBLIC_FORM_NOT_FOUND";
    throw error;
  }
  const schema = getFormSchema(form.schema);
  let response;
  if (responseId) {
    response = await prisma.formResponse.findFirst({
      where: { id: responseId, formId: form.id, respondentId: userId },
    });
    if (!response) {
      const error = new Error("Response not found.");
      error.name = "RESPONSE_NOT_FOUND";
      throw error;
    }
  } else {
    const access = await getFormAccess(form.id);
    const resolved = resolveRespondentSignin(await getPlatformRespondentSignin(), schema.settings, access);
    if (!guardsOneResponsePerAccount(resolved, schema.settings, access)) return { responded: false as const };
    response = await prisma.formResponse.findFirst({
      where: { formId: form.id, respondentId: userId },
      orderBy: { submittedAt: "desc" },
    });
    if (!response) return { responded: false as const };
  }
  const editable = isResponseEditable(schema, form.status, response.submittedAt);
  const mode = schema.settings.responseEditing ?? "disabled";
  let editWindowEndsAt: string | null = null;
  if (editable) {
    if (mode === "timed") {
      const minutes = schema.settings.responseEditMinutes ?? 15;
      editWindowEndsAt = new Date(response.submittedAt.getTime() + minutes * 60_000).toISOString();
    } else if (schema.settings.scheduledCloseAt) {
      editWindowEndsAt = schema.settings.scheduledCloseAt;
    }
  }
  const editToken = editable ? computeEditToken(schema, response.id) : null;
  return {
    responded: true as const,
    response: {
      id: response.id,
      submittedAt: response.submittedAt,
      answers: response.answers,
    },
    ...(editToken ? { editToken, editWindowEndsAt } : {}),
  };
}
