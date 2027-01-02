import prisma from "../../db/prisma.js";

/**
 * Respondent sign-in gate. One module decides whether a form requires the
 * respondent to be signed in; the public payload, the order endpoint, the
 * submit endpoint and my-response all call it, and the web only reads the
 * result.
 *
 *   platform = PlatformSetting "respondentSignin" -> { enabled, requireVerifiedEmail }
 *              (missing row or malformed JSON -> enabled, verification not required)
 *   form     = schema.settings.requireRespondentSignin !== false   (missing = ON)
 *   required = platform.enabled && form
 */
export const RESPONDENT_SIGNIN_KEY = "respondentSignin";

export type PlatformRespondentSignin = {
  enabled: boolean;
  requireVerifiedEmail: boolean;
};

export type ResolvedRespondentSignin = {
  required: boolean;
  requireVerifiedEmail: boolean;
};

export const DEFAULT_PLATFORM_RESPONDENT_SIGNIN: PlatformRespondentSignin = {
  enabled: true,
  requireVerifiedEmail: false,
};

export function parsePlatformRespondentSignin(value: unknown): PlatformRespondentSignin {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_PLATFORM_RESPONDENT_SIGNIN };
  }
  const record = value as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : true,
    requireVerifiedEmail:
      typeof record.requireVerifiedEmail === "boolean" ? record.requireVerifiedEmail : false,
  };
}

/**
 * Reads the platform switch. NOT cached, so a change takes effect on the next
 * request. A database error propagates (fail closed, never anonymous).
 */
export async function getPlatformRespondentSignin(): Promise<PlatformRespondentSignin> {
  const row = await prisma.platformSetting.findUnique({
    where: { key: RESPONDENT_SIGNIN_KEY },
    select: { value: true },
  });
  if (!row) return { ...DEFAULT_PLATFORM_RESPONDENT_SIGNIN };
  const parsed = parsePlatformRespondentSignin(row.value);
  const value = row.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    console.warn("[respondentSignin] malformed platform setting, using defaults");
  }
  return parsed;
}

type SettingsLike = { requireRespondentSignin?: unknown; allowMultipleResponses?: unknown } | null | undefined;

export function formRequiresSignin(settings: SettingsLike): boolean {
  return settings?.requireRespondentSignin !== false;
}

type AccessLike = { mode: string } | null | undefined;
/** Domain and email-list forms identify people, so they are never anonymous. */
function accessForcesSignin(access: AccessLike): boolean {
  return access?.mode === "domain" || access?.mode === "email_list";
}
export function resolveRespondentSignin(
  platform: PlatformRespondentSignin,
  settings: SettingsLike,
  access?: AccessLike,
): ResolvedRespondentSignin {
  // Fail closed: an identity-restricted form requires sign-in even when the
  // per-form or the platform switch is off.
  const required = accessForcesSignin(access) || (platform.enabled && formRequiresSignin(settings));
  return { required, requireVerifiedEmail: required && platform.requireVerifiedEmail };
}

/**
 * One response per account applies when sign-in is required and the form does
 * not allow multiple responses (the existing `allowMultipleResponses` setting
 * is on by default; only an explicit `false` makes the form single-response).
 */
export function guardsOneResponsePerAccount(
  resolved: ResolvedRespondentSignin,
  settings: SettingsLike,
  access?: AccessLike,
): boolean {
  // An approved email list allows one response per account, whatever the setting.
  if (access?.mode === "email_list") return resolved.required;
  return resolved.required && settings?.allowMultipleResponses === false;
}
