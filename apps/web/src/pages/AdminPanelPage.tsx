import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Select from "../components/Select";
import AdminReports from "../components/AdminReports";
import AdminBilling from "../components/AdminBilling";
import Modal from "../components/Modal";
import AdminRespondentSignin from "../components/AdminRespondentSignin";
import { api, ApiRequestError } from "../lib/api";
import { useEntitlements } from "../lib/entitlements";
import type { WorkspaceRecord } from "../types";
import "../styles/admin-orgs.css";
import { listWorkspaces } from "../lib/workspaces";

type StatsData = {
  totalForms: number;
  totalResponses: number;
  totalMembers: number;
  publishedForms: number;
  draftForms: number;
  recentForms: { id: string; title: string; status: string; createdAt: string }[];
};

type OverviewData = {
  usersTotal: number;
  individuals: number;
  orgMembers: number;
  passHolders: number;
  organisations: Record<string, number>;
  newUsers7d: number;
  newUsers30d: number;
  formsPublished: number;
  responses7d: number;
};

type AdminOrgRow = {
  id: string;
  name: string;
  type: string;
  status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
  verifiedBadge: boolean;
  officialEmail: string;
  website: string | null;
  city: string;
  state: string;
  contactPersonName: string;
  applicant: { id: string; name: string; email: string };
  workspace: { id: string; name: string } | null;
  billing: { state: string; paidUntil: string | null; graceEndsAt: string | null } | null;
  paidUntil: string | null;
  createdAt: string;
  approvedAt: string | null;
  rejectionReason: string | null;
  suspensionReason: string | null;
  formIdsToMoveCount: number;
  stats: {
    members: number;
    forms: { active: number; total: number };
    responses: { total: number; last30d: number };
    lastActivity: string | null;
  } | null;
};

type AdminOrgDetail = {
  organisation: AdminOrgRow & {
    adminNotes: string | null;
    description: string;
    designation: string | null;
    country: string;
    applicant: { id: string; name: string; email: string };
    workspace: { id: string; name: string; slug: string } | null;
  };
  domainMatch: boolean;
  billing: { state: string; paidUntil: string | null; graceEndsAt: string | null; daysUntilDue: number | null } | null;
  members: { id: string; role: string; joinedAt: string; user: { id: string; name: string; email: string } }[];
  forms: { id: string; title: string; status: string; updatedAt: string; responses: number }[];
  totalForms: number;
  audit: { id: string; action: string; createdAt: string; userName: string; workspaceId: string | null }[];
};

type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  plan: "FREE" | "PASS" | "ORG_MEMBER";
  passGrantedAt: string | null;
  tierNote: string | null;
  workspacesOwned: number;
  activeForms: number;
  responses: number;
  lastSession: string | null;
};

type AdminTab = "overview" | "organisations" | "users" | "billing" | "reports" | "workspace";

const ORG_TABS: { id: AdminOrgRow["status"]; label: string }[] = [
  { id: "PENDING", label: "Pending" },
  { id: "ACTIVE", label: "Active" },
  { id: "SUSPENDED", label: "Suspended" },
  { id: "REJECTED", label: "Rejected" },
];

const ORG_TYPE_LABELS: Record<string, string> = {
  COLLEGE: "College", SCHOOL: "School", UNIVERSITY: "University", COMPANY: "Company",
  CLUB: "Club", NGO: "NGO", GOVERNMENT: "Government", OTHER: "Other",
};

