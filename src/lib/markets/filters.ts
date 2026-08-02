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
