"use client";

import { useMemo, useState, type FormEvent } from "react";
import { ShieldLogo } from "@/components/ShieldLogo";
import type {
  ShopProduct,
  StrategyBuilderResponse,
} from "@/lib/demo/buildStrategy";
import { HEDGE_RISK_KINDS, type HedgeRiskKind } from "@/lib/demo/strategyRisks";

type Step = "risks" | "size" | "shop";

function formatMoney(n: number): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n >= 1000 ? 0 : 2,
  });
}

function formatMoneyInput(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return "";
  return Number(digits).toLocaleString("en-US");
}

function horizonLabel(months: string): string {
  const n = Number(months);
  return `${n} month${n === 1 ? "" : "s"}`;
}

export function StrategyBuilder() {
  const [step, setStep] = useState<Step>("risks");
  const [kinds, setKinds] = useState<HedgeRiskKind[]>(["energy"]);
  const [notional, setNotional] = useState("10,000");
  const [horizon, setHorizon] = useState("3");
  const [location, setLocation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StrategyBuilderResponse | null>(null);
  const [activeKind, setActiveKind] = useState<HedgeRiskKind | null>(null);
  const [cart, setCart] = useState<ShopProduct[]>([]);
  const [cartOpen, setCartOpen] = useState(false);

  const cartIds = useMemo(() => new Set(cart.map((p) => p.id)), [cart]);
  const cartTotal = useMemo(
    () => round2(cart.reduce((s, p) => s + p.estimatedCost, 0)),
    [cart],
  );
  const cartNet = useMemo(
    () => round2(cart.reduce((s, p) => s + p.netIfWins, 0)),
    [cart],
  );

  function toggleKind(kind: HedgeRiskKind) {
    setKinds((prev) => {
      if (prev.includes(kind)) {
        if (prev.length === 1) return prev;
        return prev.filter((k) => k !== kind);
      }
      return [...prev, kind];
    });
    setResult(null);
    setCart([]);
  }

  function goToSize() {
    if (kinds.length === 0) return;
    setError(null);
    setStep("size");
  }

  function goBackToRisks() {
    setError(null);
    setResult(null);
    setCart([]);
    setStep("risks");
  }

  function addToCart(product: ShopProduct) {
    setCart((prev) => {
      if (prev.some((p) => p.id === product.id)) return prev;
      return [...prev, product];
    });
    setCartOpen(true);
  }

  function removeFromCart(id: string) {
    setCart((prev) => prev.filter((p) => p.id !== id));
  }

  function openTrades() {
    if (cart.length === 0) return;
    const urls = [...new Set(cart.map((p) => p.kalshiUrl).filter(Boolean))];
    for (const url of urls) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  async function handleBuild(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    setCart([]);

    try {
      const amount = Number(notional.replace(/[,$]/g, ""));
      const response = await fetch("/api/demo/strategy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kinds,
          notional: amount,
          horizon: horizonLabel(horizon),
          location: location.trim() || undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : "Could not load markets",
        );
      }
      const payload = data as StrategyBuilderResponse;
      setResult(payload);
      setActiveKind(payload.sections[0]?.kind ?? null);
      setStep("shop");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  const visibleSections =
    result?.sections.filter((s) => !activeKind || s.kind === activeKind) ?? [];

  return (
    <div className="sb-demo">
      <header className="sb-top">
        <div className="sb-top-right">
          <p className="sb-eyebrow">Demo</p>
          {step === "shop" && (
            <button
              type="button"
              className="sb-cart-btn"
              onClick={() => setCartOpen((o) => !o)}
              aria-expanded={cartOpen}
            >
              Hedges ({cart.length})
            </button>
          )}
        </div>
      </header>

      <div className="sb-hero-logo">
        <ShieldLogo size="lg" />
      </div>

      {step === "risks" && (
        <div className="sb-form">
          <section className="sb-section">
            <h2 className="sb-step-title">Hedges</h2>
            <div className="sb-risk-grid" role="group" aria-label="Risk types">
              {HEDGE_RISK_KINDS.map((def) => {
                const on = kinds.includes(def.kind);
                return (
                  <button
                    key={def.kind}
                    type="button"
                    className={`sb-risk-card tone-${def.tone}${on ? " on" : ""}`}
                    aria-pressed={on}
                    onClick={() => toggleKind(def.kind)}
                  >
                    <span className="sb-risk-label">{def.label}</span>
                    <span className="sb-risk-blurb">{def.blurb}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <button
            type="button"
            className="sb-cta"
            disabled={kinds.length === 0}
            onClick={goToSize}
          >
            Continue
          </button>
        </div>
      )}

      {step === "size" && (
        <form className="sb-form" onSubmit={handleBuild}>
          <section className="sb-section">
            <h2 className="sb-step-title">Params</h2>
            <div className="sb-inputs sb-inputs-stack">
              <label className="sb-field">
                <span>Hedge Size ($)</span>
                <input
                  required
                  inputMode="numeric"
                  value={notional}
                  onChange={(e) => setNotional(formatMoneyInput(e.target.value))}
                  placeholder="10,000"
                  disabled={loading}
                />
              </label>
              <label className="sb-field">
                <span>Horizon</span>
                <select
                  value={horizon}
                  onChange={(e) => setHorizon(e.target.value)}
                  disabled={loading}
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      {m} {m === 1 ? "month" : "months"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sb-field">
                <span>
                  Location <em className="sb-optional">optional</em>
                </span>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="NYC"
                  disabled={loading}
                  autoComplete="address-level2"
                />
              </label>
            </div>
          </section>

          <div className="sb-actions">
            <button
              type="button"
              className="sb-cta sb-cta-ghost"
              onClick={goBackToRisks}
              disabled={loading}
            >
              Back
            </button>
            <button type="submit" className="sb-cta" disabled={loading || !notional}>
              {loading ? "Loading…" : "Continue"}
            </button>
          </div>
          {error && (
            <p className="sb-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}

      {step === "shop" && result && (
        <div className="sb-shop">
          <div className="sb-actions sb-actions-top">
            <button
              type="button"
              className="sb-cta sb-cta-ghost"
              onClick={() => {
                setStep("size");
                setError(null);
              }}
            >
              Back
            </button>
          </div>

          {result.sections.length === 0 ? (
            <h2 className="sb-step-title">No markets found</h2>
          ) : null}

          {result.sections.length > 0 && (
            <nav className="sb-shop-nav" aria-label="Categories">
              <button
                type="button"
                className={`sb-shop-nav-item${!activeKind ? " on" : ""}`}
                onClick={() => setActiveKind(null)}
              >
                All
              </button>
              {result.sections.map((s) => (
                <button
                  key={s.kind}
                  type="button"
                  className={`sb-shop-nav-item tone-${s.tone}${activeKind === s.kind ? " on" : ""}`}
                  onClick={() => setActiveKind(s.kind)}
                >
                  {s.label}
                </button>
              ))}
            </nav>
          )}

          <div className="sb-shop-layout">
            <div className="sb-shop-main">
              {visibleSections.map((section) => (
                <section
                  key={section.kind}
                  className="sb-shop-section"
                  id={`shop-${section.kind}`}
                >
                  <div className="sb-shop-section-head">
                    <h3 className={`sb-shop-section-title tone-${section.tone}`}>
                      {section.label}
                    </h3>
                    <p className="sb-shop-section-blurb">{section.blurb}</p>
                  </div>

                  <div className="sb-product-grid">
                    {section.products.map((product) => {
                      const inCart = cartIds.has(product.id);
                      return (
                        <article key={product.id} className="sb-product">
                          <div className="sb-product-top">
                            <span className="sb-side buy">Buy {product.side.toUpperCase()}</span>
                            <span className="sb-product-chance">
                              {Math.round(product.chance * 100)}%
                            </span>
                          </div>
                          <h4 className="sb-product-title">{product.title}</h4>
                          <p className="sb-product-meta">
                            {product.contracts.toLocaleString()} contracts @ $
                            {product.askPrice.toFixed(2)}
                          </p>
                          <div className="sb-product-price-row">
                            <div className="sb-product-cost">
                              <span>Cost</span>
                              <strong>{formatMoney(product.estimatedCost)}</strong>
                            </div>
                            <div className="sb-product-net">
                              <span>Net Profit</span>
                              <strong>{formatMoney(product.netIfWins)}</strong>
                            </div>
                          </div>
                          <div className="sb-product-actions">
                            <button
                              type="button"
                              className={`sb-add${inCart ? " in" : ""}`}
                              onClick={() =>
                                inCart ? removeFromCart(product.id) : addToCart(product)
                              }
                            >
                              {inCart ? "Selected" : "Select"}
                            </button>
                            <a
                              className="sb-link"
                              href={product.kalshiUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Kalshi →
                            </a>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            <aside className={`sb-cart-panel${cartOpen ? " open" : ""}`}>
              <div className="sb-cart-head">
                <h3>Hedges</h3>
                <button
                  type="button"
                  className="sb-cart-close"
                  onClick={() => setCartOpen(false)}
                >
                  Close
                </button>
              </div>

              {cart.length === 0 ? (
                <p className="sb-cart-empty">Add markets from the sections above.</p>
              ) : (
                <ul className="sb-cart-list">
                  {cart.map((item) => (
                    <li key={item.id}>
                      <div>
                        <span className="sb-cart-kind">{item.riskLabel}</span>
                        <strong>{item.title}</strong>
                        <span className="sb-cart-line">
                          Buy {item.side.toUpperCase()} · Cost {formatMoney(item.estimatedCost)}
                        </span>
                        <span className="sb-cart-net">
                          Net Profit {formatMoney(item.netIfWins)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="sb-cart-remove"
                        onClick={() => removeFromCart(item.id)}
                        aria-label={`Remove ${item.title}`}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="sb-cart-footer">
                <div className="sb-cart-total">
                  <span>Total cost</span>
                  <strong>{formatMoney(cartTotal)}</strong>
                </div>
                <div className="sb-cart-total net">
                  <span>Net Profit</span>
                  <strong>{formatMoney(cartNet)}</strong>
                </div>
                <button
                  type="button"
                  className="sb-cta"
                  disabled={cart.length === 0}
                  onClick={openTrades}
                >
                  Trade
                </button>
              </div>
            </aside>
          </div>

          {result.disclaimer ? (
            <p className="sb-disclaimer">{result.disclaimer}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
