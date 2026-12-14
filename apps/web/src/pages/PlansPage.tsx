/**
 * Public plans page at /plans.
 * Shows the three plan tiers with an honest comparison table.
 */
import { useEffect, useState } from "react";
import "../styles/plans.css";
import { useEntitlements, invalidateEntitlementCache } from "../lib/entitlements";
import { api, ApiRequestError } from "../lib/api";
import { loadRazorpayCheckout } from "../lib/razorpay";

// Rupee via Unicode escape to avoid byte-order issues.
const RS = "\u20B9";

interface PlanRow {
  feature: string;
  free: string | boolean;
  pass: string | boolean;
  org: string | boolean;
}

const COMPARISON_ROWS: PlanRow[] = [
  { feature: "Forms", free: "Up to 4 active", pass: "Up to 200 active", org: "Up to 1 000 active" },
  { feature: "Workspaces", free: "1", pass: "Up to 3", org: "Unlimited" },
  { feature: "Team members", free: true, pass: true, org: true },
  { feature: "Response collection", free: true, pass: true, org: true },
  { feature: "File uploads", free: true, pass: true, org: true },
  { feature: "Manual UPI collection", free: false, pass: true, org: true },
  { feature: "Razorpay payments", free: false, pass: true, org: true },
  { feature: "Webhooks", free: false, pass: true, org: true },
  { feature: "Verified institution badge", free: false, pass: false, org: true },
  { feature: "Separate organisation workspace", free: false, pass: false, org: true },
];

function Cell({ value }: { value: string | boolean }) {
  if (typeof value === "boolean") {
    return value
      ? <span className="check" aria-label="Yes">✓</span>
      : <span className="cross" aria-label="No">—</span>;
  }
  return <span>{value}</span>;
}

