import type { ShareablePlan } from "@/lib/hedge/plan";
import { ShieldLogo } from "@/components/ShieldLogo";

function money(n: number): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

function moneyExact(n: number): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

type Props = {
  plan: ShareablePlan;
  planId?: string;
};

export function PlanDocument({ plan, planId }: Props) {
  const created = new Date(plan.createdAt).toLocaleString();

  return (
    <article className="plan-doc">
      <header className="plan-doc-header">
        <ShieldLogo size="md" />
        <div>
          <p className="eyebrow">Shield hedge plan</p>
          <h1>Protection summary</h1>
          <p className="plan-meta">
            Created {created}
            {planId ? ` · Plan ${planId}` : ""}
          </p>
        </div>
      </header>

      <section className="plan-section">
        <h2>Business</h2>
        <dl className="plan-facts">
          <div>
            <dt>Line of business</dt>
            <dd>{plan.business}</dd>
          </div>
          {plan.location ? (
            <div>
              <dt>Location</dt>
              <dd>{plan.location}</dd>
            </div>
          ) : null}
          {plan.horizon ? (
            <div>
              <dt>Horizon</dt>
              <dd>{plan.horizon}</dd>
            </div>
          ) : null}
          <div>
            <dt>Dollars to protect</dt>
            <dd>{money(plan.notional)}</dd>
          </div>
          <div>
            <dt>Est. total hedge cost</dt>
            <dd>{moneyExact(plan.totalCost)}</dd>
          </div>
        </dl>
      </section>

      <section className="plan-section">
        <h2>Risks</h2>
        <ul className="plan-risks">
          {plan.risks.map((r) => (
            <li key={r.name}>
              <div className="plan-risk-top">
                <strong>{r.name}</strong>
                <span className={`sev sev-${r.severity}`}>{r.severity}</span>
              </div>
              <p>{r.description}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="plan-section">
        <h2>Recommended contracts</h2>
        {plan.hedges.length === 0 ? (
          <p className="empty">No contracts matched for this plan.</p>
        ) : (
          <div className="plan-hedges">
            {plan.hedges.map((h) => (
              <div key={`${h.title}-${h.side}-${h.matchedRisk}`} className="plan-hedge">
                <p className="plan-hedge-risk">Covers {h.matchedRisk}</p>
                <h3>{h.title}</h3>
                <p className="plan-hedge-pays">{h.paysWhen}</p>
                <dl className="plan-hedge-metrics">
                  <div>
                    <dt>Buy</dt>
                    <dd>{h.side.toUpperCase()}</dd>
                  </div>
                  <div>
                    <dt>Contracts</dt>
                    <dd>{h.contracts.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Ask</dt>
                    <dd>${h.askPrice.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt>Est. cost</dt>
                    <dd>{moneyExact(h.estimatedCost)}</dd>
                  </div>
                  <div>
                    <dt>Payout if wins</dt>
                    <dd>{money(h.payoutIfWins)}</dd>
                  </div>
                  <div>
                    <dt>Net if wins</dt>
                    <dd>{moneyExact(h.netIfWins)}</dd>
                  </div>
                </dl>
                <p className="meta">Closes {new Date(h.closeTime).toLocaleString()}</p>
                <a className="kalshi-link" href={h.kalshiUrl} target="_blank" rel="noreferrer">
                  View on Kalshi →
                </a>
              </div>
            ))}
          </div>
        )}
      </section>

      <p className="disclaimer plan-disclaimer">
        Shield provides educational market recommendations only — not financial, investment, or
        insurance advice. Kalshi contracts may be imperfect hedges and can expire worthless.
      </p>
    </article>
  );
}
