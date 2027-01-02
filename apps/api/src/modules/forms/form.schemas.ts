import { z } from "zod";

import {
  isValidInstructions,
  isValidPayeeName,
  isValidUpiId,
  isValidUtr,
} from "./manualPayment.js";
import { SELF_HOSTED_FONT_FAMILIES } from "./formFonts.generated.js";
import {
  POSTER_DETAILS_FONTS,
  POSTER_LAYOUTS,
  POSTER_MARQUEE_MAX,
  POSTER_SEATS_LABELS,
  POSTER_SIZES,
  POSTER_SUBHEADING_FONTS,
  POSTER_SUBHEADING_MAX,
  POSTER_TAGLINE_FONTS,
  POSTER_TAGLINE_MAX,
  POSTER_TITLE_FONTS,
  POSTER_VENUE_MAX,
  hasUnsafeChar,
  isRealLocalDateTime,
} from "./poster.js";
import { validateQuestionImageUrl } from "./questionImage.js";
import { validateQuestionSettings } from "./questionTypes.js";
import {
  FORM_DESCRIPTION_MAX,
  FORM_TITLE_MAX,
  IMAGE_CAPTION_MAX,
  OPTIONS_PER_QUESTION_MAX,
  OPTION_LABEL_MAX,
  OPTION_VALUE_MAX,
  QUESTIONS_PER_FORM_MAX,
  SECTIONS_PER_FORM_MAX,
  QUESTION_DESCRIPTION_MAX,
  QUESTION_LABEL_MAX,
  SECTION_TITLE_MAX,
  TEXT_BLOCK_DESCRIPTION_MAX,
} from "./limits.js";

// Curated Google Fonts allow-list. This is the AUTHORITATIVE copy; it is
// enforced server-side via z.enum below (the only injection surface, since
// fontFamily flows into a stylesheet href). Mirror lives in
// apps/web/src/lib/theme.ts — keep in sync: the API enum is authoritative; a
// font present on the web but not here is rejected with a 400, a font here but
// not on the web is never selectable.
// Self-hosted families are appended from formFonts.generated.ts (pnpm fonts:scan).
export const GOOGLE_FONT_LIST = [
  "Inter",
  "Roboto",
  "Poppins",
  "Montserrat",
  "Open Sans",
  "Lora",
  "Playfair Display",
  "Source Sans 3",
] as const;

export const FONT_ALLOW_LIST = [...GOOGLE_FONT_LIST, ...SELF_HOSTED_FONT_FAMILIES] as const;

const HEX_COLOR = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "must be a hex color");

// Integer paise bounds: ₹1 .. ₹1,50,000. Mirrors razorpay.ts MIN_PAISE/MAX_PAISE
// — keep in sync (the service enforces the same global range as a second gate).
const PAISE = z.number().int().min(100).max(15_000_000);

// z.strictObject rejects unknown keys so a crafted PATCH can't smuggle extra
// JSON into stored settings.
const themeSchema = z
  .strictObject({
    coverImageUrl: z.string().trim().url().max(2000).optional(),
    accentColor: HEX_COLOR.optional(),
    backgroundColor: HEX_COLOR.optional(),
    fontFamily: z.enum(FONT_ALLOW_LIST).optional(),
  })
  .optional();

// Manual UPI settings. Keep in sync with manualPayment.ts and
// apps/web/src/lib/manualUpi.ts.
const manualUpiSchema = z
  .strictObject({
    enabled: z.boolean(),
    upiId: z
      .string()
      .trim()
      .max(100)
      .refine(isValidUpiId, "Enter a valid UPI ID like name@bank.")
      .optional(),
    payeeName: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine(isValidPayeeName, "Payee name cannot contain control characters.")
      .optional(),
    amount: PAISE.optional(),
    instructions: z
      .string()
      .trim()
      .max(300)
      .refine(
        isValidInstructions,
        "Instructions cannot contain control characters.",
      )
      .optional(),
    requireScreenshot: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (!v.enabled) return;
    if (!v.upiId) {
      ctx.addIssue({
        code: "custom",
        path: ["upiId"],
        message: "Enter the UPI ID to receive payments.",
      });
    }
    if (!v.payeeName) {
      ctx.addIssue({
        code: "custom",
        path: ["payeeName"],
        message: "Enter the payee name respondents will see.",
      });
    }
  });

