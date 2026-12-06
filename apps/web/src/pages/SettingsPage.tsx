import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, ApiRequestError, setToken } from "../lib/api";
import Modal from "../components/Modal";
import VerifiedBadge from "../components/VerifiedBadge";
import { useEntitlements } from "../lib/entitlements";

type UserInfo = { id: string; name: string; email: string };

export default function SettingsPage({ user }: { user: UserInfo }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const { hash } = useLocation();
  const [hasPassword, setHasPassword] = useState(false);
  const entitlements = useEntitlements();
  const [showDelete, setShowDelete] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ user: { hasPassword?: boolean } }>("/api/auth/me")
      .then((data) => {
        if (!cancelled) setHasPassword(Boolean(data.user.hasPassword));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (hash === "#password") document.getElementById("password")?.scrollIntoView({ block: "start" });
  }, [hash]);

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");

    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setLoading(true);

    try {
      await api.post("/api/auth/change-password", {
        currentPassword,
        newPassword,
      });
      setMessage("Password changed successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(
        err instanceof ApiRequestError ? err.message : "Unable to change password.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDownload() {
    setDownloadError("");
    setDownloading(true);
    try {
      const data = await api.get<unknown>("/api/auth/me/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "qivo-my-data.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(
        err instanceof ApiRequestError ? err.message : "Unable to download your data.",
      );
    } finally {
      setDownloading(false);
    }
  }

  async function handleDeleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleteError("");
    setDeleting(true);
    try {
      await api.delete("/api/auth/me", {
        email: confirmEmail,
        ...(hasPassword ? { password: deletePassword } : {}),
      });
      setToken(null);
      window.location.assign("/");
    } catch (err) {
      setDeleteError(
        err instanceof ApiRequestError ? err.message : "Unable to delete your account.",
      );
      setDeleting(false);
    }
  }

  function closeDelete() {
    if (deleting) return;
    setShowDelete(false);
    setConfirmEmail("");
    setDeletePassword("");
    setDeleteError("");
  }

  const canDelete =
    confirmEmail.trim().toLowerCase() === user.email.toLowerCase() &&
    (!hasPassword || deletePassword.length > 0);

  return (
    <main className="dashboard-shell">
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">Account</p>
          <h1>Settings</h1>
          <p className="muted">Manage your account and preferences.</p>
        </div>
      </header>

      {/* Plan */}
      <section className="editor-card" style={{ maxWidth: 680, margin: "0 auto 20px" }}>
        <div className="editor-card-header">
          <div>
            <p className="eyebrow">Plan</p>
            <h2>
              Your plan
              {entitlements.data?.organisation?.verified ? <VerifiedBadge /> : null}
            </h2>
          </div>
          <Link to="/plans" className="btn btn-secondary">See plans</Link>
        </div>

        {entitlements.data ? (
          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <span className="summary-label">Current plan</span>
              <p style={{ margin: "4px 0 0", color: "var(--color-text)", fontWeight: 600 }}>
                {entitlements.data.planName}
                {entitlements.data.plan === "PASS" ? " (lifetime)" : ""}
                {entitlements.data.plan === "ORGANISATION" ? " (institution)" : ""}
              </p>
            </div>
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              <div>
                <span className="summary-label">Workspaces</span>
                <p style={{ margin: "4px 0 0" }}>
                  {entitlements.data.usage.ownedWorkspaces}
                  {entitlements.data.limits.ownedWorkspaces !== null
                    ? ` of ${entitlements.data.limits.ownedWorkspaces}`
                    : " (no limit)"}
                </p>
              </div>
              <div>
                <span className="summary-label">Active forms</span>
                <p style={{ margin: "4px 0 0" }}>
                  {entitlements.data.usage.activeForms}
                  {entitlements.data.limits.activeForms !== null
                    ? ` of ${entitlements.data.limits.activeForms}`
                    : " (no limit)"}
                </p>
              </div>
            </div>
            {entitlements.data.billing ? (
              <div>
                <span className="summary-label">Institution billing</span>
                <p style={{ margin: "4px 0 0" }}>
                  {entitlements.data.billing.state === "WAIVED" ? "Waived" : entitlements.data.billing.state}
                  {entitlements.data.billing.paidUntil
                    ? ` · paid until ${new Date(entitlements.data.billing.paidUntil).toLocaleDateString()}`
                    : ""}
                </p>
              </div>
            ) : null}
            {entitlements.data.accountPlan === "PASS" ? (
              <div>
                <span className="summary-label">Qivo Pass</span>
                <p style={{ margin: "4px 0 0" }}>Activated</p>
              </div>
            ) : null}
            <p className="muted" style={{ margin: 0, fontSize: "0.9em" }}>
              {entitlements.data.organisation
                ? "Your institution is registered. "
                : "Run a college, school or NGO? "}
              <Link to={entitlements.data.organisation ? "/organisations/mine" : "/organisations/register"}>
                {entitlements.data.organisation ? "View applications" : "Register as an institution"}
              </Link>
            </p>
          </div>
        ) : (
          <p className="muted">Loading plan details…</p>
        )}
      </section>

      {/* Profile info */}
      <section className="editor-card" style={{ maxWidth: 680, margin: "0 auto 20px" }}>
        <div className="editor-card-header">
          <div>
            <p className="eyebrow">Profile</p>
            <h2>Account information</h2>
          </div>
        </div>

        <div style={{ display: "grid", gap: 12 }}>
          <div>
            <span className="summary-label">Name</span>
            <p style={{ margin: "4px 0 0", color: "var(--color-text)", fontWeight: 600 }}>
              {user.name}
            </p>
          </div>
          <div>
            <span className="summary-label">Email</span>
            <p style={{ margin: "4px 0 0", color: "var(--color-text)", fontWeight: 600 }}>
              {user.email}
            </p>
          </div>
        </div>
      </section>

      {/* Change password */}
      <section id="password" className="editor-card" style={{ maxWidth: 680, margin: "0 auto", scrollMarginTop: 80 }}>
        <div className="editor-card-header">
          <div>
            <p className="eyebrow">Security</p>
            <h2>Change password</h2>
          </div>
        </div>

        {message ? (
          <p className="editor-message" role="status" style={{ marginBottom: 16 }}>
            {message}
          </p>
        ) : null}

        {error ? (
          <p className="submit-error" role="alert" style={{ marginBottom: 16 }}>
            {error}
          </p>
        ) : null}

        <form onSubmit={handleChangePassword} style={{ display: "grid", gap: 16, justifyItems: "start", padding: 0 }}>
          <div className="field" style={{ width: "100%" }}>
            <label className="field-label" htmlFor="current-password">Current password</label>
            <input
              className="input"
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </div>

          <div className="field" style={{ width: "100%" }}>
            <label className="field-label" htmlFor="new-password">New password</label>
            <input
              className="input"
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
            />
          </div>

          <div className="field" style={{ width: "100%" }}>
            <label className="field-label" htmlFor="confirm-new-password">Confirm new password</label>
            <input
              className="input"
              id="confirm-new-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
            />
          </div>

          <button
            className="secondary-button"
            type="submit"
            disabled={loading || !currentPassword || !newPassword}
          >
            {loading ? "Changing..." : "Change password"}
          </button>
        </form>
      </section>

      {/* Danger zone */}
      <section
        id="delete-account"
        className="editor-card"
        style={{ maxWidth: 680, margin: "20px auto 0", scrollMarginTop: 80 }}
      >
        <div className="editor-card-header">
          <div>
            <p className="eyebrow">Danger zone</p>
            <h2>Delete account</h2>
          </div>
        </div>
        <p className="muted" style={{ marginBottom: 16 }}>
          This permanently deletes your account, your sessions, and every workspace, form and
          response you solely own. It cannot be undone. See the{" "}
          <Link to="/privacy#respondent-requests">privacy policy</Link> for details.
        </p>
        {downloadError ? (
          <p className="submit-error" role="alert" style={{ marginBottom: 16 }}>
            {downloadError}
          </p>
        ) : null}
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button
            className="secondary-button"
            type="button"
            disabled={downloading}
            onClick={() => void handleDownload()}
          >
            {downloading ? "Preparing..." : "Download my data first"}
          </button>
          <button className="danger-button" type="button" onClick={() => setShowDelete(true)}>
            Delete my account
          </button>
        </div>
      </section>

      {showDelete ? (
        <Modal title="Delete your account?" role="alertdialog" onClose={closeDelete}>
          <form onSubmit={handleDeleteAccount} style={{ display: "grid", gap: 16, padding: 0 }}>
            <p className="muted">
              Type your email address <strong>{user.email}</strong> to confirm.
            </p>
            {deleteError ? (
              <p className="submit-error" role="alert">
                {deleteError}
              </p>
            ) : null}
            <div className="field">
              <label className="field-label" htmlFor="delete-confirm-email">Your email</label>
              <input
                className="input"
                id="delete-confirm-email"
                type="email"
                autoComplete="off"
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
                data-autofocus
              />
            </div>
            {hasPassword ? (
              <div className="field">
                <label className="field-label" htmlFor="delete-confirm-password">Password</label>
                <input
                  className="input"
                  id="delete-confirm-password"
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                />
              </div>
            ) : null}
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={closeDelete} disabled={deleting}>
                Cancel
              </button>
              <button type="submit" className="danger-button" disabled={!canDelete || deleting}>
                {deleting ? "Deleting..." : "Delete account"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </main>
  );
}
