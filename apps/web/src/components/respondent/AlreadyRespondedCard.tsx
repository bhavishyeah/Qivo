import { Link } from "react-router-dom";

/**
 * Shown when the signed-in account already responded to a one-response form.
 * Links to the read-only response in My registrations and, when the form still
 * allows editing, offers to edit it.
 */
export default function AlreadyRespondedCard({
  title,
  submittedAt,
  responseId,
  canEdit,
  onEdit,
  busy = false,
}: {
  title?: string;
  submittedAt?: string | null;
  responseId: string | null;
  canEdit: boolean;
  onEdit?: () => void;
  busy?: boolean;
}) {
  const date = submittedAt ? new Date(submittedAt) : null;
  const dateLabel =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
      : null;
  return (
    <section className="rsp-already" role="status" aria-live="polite" data-testid="already-responded">
      <div className="rsp-already-icon" aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <h2 className="rsp-already-title">You already responded to this form</h2>
      {title ? <p className="rsp-already-form">{title}</p> : null}
      {dateLabel ? <p className="rsp-already-date">Submitted on {dateLabel}.</p> : null}
      <div className="rsp-already-actions">
        {responseId ? (
          <Link className="rsp-primary" to={`/me/registrations/${responseId}`}>
            View my response
          </Link>
        ) : (
          <Link className="rsp-primary" to="/me/registrations">
            View my registrations
          </Link>
        )}
        {canEdit && onEdit ? (
          <button type="button" className="rsp-secondary" onClick={onEdit} disabled={busy}>
            Edit my response
          </button>
        ) : null}
      </div>
    </section>
  );
}
