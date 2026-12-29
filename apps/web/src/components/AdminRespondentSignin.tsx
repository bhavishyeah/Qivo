import { useEffect, useState } from "react";
import { api, ApiRequestError } from "../lib/api";
import Modal from "./Modal";

export type RespondentSigninAdmin = {
  enabled: boolean;
  requireVerifiedEmail: boolean;
  updatedAt: string | null;
  updatedBy: { email: string } | null;
  funnel30d: { prompted: number; dismissed: number; completed: number; abandoned: number; inProgress: number };
  respondentAccounts: number;
  respondentAccounts30d: number;
};

/**
 * Platform switch for "ask respondents to sign in before submitting" (default
 * on). Turning it off pauses the requirement for every form on Qivo; each
 * change is audit-logged on the server. requireVerifiedEmail has no UI yet.
 */
export default function AdminRespondentSignin() {
  const [data, setData] = useState<RespondentSigninAdmin | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get<RespondentSigninAdmin>("/api/admin/settings/respondent-signin")
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Unable to load this setting.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function setEnabled(enabled: boolean) {
    if (!data) return;
    const previous = data;
    setSaving(true);
    setError("");
    setData({ ...data, enabled }); // optimistic
    try {
      const next = await api.patch<RespondentSigninAdmin>("/api/admin/settings/respondent-signin", { enabled });
      setData(next);
    } catch (err) {
      setData(previous);
      setError(err instanceof ApiRequestError ? err.message : "Could not change this setting. It was not changed.");
    } finally {
      setSaving(false);
    }
  }

  function onToggle() {
    if (!data || saving) return;
    if (data.enabled) setConfirmOff(true);
    else void setEnabled(true);
  }

  if (!data) {
    return error ? (
      <p className="msg msg-error" role="alert">
        {error}
      </p>
    ) : (
      <div className="admin-stat-tile skeleton-tile" aria-busy="true" />
    );
  }

  const f = data.funnel30d;
  return (
    <section className="admin-signin-panel" aria-labelledby="admin-signin-title">
      <div className="admin-signin-head">
        <div>
          <h3 id="admin-signin-title">Respondent sign-in</h3>
          <p className="muted">
            Ask respondents to sign in before submitting. Forms can still turn it off for themselves.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={data.enabled}
          aria-label="Ask respondents to sign in before submitting"
          className={`admin-switch${data.enabled ? " is-on" : ""}`}
          onClick={onToggle}
          disabled={saving}
        >
          <span className="admin-switch-knob" aria-hidden="true" />
        </button>
      </div>
      <p className="admin-signin-status" role="status">
        {data.enabled ? "On: forms ask respondents to sign in." : "Off: no form asks respondents to sign in."}
        {data.updatedAt
          ? ` Last changed ${new Date(data.updatedAt).toLocaleString()}${data.updatedBy ? ` by ${data.updatedBy.email}` : ""}.`
          : ""}
      </p>
      {error ? (
        <p className="msg msg-error" role="alert">
          {error}
        </p>
      ) : null}
      <dl className="admin-signin-stats" aria-label="Sign-in funnel, last 30 days">
        <div>
          <dt>Prompt shown</dt>
          <dd>{f.prompted}</dd>
        </div>
        <div>
          <dt>Signed in</dt>
          <dd>{f.completed}</dd>
        </div>
        <div>
          <dt>Abandoned</dt>
          <dd>{f.abandoned}</dd>
        </div>
        <div>
          <dt>Respondent accounts</dt>
          <dd>
            {data.respondentAccounts} <small>({data.respondentAccounts30d} in 30d)</small>
          </dd>
        </div>
      </dl>
      {confirmOff ? (
        <Modal title="Turn off sign-in for every form on Qivo?" onClose={() => setConfirmOff(false)} role="alertdialog">
          <p>Respondents will be able to submit any form without signing in until you turn this back on.</p>
          <div className="admin-modal-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmOff(false)}>
              Keep it on
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setConfirmOff(false);
                void setEnabled(false);
              }}
            >
              Turn off
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
