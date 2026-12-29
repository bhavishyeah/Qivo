import { z } from "zod";
import { clientIdSchema, formSlugSchema } from "../forms/formSlug.js";
import { consentInputSchema } from "./consent.js";

/**
 * Optional fields shared by signup, login and Google sign-in. Without `source`
 * the endpoints behave exactly as before.
 *  - source "form": the account is used to answer a form (consent required).
 *  - formSlug + attemptId: only used to write the `signin_complete` event.
 */
const formAuthFields = {
  source: z.literal("form").optional(),
  consent: consentInputSchema.optional(),
  formSlug: formSlugSchema.optional(),
  attemptId: clientIdSchema.optional(),
};

export const signupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  turnstileToken: z.string().max(2048).optional(),
  ...formAuthFields,
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  ...formAuthFields,
});

export const googleSchema = z.object({
  idToken: z.string().min(1),
  nonce: z.string().min(16).max(128).optional(),
  flow: z.enum(["popup", "redirect"]).optional(),
  ...formAuthFields,
});

export const consentSchema = z.object({
  accepted: z.literal(true),
  version: z.string().min(1).max(64),
  formSlug: formSlugSchema.optional(),
  attemptId: clientIdSchema.optional(),
});
