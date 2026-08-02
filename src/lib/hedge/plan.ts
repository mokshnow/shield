import type { HedgeResponse } from "./pipeline";

export type ShareablePlan = {
  v: 1;
  createdAt: string;
  business: string;
  location?: string;
  horizon?: string;
  notional: number;
  risks: {
    name: string;
    description: string;
    severity: string;
  }[];
  hedges: {
    title: string;
    matchedRisk: string;
    side: string;
    contracts: number;
    askPrice: number;
    estimatedCost: number;
    payoutIfWins: number;
    netIfWins: number;
    paysWhen: string;
    kalshiUrl: string;
    closeTime: string;
  }[];
  totalCost: number;
};

export function buildShareablePlan(input: {
  business: string;
  notional: number;
  location?: string;
  horizon?: string;
  result: HedgeResponse;
}): ShareablePlan {
  const hedges = input.result.recommendations.map((r) => ({
    title: r.title,
    matchedRisk: r.matchedRisk,
    side: r.side,
    contracts: r.contracts,
    askPrice: r.askPrice,
    estimatedCost: r.estimatedCost,
    payoutIfWins: r.payoutIfWins,
    netIfWins: r.netIfWins,
    paysWhen: r.paysWhen,
    kalshiUrl: r.kalshiUrl,
    closeTime: r.closeTime,
  }));

  return {
    v: 1,
    createdAt: new Date().toISOString(),
    business: input.business.trim(),
    location: input.location?.trim() || undefined,
    horizon: input.horizon?.trim() || undefined,
    notional: input.notional,
    risks: input.result.risks.map((r) => ({
      name: r.name,
      description: r.description,
      severity: r.severity,
    })),
    hedges,
    totalCost: round2(hedges.reduce((sum, h) => sum + h.estimatedCost, 0)),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isShareablePlan(value: unknown): value is ShareablePlan {
  if (!value || typeof value !== "object") return false;
  const p = value as ShareablePlan;
  return (
    p.v === 1 &&
    typeof p.business === "string" &&
    typeof p.notional === "number" &&
    Array.isArray(p.risks) &&
    Array.isArray(p.hedges)
  );
}
