// Helpers for the respondent TIME question. The stored value is always "HH:MM" (24 hour);
// the picker and the field show a 12 hour time such as "04:24 PM".
export type Period = "AM" | "PM";
export type TimeParts = { hour12: number; minute: number; period: Period };

const STORED = /^([01]\d|2[0-3]):([0-5]\d)$/;

const pad = (n: number) => String(n).padStart(2, "0");

/** "16:24" -> { hour12: 4, minute: 24, period: "PM" }. Null for anything that is not a stored time. */
export function parseStoredTime(value: unknown): TimeParts | null {
  if (typeof value !== "string") return null;
  const m = STORED.exec(value);
  if (!m) return null;
  const h24 = Number(m[1]);
  return { hour12: h24 % 12 || 12, minute: Number(m[2]), period: h24 >= 12 ? "PM" : "AM" };
}

/** { hour12: 4, minute: 24, period: "PM" } -> "16:24". */
export function toStoredTime(parts: TimeParts): string {
  const h24 = (parts.hour12 % 12) + (parts.period === "PM" ? 12 : 0);
  return `${pad(h24)}:${pad(parts.minute)}`;
}

/** "16:24" -> "04:24 PM". Empty string when the value is not a stored time. */
export function formatTimeDisplay(value: unknown): string {
  const p = parseStoredTime(value);
  return p ? `${pad(p.hour12)}:${pad(p.minute)} ${p.period}` : "";
}

/** The current local time as a stored "HH:MM" value. */
export function currentStoredTime(now: Date = new Date()): string {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}
