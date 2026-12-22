import { useCallback, useEffect, useState } from "react";
import { api, ApiRequestError } from "../lib/api";
import {
  BILLING_STATE_ORDER,
  billingCsv,
  billingStateLabel,
  type BillingOverview,
  type BillingRow,
} from "../lib/adminBilling";
import Modal from "./Modal";
import "../styles/admin-billing.css";

function fmtDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function download(name: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function stateClass(state: string): string {
  switch (state) {
    case "ACTIVE":
    case "WAIVED":
      return "admin-status-badge admin-badge-active";
    case "LAPSED":
      return "admin-status-badge admin-badge-rejected";
    default:
      return "admin-status-badge admin-badge-pending";
  }
}

function daysText(n: number): string {
  if (n === 0) return "Today";
  return `${n} ${n === 1 ? "day" : "days"}`;
}

function BillingTable({
  caption,
  rows,
  kind,
  busyId,
  onExtend,
  onWaive,
}: {
  caption: string;
  rows: BillingRow[];
  kind: "left" | "overdue";
  busyId: string | null;
  onExtend?: (row: BillingRow) => void;
  onWaive?: (row: BillingRow) => void;
}) {
  const actions = Boolean(onExtend && onWaive);
  return (
    <div className="admin-billing-scroll">
      <table className="admin-table admin-billing-table">
        <caption className="admin-billing-caption">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Organisation</th>
            <th scope="col">Owner email</th>
            <th scope="col">Paid until</th>
            <th scope="col">{kind === "left" ? "Days left" : "Days overdue"}</th>
            <th scope="col">Billing state</th>
            {actions ? <th scope="col">Actions</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.organisationId}>
              <td data-label="Organisation"><strong>{r.organisation}</strong></td>
              <td data-label="Owner email" className="admin-billing-email">{r.ownerEmail}</td>
              <td data-label="Paid until">{fmtDate(r.paidUntil)}</td>
              <td data-label={kind === "left" ? "Days left" : "Days overdue"}>{daysText(r.days)}</td>
              <td data-label="Billing state">
                <span className={stateClass(r.billingState)}>{billingStateLabel(r.billingState)}</span>
              </td>
              {actions ? (
                <td data-label="Actions">
                  <div className="admin-billing-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      disabled={busyId === r.organisationId}
                      onClick={() => onExtend?.(r)}
                      aria-label={`Extend 30 days for ${r.organisation}`}
                    >
                      Extend 30 days
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      disabled={busyId === r.organisationId}
                      onClick={() => onWaive?.(r)}
                      aria-label={`Waive billing for ${r.organisation}`}
                    >
                      Waive
                    </button>
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminBilling() {
  const [data, setData] = useState<BillingOverview | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmWaive, setConfirmWaive] = useState<BillingRow | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.get<BillingOverview>("/api/admin/billing"));
      setError("");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to load billing.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .get<BillingOverview>("/api/admin/billing")
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Unable to load billing."); });
    return () => { cancelled = true; };
  }, []);

  async function patch(row: BillingRow, body: { extendDays: number } | { waived: true }) {
    setActionError("");
    setBusyId(row.organisationId);
    try {
      await api.patch(`/api/admin/organisations/${row.organisationId}/billing`, body);
      await load();
    } catch (err) {
      setActionError(err instanceof ApiRequestError ? err.message : "Action failed.");
    } finally {
      setBusyId(null);
    }
  }

  if (error) return <p className="msg msg-error page-col" role="alert">{error}</p>;
  if (!data) {
    return (
      <div className="admin-overview-grid" aria-busy="true">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <div key={i} className="admin-stat-tile skeleton-tile" />)}
      </div>
    );
  }

  const { summary } = data;
  return (
    <div className="page-col admin-billing">
      <section aria-label="Billing summary">
        <div className="admin-overview-grid admin-billing-grid">
          {BILLING_STATE_ORDER.map((s) => (
            <div key={s} className="admin-stat-tile">
              <span className="admin-stat-tile-label">{billingStateLabel(s)} institutions</span>
              <strong className="admin-stat-tile-value">{summary.states[s]}</strong>
            </div>
          ))}
          <div className="admin-stat-tile">
            <span className="admin-stat-tile-label">Pass holders</span>
            <strong className="admin-stat-tile-value">{summary.passHolders}</strong>
          </div>
          <div className="admin-stat-tile">
            <span className="admin-stat-tile-label">New Pass purchases (30d)</span>
            <strong className="admin-stat-tile-value">{summary.newPassPurchases30d}</strong>
          </div>
          <div className="admin-stat-tile admin-billing-mrr">
            <span className="admin-stat-tile-label">Estimated MRR</span>
            <strong className="admin-stat-tile-value">{`\u20B9${summary.estimatedMrrInr.toLocaleString("en-IN")}`}</strong>
            <small className="admin-billing-note">
              Estimate: {summary.states.ACTIVE} active institutions x {"\u20B9"}99. Nothing is charged yet.
            </small>
          </div>
        </div>
      </section>

      <div className="admin-billing-toolbar">
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          onClick={() => download(`qivo-billing-${data.generatedAt.slice(0, 10)}.csv`, billingCsv(data))}
        >
          Export CSV
        </button>
      </div>
      {actionError ? <p className="msg msg-error" role="alert">{actionError}</p> : null}

      <section aria-labelledby="billing-renewals">
        <h2 id="billing-renewals" className="admin-billing-heading">Upcoming renewals</h2>
        <p className="text-muted admin-billing-sub">Paid until within the next 14 days, soonest first.</p>
        {data.renewals.length === 0 ? (
          <p className="text-muted">No renewals due in the next 14 days.</p>
        ) : (
          <BillingTable caption="Upcoming renewals" rows={data.renewals} kind="left" busyId={busyId} />
        )}
      </section>

      <section aria-labelledby="billing-lapsed">
        <h2 id="billing-lapsed" className="admin-billing-heading">Lapsed and in grace</h2>
        <p className="text-muted admin-billing-sub">Past the paid-until date. Actions are recorded in the audit log.</p>
        {data.lapsed.length === 0 ? (
          <p className="text-muted">No lapsed institutions.</p>
        ) : (
          <BillingTable
            caption="Lapsed and in grace"
            rows={data.lapsed}
            kind="overdue"
            busyId={busyId}
            onExtend={(r) => void patch(r, { extendDays: 30 })}
            onWaive={(r) => setConfirmWaive(r)}
          />
        )}
      </section>

      {confirmWaive ? (
        <Modal title="Waive billing" onClose={() => setConfirmWaive(null)} role="alertdialog">
          <div className="admin-billing-confirm">
            <p>
              Waive billing for <strong>{confirmWaive.organisation}</strong>? No payment will be due and the paid-until date is cleared.
            </p>
            <div className="admin-billing-confirm-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmWaive(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const row = confirmWaive;
                  setConfirmWaive(null);
                  void patch(row, { waived: true });
                }}
              >
                Waive billing
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
