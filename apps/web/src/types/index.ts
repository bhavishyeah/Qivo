import type { PosterSettings } from "../lib/poster/posterTypes";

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

export type ImageAlign = "LEFT" | "CENTER" | "RIGHT";

export type QuestionOption = {
  value: string;
  label: string;
};

export type QuestionSettings = {
  min?: number;
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  maxFileSizeMB?: number;
  allowedFileTypes?: string[];
  // Grid questions: rows and columns, optionally one response required per row.
  rows?: QuestionOption[];
  columns?: QuestionOption[];
  requireEachRow?: boolean;
  correctAnswer?: string;
  points?: number;
  // Choice questions: add a free-text "Other" choice (not for dropdowns).
  allowOther?: boolean;
  // Choice questions: show options in a random order per respondent.
  shuffleOptions?: boolean;
  // Title-and-description blocks: gallery shown under the text (up to 10).
  images?: Array<{ url: string; alt?: string; caption?: string }>;
};

export type ConditionRule = {
  questionId: string;
  operator: "equals" | "not_equals" | "contains" | "not_empty";
  value?: string;
};

/** A rule of a condition group. `in`/`not_in` carry an array of option values. */
export type ConditionGroupRule = {
  questionId: string;
  operator: ConditionRule["operator"] | "in" | "not_in";
  value?: string | string[];
};

export type ConditionMatch = "any" | "all";

/** Multi-rule visibility condition; the legacy `conditions` array is read as `match: "all"`. */
export type ConditionGroup = {
  match: ConditionMatch;
  rules: ConditionGroupRule[];
};

export type Question = {
  id: string;
  label: string;
  description?: string | null;
  type: QuestionType;
  required: boolean;
  options?: QuestionOption[];
  settings?: QuestionSettings;
  conditions?: ConditionRule[] | null;
  conditionGroup?: ConditionGroup | null;
  imageUrl?: string | null;
  imageAlign?: ImageAlign;
  /** Display width as a percent of the form width; absent = original size. */
  imageWidth?: number;
  imageCaption?: string | null;
  // Present when questions are loaded via the flattened list endpoint.
  sectionId?: string;
};

// Sentinel target meaning "end the form / go to submit". Distinguishable from
// any real section id because generated ids are always `section_<hex>`.
export const JUMP_TARGET_SUBMIT = "__submit__";

export type SectionJumpRule = {
  // The question WITHIN this section whose answer is tested.
  questionId: string;
  // Reuses the exact ConditionRule operator union.
  operator: ConditionRule["operator"];
  value?: string;
  // A later section's id, or the JUMP_TARGET_SUBMIT sentinel.
  target: string;
};

export type Section = {
  id: string;
  title: string;
  questions: Question[];
  jumpRules?: SectionJumpRule[]; // optional; absent/empty = linear fall-through
};

export type FormTheme = {
  coverImageUrl?: string;
  accentColor?: string;
  backgroundColor?: string;
  fontFamily?: string;
};

