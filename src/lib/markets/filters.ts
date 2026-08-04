/** Multi-leg / combo contracts (e.g. hike AND dissents) confuse users — skip them. */
export function isConfusingComboMarket(market: {
  title: string;
  ticker: string;
  seriesTicker?: string;
}): boolean {
  const series = (market.seriesTicker || "").toUpperCase();
  const ticker = market.ticker.toUpperCase();
  const title = market.title.toLowerCase();
  if (series.includes("COMBO") || ticker.includes("FEDCOMBO") || ticker.includes("COMBO")) {
    return true;
  }
  if (/\band\b/.test(title) && /(dissent|combo|both|and dissent)/i.test(title)) {
    return true;
  }
  if (/federal funds rate decision be .+ and /i.test(title)) {
    return true;
  }
  return false;
}

/**
 * Rare "hike/cut by more than 25bps" buckets confuse users — the Fed almost always
 * moves in 25bps steps. Kalshi tickers use -H26 / -C26 for the >25bps outcomes.
 */
export function isConfusingMegaHikeMarket(market: {
  title: string;
  ticker: string;
  yesSubTitle?: string;
}): boolean {
  const ticker = market.ticker.toUpperCase();
  // KXFEDDECISION-26SEP-H26 / -C26 = move by more than 25bps
  if (/-(H|C)26(?:$|-)/.test(ticker)) return true;

  const hay = `${market.title} ${market.yesSubTitle || ""} ${market.ticker}`.toLowerCase();
  return (
    />\s*25\s*bps/.test(hay) ||
    /more than\s*25\s*bps/.test(hay) ||
    /(?:hike|cut)\s*(?:by\s*)?>\s*25/.test(hay) ||
    /fed (?:hike|cut)\s*>\s*25/.test(hay)
  );
}

/** Near-certain prices leave almost no hedge payoff — skip ~1¢ / ~99¢ markets. */
export function isNearSettledMarket(yesAsk: number, noAsk: number): boolean {
  const prices = [yesAsk, noAsk].filter((p) => Number.isFinite(p) && p > 0);
  if (prices.length === 0) return false;
  return prices.some((p) => isPoorHedgeAsk(p));
}

/** True when the ask the user would pay leaves almost no hedge payoff. */
export function isPoorHedgeAsk(ask: number): boolean {
  return !Number.isFinite(ask) || ask <= 0 || ask <= 0.12 || ask >= 0.88;
}

export function shouldSkipMarket(market: {
  title: string;
  ticker: string;
  seriesTicker?: string;
  yesSubTitle?: string;
  yesAsk?: number;
  noAsk?: number;
}): boolean {
  if (isConfusingComboMarket(market)) return true;
  if (isConfusingMegaHikeMarket(market)) return true;
  if (
    typeof market.yesAsk === "number" &&
    typeof market.noAsk === "number" &&
    isNearSettledMarket(market.yesAsk, market.noAsk)
  ) {
    return true;
  }
  return false;
}

/** Fed funds level markets (not decision/hike buckets) — show live EFFR context. */
export function isFedFundsLevelMarket(market: {
  title: string;
  ticker: string;
  seriesTicker?: string;
  yesSubTitle?: string;
}): boolean {
  const hay = `${market.title} ${market.yesSubTitle || ""} ${market.ticker} ${market.seriesTicker || ""}`.toLowerCase();
  if (/feddecision|fed hike|fed holds|rate hike|rate cut|fomc decision/.test(hay)) {
    return false;
  }
  return /fed funds|federal funds|effr|kxffr|\bkxfed\b/.test(hay);
}
