/**
 * Dismissible banner shown when an org workspace is in GRACE or LAPSED state.
 * Dismissed per day per org+state via localStorage.
 * Only visible to workspace OWNERs and ADMINs.
 */
import { useState } from "react";
import { daysLeftLabel } from "../lib/entitlements";

interface PlanBannerProps {
  orgId: string;
  state: "GRACE" | "LAPSED";
  paidUntil?: string | null;
  graceEndsAt: string | null;
  role: string;
}

function dismissKey(orgId: string, state: string) {
  const today = new Date().toISOString().slice(0, 10);
  return `qivo_plan_banner:${orgId}:${state}:${today}`;
}

export default function PlanBanner({ orgId, state, graceEndsAt, role }: PlanBannerProps) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(dismissKey(orgId, state)) === "1";
    } catch {
      return false;
    }
  });

  if (!["OWNER", "ADMIN"].includes(role.toUpperCase())) return null;
  if (dismissed) return null;

  function dismiss() {
    try {
      localStorage.setItem(dismissKey(orgId, state), "1");
    } catch {
      // ignore
    }
    setDismissed(true);
  }

  const isGrace = state === "GRACE";
  const dateLabel = isGrace ? daysLeftLabel(graceEndsAt) : "";

  return (
    <div
      className={`plan-banner plan-banner-${state.toLowerCase()}`}
      role="status"
      aria-live="polite"
    >
      <span className="plan-banner-icon">{isGrace ? "⚠️" : "⛔"}</span>
      <span className="plan-banner-text">
        {isGrace ? (
          <>
            Your institution plan is past due.{" "}
            {dateLabel && <>Everything keeps working for {dateLabel}.</>}{" "}
            <a href="/plans" className="plan-banner-link">
              See plans
            </a>
          </>
        ) : (
          <>
            Your institution plan has lapsed. Creating new forms and enabling payments is paused.
            Your published forms are still live.{" "}
            <a href="/plans" className="plan-banner-link">
              See plans
            </a>
          </>
        )}
      </span>
      <button
        type="button"
        className="plan-banner-dismiss"
        aria-label="Dismiss banner"
        onClick={dismiss}
      >
        ×
      </button>
    </div>
  );
}
