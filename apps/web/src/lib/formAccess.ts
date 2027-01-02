import { api } from "./api";

/** "Who can respond" settings: types, strength lines, list parsing and API calls. */

export type AccessMode = "anyone" | "domain" | "email_list" | "roll_list" | "code";
export type EntryKind = "email" | "roll";

/** Body field sent with submit / payment order / draft / access-check. */
export type AccessSupplied = { code?: string; rollNumber?: string };

/** Organiser view (GET /api/forms/:id/access). Never carries the code or the list. */
export type AccessConfig = {
  mode: AccessMode;
  domains: string[];
  codeSet: boolean;
  entries: { email: number; roll: number };
  responded: { email: number; roll: number };
  limits: { entriesMax: number; domainsMax: number };
};

export type EntriesResult = {
  total: number;
  duplicates: number;
  invalidCount: number;
  invalid: string[];
};

export type Attendance = {
  total: number;
  responded: number;
  notResponded: Array<{ label: string }>;
};

/** Derived block on the public form payload. */
export type PublicAccess = {
  mode: AccessMode;
  domains: string[];
  googleOnly: boolean;
  needsCode: boolean;
  needsRoll: boolean;
};

export const ENTRIES_MAX = 5000;
export const DOMAINS_MAX = 20;
export const CODE_MIN = 4;
export const CODE_MAX = 40;

/** True when the mode needs the respondent's Google account (sign-in is forced on). */
export function isIdentityMode(mode: AccessMode | undefined | null): boolean {
  return mode === "domain" || mode === "email_list";
}

export const MODE_LABELS: Record<AccessMode, string> = {
  anyone: "Anyone with the link",
  domain: "Email domain",
  email_list: "Approved list",
  roll_list: "Approved list",
  code: "Access code",
};

/** One plain line per mode, shown as written. */
export const STRENGTH_LINES: Record<AccessMode, string> = {
  anyone: "Anyone with the link can respond.",
  domain:
    "Strong: only people signed in with Google on a listed domain can respond (password accounts are not accepted yet).",
  email_list: "Strong: only the listed people, signed in with Google, and one response each.",
  roll_list:
    "Medium: stops outsiders and repeat responses, but a determined student can still use someone else's number.",
  code: "Medium: stops outsiders and repeat responses, but a forwarded code works for anyone.",
};

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Lowercases and strips a leading "@". Returns null when it is not a domain. */
export function normalizeDomainInput(raw: string): string | null {
  const value = raw.trim().toLowerCase().replace(/^@+/, "");
  return DOMAIN_PATTERN.test(value) ? value : null;
}

/** Splits pasted text on new lines, commas, semicolons and tabs. */
export function parseEntriesText(text: string): string[] {
  return text
    .split(/[\r\n,;\t]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Minimal CSV reader: quoted cells, doubled quotes, CRLF or LF. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (src.charAt(i + 1) === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src.charAt(i + 1) === "\n") i += 1;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

const HEADER_PATTERN = /^(e-?mail(\s*(id|address))?|roll(\s*(no\.?|number|num))?|registration(\s*(no\.?|number|id))?|reg\.?\s*(no\.?|number)?)$/i;

/**
 * Entries from a CSV file: the column headed email / roll / registration, else
 * the first column. A header row is never returned as an entry.
 */
export function parseEntriesCsv(text: string): string[] {
  const rows = parseCsvRows(text);
  if (rows.length === 0) return [];
  const first = rows[0] ?? [];
  const headerIndex = first.findIndex((cell) => HEADER_PATTERN.test(cell.trim()));
  const column = headerIndex >= 0 ? headerIndex : 0;
  const body = headerIndex >= 0 ? rows.slice(1) : rows;
  return body.map((r) => (r[column] ?? "").trim()).filter((v) => v.length > 0);
}

/** A CSV cell that cannot be read as a spreadsheet formula. */
export function csvCell(value: string): string {
  const safe = /^[=+@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function attendanceCsv(rows: Array<{ label: string }>): string {
  return ["roll number", ...rows.map((r) => csvCell(r.label))].join("\r\n") + "\r\n";
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 8 random characters without look-alikes (0/O, 1/I). */
export function generateAccessCode(length = 8): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_ALPHABET.charAt(b % CODE_ALPHABET.length)).join("");
}

export type AccessUpdate =
  | { mode: "anyone" }
  | { mode: "domain"; domains: string[] }
  | { mode: "email_list" }
  | { mode: "roll_list" }
  | { mode: "code"; code?: string };

export function fetchAccess(formId: string): Promise<AccessConfig> {
  return api.get<AccessConfig>(`/api/forms/${formId}/access`);
}

export function saveAccess(formId: string, body: AccessUpdate): Promise<AccessConfig> {
  return api.put<AccessConfig>(`/api/forms/${formId}/access`, body);
}

export function saveAccessEntries(formId: string, kind: EntryKind, entries: string[]): Promise<EntriesResult> {
  return api.put<EntriesResult>(`/api/forms/${formId}/access/entries`, { kind, entries });
}

export function fetchAttendance(formId: string): Promise<Attendance> {
  return api.get<Attendance>(`/api/forms/${formId}/access/attendance`);
}
