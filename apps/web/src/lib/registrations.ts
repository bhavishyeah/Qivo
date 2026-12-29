import type { RegistrationPayment } from "../types";

/** Short label for the payment chip on a registration card. */
export function paymentLabel(payment: RegistrationPayment): { text: string; tone: "ok" | "wait" | "bad" } | null {
  if (!payment) return null;
  const amount =
    payment.amount !== null && payment.amount !== undefined
      ? new Intl.NumberFormat("en-IN", { style: "currency", currency: payment.currency || "INR", maximumFractionDigits: 2 }).format(
          payment.amount / 100,
        )
      : null;
  switch (payment.status) {
    case "paid":
    case "verified":
      return { text: amount ? `Paid ${amount}` : "Paid", tone: "ok" };
    case "failed":
    case "rejected":
      return { text: payment.status === "failed" ? "Payment failed" : "Payment rejected", tone: "bad" };
    default:
      return { text: payment.kind === "manual" ? "Payment under review" : "Payment pending", tone: "wait" };
  }
}

export function formatRegistrationDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Renders a stored answer as readable text (arrays joined, objects as JSON). */
export function answerText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "No answer";
  if (Array.isArray(value)) return value.map((v) => answerText(v)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function isHttpUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}
