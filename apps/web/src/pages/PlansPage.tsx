/**
 * Public plans page at /plans.
 * Shows the three plan tiers with an honest comparison table.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import LandingFooter from "../components/LandingFooter";
import Logo from "../components/Logo";
import { usePlansMotion } from "./plansMotion";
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

const TICK = (
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" className="plans-tick">
    <circle cx="10" cy="10" r="10" fill="currentColor" />
    <path d="M5.5 10.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function Cell({ value }: { value: string | boolean }) {
  if (typeof value === "boolean") {
    return value ? (
      <span className="check" role="img" aria-label="Yes">
        {TICK}
      </span>
    ) : (
      <span className="cross" role="img" aria-label="No">
        &mdash;
      </span>
    );
  }
  return <span className="plans-cell-text">{value}</span>;
}

const FREE_POINTS = ["Up to 4 active forms", "1 workspace", "Responses, file uploads and team members"];
const PASS_POINTS = ["Up to 200 active forms", "Up to 3 workspaces", "Manual UPI and Razorpay payments", "Webhooks"];
const ORG_POINTS = [
  "Up to 1,000 active forms",
  "Unlimited workspaces",
  "Verified institution badge",
  "Separate organisation workspace",
  "Everything in Pass",
];

function Points({ items }: { items: string[] }) {
  return (
    <ul className="plan-card-list">
      {items.map((item) => (
        <li key={item}>
          {TICK}
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
export default function PlansPage() {
  const { data: ent } = useEntitlements();
  const rootRef = useRef<HTMLDivElement>(null);
  usePlansMotion(rootRef);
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
    <div className="plans-root plans-shell" ref={rootRef}>
      <header className="plans-nav">
        <Logo to="/" size="lg" />
        <nav className="plans-nav-links" aria-label="Plans navigation">
          <Link to="/">Home</Link>
          {ent ? (
            <Link to="/dashboard" className="l-btn l-btn-solid l-btn-sm">
              Dashboard
            </Link>
          ) : (
            <>
              <Link to="/login">Log in</Link>
              <Link to="/signup" className="l-btn l-btn-solid l-btn-sm">
                Get started
              </Link>
            </>
          )}
        </nav>
      </header>

      <main className="plans-page">
        <section className="plans-hero">
          <p className="plans-kicker" data-rise>
            Plans
          </p>
          <h1 className="plans-page-title" data-rise>
            Plans that stay out of your <span className="l-script">way.</span>
          </h1>
          <p className="plans-page-subtitle" data-rise>
            Qivo is built to stay out of your way. Pick what fits.
          </p>
          <ul className="plans-chips" data-rise>
            <li>No time limit on Free</li>
            <li>Pass is a one-time charge</li>
            <li>Prices in rupees</li>
          </ul>
        </section>

        <div className="plans-grid">
          {/* Free */}
          <div className="plan-slot">
            <article className="plan-card plan-card-free">
              <p className="plan-card-kicker">Start here</p>
              <h2 className="plan-card-name">Qivo Free</h2>
              <p className="plan-card-price">
                <span className="plan-card-currency">{RS}</span>
                <span className="plan-card-amount">0</span>
                <span className="plan-card-price-note">forever</span>
              </p>
              <p className="plan-card-desc">
                Create up to 4 published forms, collect responses and share with your team. No time limit, no credit
                card.
              </p>
              <Points items={FREE_POINTS} />
              <div className="plan-card-cta">
                <a href="/signup" className="l-btn l-btn-outline">
                  Get started free
                </a>
              </div>
            </article>
          </div>

          {/* Pass */}
          <div className="plan-slot plan-slot-featured">
            <article className="plan-card plan-card-featured">
              <span className="plan-card-ribbon">Pay once</span>
              <p className="plan-card-kicker">For regular organisers</p>
              <h2 className="plan-card-name">Qivo Pass</h2>
              <p className="plan-card-price">
                <span className="plan-card-currency">{RS}</span>
                <span className="plan-card-amount" data-count="99">
                  99
                </span>
                <span className="plan-card-price-note">one-time lifetime</span>
              </p>
              <p className="plan-card-desc">
                More forms, more workspaces, payment collection via UPI and Razorpay, webhooks. Pay once, use forever.
              </p>
              <Points items={PASS_POINTS} />
              <div className="plan-card-cta">
                {hasPass ? (
                  <span className="billing-soon-badge">Pass activated</span>
                ) : showPassButton && passAvailable === false ? (
                  <span className="billing-soon-badge">Pass payments are unavailable right now</span>
                ) : showPassButton ? (
                  <>
                    {passError && <p className="plan-error">{passError}</p>}
                    <button
                      className="l-btn l-btn-leaf"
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
          </div>

          {/* Institutions */}
          <div className="plan-slot">
            <article className="plan-card plan-card-org">
              <p className="plan-card-kicker">Colleges and NGOs</p>
              <h2 className="plan-card-name">Qivo for Institutions</h2>
              <p className="plan-card-price">
                <span className="plan-card-currency">{RS}</span>
                <span className="plan-card-amount" data-count="99">
                  99
                </span>
                <span className="plan-card-price-note">per month</span>
              </p>
              <p className="plan-card-desc">
                Colleges, schools, NGOs and organisations get a verified institution workspace, higher limits and a
                Verified badge on every form.
              </p>
              <Points items={ORG_POINTS} />
              <div className="plan-card-cta">
                {hasActiveOrg ? (
                  <button
                    className="l-btn l-btn-leaf"
                    disabled={subLoading}
                    onClick={() => void handleSubscribe()}
                  >
                    {subLoading ? "Loading..." : `Subscribe ${RS}\u00A099/month`}
                  </button>
                ) : ent !== null ? (
                  <a href="/organisations/register" className="l-btn l-btn-leaf">
                    Apply as an institution
                  </a>
                ) : (
                  <>
                    <span className="billing-soon-badge">Billing opens soon</span>
                    <div className="plan-card-cta-extra">
                      <a href="/organisations/register" className="l-btn l-btn-leaf">
                        Apply now (free for now)
                      </a>
                    </div>
                  </>
                )}
              </div>
            </article>
          </div>
        </div>

        <section className="plans-comparison" aria-labelledby="compare-heading">
          <h2 id="compare-heading" className="plans-comparison-title">
            Compare <span className="l-script">plans</span>
          </h2>
          <div className="plans-table-wrap">
            <table className="plans-table">
              <thead>
                <tr>
                  <th scope="col">Feature</th>
                  <th scope="col">Free</th>
                  <th scope="col" className="col-pass">
                    Pass
                  </th>
                  <th scope="col">Institutions</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <th scope="row">{row.feature}</th>
                    <td>
                      <Cell value={row.free} />
                    </td>
                    <td className="col-pass">
                      <Cell value={row.pass} />
                    </td>
                    <td>
                      <Cell value={row.org} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="plans-fair" aria-labelledby="fair-heading">
          <h2 id="fair-heading" className="plans-fair-title">
            How we keep it <span className="l-script">fair</span>
          </h2>
          <ul className="plans-fair-chips">
            <li>No hidden data</li>
            <li>No aggressive upsell</li>
            <li>No features pulled later</li>
          </ul>
          <p className="plans-fair-text">
            Qivo does not hide your data, upsell aggressively, or pull features after you've built on them. Free is
            genuinely free: 4 published forms with no time limit, no nag emails and no credit card. The Pass is a
            one-time charge, not a subscription. Institution accounts pay monthly, but billing has not opened yet
            &mdash; apply today and start for free.
          </p>
          <p className="plans-fair-text">
            If you are a student or run a registered non-profit with limited funds, reach out. We will sort something
            out.
          </p>
        </section>
      </main>

      <LandingFooter home="/" />
    </div>
  );
}