export const manualPaymentInputSchema = z.strictObject({
  utr: z
    .string()
    .trim()
    .refine(
      isValidUtr,
      "Enter the UTR from your payment app (8-35 letters or digits).",
    ),
  proofUrl: z.string().trim().url().max(2000).optional(),
});

export const manualPaymentStatusSchema = z.strictObject({
  status: z.enum(["pending", "verified", "rejected"]),
});

export const updateFormSettingsSchema = z.object({
  collectEmail: z.boolean(),
  allowMultipleResponses: z.boolean(),
  // Ask respondents to sign in before submitting. Omitted = unchanged.
  requireRespondentSignin: z.boolean().optional(),
  confirmationMessage: z.string().trim().max(1000),
  // ISO 8601 datetime strings. Validated so a bad value can't silently disable
  // scheduled publish/close (an Invalid Date makes the comparisons no-op).
  scheduledPublishAt: z.string().datetime().nullable().optional(),
  scheduledCloseAt: z.string().datetime().nullable().optional(),
  quizMode: z.boolean().optional(),
  showScore: z.boolean().optional(),
  allowPartialSave: z.boolean().optional(),
  shuffleQuestions: z.boolean().optional(),
  responseNotification: z.enum(["off", "immediate", "daily"]).optional(),
  sendConfirmationEmail: z.boolean().optional(),
  theme: themeSchema,
  responseEditing: z.enum(["disabled", "timed", "until_close"]).optional(),
  responseEditMinutes: z.coerce.number().int().min(1).max(1440).optional(),
  // Payment config. Amounts are PAISE (the web client converts rupees→paise
  // before sending). Two modes, discriminated on `mode`:
  //  - "fixed": owner sets a required, bounded `amount`; respondent pays it.
  //  - "respondent": owner sets optional `minAmount`/`maxAmount` bounds; the
  //    respondent enters the amount at pay time (validated server-side).
  // Both arms are strictObject so a crafted PATCH can't smuggle extra keys or a
  // cross-mode field (e.g. `amount` on a respondent body). A `z.preprocess`
  // defaults a missing `mode` to "fixed" so legacy editor clients (which send
  // no `mode`) keep working; the fixed arm still requires `amount`. Keep PAISE
  // bounds in sync with razorpay.ts MIN_PAISE/MAX_PAISE. The enablement-dependent
  // "payment required on submit" rule can't be expressed here (Zod doesn't see
  // stored settings) and lives in the service as PAYMENT_REQUIRED.
  payment: z
    .preprocess(
      (v) =>
        v &&
        typeof v === "object" &&
        (v as { mode?: unknown }).mode === undefined
          ? { ...(v as object), mode: "fixed" }
          : v,
      z.discriminatedUnion("mode", [
        z.strictObject({
          enabled: z.boolean(),
          mode: z.literal("fixed"),
          amount: PAISE,
          description: z.string().trim().max(300).optional(),
        }),
        z
          .strictObject({
            enabled: z.boolean(),
            mode: z.literal("respondent"),
            minAmount: PAISE.optional(),
            maxAmount: PAISE.optional(),
            description: z.string().trim().max(300).optional(),
          })
          .refine(
            (p) =>
              p.minAmount == null ||
              p.maxAmount == null ||
              p.minAmount <= p.maxAmount,
            {
              message: "Minimum amount must not exceed the maximum.",
              path: ["minAmount"],
            },
          ),
      ]),
    )
    .optional(),
  // Response capacity ("seats left"). Off by default (absent = unlimited). When
  // enabled, the form stops accepting SUBMITTED responses once `limit` is
  // reached. `limit` is a plain integer count (not paise). strictObject rejects
  // unknown keys. The enforcement is atomic at submit (see form.service.ts);
  // this schema only validates the owner's setting on PATCH /:formId/settings.
  capacity: z
    .strictObject({
      enabled: z.boolean(),
      limit: z.number().int().min(1).max(1_000_000),
    })
    .optional(),
  manualUpi: manualUpiSchema.optional(),
});

