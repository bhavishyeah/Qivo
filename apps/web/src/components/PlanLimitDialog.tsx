/**
 * Modal dialog shown when an API call returns a plan limit error.
 */
import { useState } from "react";
import Modal from "./Modal";
import type { PlanErrorInfo } from "../lib/planErrors";
import { planErrorFrom } from "../lib/planErrors";
import { ApiRequestError } from "../lib/api";

interface PlanLimitDialogProps {
  error: PlanErrorInfo | null;
  onClose: () => void;
}

export default function PlanLimitDialog({ error, onClose }: PlanLimitDialogProps) {
  if (!error) return null;
  return (
    <Modal title={error.title} onClose={onClose}>
      <div className="plan-limit-dialog">
        <h2 className="plan-limit-dialog-title">{error.title}</h2>
        <p className="plan-limit-dialog-message">{error.message}</p>
        <div className="plan-limit-dialog-actions">
          {error.showPlansLink && (
            <a href="/plans" className="btn btn-accent" onClick={onClose}>
              See plans
            </a>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Returns a handler and dialog element to use in any page. */
// eslint-disable-next-line react-refresh/only-export-components -- hook + component pair, Fast Refresh limitation accepted (same pattern as Toast.tsx)
export function usePlanErrorHandler() {
  const [planError, setPlanError] = useState<PlanErrorInfo | null>(null);

  function handlePlanError(err: unknown): boolean {
    if (err instanceof ApiRequestError) {
      const info = planErrorFrom(err);
      if (info) {
        setPlanError(info);
        return true;
      }
    }
    return false;
  }

  const dialog = (
    <PlanLimitDialog error={planError} onClose={() => setPlanError(null)} />
  );

  return { handlePlanError, planError, setPlanError, dialog };
}