function statusBadgeClass(status: string): string {
  switch (status.toLowerCase()) {
    case "published":
      return "badge badge-status-published";
    case "pending_review":
      return "badge badge-status-pending";
    case "closed":
      return "badge badge-status-closed";
    case "archived":
      return "badge badge-status-archived";
    default:
      return "badge badge-status-draft";
  }
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function defaultPaidUntil(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export default function AdminPanelPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const entitlements = useEntitlements();
  const isAdmin = entitlements.data?.isPlatformAdmin === true;
  const resolvedAdmin = entitlements.data !== null;
  const tab = (searchParams.get("tab") ?? (isAdmin ? "overview" : "workspace")) as AdminTab;

  function setTab(next: AdminTab) {
    setSearchParams(next === "overview" ? {} : { tab: next }, { replace: true });
  }

  // Non-admins (and anyone while admin status is loading) see the workspace
  // dashboard; admins get the full panel with tabs.
  if (!resolvedAdmin || !isAdmin) {
    return (
      <main className="dashboard-shell">
        <WorkspaceDashboard />
      </main>
    );
  }

  return (
    <main className="dashboard-shell">
      <header className="dashboard-header">
        <div>
          <p className="dash-kicker">Admin</p>
          <h1>Platform admin</h1>
          <p className="page-sub">Overview, organisations, users and reports across Qivo.</p>
        </div>
      </header>

      <nav className="admin-tabs" aria-label="Admin sections">
        {(["overview", "organisations", "users", "billing", "reports", "workspace"] as AdminTab[]).map((id) => (
          <button
            key={id}
            type="button"
            className={`admin-tab${tab === id ? " admin-tab-active" : ""}`}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setTab(id)}
          >
            {id === "organisations" ? "Organisations" : id.charAt(0).toUpperCase() + id.slice(1)}
          </button>
        ))}
      </nav>

      {tab === "overview" ? <PlatformOverview /> : null}
      {tab === "organisations" ? <AdminOrganisations /> : null}
      {tab === "users" ? <AdminUsers /> : null}
      {tab === "billing" ? <AdminBilling /> : null}
      {tab === "reports" ? (
        <div className="page-col">
          <AdminReports />
        </div>
      ) : null}
      {tab === "workspace" ? <WorkspaceDashboard /> : null}
    </main>
  );
}

/* ── Platform overview ─────────────────────────────────────────────────── */

function PlatformOverview() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .get<OverviewData>("/api/admin/overview")
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Unable to load."); });
    return () => { cancelled = true; };
  }, []);

  if (error) return <p className="msg msg-error page-col" role="alert">{error}</p>;
  if (!data) return <div className="admin-overview-grid" aria-busy="true">{[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="admin-stat-tile skeleton-tile" />)}</div>;

  const tiles: { label: string; value: number }[] = [
    { label: "Individuals", value: data.individuals },
    { label: "Pass holders", value: data.passHolders },
    { label: "Org members", value: data.orgMembers },
    { label: "New users (7d)", value: data.newUsers7d },
    { label: "New users (30d)", value: data.newUsers30d },
    { label: "Forms published", value: data.formsPublished },
    { label: "Responses (7d)", value: data.responses7d },
    { label: "Total users", value: data.usersTotal },
  ];

  return (
    <div className="page-col">
      <section aria-label="Platform totals">
        <div className="admin-overview-grid">
          {tiles.map((t) => (
            <div key={t.label} className="admin-stat-tile">
              <span className="admin-stat-tile-label">{t.label}</span>
              <strong className="admin-stat-tile-value">{t.value}</strong>
            </div>
          ))}
        </div>
        <div className="admin-overview-grid">
          {ORG_TABS.map((t) => (
            <Link key={t.id} to="/admin?tab=organisations" className="admin-stat-tile" style={{ textDecoration: "none" }}>
              <span className="admin-stat-tile-label">Orgs {t.label.toLowerCase()}</span>
              <strong className="admin-stat-tile-value">{data.organisations[t.id] ?? 0}</strong>
            </Link>
          ))}
        </div>
      </section>
      <AdminRespondentSignin />
    </div>
  );
}

/* ── Organisations ──────────────────────────────────────────────────────── */