export type UpdateFormSettingsInput = z.infer<
  typeof updateFormSettingsSchema
>;

// Poster ("share card") details. Replace semantics: the body is the whole poster
// object and `{}` clears it. strictObject so a crafted body can never store keys
// such as `hideBranding`: the "Made with Qivo" mark is not configurable.
const blankToUndef = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const posterLine = (max: number) =>
  z.preprocess(
    blankToUndef,
    z
      .string()
      .trim()
      .max(max)
      .refine((v) => !hasUnsafeChar(v), "Remove line breaks and control characters.")
      .optional(),
  );

export const updateFormPosterSchema = z.strictObject({
  tagline: posterLine(POSTER_TAGLINE_MAX),
  startsAt: z.preprocess(
    blankToUndef,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .refine(isRealLocalDateTime, "Enter a real date and time.")
      .optional(),
  ),
  venue: posterLine(POSTER_VENUE_MAX),
  layout: z.enum(POSTER_LAYOUTS).optional(),
  size: z.enum(POSTER_SIZES).optional(),
  subheading: posterLine(POSTER_SUBHEADING_MAX),
  // `true` is accepted and dropped by sanitizePoster: only the non-default is stored.
  showFree: z.boolean().optional(),
  seatsLabel: z.enum(POSTER_SEATS_LABELS).optional(),
  marqueeEnabled: z.boolean().optional(),
  marqueeText: posterLine(POSTER_MARQUEE_MAX),
  texture: z.boolean().optional(),
  // Each element has its own pool, so a wrong-category font (a script as title) is a 400.
  fonts: z
    .strictObject({
      tagline: z.enum(POSTER_TAGLINE_FONTS).optional(),
      title: z.enum(POSTER_TITLE_FONTS).optional(),
      subheading: z.enum(POSTER_SUBHEADING_FONTS).optional(),
      details: z.enum(POSTER_DETAILS_FONTS).optional(),
    })
    .optional(),
});

export type UpdateFormPosterInput = z.infer<typeof updateFormPosterSchema>;

export const createFormSchema = z.object({
  workspaceId: z.string().min(1),
  title: z.string().trim().min(2).max(FORM_TITLE_MAX),
  description: z.string().trim().max(FORM_DESCRIPTION_MAX).optional(),
});

export const updateFormSchema = z.object({
  title: z.string().trim().min(2).max(FORM_TITLE_MAX).optional(),
  description: z.string().trim().max(FORM_DESCRIPTION_MAX).nullable().optional(),
});

export const saveAsTemplateSchema = z.object({
  name: z.string().trim().min(2).max(FORM_TITLE_MAX),
  description: z.string().trim().max(FORM_DESCRIPTION_MAX).optional(),
  category: z.string().trim().max(100).optional(),
});

const questionTypeSchema = z.enum([
  "SHORT_TEXT",
  "LONG_TEXT",
  "EMAIL",
  "NUMBER",
  "DATE",
  "SINGLE_CHOICE",
  "MULTIPLE_CHOICE",
  "DROPDOWN",
  "RATING",
  "YES_NO",
  "PHONE",
  "URL",
  "FILE_UPLOAD",
  "SIGNATURE",
  "LINEAR_SCALE",
  "MULTI_ENTRY",
  "TIME",
  "MULTIPLE_CHOICE_GRID",
  "CHECKBOX_GRID",
  "TEXT_BLOCK",
  "IMAGE_BLOCK",
]);

const questionImageUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((url) => validateQuestionImageUrl(url) === null, {
    message: "must be an image uploaded through the form editor",
  });
const imageAlignSchema = z.enum(["LEFT", "CENTER", "RIGHT"]);
// Optional display width of a question image, as a percent of the form width.
const imageWidthSchema = z.number().int().min(10).max(100);

const questionOptionSchema = z.object({
  value: z.string().trim().min(1).max(OPTION_VALUE_MAX),
  label: z.string().trim().min(1).max(OPTION_LABEL_MAX),
});

// Scale/rating bounds and grid rows/columns are checked whenever a question that
// carries both a type and settings is written.
function refineQuestionSettings(
  q: { type?: string | undefined; description?: string | null | undefined; settings?: Record<string, unknown> | undefined },
  ctx: z.RefinementCtx,
) {
  // Text blocks may carry a long body; every other question keeps a shorter hint.
  if (q.type && q.type !== "TEXT_BLOCK" && typeof q.description === "string" && q.description.length > QUESTION_DESCRIPTION_MAX) {
    ctx.addIssue({
      code: "too_big",
      origin: "string",
      maximum: QUESTION_DESCRIPTION_MAX,
      inclusive: true,
      input: q.description,
      path: ["description"],
    });
  }
  if (!q.type || !q.settings) return;
  const problem = validateQuestionSettings(q.type, q.settings);
  if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["settings"] });
}

export const createQuestionSchema = z.object({
  // May be empty while drafting (the editor shows a ghost placeholder); publishing requires a title.
  label: z.string().trim().min(0).max(QUESTION_LABEL_MAX),
  description: z.string().trim().max(TEXT_BLOCK_DESCRIPTION_MAX).optional(),
  type: questionTypeSchema,
  required: z.boolean().default(false),
  options: z.array(questionOptionSchema).max(OPTIONS_PER_QUESTION_MAX).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  sectionId: z.string().min(1).optional(),
  imageUrl: questionImageUrlSchema.optional(),
  imageAlign: imageAlignSchema.optional(),
  imageWidth: imageWidthSchema.optional(),
  imageCaption: z.string().trim().max(IMAGE_CAPTION_MAX).optional(),
}).superRefine(refineQuestionSettings);

export const createSectionSchema = z.object({
  title: z.string().trim().min(1).max(SECTION_TITLE_MAX).optional(),
  afterQuestionId: z.string().min(1).optional(),
});

const jumpRuleSchema = z.object({
  questionId: z.string().min(1),
  operator: z.enum(["equals", "not_equals", "contains", "not_empty"]),
  value: z.string().max(10_000).optional(),
  // A section id or the submit sentinel. Forward-only is NOT enforced here
  // (Zod can't see sibling sections); the service's replay guard and the editor
  // enforce it. Length-bounded to reject blobs.
  target: z.string().min(1).max(200),
});

export const updateSectionSchema = z.object({
  title: z.string().trim().min(0).max(SECTION_TITLE_MAX),
  jumpRules: z.array(jumpRuleSchema).max(20).optional(),
});

const conditionRuleV2Schema = z
  .object({
    questionId: z.string().min(1),
    operator: z.enum(["equals", "not_equals", "contains", "not_empty", "in", "not_in"]),
    value: z.union([z.string().max(10_000), z.array(z.string().min(1).max(500)).max(50)]).optional(),
  })
  .superRefine((rule, ctx) => {
    const isSet = rule.operator === "in" || rule.operator === "not_in";
    if (isSet && rule.value !== undefined && !Array.isArray(rule.value)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Pick one or more options." });
    }
    if (!isSet && Array.isArray(rule.value)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "This condition takes a single value." });
    }
  });

const conditionGroupSchema = z.object({
  match: z.enum(["any", "all"]),
  rules: z.array(conditionRuleV2Schema).min(1).max(10),
});

