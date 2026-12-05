/**
 * Shows the user's organisation applications at /organisations/mine.
 */
import { useEffect, useState } from "react";
import { api, ApiRequestError } from "../lib/api";
import OrganisationStatusCard from "../components/OrganisationStatusCard";
import "../styles/org-register.css";

interface OrgRow {
  id: string;
  name: string;
  status: "PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";
  verifiedBadge: boolean;
  workspaceId: string | null;
  rejectionReason: string | null;
  suspensionReason: string | null;
  createdAt: string;
}

export default function OrganisationsMinePage() {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const data = await api.get<{ organisations: OrgRow[] }>("/api/organisations/mine");
        setOrgs(data.organisations);
      } catch (err) {
        if (err instanceof ApiRequestError) setError(err.message);
        else setError("Could not load your applications.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  return (
    <main className="org-status-page">
      <h1 style={{ fontSize: "1.5rem", fontWeight: 700, marginBottom: "1.5rem", color: "var(--color-text)" }}>
        Institution applications
      </h1>
      {loading && <p style={{ color: "var(--color-text-muted)" }}>Loading…</p>}
      {error && <p style={{ color: "var(--color-danger-text)" }}>{error}</p>}
      {!loading && !error && orgs.length === 0 && (
        <div className="status-card">
          <p>You have no institution applications yet.</p>
          <a href="/organisations/register" className="btn btn-accent" style={{ marginTop: "1rem" }}>
            Apply now
          </a>
        </div>
      )}
      {orgs.map((org) => (
        <OrganisationStatusCard key={org.id} org={org} />
      ))}
      {!loading && orgs.length > 0 && !orgs.some((o) => o.status === "PENDING") && (
        <div style={{ marginTop: "1rem" }}>
          <a href="/organisations/register" className="btn btn-ghost">
            New application
          </a>
        </div>
      )}
    </main>
  );
}