export default function PlansPage() {
  const { data: ent } = useEntitlements();
  const [subLoading, setSubLoading] = useState(false);
  const [passLoading, setPassLoading] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  // null until /api/public/plans answers; only an explicit false hides the button.
  const [passAvailable, setPassAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await api.get<{ passAvailable?: boolean }>("/api/public/plans");
        if (!cancelled && typeof data?.passAvailable === "boolean") setPassAvailable(data.passAvailable);
      } catch {
        /* keep the optimistic default; the purchase call reports real errors */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function handleSubscribe() {
    if (!ent?.organisation?.id) return;
    setSubLoading(true);
    try {
      const result = await api.post<{ subscriptionId: string; shortUrl: string }>(
        `/api/organisations/${ent.organisation.id}/subscribe`,
        {},
      );
      window.location.assign(result.shortUrl);
    } catch (err) {
      alert(err instanceof ApiRequestError ? err.message : "Could not start subscription. Please try again.");
    } finally {
      setSubLoading(false);
    }
  }

  async function handleGetPass() {
    setPassLoading(true);
    setPassError(null);
    try {
      const order = await api.post<{ orderId: string; amount: number; currency: string; keyId: string | null }>(
        "/api/pass/purchase",
        {},
      );
      if (!order.keyId || !window.Razorpay) {
        await loadRazorpayCheckout();
      }
      if (!order.keyId || !window.Razorpay) {
        setPassError("Could not load payment. Please try again.");
        return;
      }
      const checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency ?? "INR",
        name: "Qivo Pass",
        description: "One-time lifetime pass",
        handler: () => {
          invalidateEntitlementCache();
          alert("Qivo Pass activated! Your limits are now lifted.");
          window.location.reload();
        },
        modal: {
          ondismiss: () => {
            setPassLoading(false);
          },
        },
      });
      checkout.open();
    } catch (err) {
      setPassError(err instanceof ApiRequestError ? err.message : "Could not start payment. Please try again.");
      setPassLoading(false);
    }
  }

  // Determine institution card CTA
  const hasActiveOrg =
    ent?.organisation?.status === "ACTIVE" ||
    ent?.billing?.state === "GRACE" ||
    ent?.billing?.state === "LAPSED";

  // Determine pass card CTA
  const hasPass = ent?.accountPlan === "PASS";
  const isOrgMember = ent?.plan === "ORGANISATION";
  const showPassButton = ent !== null && !hasPass && !isOrgMember;

  return (
    <main className="plans-page">
      <h1 className="plans-page-title">Plans</h1>
      <p className="plans-page-subtitle">
        Qivo is built to stay out of your way. Pick what fits.
      </p>

      <div className="plans-grid">
        {/* Free */}
        <article className="plan-card">
          <div className="plan-card-name">Qivo Free</div>
          <div className="plan-card-price">
            {RS}0
            <span className="plan-card-price-note">forever</span>
          </div>
          <p className="plan-card-desc">
            Create up to 4 published forms, collect responses and share with your team. No time
            limit, no credit card.
          </p>
          <div className="plan-card-cta">
            <a href="/signup" className="btn btn-ghost">
              Get started free
            </a>
          </div>
        </article>

        {/* Pass */}
        <article className="plan-card plan-card-featured">
          <div className="plan-card-name">Qivo Pass</div>
          <div className="plan-card-price">
            {RS}99
            <span className="plan-card-price-note">one-time lifetime</span>
          </div>
          <p className="plan-card-desc">
            More forms, more workspaces, payment collection via UPI and Razorpay, webhooks. Pay
            once, use forever.
          </p>
          <div className="plan-card-cta">
            {hasPass ? (
              <span className="billing-soon-badge">Pass activated</span>
            ) : showPassButton && passAvailable === false ? (
              <span className="billing-soon-badge">Pass payments are unavailable right now</span>
            ) : showPassButton ? (
              <>
                {passError && (
                  <p style={{ color: "var(--color-error, red)", fontSize: "0.875rem", marginBottom: "0.5rem" }}>
                    {passError}
                  </p>
                )}
                <button
                  className="btn btn-primary"
                  disabled={passLoading}
                  onClick={() => void handleGetPass()}
                >
                  {passLoading ? "Loading..." : `Get Pass ${RS}\u00A099 lifetime`}
                </button>
              </>
            ) : (
              <span className="billing-soon-badge">Billing opens soon</span>
            )}
          </div>
        </article>

        {/* Institutions */}
        <article className="plan-card">
          <div className="plan-card-name">Qivo for Institutions</div>
          <div className="plan-card-price">
            {RS}99
            <span className="plan-card-price-note">per month</span>
          </div>
          <p className="plan-card-desc">
            Colleges, schools, NGOs and organisations get a verified institution workspace, higher
            limits and a Verified badge on every form.
          </p>
          <div className="plan-card-cta">
            {hasActiveOrg ? (
              <button
                className="btn btn-primary"
                disabled={subLoading}
                onClick={() => void handleSubscribe()}
              >
                {subLoading ? "Loading..." : `Subscribe ${RS}\u00A099/month`}
              </button>
            ) : ent !== null ? (
              <a href="/organisations/register" className="btn btn-ghost">
                Apply as an institution
              </a>
            ) : (
              <>
                <span className="billing-soon-badge">Billing opens soon</span>
                <div style={{ marginTop: "0.5rem" }}>
                  <a href="/organisations/register" className="btn btn-ghost">
                    Apply now (free for now)
                  </a>
                </div>
              </>
            )}
          </div>
        </article>
      </div>

      <section className="plans-comparison" aria-labelledby="compare-heading">
        <h2 id="compare-heading" className="plans-comparison-title">
          Compare plans
        </h2>
        <table className="plans-table">
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Free</th>
              <th scope="col">Pass</th>
              <th scope="col">Institutions</th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON_ROWS.map((row) => (
              <tr key={row.feature}>
                <td>{row.feature}</td>
                <td><Cell value={row.free} /></td>
                <td><Cell value={row.pass} /></td>
                <td><Cell value={row.org} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="plans-fair-note" aria-labelledby="fair-heading">
        <h2 id="fair-heading" className="plans-fair-note-title">
          How we keep it fair
        </h2>
        <p className="plans-fair-note-text">
          Qivo does not hide your data, upsell aggressively, or pull features after you've built on
          them. Free is genuinely free: 4 published forms with no time limit, no nag emails and no
          credit card. The Pass is a one-time charge, not a subscription. Institution accounts pay
          monthly, but billing has not opened yet — apply today and start for free.
        </p>
        <p className="plans-fair-note-text" style={{ marginTop: "0.75rem" }}>
          If you are a student or run a registered non-profit with limited funds, reach out. We will
          sort something out.
        </p>
      </section>
    </main>
  );
}