export const updateQuestionSchema = z.object({
  label: z.string().trim().min(0).max(QUESTION_LABEL_MAX).optional(),
  description: z.string().trim().max(TEXT_BLOCK_DESCRIPTION_MAX).nullable().optional(),
  type: questionTypeSchema.optional(),
  required: z.boolean().optional(),
  options: z.array(questionOptionSchema).max(OPTIONS_PER_QUESTION_MAX).nullable().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  conditions: z.array(z.object({
    questionId: z.string().min(1),
    operator: z.enum(["equals", "not_equals", "contains", "not_empty"]),
    value: z.string().optional(),
  })).max(10).nullable().optional(),
  conditionGroup: conditionGroupSchema.nullable().optional(),
  imageUrl: questionImageUrlSchema.nullable().optional(),
  imageAlign: imageAlignSchema.optional(),
  imageWidth: imageWidthSchema.nullable().optional(),
  imageCaption: z.string().trim().max(IMAGE_CAPTION_MAX).nullable().optional(),
}).superRefine(refineQuestionSettings).superRefine((input, ctx) => {
  if (input.conditionGroup && input.conditions && input.conditions.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["conditionGroup"],
      message: "Send either conditionGroup or conditions, not both.",
    });
  }
});

export const reorderQuestionsSchema = z.object({
  questionIds: z.array(z.string().min(1)).min(1).max(QUESTIONS_PER_FORM_MAX),
});
export const reorderSectionsSchema = z.object({
  sectionIds: z.array(z.string().min(1)).min(1).max(SECTIONS_PER_FORM_MAX),
});
// Respondent-supplied "who can respond" values (code or roll number).
export const accessBodySchema = z
  .strictObject({
    code: z.string().max(40).optional(),
    rollNumber: z.string().max(100).optional(),
  })
  .optional();
export const submitResponseSchema = z.object({
  answers: z.record(z.string(), z.unknown()),
  email: z.email().optional(),
  metadata: z
    .record(z.string(), z.unknown())
    .optional(),
  // Present only when the form requires payment. All three ids/signature are
  // required when present; the service enforces presence (PAYMENT_REQUIRED)
  // when the form has payment enabled.
  payment: z
    .object({
      razorpayOrderId: z.string().min(1).max(200),
      razorpayPaymentId: z.string().min(1).max(200),
      razorpaySignature: z.string().min(1).max(500),
    })
    .optional(),
  // Manual UPI proof. No amount/status field: the server derives both.
  manualPayment: manualPaymentInputSchema.optional(),
  // Client-minted idempotency key. Honoured only when the response is stored
  // with an account (sign-in required); ignored otherwise.
  submissionKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
  // "Who can respond": access code or roll number. Checked by the server gate,
  // never stored with the response.
  access: accessBodySchema,
});

// Body for POST /public/:slug/payment/order. The respondent's answers + email
// are validated (without persisting) BEFORE an order is created, so a payer is
// never charged for a submission the server would reject.
export const paymentOrderSchema = z.object({
  answers: z.record(z.string(), z.unknown()),
  email: z.email().optional(),
  // Respondent-mode only: the amount the respondent proposes to pay, in integer
  // PAISE. Bounded to the global range here as a cheap first gate; the
  // authoritative per-form min/max check happens in the service (Zod can't see
  // stored settings). Ignored entirely in fixed mode.
  requestedAmount: PAISE.optional(),
  access: accessBodySchema,
});
// Body for POST /public/:slug/access-check.
export const accessCheckSchema = z.object({ access: accessBodySchema });

// Body for the pre-Checkout duplicate pre-check (POST /public/:slug/response-check).
// Boolean-only response; same email rule as submit.
export const responseCheckSchema = z.object({
  email: z.email(),
});

export type ResponseCheckInput = z.infer<typeof responseCheckSchema>;

export const editResponseSchema = submitResponseSchema
  .omit({ manualPayment: true, access: true })
  .extend({
  editToken: z.string().min(1).max(2000),
});

