import { z } from "zod";
import { ORG_FORMS_TO_MOVE_MAX, ADMIN_PAGE_SIZE_MAX, EXTEND_PRESET_DAYS } from "../entitlements/entitlements.constants.js";

/** Strip control characters from free-text fields so they never reach the DB. */
function cleanText(max: number) {
  return z
    .string()
    .transform((s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ""))
    .refine((s) => s.length > 0)
    .refine((s) => s.length <= max);
}

const ORG_TYPES = ["COLLEGE", "SCHOOL", "UNIVERSITY", "COMPANY", "CLUB", "NGO", "GOVERNMENT", "OTHER"] as const;

export const createOrganisationSchema = z
  .object({
    name: cleanText(120).refine((s) => s.trim().length >= 3, "Institution name must be at least 3 characters."),
    type: z.enum(ORG_TYPES),
    officialEmail: z.string().trim().toLowerCase().email().max(254),
    website: z
      .union([z.literal(""), z.string().trim().url().max(200)])
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine(
        (v) => v === undefined || (v.startsWith("https://") || v.startsWith("http://")) && new URL(v).hostname.includes("."),
        "Website must be a valid URL.",
      ),
    phone: z
      .string()
      .trim()
      .min(7)
      .max(20)
      .regex(/^[0-9+\-() ]+$/, "Phone may contain digits, spaces, +, - and parentheses only."),
    city: cleanText(80).refine((s) => s.trim().length >= 2, "City is required."),
    state: cleanText(80).refine((s) => s.trim().length >= 2, "State is required."),
    country: z.string().trim().length(2).optional().default("IN").transform((v) => v?.toUpperCase()),
    contactPersonName: cleanText(100).refine((s) => s.trim().length >= 2, "Contact person is required."),
    designation: cleanText(100).optional(),
    description: cleanText(500).refine((s) => s.trim().length >= 20, "Description must be at least 20 characters."),
    formIdsToMove: z.array(z.string().trim().min(1)).max(ORG_FORMS_TO_MOVE_MAX).nonempty().optional()
      .refine((ids) => ids === undefined || new Set(ids).size === ids.length, "Duplicate form ids are not allowed."),
    consent: z.literal(true, { message: "You must accept the terms to apply." }),
  })
  .strict();

export type CreateOrganisationInput = z.infer<typeof createOrganisationSchema>;

export const listOrganisationsQuerySchema = z
  .object({
    status: z.enum(["PENDING", "ACTIVE", "SUSPENDED", "REJECTED"]).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(["created_desc", "created_asc", "name_asc", "paidUntil_asc"]).default("created_desc"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(ADMIN_PAGE_SIZE_MAX).default(20),
  })
  .strict();

export const listUsersQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(100).optional(),
    plan: z.enum(["FREE", "PASS", "ORG_MEMBER"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(ADMIN_PAGE_SIZE_MAX).default(20),
  })
  .strict();

export const approveOrganisationSchema = z
  .object({
    paidUntil: z.string().datetime().optional(),
    waived: z.boolean().optional(),
  })
  .strict()
  .refine((v) => !(v.paidUntil && v.waived), "Provide either a trial date or waive, not both.");

export const reasonSchema = z.object({
  reason: cleanText(500).refine((s) => s.trim().length >= 3, "A reason of 3-500 characters is required."),
}).strict();

export const billingUpdateSchema = z
  .union([
    z.object({ extendDays: z.union([z.literal(30), z.literal(365)]) }).strict(),
    z.object({ paidUntil: z.string().datetime() }).strict(),
    z.object({ waived: z.boolean() }).strict(),
  ])
  .refine(
    (v) => !("paidUntil" in v) || v.paidUntil !== (null as unknown as string),
    "paidUntil cannot be null; waive instead.",
  );

export const notesUpdateSchema = z
  .object({ adminNotes: z.string().trim().max(2000) })
  .strict();

export const passNoteSchema = z
  .object({ note: z.string().trim().max(200).optional() })
  .strict();

export { EXTEND_PRESET_DAYS };
