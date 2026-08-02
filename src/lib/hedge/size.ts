export type Side = "yes" | "no";

export type SizeResult = {
  contracts: number;
  askPrice: number;
  estimatedCost: number;
  payoutIfWins: number;
  netIfWins: number;
  maxLoss: number;
};

/**
 * Size a Kalshi binary hedge so gross payout ≈ notional when the chosen side wins.
 * Each winning contract pays $1 by default; cost ≈ contracts × ask.
 */
export function sizeBinaryHedge(input: {
  notional: number;
  side: Side;
  yesAsk: number;
  noAsk: number;
  notionalPerContract?: number;
}): SizeResult {
  const payoutPer = input.notionalPerContract ?? 1;
  const price =
    input.side === "yes" ? clampPrice(input.yesAsk) : clampPrice(input.noAsk);
  const contracts = Math.max(1, Math.round(input.notional / payoutPer));
  const estimatedCost = round2(contracts * price);
  const payoutIfWins = round2(contracts * payoutPer);

  return {
    contracts,
    askPrice: price,
    estimatedCost,
    payoutIfWins,
    netIfWins: round2(payoutIfWins - estimatedCost),
    maxLoss: estimatedCost,
  };
}

function clampPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0.5;
  return Math.min(0.99, Math.max(0.01, price));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
