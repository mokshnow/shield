"use client";

import { shortenDisplayTitle } from "@/lib/kalshi/titles";
import type { HedgeResponse } from "@/lib/hedge/pipeline";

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

/** Market-implied probability for the outcome being bought (yesAsk or noAsk). */
function impliedChancePercent(side: "yes" | "no", yesAsk: number, noAsk: number): number {
  const price = side === "yes" ? yesAsk : noAsk;
  return Math.round(price * 100);
}

type Props = {
  result: HedgeResponse;
};

export function HedgeResults({ result }: Props) {
  return (
    <section className="results" aria-live="polite">
      {result.recommendations.length === 0 ? (
        <p className="empty">
          No hedgeable markets matched right now. Try a more specific business description.
        </p>
      ) : (
        <div className="cards">
          {result.recommendations.map((rec, i) => {
            return (
              <article
                key={rec.ticker}
                className="card"
                style={{ animationDelay: `${i * 80}ms` }}
              >
                <div className="card-top">
                  <span className="category">{rec.category}</span>
                  <div className="card-top-right">
                    <span className="why-hedge">
                      <button
                        type="button"
                        className="why-hedge-trigger"
                        aria-describedby={`why-${rec.ticker}`}
                      >
                        Why This Hedge
                      </button>
                      <span id={`why-${rec.ticker}`} className="explain-card" role="tooltip">
                        <p className="explain-covers">
                          Covers <strong>{rec.matchedRisk}</strong>
                        </p>
                        <p className="explain-why">{rec.whyHedge}</p>
                        <p className="explain-pays">{rec.paysWhen}</p>
                        {rec.caveat ? <p className="explain-caveat">{rec.caveat}</p> : null}
                      </span>
                    </span>
                    <span className="card-chance" aria-label="Market-implied probability">
                      {impliedChancePercent(rec.side, rec.yesAsk, rec.noAsk)}% Chance
                    </span>
                  </div>
                </div>
                <h3>{shortenDisplayTitle(rec.title)}</h3>
                <p className="hedge-summary">{rec.hedgeSummary}</p>
                {rec.marketContext ? (
                  <p className="market-context">{rec.marketContext}</p>
                ) : null}
                {rec.locationNote ? (
                  <p className="location-note">{rec.locationNote}</p>
                ) : null}
                {rec.horizonFit ? (
                  <p className={`horizon-fit horizon-fit-${rec.horizonFit.status}`}>
                    {rec.horizonFit.label}
                  </p>
                ) : null}

                <dl className="metrics">
                  <div>
                    <dt>Buy</dt>
                    <dd className="side">{rec.side.toUpperCase()}</dd>
                  </div>
                  <div>
                    <dt>Contracts</dt>
                    <dd>{rec.contracts.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Ask</dt>
                    <dd>${rec.askPrice.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt>Est. cost</dt>
                    <dd>{moneyExact(rec.estimatedCost)}</dd>
                  </div>
                  <div>
                    <dt>Payout if wins</dt>
                    <dd>{money(rec.payoutIfWins)}</dd>
                  </div>
                  <div>
                    <dt>Net if wins</dt>
                    <dd>{moneyExact(rec.netIfWins)}</dd>
                  </div>
                </dl>

                <p className="meta">
                  Closes {new Date(rec.closeTime).toLocaleString()} · Vol{" "}
                  {Math.round(rec.volume).toLocaleString()} · OI{" "}
                  {Math.round(rec.openInterest).toLocaleString()}
                </p>

                <a className="kalshi-link" href={rec.kalshiUrl} target="_blank" rel="noreferrer">
                  View on Kalshi →
                </a>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
