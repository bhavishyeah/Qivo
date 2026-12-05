/**
 * Public plans page at /plans.
 * Shows the three plan tiers with an honest comparison table.
 */
import "../styles/plans.css";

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
            <span className="billing-soon-badge">Billing opens soon</span>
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
            <span className="billing-soon-badge">Billing opens soon</span>
            <div style={{ marginTop: "0.5rem" }}>
              <a href="/organisations/register" className="btn btn-ghost">
                Apply now (free for now)
              </a>
            </div>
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