function AdminOrganisations() {
  const [status, setStatus] = useState<AdminOrgRow["status"]>("PENDING");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<AdminOrgRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Modal state: { kind, org }
  const [modal, setModal] = useState<{ kind: "approve" | "reject" | "suspend" | "extend" | "waive" | "notes"; org: AdminOrgRow } | null>(null);

  const load = useCallback(async (statusFilter: string, query: string, pageNo: number) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ status: statusFilter, page: String(pageNo), pageSize: "20" });
      if (query.trim()) params.set("q", query.trim());
      const data = await api.get<{ total: number; page: number; organisations: AdminOrgRow[] }>(
        `/api/admin/organisations?${params.toString()}`,
      );
      setRows(data.organisations);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to load organisations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Debounced reload: a short delay absorbs typing in the search box and
    // status/page changes; setState happens inside the timeout callback.
    const t = setTimeout(() => { void load(status, q, page); }, 250);
    return () => clearTimeout(t);
  }, [status, q, page, load]);

  const pages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="page-col">
      <div className="admin-tabs" aria-label="Organisation status">
        {ORG_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`admin-tab${status === t.id ? " admin-tab-active" : ""}`}
            aria-current={status === t.id ? "page" : undefined}
            onClick={() => { setStatus(t.id); setPage(1); }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="admin-search-bar">
        <input
          type="search"
          placeholder="Search by name, email or applicant…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
          aria-label="Search organisations"
        />
      </div>

      {error ? <p className="msg msg-error" role="alert">{error}</p> : null}

      {loading ? (
        <p className="text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-muted">No organisations in this tab.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Applicant</th>
                <th scope="col">Status</th>
                <th scope="col">Paid until</th>
                <th scope="col">Forms (active/total)</th>
                <th scope="col">Responses</th>
                <th scope="col">Applied</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((org) => (
                <tr key={org.id}>
                  <td>
                    <button type="button" className="link" onClick={() => setSelectedId(org.id)}>
                      {org.name}
                    </button>
                  </td>
                  <td>{ORG_TYPE_LABELS[org.type] ?? org.type}</td>
                  <td>{org.applicant.name}<br /><span className="text-subtle">{org.applicant.email}</span></td>
                  <td>
                    <span className={`admin-status-badge admin-badge-${org.status.toLowerCase()}`}>{org.status.toLowerCase()}</span>
                    {org.verifiedBadge ? <span className="verified-badge" title="Verified institution" aria-label="Verified institution">{"\u2713"}</span> : null}
                  </td>
                  <td>{fmtDate(org.paidUntil)}</td>
                  <td>{org.stats ? `${org.stats.forms.active}/${org.stats.forms.total}` : "—"}</td>
                  <td>{org.stats ? org.stats.responses.total : "—"}</td>
                  <td>{fmtDate(org.createdAt)}</td>
                  <td>
                    {org.status === "PENDING" ? (
                      <button type="button" className="btn btn-secondary btn-xs" onClick={() => setModal({ kind: "approve", org })}>Approve…</button>
                    ) : null}
                    {org.status === "PENDING" ? (
                      <button type="button" className="btn btn-danger btn-xs" onClick={() => setModal({ kind: "reject", org })}>Reject…</button>
                    ) : null}
                    {org.status === "ACTIVE" ? (
                      <button type="button" className="btn btn-secondary btn-xs" onClick={() => setModal({ kind: "suspend", org })}>Suspend…</button>
                    ) : null}
                    {org.status === "SUSPENDED" ? (
                      <button type="button" className="btn btn-secondary btn-xs" onClick={() => void act(org.id, "unsuspend")}>Unsuspend</button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="admin-pagination">
        <button type="button" className="btn btn-ghost btn-xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <span>Page {page} of {pages} · {total} total</span>
        <button type="button" className="btn btn-ghost btn-xs" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
      </div>

      {selectedId ? <OrgDetailDrawer id={selectedId} onClose={() => setSelectedId(null)} onAction={(kind, org) => setModal({ kind, org })} /> : null}
      {modal ? <OrgActionModal modal={modal} onClose={() => setModal(null)} onDone={() => void load(status, q, page)} /> : null}
    </div>
  );

  async function act(orgId: string, action: "unsuspend") {
    try {
      await api.post(`/api/admin/organisations/${orgId}/${action}`);
      await load(status, q, page);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Action failed.");
    }
  }
}

function OrgActionModal({
  modal,
  onClose,
  onDone,
}: {
  modal: { kind: "approve" | "reject" | "suspend" | "extend" | "waive" | "notes"; org: AdminOrgRow };
  onClose: () => void;
  onDone: () => void;
}) {
  const { kind, org } = modal;
  const [reason, setReason] = useState("");
  const [paidUntil, setPaidUntil] = useState(defaultPaidUntil(30));
  const [waive, setWaive] = useState(false);
  const [extendDays, setExtendDays] = useState<"30" | "365">("30");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const titles: Record<"approve" | "reject" | "suspend" | "extend" | "waive" | "notes", string> = {
    approve: "Approve organisation",
    reject: "Reject application",
    suspend: "Suspend organisation",
    extend: "Extend paid-until",
    waive: "Set billing waived",
    notes: "Admin notes",
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (kind === "approve") {
        await api.post(`/api/admin/organisations/${org.id}/approve`,
          waive ? { waived: true } : { paidUntil: new Date(`${paidUntil}T12:00:00Z`).toISOString() });
      } else if (kind === "reject" || kind === "suspend") {
        await api.post(`/api/admin/organisations/${org.id}/${kind}`, { reason: reason.trim() });
      } else if (kind === "extend") {
        await api.patch(`/api/admin/organisations/${org.id}/billing`, { extendDays: Number(extendDays) });
      } else if (kind === "waive") {
        await api.patch(`/api/admin/organisations/${org.id}/billing`, { waived: true });
      } else if (kind === "notes") {
        await api.patch(`/api/admin/organisations/${org.id}/notes`, { adminNotes: notes.trim() });
      }
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={titles[kind]} onClose={onClose}>
      <form onSubmit={submit} style={{ display: "grid", gap: 14, padding: 0 }}>
        <p className="muted" style={{ margin: 0 }}>
          {org.name} · {org.applicant.email}
          {kind === "approve" ? ` · ${org.formIdsToMoveCount} form(s) will move to the new workspace` : ""}
        </p>
        {error ? <p className="submit-error" role="alert">{error}</p> : null}

        {kind === "approve" ? (
          <>
            <div className="admin-modal-field">
              <label htmlFor="org-paid-until">Paid until (default +30 days)</label>
              <input
                id="org-paid-until"
                type="date"
                value={paidUntil}
                disabled={waive}
                onChange={(e) => setPaidUntil(e.target.value)}
              />
            </div>
            <label className="settings-toggle">
              <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
              <span><strong>Waive billing</strong><small>Approved with no payment due.</small></span>
            </label>
          </>
        ) : null}

        {(kind === "reject" || kind === "suspend") ? (
          <div className="admin-modal-field">
            <label htmlFor="org-reason">Reason (required, shown to the applicant)</label>
            <textarea
              id="org-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={kind === "reject" ? "Why the application is declined…" : "Why the organisation is suspended…"}
              required
              data-autofocus
            />
          </div>
        ) : null}

        {kind === "extend" ? (
          <div className="admin-modal-field">
            <label htmlFor="org-extend">Extend by</label>
            <Select
              id="org-extend"
              value={extendDays}
              onChange={(v) => setExtendDays(v as "30" | "365")}
              options={[{ value: "30", label: "30 days" }, { value: "365", label: "365 days" }]}
            />
          </div>
        ) : null}

        {kind === "waive" ? (
          <p className="muted" style={{ margin: 0 }}>Billing will be marked waived — no payment is due.</p>
        ) : null}

        {kind === "notes" ? (
          <div className="admin-modal-field">
            <label htmlFor="org-notes">Notes (only admins see these)</label>
            <textarea id="org-notes" rows={4} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} data-autofocus />
          </div>
        ) : null}

        <div className="admin-modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || ((kind === "reject" || kind === "suspend") && reason.trim().length < 3)}>
            {busy ? "Working…" : "Confirm"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function OrgDetailDrawer({
  id,
  onClose,
  onAction,
}: {
  id: string;
  onClose: () => void;
  onAction: (kind: "approve" | "reject" | "suspend" | "extend" | "waive" | "notes", org: AdminOrgRow) => void;
}) {
  const [detail, setDetail] = useState<AdminOrgDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .get<AdminOrgDetail>(`/api/admin/organisations/${id}`)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err) => { if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Unable to load."); });
    return () => { cancelled = true; };
  }, [id]);

  return (
    <div className="admin-org-drawer" role="dialog" aria-label="Organisation details">
      <div className="admin-org-drawer-header">
        <div>
          <h2 className="admin-org-drawer-name">{detail?.organisation.name ?? "Loading…"}</h2>
          <p className="text-subtle" style={{ margin: 0 }}>
            {detail ? `${ORG_TYPE_LABELS[detail.organisation.type] ?? detail.organisation.type} · ${detail.organisation.city}, ${detail.organisation.state}` : ""}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-xs" onClick={onClose} aria-label="Close details">{"\u2715"}</button>
      </div>

      {error ? <p className="msg msg-error" role="alert">{error}</p> : null}

      {detail ? (
        <>
          <dl style={{ display: "grid", gap: 8, fontSize: "0.9rem", margin: 0 }}>
            <div><dt style={{ fontWeight: 600 }}>Status</dt><dd style={{ margin: 0 }}>{detail.organisation.status}{detail.domainMatch ? " · domain matches website" : " · domain does NOT match website"}</dd></div>
            <div><dt style={{ fontWeight: 600 }}>Applicant</dt><dd style={{ margin: 0 }}>{detail.organisation.applicant.name} ({detail.organisation.applicant.email})</dd></div>
            <div><dt style={{ fontWeight: 600 }}>Official email</dt><dd style={{ margin: 0 }}>{detail.organisation.officialEmail}</dd></div>
            {detail.organisation.website ? <div><dt style={{ fontWeight: 600 }}>Website</dt><dd style={{ margin: 0 }}>{detail.organisation.website}</dd></div> : null}
            <div><dt style={{ fontWeight: 600 }}>Contact</dt><dd style={{ margin: 0 }}>{detail.organisation.contactPersonName}</dd></div>
            <div><dt style={{ fontWeight: 600 }}>Billing</dt><dd style={{ margin: 0 }}>{detail.billing ? `${detail.billing.state}${detail.billing.paidUntil ? ` · until ${fmtDate(detail.billing.paidUntil)}` : ""}` : "—"}</dd></div>
            <div><dt style={{ fontWeight: 600 }}>Workspace</dt><dd style={{ margin: 0 }}>{detail.organisation.workspace ? detail.organisation.workspace.name : "not created yet"}</dd></div>
            <div><dt style={{ fontWeight: 600 }}>Stats</dt><dd style={{ margin: 0 }}>{detail.totalForms} forms · {detail.members.length} members</dd></div>
          </dl>

          <p style={{ fontSize: "0.9rem", color: "var(--color-text-muted)" }}>{detail.organisation.description}</p>

          {detail.organisation.rejectionReason ? <p role="note" className="muted">Rejection reason: {detail.organisation.rejectionReason}</p> : null}
          {detail.organisation.suspensionReason ? <p role="note" className="muted">Suspension reason: {detail.organisation.suspensionReason}</p> : null}

          <h3 style={{ fontSize: "1rem" }}>Members</h3>
          {detail.members.length === 0 ? <p className="text-muted">No workspace yet.</p> : (
            <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.9rem" }}>
              {detail.members.map((m) => <li key={m.id}>{m.user.name} · {m.role}</li>)}
            </ul>
          )}

          <h3 style={{ fontSize: "1rem" }}>Forms ({detail.totalForms})</h3>
          {detail.forms.length === 0 ? <p className="text-muted">No forms.</p> : (
            <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.9rem" }}>
              {detail.forms.map((f) => <li key={f.id}>{f.title} · {f.status.toLowerCase()} · {f.responses} responses</li>)}
            </ul>
          )}

          <h3 style={{ fontSize: "1rem" }}>Recent activity</h3>
          {detail.audit.length === 0 ? <p className="text-muted">No activity yet.</p> : (
            <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.85rem", color: "var(--color-text-muted)" }}>
              {detail.audit.slice(0, 10).map((a) => <li key={a.id}>{fmtDate(a.createdAt)} · {a.action} · {a.userName}</li>)}
            </ul>
          )}

          {detail.organisation.adminNotes ? (
            <p role="note" className="muted" style={{ border: "1px dashed var(--color-border)", padding: "8px 10px", borderRadius: 8 }}>
              Notes: {detail.organisation.adminNotes}
            </p>
          ) : null}

          <div className="admin-actions-row">
            {detail.organisation.status === "PENDING" ? (
              <>
                <button type="button" className="btn btn-primary btn-xs" onClick={() => onAction("approve", detail.organisation)}>Approve…</button>
                <button type="button" className="btn btn-danger btn-xs" onClick={() => onAction("reject", detail.organisation)}>Reject…</button>
              </>
            ) : null}
            {detail.organisation.status === "ACTIVE" ? (
              <>
                <button type="button" className="btn btn-secondary btn-xs" onClick={() => onAction("extend", detail.organisation)}>Extend…</button>
                <button type="button" className="btn btn-secondary btn-xs" onClick={() => onAction("waive", detail.organisation)}>Set waived</button>
                <button type="button" className="btn btn-danger btn-xs" onClick={() => onAction("suspend", detail.organisation)}>Suspend…</button>
              </>
            ) : null}
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => onAction("notes", detail.organisation)}>Notes…</button>
          </div>
        </>
      ) : !error ? <p className="text-muted">Loading…</p> : null}
    </div>
  );
}

/* ── Users ──────────────────────────────────────────────────────────────── */

function AdminUsers() {
  const [q, setQ] = useState("");
  const [plan, setPlan] = useState("");
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [passModal, setPassModal] = useState<{ user: AdminUserRow; action: "grant" | "revoke" } | null>(null);

  const load = useCallback(async (query: string, planFilter: string, pageNo: number) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(pageNo), pageSize: "20" });
      if (query.trim()) params.set("q", query.trim());
      if (planFilter) params.set("plan", planFilter);
      const data = await api.get<{ total: number; users: AdminUserRow[] }>(`/api/admin/users?${params.toString()}`);
      setRows(data.users);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to load users.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => { setPage(1); void load(q, plan, 1); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, plan]);

  const pages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="page-col">
      <div className="admin-search-bar">
        <input type="search" placeholder="Search by name or email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
        <Select
          aria-label="Filter by plan"
          value={plan}
          onChange={(v) => { setPlan(v); setPage(1); }}
          options={[
            { value: "", label: "All plans" },
            { value: "FREE", label: "Free" },
            { value: "PASS", label: "Pass" },
            { value: "ORG_MEMBER", label: "Org member" },
          ]}
        />
      </div>

      {error ? <p className="msg msg-error" role="alert">{error}</p> : null}

      {loading ? <p className="text-muted">Loading…</p> : rows.length === 0 ? (
        <p className="text-muted">No users match.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Plan</th>
                <th scope="col">Workspaces</th>
                <th scope="col">Active forms</th>
                <th scope="col">Responses</th>
                <th scope="col">Last session</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}<br /><span className="text-subtle">{u.email}</span></td>
                  <td>
                    <span className={`admin-status-badge ${u.plan === "PASS" ? "admin-badge-active" : u.plan === "ORG_MEMBER" ? "admin-badge-pending" : "admin-badge-rejected"}`}>
                      {u.plan === "ORG_MEMBER" ? "Org member" : u.plan === "PASS" ? "Pass" : "Free"}
                    </span>
                  </td>
                  <td>{u.workspacesOwned}</td>
                  <td>{u.activeForms}</td>
                  <td>{u.responses}</td>
                  <td>{fmtDate(u.lastSession)}</td>
                  <td>
                    {u.plan !== "ORG_MEMBER" ? (
                      u.passGrantedAt ? (
                        <button type="button" className="btn btn-danger btn-xs" onClick={() => setPassModal({ user: u, action: "revoke" })}>Revoke Pass</button>
                      ) : (
                        <button type="button" className="btn btn-secondary btn-xs" onClick={() => setPassModal({ user: u, action: "grant" })}>Grant Pass</button>
                      )
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="admin-pagination">
        <button type="button" className="btn btn-ghost btn-xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <span>Page {page} of {pages} · {total} total</span>
        <button type="button" className="btn btn-ghost btn-xs" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
      </div>

      {passModal ? <PassModal modal={passModal} onClose={() => setPassModal(null)} onDone={() => void load(q, plan, page)} /> : null}
    </div>
  );
}

function PassModal({
  modal,
  onClose,
  onDone,
}: {
  modal: { user: AdminUserRow; action: "grant" | "revoke" };
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { user, action } = modal;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post(`/api/admin/users/${user.id}/${action === "grant" ? "grant-pass" : "revoke-pass"}`,
        note.trim() ? { note: note.trim() } : {});
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={action === "grant" ? "Grant Qivo Pass" : "Revoke Qivo Pass"} onClose={onClose}>
      <form onSubmit={submit} style={{ display: "grid", gap: 14, padding: 0 }}>
        <p className="muted" style={{ margin: 0 }}>{user.name} · {user.email}</p>
        {error ? <p className="submit-error" role="alert">{error}</p> : null}
        <div className="admin-modal-field">
          <label htmlFor="pass-note">Note (optional, recorded in the audit log)</label>
          <input id="pass-note" type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} data-autofocus />
        </div>
        <div className="admin-modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Working…" : action === "grant" ? "Grant Pass" : "Revoke Pass"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Workspace dashboard (existing admin page content) ──────────────────── */

function WorkspaceDashboard() {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [selectedWs, setSelectedWs] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- load is a hoisted function declaration, safe to call from the mount effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    try {
      const wsData = await listWorkspaces<WorkspaceRecord>();
      setWorkspaces(wsData.workspaces);
      const ws = wsData.workspaces.find((w) => w.type === "PERSONAL") ?? wsData.workspaces[0];
      if (ws) {
        setSelectedWs(ws.id);
        await loadStats(ws.id);
      }
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to load.");
    } finally {
      setLoading(false);
    }
  }

  async function loadStats(wsId: string) {
    try {
      // Single aggregate request: the server computes all counts (previously
      // this fired one /responses-count request per form).
      const data = await api.get<StatsData>(
        `/api/forms/workspace-stats?workspaceId=${encodeURIComponent(wsId)}`,
      );
      setStats(data);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to load stats.");
    }
  }

  async function switchWorkspace(wsId: string) {
    setSelectedWs(wsId);
    setStats(null);
    setLoading(true);
    await loadStats(wsId);
    setLoading(false);
  }

  if (loading) {
    return (
      <div className="page-col" aria-hidden="true">
        <div className="skeleton-line skeleton-line-lg" style={{ width: 280, height: 40, marginBottom: 32 }} />
        <div className="stat-grid">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton-tile">
              <div className="skeleton-line skeleton-line-lg" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <header className="dashboard-header">
        <div>
          <p className="dash-kicker">Workspace</p>
          <h1>Dashboard</h1>
          <p className="page-sub">Overview of your workspace activity and usage.</p>
        </div>
        {workspaces.length > 1 ? (
          <Select aria-label="Workspace" fullWidth={false} value={selectedWs} onChange={(v) => void switchWorkspace(v)} options={workspaces.map((ws) => ({ value: ws.id, label: ws.name }))} />
        ) : null}
      </header>

      {error ? <p className="msg msg-error page-col" role="alert">{error}</p> : null}

      {stats ? (
        <div className="page-col">
          {/* Stats grid */}
          <section className="stat-grid" aria-label="Workspace totals">
            <StatCard label="Total forms" value={stats.totalForms} />
            <StatCard label="Published" value={stats.publishedForms} />
            <StatCard label="Drafts" value={stats.draftForms} />
            <StatCard label="Responses" value={stats.totalResponses} />
            <StatCard label="Members" value={stats.totalMembers} />
          </section>

          {/* Recent forms */}
          <section className="panel">
            <div className="panel-head">
              <div><p className="dash-kicker">Recent</p><h2>Latest forms</h2></div>
            </div>
            {stats.recentForms.length === 0 ? (
              <p className="text-muted">No forms in this workspace.</p>
            ) : (
              <div className="row-list">
                {stats.recentForms.map((form) => (
                  <div key={form.id} className="row-item">
                    <div className="row-main">
                      <strong className="row-title">{form.title}</strong>
                      <span className={statusBadgeClass(form.status)}>{form.status.replace(/_/g, " ")}</span>
                    </div>
                    <span className="text-subtle">{new Date(form.createdAt).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat-card">
      <strong className="stat-value">{value}</strong>
      <span className="stat-label">{label}</span>
    </div>
  );
}
