import { safeNext } from "./safeNext";
/** Where a logged-in visitor of a guest-only page (landing, login, signup) should go. */
export function guestRedirectPath(hasToken: boolean, search: string): string | null {
  if (!hasToken) return null;
  const params = new URLSearchParams(search);
  const invite = params.get("invite");
  if (invite) return `/accept-invite?token=${encodeURIComponent(invite)}`;
  return safeNext(params.get("next")) ?? "/dashboard";
}