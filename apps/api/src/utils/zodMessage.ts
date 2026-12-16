import type { z } from "zod";

// Friendly names for fields whose Zod default message is unhelpful on its own.
const FRIENDLY_FIELD_NAMES: Record<string, string> = {
  email: "Email address",
  url: "URL",
  answers: "Answers",
  password: "Password",
  title: "Title",
};

// Zod's built-in messages ("Invalid email address", "Too small: ...",
// "Invalid input: ...") start with one of these. Anything else is a message a
// schema author wrote on purpose and is already user-facing.
function isDefaultZodMessage(message: string): boolean {
  return /^(Invalid |Too small|Too big)/.test(message);
}

function humanizeFieldName(path: ReadonlyArray<PropertyKey>): string {
  const last = [...path].reverse().find((segment) => typeof segment === "string");
  if (typeof last !== "string") return "";
  const known = FRIENDLY_FIELD_NAMES[last];
  if (known) return known;
  const spaced = last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Turn a ZodError into one human-readable sentence built from its FIRST issue.
 * Custom schema messages (e.g. "Webhook URL must use https.") pass through
 * unchanged; Zod's generic defaults get a friendly field name in front.
 */
export function zodErrorMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid request data.";

  const sized = describeSizeIssue(issue as unknown as AnyIssue);
  if (sized) return sized;

  const lastSegment = [...issue.path].reverse().find((s) => typeof s === "string");
  if (lastSegment === "email" && issue.code === "invalid_format") {
    return "Please enter a valid email address.";
  }

  if (!isDefaultZodMessage(issue.message)) return issue.message;

  const name = humanizeFieldName(issue.path);
  return name ? `${name}: ${issue.message}` : issue.message;
}

// Names for the fields whose length caps users actually hit in the form editor.
const SIZE_FIELD_NAMES: Record<string, string> = {
  label: "text",
  value: "text",
  description: "description",
  title: "title",
  caption: "caption",
  imageCaption: "caption",
  confirmationMessage: "confirmation message",
  name: "name",
  category: "category",
  questionIds: "question list",
  options: "option list",
  jumpRules: "skip-logic rule list",
  conditions: "condition list",
  conditionGroup: "condition",
};

export type ZodIssueDetail = {
  path: Array<string | number>;
  code: string;
  /** The limit that was violated (characters for strings, items for arrays). */
  limit?: number;
  kind?: "string" | "array" | "number";
  message: string;
};

type AnyIssue = {
  code: string;
  path: ReadonlyArray<PropertyKey>;
  message: string;
  maximum?: unknown;
  minimum?: unknown;
  origin?: unknown;
  params?: Record<string, unknown> | undefined;
};

function sizeKind(issue: AnyIssue): "string" | "array" | "number" | undefined {
  const origin = issue.origin ?? issue.params?.["origin"];
  if (origin === "string" || origin === "array" || origin === "number") return origin;
  return undefined;
}

/** "options.2.value" -> "Option 3 text"; "label" -> "Text"; "title" -> "Title". */
function sizeFieldPhrase(path: ReadonlyArray<PropertyKey>): string {
  const segs = path.map(String);
  const optIdx = segs.findIndex((s, i) => /^\d+$/.test(s) && i > 0);
  const last = segs[segs.length - 1] ?? "";
  if (optIdx > 0) {
    const noun = (segs[optIdx - 1] ?? "item").replace(/s$/, "");
    const base = noun.charAt(0).toUpperCase() + noun.slice(1);
    const field = /^\d+$/.test(last) ? "" : SIZE_FIELD_NAMES[last] ? ` ${SIZE_FIELD_NAMES[last]}` : "";
    return `${base} ${Number(segs[optIdx]) + 1}${field}`;
  }
  const field = SIZE_FIELD_NAMES[last];
  if (field) return field.charAt(0).toUpperCase() + field.slice(1);
  const name = humanizeFieldName(path);
  return name || "This field";
}

/** Friendly sentence for a too_big / too_small issue, or null for any other issue. */
function describeSizeIssue(issue: AnyIssue): string | null {
  const kind = sizeKind(issue);
  if (issue.code === "too_big" && typeof issue.maximum === "number") {
    const phrase = sizeFieldPhrase(issue.path);
    if (kind === "array") return `${phrase} has too many items (max ${issue.maximum}).`;
    return `${phrase} is too long (max ${issue.maximum} characters).`;
  }
  if (issue.code === "too_small" && typeof issue.minimum === "number" && kind === "string" && issue.minimum <= 1) {
    return `${sizeFieldPhrase(issue.path)} cannot be empty.`;
  }
  return null;
}

/**
 * Machine-readable issue list attached to 400 responses as `details.issues`,
 * so the client can name the exact field (and the limit) without parsing text.
 */
export function zodIssueDetails(error: z.ZodError): ZodIssueDetail[] {
  return error.issues.map((raw) => {
    const issue = raw as unknown as AnyIssue;
    const kind = sizeKind(issue);
    const limit =
      issue.code === "too_big" && typeof issue.maximum === "number"
        ? issue.maximum
        : issue.code === "too_small" && typeof issue.minimum === "number"
          ? issue.minimum
          : undefined;
    const detail: ZodIssueDetail = {
      path: issue.path.filter((s): s is string | number => typeof s !== "symbol"),
      code: issue.code,
      message: describeSizeIssue(issue) ?? issue.message,
    };
    if (limit !== undefined) detail.limit = limit;
    if (kind) detail.kind = kind;
    return detail;
  });
}
