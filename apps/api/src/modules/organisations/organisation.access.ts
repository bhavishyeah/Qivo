/**
 * Pure helpers for reviewing organisation applications. Text only, a hint for
 * the admin; never a security decision.
 */

const FREE_MAIL = new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "proton.me",
  "icloud.com",
]);

function registrableTail(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  // Keep the last two labels (crude "registrable domain" for the common cases).
  return parts.slice(-2).join(".");
}

/**
 * Compares the officialEmail domain with the website host. Returns null when
 * no website is given, false for free-mail domains or a mismatch, true when the
 * domains match or one is a subdomain of the other.
 */
export function domainMatch(officialEmail: string, website: string | null | undefined): boolean | null {
  if (!website) return null;
  let host: string;
  try {
    host = new URL(website).hostname;
  } catch {
    return null;
  }
  const emailDomain = officialEmail.split("@")[1]?.toLowerCase();
  if (!emailDomain) return null;
  if (FREE_MAIL.has(emailDomain)) return false;
  const siteTail = registrableTail(host);
  const emailTail = registrableTail(emailDomain);
  if (!siteTail || !emailTail) return null;
  return siteTail === emailTail || emailDomain.endsWith(`.${siteTail}`) || host.endsWith(`.${emailTail}`);
}
