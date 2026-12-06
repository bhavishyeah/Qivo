/**
 * Shows the status of a single organisation application.
 */
import VerifiedBadge from "./VerifiedBadge";
import "../styles/org-register.css";

interface OrgStatus {
  id: string;
  name: string;
  status: "PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";
  verifiedBadge?: boolean;
  workspaceId?: string | null;
  rejectionReason?: string | null;
  suspensionReason?: string | null;
  createdAt: string;
  razorpaySubscriptionId?: string | null;
}

function StatusBadge({ status }: { status: OrgStatus["status"] }) {
  const labels: Record<OrgStatus["status"], string> = {
    PENDING: "Under review",
    ACTIVE: "Active",
    REJECTED: "Declined",
    SUSPENDED: "Suspended",
  };
  const cls: Record<OrgStatus["status"], string> = {
    PENDING: "org-status-badge-pending",
    ACTIVE: "org-status-badge-active",
    REJECTED: "org-status-badge-rejected",
    SUSPENDED: "org-status-badge-suspended",
  };
  return <span className={`org-status-badge ${cls[status]}`}>{labels[status]}</span>;
}

export default function OrganisationStatusCard({ org }: { org: OrgStatus }) {
  return (
    <div className="org-status-card">
      <div className="org-status-card-header">
        <span className="org-status-name">
          {org.name}
          {org.verifiedBadge && <VerifiedBadge />}
        </span>
        <StatusBadge status={org.status} />
      </div>
      <div className="org-status-detail">
        <p>Applied: {new Date(org.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
        {org.status === "PENDING" && (
          <p>We review applications by hand, usually within 2 working days.</p>
        )}
        {org.status === "ACTIVE" && org.workspaceId && (
          <p>
            Your institution workspace is ready.{" "}
            <a href="/dashboard" className="link">
              Go to dashboard →
            </a>
          </p>
        )}
        {org.status === "ACTIVE" && org.razorpaySubscriptionId && (
          <p>
            To manage or cancel your subscription, contact support or{" "}
            <a
              href="https://dashboard.razorpay.com/subscriptions"
              target="_blank"
              rel="noopener noreferrer"
              className="link"
            >
              visit your Razorpay account
            </a>
            .
          </p>
        )}
      </div>
      {org.status === "REJECTED" && org.rejectionReason && (
        <div className="org-status-reason">
          <strong>Reason:</strong> {org.rejectionReason}
        </div>
      )}
      {org.status === "SUSPENDED" && org.suspensionReason && (
        <div className="org-status-reason">
          <strong>Reason:</strong> {org.suspensionReason}
        </div>
      )}
    </div>
  );
}
