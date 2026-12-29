import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api, ApiRequestError } from "../lib/api";
import { EmptyState, ErrorState } from "../components/States";
import { formatRegistrationDate, paymentLabel } from "../lib/registrations";
import type { RegistrationSummary } from "../types";

type Page = { items: RegistrationSummary[]; nextCursor: string | null };

/**
 * "My registrations": every form the signed-in account responded to. The card
 * has an `actions` slot so a ticket (QR) button can be added later.
 */
export function RegistrationCard({ item, actions }: { item: RegistrationSummary; actions?: ReactNode }) {
  const payment = paymentLabel(item.payment);
  return (
    <li className="reg-card">
      <Link className="reg-card-main" to={`/me/registrations/${item.responseId}`}>
        <span className="reg-logo" aria-hidden="true">
          {item.form.logoUrl ? <img src={item.form.logoUrl} alt="" /> : item.form.workspaceName.charAt(0).toUpperCase()}
        </span>
        <span className="reg-text">
          <span className="reg-title">{item.form.title}</span>
          <span className="reg-meta">
            {item.form.workspaceName} · {formatRegistrationDate(item.submittedAt)}
          </span>
        </span>
        <span className="reg-chips">
          {payment ? <span className={`reg-chip is-${payment.tone}`}>{payment.text}</span> : null}
          {item.form.status === "closed" ? <span className="reg-chip">Closed</span> : null}
        </span>
      </Link>
      {actions ? <div className="reg-actions">{actions}</div> : null}
    </li>
  );
}

export default function MyRegistrationsPage() {
  const [items, setItems] = useState<RegistrationSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (after: string | null) => {
    const query = after ? `?cursor=${encodeURIComponent(after)}` : "";
    try {
      const page = await api.get<Page>(`/api/me/registrations${query}`);
      setItems((current) => (after ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setError("");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Could not load your registrations.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .get<Page>("/api/me/registrations")
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setCursor(page.nextCursor);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Could not load your registrations.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadMore() {
    setLoadingMore(true);
    await load(cursor);
    setLoadingMore(false);
  }

  return (
    <main className="page-shell reg-page">
      <header className="reg-header">
        <h1>My registrations</h1>
        <p>Forms you submitted while signed in.</p>
      </header>
      {loading ? (
        <div className="reg-skeleton" aria-busy="true" aria-label="Loading your registrations">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton-block" style={{ height: 72, marginBottom: 10 }} />
          ))}
        </div>
      ) : error && items.length === 0 ? (
        <ErrorState title="Could not load" message={error} onRetry={() => { setLoading(true); void load(null).finally(() => setLoading(false)); }} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No registrations yet"
          body="Forms you submit while signed in will show up here."
        />
      ) : (
        <>
          <ul className="reg-list">
            {items.map((item) => (
              <RegistrationCard key={item.responseId} item={item} />
            ))}
          </ul>
          {error ? (
            <p className="msg msg-error" role="alert">
              {error}
            </p>
          ) : null}
          {cursor ? (
            <button type="button" className="btn btn-secondary reg-more" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "Loading..." : "Load more"}
            </button>
          ) : null}
        </>
      )}
    </main>
  );
}
