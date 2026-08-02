"use client";

import { useState, type FormEvent } from "react";

export type HedgeFormValues = {
  business: string;
  notional: number;
  location?: string;
  horizon?: string;
};

type Props = {
  onSubmit: (values: HedgeFormValues) => void;
  loading: boolean;
};

const HORIZON_OPTIONS = Array.from({ length: 24 }, (_, i) => i + 1);

export function HedgeForm({ onSubmit, loading }: Props) {
  const [business, setBusiness] = useState("");
  const [notional, setNotional] = useState("");
  const [location, setLocation] = useState("");
  const [horizonMonths, setHorizonMonths] = useState("1");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const amount = Number(notional.replace(/[,$]/g, ""));
    const months = Number(horizonMonths);
    onSubmit({
      business: business.trim(),
      notional: amount,
      location: location.trim() || undefined,
      horizon: Number.isFinite(months) && months > 0 ? `${months} month${months === 1 ? "" : "s"}` : undefined,
    });
  }

  return (
    <form id="hedge-form" onSubmit={handleSubmit} className="hedge-form">
      <label className="field">
        <span>What does your business do?</span>
        <textarea
          required
          minLength={10}
          rows={4}
          value={business}
          onChange={(e) => setBusiness(e.target.value)}
          placeholder="e.g. Ice cream shop that loses 20% of revenue when temp is below 50 F."
        />
      </label>

      <label className="field">
        <span>Dollars to protect</span>
        <input
          required
          inputMode="decimal"
          value={notional}
          onChange={(e) => setNotional(e.target.value)}
          placeholder="$1000"
        />
      </label>

      <div className="field-row">
        <label className="field">
          <span>Location</span>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. NYC"
          />
        </label>
        <label className="field">
          <span>Horizon (Months)</span>
          <select
            value={horizonMonths}
            onChange={(e) => setHorizonMonths(e.target.value)}
            required
          >
            {HORIZON_OPTIONS.map((months) => (
              <option key={months} value={months}>
                {months} {months === 1 ? "month" : "months"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <button type="submit" className="cta" disabled={loading}>
        {loading ? "Scanning Kalshi markets…" : "Find my hedge"}
      </button>
    </form>
  );
}
