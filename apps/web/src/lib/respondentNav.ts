/**
 * Respondent-only accounts: created from a public form (signupSource "form")
 * and not yet a member of any workspace. They get the respondent navigation
 * only, and opening an organiser page must never create a workspace for them.
 * Creating a first form is what creates the workspace (the upgrade path).
 */
export type IdentityFlags = { signupSource?: string | null; hasWorkspace?: boolean };

export function isRespondentOnly(user: IdentityFlags | null | undefined): boolean {
  return user?.signupSource === "form" && user.hasWorkspace === false;
}

/** Paths a respondent-only account may open. Everything else is organiser UI. */
export function respondentAllowedPath(pathname: string): boolean {
  return (
    pathname === "/me/registrations" ||
    pathname.startsWith("/me/registrations/") ||
    pathname === "/forms/new" ||
    pathname === "/settings" ||
    pathname === "/accept-invite"
  );
}
