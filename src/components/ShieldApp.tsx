"use client";

import { useState, type FormEvent } from "react";
import { HedgeResults } from "@/components/HedgeResults";
import { ShieldLogo } from "@/components/ShieldLogo";
import type { RiskExtraction } from "@/lib/ai/risks";
import {
  ENTERPRISE_PROFILES,
  SMB_SUGGESTIONS,
  type AppMode,
} from "@/lib/enterprise/profiles";
import type { HedgeResponse } from "@/lib/hedge/pipeline";

type Step = "pick" | "risks" | "hedges";

function moneyLabel(raw: string): string {
  const n = Number(raw.replace(/[,$]/g, ""));
  return Number.isFinite(n) ? n.toLocaleString("en-US") : raw;
}

/** Digits-only → comma-grouped display (e.g. 5000000 → 5,000,000). */
function formatMoneyInput(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return "";
  const n = Number(digits);
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString("en-US");
}

/** Turn a short line-of-business into a prompt Gemini can analyze. */
function toBusinessPrompt(line: string, mode: AppMode): string {
  const t = line.trim();
  if (t.length >= 40) return t;
  if (mode === "enterprise") {
    return `${t} corporation. Identify the main hedgeable corporate risks this enterprise typically faces (FX, rates, demand, energy, trade/regulation).`;
  }
  return `${t} business. Identify the main hedgeable risks this line of business typically faces.`;
}

function horizonLabel(months: string): string | undefined {
  const n = Number(months);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return `${n} month${n === 1 ? "" : "s"}`;
}