export type FormSchema = {
  version: number;
  sections: Section[];
  settings: {
    collectEmail: boolean;
    allowMultipleResponses: boolean;
    allowPartialSave?: boolean;
    // Ask respondents to sign in before submitting. Missing = on (editor only;
    // the public payload carries the effective value in `respondentSignin`).
    requireRespondentSignin?: boolean;
    // Show questions in a random order within each section (per respondent).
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
    // Response capacity ("seats left"). Off by default (absent = unlimited).
    capacity?: { enabled: boolean; limit: number };
    // Share-card poster details (tagline, date/time, venue, layout, size). Absent = defaults.
    poster?: PosterSettings | undefined;
    // Manual UPI payment (no gateway). Mutually exclusive with `payment`.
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

export type ManualPaymentStatus = "pending" | "verified" | "rejected";

export type ManualPaymentRecord = {
  utr: string;
  proofUrl?: string;
  amount?: number; // PAISE snapshot
  status: ManualPaymentStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
};

// Public-facing manual UPI block from getPublicForm (top-level, sibling of schema).
export type PublicManualUpi = {
  enabled: boolean;
  upiId?: string;
  payeeName?: string;
  amount?: number; // PAISE
  instructions?: string;
  requireScreenshot?: boolean;
};

export type FormRecord = {
  id: string;
  workspaceId: string;
  folderId?: string | null;
  eventId?: string | null;
  title: string;
  description?: string | null;
  slug: string;
  status: string;
  schema: FormSchema;
  createdAt: string;
  updatedAt: string;
  /** Only on GET /api/forms/:id. Whether Razorpay payments may be used here. */
  paymentsAllowed?: boolean;
};

export type PublicForm = {
  id: string;
  slug: string;
  title: string;
  description?: string | null;
  // True once enough respondents reported this form as a scam.
  flagged?: boolean;
  // Effective sign-in requirement (platform switch AND form switch), computed by
  // the server so the page and the submit endpoint agree.
  respondentSignin?: {
    required: boolean;
    requireVerifiedEmail: boolean;
    consentVersion: string;
  };
  // "Who can respond" block derived by the server (never carries a list or code).
  access?: {
    mode: "anyone" | "domain" | "email_list" | "roll_list" | "code";
    domains: string[];
    googleOnly: boolean;
    needsCode: boolean;
    needsRoll: boolean;
  };
  branding?: {
    workspaceName: string;
    logoUrl?: string | null;
    primaryColor?: string | null;
  };
  // Top-level derived payment block (sibling of schema), from getPublicForm.
  // `mode` is "fixed" (uses `amount`) or "respondent" (uses `minAmount`/
  // `maxAmount`, which the server always resolves to concrete bounds).
  payment?: {
    required: boolean;
    mode?: "fixed" | "respondent";
    amount?: number; // PAISE (fixed mode)
    minAmount?: number; // PAISE (respondent mode)
    maxAmount?: number; // PAISE (respondent mode)
    currency?: string;
    description?: string | null;
    keyId?: string | null;
    configured?: boolean;
  };
  // Top-level derived capacity block (sibling of schema), from getPublicForm.
  // Present always; `enabled: false` when the form has no capacity limit. When
  // enabled, `limit`/`submitted`/`seatsLeft` describe the live seat usage
  // (seatsLeft is server-clamped to >= 0).
  capacity?: {
    enabled: boolean;
    limit?: number;
    submitted?: number;
    seatsLeft?: number;
  };
  manualUpi?: PublicManualUpi;
  schema: FormSchema;
};

export type ResponseRecord = {
  id: string;
  formId: string;
  answers: Record<string, unknown>;
  metadata?: Record<string, unknown> | null;
  respondentId?: string | null;
  /** Account email of a signed-in respondent, when the API provides it. */
  respondentEmail?: string | null;
  respondentName?: string | null;
  /** The signed-in account behind the response (organiser views). Null when anonymous. */
  respondent?: { name: string; email: string; emailVerified: boolean } | null;
  /** Stable submission number (oldest = 1) from the list endpoint. */
  responseNumber?: number | null;
  submittedAt: string;
};

export type WorkspaceRecord = {
  id: string;
  name: string;
  slug: string;
  type: "PERSONAL" | "TEAM";
  kind?: "PERSONAL" | "ORGANISATION";
  role: string;
  createdAt: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  organisation?: {
    id: string;
    status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
    verified: boolean;
  } | null;
};

export type FormShareRole = "RESPONDER" | "EDITOR" | "VIEWER";
export type FormShareStatus = "PENDING" | "ACCEPTED";

export type FormShare = {
  id: string;
  formId: string;
  email: string;
  role: FormShareRole;
  status: FormShareStatus;
  createdAt: string;
  acceptedAt?: string | null;
  user?: { id: string; name: string; email: string; avatarUrl?: string | null } | null;
};

export type SharedWithMeItem = {
  shareId: string;
  role: FormShareRole;
  form: { id: string; title: string; slug: string; status: string };
};

export type InvitePreview = {
  formTitle: string;
  role: FormShareRole;
  inviterName: string;
  status: FormShareStatus;
};

/** Grid answer: row value to one column value (multiple choice) or several (checkbox). */
export type GridAnswer = Record<string, string | string[]>;
export type AnswerValue = string | number | string[] | boolean | GridAnswer | null;

export type UserInfo = {
  id: string;
  name: string;
  email: string;
};

export type Webhook = {
  id: string;
  formId: string;
  url: string;
  description: string | null;
  enabled: boolean;
  events: string[];
  secret: string;
  createdAt: string;
};

export type WebhookDeliveryStatus =
  | "pending"
  | "delivered"
  | "failed"
  | "exhausted";

export type WebhookDelivery = {
  id: string;
  event: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  lastResponseStatus: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
};

/** The signed-in account as the respondent flow sees it (GET /api/auth/me). */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  signupSource?: string | null;
  consentVersion?: string | null;
  hasWorkspace?: boolean;
  hasPassword?: boolean;
};

/** One row of "My registrations" (GET /api/me/registrations). */
export type RegistrationPayment = {
  kind: "razorpay" | "manual";
  status: "paid" | "pending" | "failed" | "verified" | "rejected";
  amount: number | null;
  currency: string;
} | null;

export type RegistrationSummary = {
  responseId: string;
  submittedAt: string;
  form: {
    slug: string;
    title: string;
    workspaceName: string;
    logoUrl: string | null;
    status: "open" | "closed";
  };
  payment: RegistrationPayment;
  canEdit: boolean;
};

export type RegistrationDetail = RegistrationSummary & {
  questions: Array<{ id: string; label: string; type: string }>;
  answers: Record<string, unknown>;
  editWindowEndsAt: string | null;
};