export const responseListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
  manualStatus: z.enum(["pending", "verified", "rejected"]).optional(),
  // Only responses that won a saved lucky draw.
  winnersOnly: z.enum(["1", "true"]).optional(),
  // Same multi-rule filter and date range the Reports page uses.
  rules: z.string().max(20_000).optional(),
  match: z.enum(["all", "any"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

// Public "track" endpoint (POST /public/:slug/track) accepts ONLY a start
// event. The handler hardcodes the written value after this literal passes, so
// a crafted body like { event: "submission" } is rejected with a 400 and the
// endpoint can never inject an arbitrary analytics event. See design §1.
export const trackEventSchema = z.object({
  event: z.enum(["start", "signin_prompt", "signin_dismiss"]),
  attemptId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
});

export type TrackEventInput = z.infer<typeof trackEventSchema>;

// Partial-save ("resume later") draft schemas. A draft is pre-submission
// scratch data; it is validated for shape and size only — the full submit
// validation (validateSubmission) is intentionally NOT run, because a draft is
// incomplete by definition. The global 1 MB JSON body cap is the hard ceiling;
// this is an explicit soft cap on the serialized answers so an abusive but
// under-1 MB payload is rejected cleanly as a 400 rather than silently stored.
// Named CHARS because it bounds String.length of the JSON, not bytes.
const MAX_DRAFT_ANSWERS_CHARS = 512_000;

export const saveDraftSchema = z
  .object({
    answers: z.record(z.string(), z.unknown()),
    email: z.email().optional(),
    currentSection: z.number().int().min(0).max(1000).optional(),
    token: z.string().min(1).max(200).optional(),
    // Per-respondent shuffle seed, so a resumed draft keeps the same order.
    shuffleSeed: z.string().min(1).max(100).optional(),
    // "Who can respond": checked by the gate, never stored with the draft.
    access: accessBodySchema,
  })
  .refine((b) => JSON.stringify(b.answers).length <= MAX_DRAFT_ANSWERS_CHARS, {
    message: "Draft is too large to save.",
    path: ["answers"],
  });

export type SaveDraftInput = z.infer<typeof saveDraftSchema>;

export const loadDraftQuerySchema = z.object({
  token: z.string().min(1).max(200),
});

export const deleteDraftBodySchema = z.object({
  token: z.string().min(1).max(200),
});

export const emailDraftSchema = z.object({
  token: z.string().min(1).max(200),
  email: z.email(),
});

// Query contract for GET /:formId/report. All params optional (bare endpoint ==
// today's behavior). `value` is bounded to match jumpRuleSchema's max(10_000).
// Two refinements (design §2): (a) from <= to when both present; (b) the
// cross-question filter is all-or-nothing on (questionId, operator), and value
// is required for every operator except not_empty.
export const reportQuerySchema = z
  .object({
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    filterQuestionId: z.string().min(1).optional(),
    filterOperator: z
      .enum(["equals", "not_equals", "contains", "not_empty"])
      .optional(),
    filterValue: z.string().max(10_000).optional(),
    // Multi-rule filter: `rules` is a JSON array (max 5), `match` is all (AND) or any (OR).
    rules: z.string().max(20_000).optional(),
    match: z.enum(["all", "any"]).optional(),
  })
  .refine(
    (q) => !(q.from && q.to) || new Date(q.from) <= new Date(q.to),
    { message: "`from` must be on or before `to`.", path: ["from"] },
  )
  .refine(
    (q) => {
      const hasFilter = Boolean(q.filterQuestionId || q.filterOperator);
      if (!hasFilter) return true;
      if (!q.filterQuestionId || !q.filterOperator) return false;
      if (q.filterOperator !== "not_empty" && (q.filterValue ?? "") === "")
        return false;
      return true;
    },
    {
      message:
        "A cross-question filter needs a question, an operator, and (except for not_empty) a value.",
      path: ["filterQuestionId"],
    },
  );

export type ReportQueryInput = z.infer<typeof reportQuerySchema>;