export function ShieldApp() {
  const [mode, setMode] = useState<AppMode>("smb");
  const [businessLine, setBusinessLine] = useState("");
  const [notional, setNotional] = useState("");
  const [location, setLocation] = useState("");
  const [horizon, setHorizon] = useState("2");
  const [step, setStep] = useState<Step>("pick");
  const [loadingRisks, setLoadingRisks] = useState(false);
  const [loadingHedges, setLoadingHedges] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [risks, setRisks] = useState<RiskExtraction | null>(null);
  const [result, setResult] = useState<HedgeResponse | null>(null);

  const suggestions = mode === "enterprise" ? ENTERPRISE_PROFILES.map((p) => p.label) : [...SMB_SUGGESTIONS];

  function startOver() {
    setStep("pick");
    setRisks(null);
    setResult(null);
    setError(null);
  }

  function switchMode(next: AppMode) {
    if (next === mode) return;
    setMode(next);
    setBusinessLine("");
    setLocation("");
    setNotional("");
    setRisks(null);
    setResult(null);
    setError(null);
    setStep("pick");
  }

  function requestBody(includeRisks = false) {
    const amount = Number(notional.replace(/[,$]/g, ""));
    return {
      business: toBusinessPrompt(businessLine, mode),
      notional: amount,
      // Enterprise is global/corporate — no city location in the form
      location: mode === "enterprise" ? undefined : location.trim() || undefined,
      horizon: horizonLabel(horizon),
      mode,
      ...(includeRisks && risks ? { risks } : {}),
    };
  }

  async function handleSeeRisks(e: FormEvent) {
    e.preventDefault();
    setLoadingRisks(true);
    setError(null);
    setRisks(null);
    setResult(null);

    try {
      const response = await fetch("/api/risks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody()),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to analyze risks");
      }
      setRisks(data as RiskExtraction);
      setStep("risks");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoadingRisks(false);
    }
  }

  async function handleShowHedges() {
    if (!risks) return;
    setLoadingHedges(true);
    setError(null);

    try {
      const response = await fetch("/api/hedge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(true)),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to find hedges");
      }
      setResult(data as HedgeResponse);
      setStep("hedges");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoadingHedges(false);
    }
  }

  return (
    <>
      <section className={`hero-split${step !== "pick" ? " hero-split-compact" : ""}`}>
        <div className="hero-brand">
          <ShieldLogo size="lg" className="hero-logo" />
          <h1>
            <span className="headline-line">Protect Your Business</span>
            <span className="headline-line">From Any Risk.</span>
          </h1>
        </div>

        <div className="panel hero-form">
          {step === "pick" && (
            <form className="hedge-form" onSubmit={handleSeeRisks}>
              <div className="mode-toggle" role="group" aria-label="Business mode">
                <button
                  type="button"
                  className={mode === "smb" ? "mode-btn mode-btn-active" : "mode-btn"}
                  onClick={() => switchMode("smb")}
                  disabled={loadingRisks}
                >
                  SMB
                </button>
                <button
                  type="button"
                  className={mode === "enterprise" ? "mode-btn mode-btn-active" : "mode-btn"}
                  onClick={() => switchMode("enterprise")}
                  disabled={loadingRisks}
                >
                  Enterprise
                </button>
              </div>

              <label className="field">
                <span>{mode === "enterprise" ? "Company" : "Line of business"}</span>
                <input
                  required
                  minLength={2}
                  list="business-lines"
                  value={businessLine}
                  onChange={(e) => setBusinessLine(e.target.value)}
                  placeholder={
                    mode === "enterprise"
                      ? "Apple, Microsoft, Salesforce"
                      : "Car Wash, Trucking, Ice Cream"
                  }
                  autoComplete="organization-title"
                  disabled={loadingRisks}
                />
                <datalist id="business-lines">
                  {suggestions.map((label) => (
                    <option key={label} value={label} />
                  ))}
                </datalist>
              </label>

              <label className="field">
                <span>Dollars to protect</span>
                <input
                  required
                  inputMode="numeric"
                  value={notional}
                  onChange={(e) => setNotional(formatMoneyInput(e.target.value))}
                  placeholder={mode === "enterprise" ? "1,000,000,000" : "5,000"}
                  disabled={loadingRisks}
                />
              </label>

              <div className="field-row">
                {mode === "smb" && (
                  <label className="field">
                    <span>Location</span>
                    <input
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="NYC"
                      disabled={loadingRisks}
                    />
                  </label>
                )}
                <label className="field">
                  <span>Horizon (Months)</span>
                  <select
                    value={horizon}
                    onChange={(e) => setHorizon(e.target.value)}
                    required
                    disabled={loadingRisks}
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        {m} {m === 1 ? "month" : "months"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <button type="submit" className="cta" disabled={loadingRisks}>
                {loadingRisks ? "Finding Risks…" : "Show Risks"}
              </button>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
            </form>
          )}

          {step === "risks" && risks && (
            <div className="demo-step">
              <p className="eyebrow">Step 2 · Risks</p>
              <h2 className="demo-step-title">What Risks Are You Exposed To?</h2>
              <ul className="risk-list demo-risks">
                {risks.risks.map((r) => (
                  <li key={r.name}>
                    <div className="risk-title">
                      <strong>{r.name}</strong>
                      <span className={`sev sev-${r.severity}`}>{r.severity}</span>
                    </div>
                    <p>{r.description || r.hurtIf}</p>
                  </li>
                ))}
              </ul>
              <div className="demo-actions">
                <button type="button" className="ghost" onClick={startOver} disabled={loadingHedges}>
                  Back
                </button>
                <button
                  type="button"
                  className="cta"
                  onClick={handleShowHedges}
                  disabled={loadingHedges}
                >
                  {loadingHedges ? "Matching Markets…" : "Show Hedges"}
                </button>
              </div>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}

          {step === "hedges" && result && (
            <div className="demo-step">
              <p className="eyebrow">Step 3 · Protection</p>
              <h2 className="demo-step-title">Contracts that pay when those risks hit</h2>
              <p className="overview">Sized to about ${moneyLabel(notional)}.</p>
              <div className="demo-actions">
                <button type="button" className="ghost" onClick={() => setStep("risks")}>
                  Back to Risks
                </button>
                <button type="button" className="ghost" onClick={startOver}>
                  Start Over
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {step === "hedges" && result && (
        <div id="results" className="demo-hedges">
          <HedgeResults result={result} />
        </div>
      )}
    </>
  );
}
