import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiRequestError } from "../lib/api";
import { ErrorState } from "../components/States";
import { answerText, formatRegistrationDate, isHttpUrl, paymentLabel } from "../lib/registrations";
import type { RegistrationDetail } from "../types";

/** Read-only view of one of the signed-in account's responses. */
export default function MyRegistrationDetailPage() {
  const { responseId } = useParams<{ responseId: string }>();
  const [detail, setDetail] = useState<RegistrationDetail | null>(null);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!responseId) return;
    let cancelled = false;
    api
      .get<RegistrationDetail>(`/api/me/registrations/${encodeURIComponent(responseId)}`)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.code === "NOT_FOUND") setNotFound(true);
        else setError(err instanceof ApiRequestError ? err.message : "Could not load this registration.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [responseId]);

  if (loading) {
    return (
      <main className="page-shell reg-page">
        <div className="skeleton-block" style={{ height: 120 }} aria-busy="true" />
      </main>
    );
  }
  if (notFound || !detail) {
    return (
      <main className="page-shell reg-page">
        {error ? (
          <ErrorState title="Could not load" message={error} />
        ) : (
          <section className="empty-state" data-testid="registration-not-found">
            <h2>Registration not found</h2>
            <p>It may belong to a different account, or it was removed.</p>
          </section>
        )}
        <Link className="btn btn-secondary" to="/me/registrations">
          Back to My registrations
        </Link>
      </main>
    );
  }

  const payment = paymentLabel(detail.payment);
  return (
    <main className="page-shell reg-page">
      <p className="reg-back">
        <Link to="/me/registrations">&larr; My registrations</Link>
      </p>
      <header className="reg-header">
        <h1>{detail.form.title}</h1>
        <p>
          {detail.form.workspaceName} · Submitted {formatRegistrationDate(detail.submittedAt)}
        </p>
        <div className="reg-chips">
          {payment ? <span className={`reg-chip is-${payment.tone}`}>{payment.text}</span> : null}
          {detail.form.status === "closed" ? <span className="reg-chip">Closed</span> : null}
        </div>
      </header>

      {/* Reserved for the event ticket (QR) so it can be added without a redesign. */}
      <section className="reg-tickets" aria-label="Tickets" data-slot="tickets" />

      <dl className="reg-answers">
        {detail.questions.map((q) => {
          const value = detail.answers[q.id];
          return (
            <div key={q.id} className="reg-answer">
              <dt>{q.label}</dt>
              <dd>
                {isHttpUrl(value) ? (
                  <a href={value} target="_blank" rel="noopener noreferrer">
                    Open file
                  </a>
                ) : (
                  answerText(value)
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <div className="reg-actions-row">
        {detail.canEdit ? (
          <Link className="btn btn-primary" to={`/f/${detail.form.slug}?edit=${encodeURIComponent(detail.responseId)}`}>
            Edit response
          </Link>
        ) : null}
        {detail.form.status === "open" ? (
          <Link className="btn btn-secondary" to={`/f/${detail.form.slug}`}>
            Open form
          </Link>
        ) : null}
      </div>
    </main>
  );
}
