type EffrQuote = {
  rate: number;
  asOf: string;
};

let cache: (EffrQuote & { fetchedAt: number }) | null = null;
const CACHE_MS = 6 * 60 * 60 * 1000;

/**
 * Latest Effective Federal Funds Rate (EFFR) from FRED's public CSV.
 * Used only for UI context on Fed funds hedges — not for trading.
 */
export async function getCurrentEffr(): Promise<EffrQuote | null> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_MS) {
    return { rate: cache.rate, asOf: cache.asOf };
  }

  try {
    const res = await fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=EFFR", {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "text/csv" },
    });
    if (!res.ok) return cache ? { rate: cache.rate, asOf: cache.asOf } : null;

    const text = await res.text();
    const lines = text.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 1; i--) {
      const line = lines[i]!.trim();
      if (!line || line.startsWith("#")) continue;
      const [date, value] = line.split(",");
      const rate = Number.parseFloat((value || "").trim());
      if (!date || !Number.isFinite(rate)) continue;
      const quote = { rate, asOf: date.trim(), fetchedAt: Date.now() };
      cache = quote;
      return { rate: quote.rate, asOf: quote.asOf };
    }
  } catch {
    // Fall through to stale cache
  }

  return cache ? { rate: cache.rate, asOf: cache.asOf } : null;
}

export function formatEffrContext(quote: EffrQuote): string {
  const pct = quote.rate.toFixed(2);
  const asOf = formatEffrDate(quote.asOf);
  return asOf
    ? `Fed funds rate now: ${pct}% (as of ${asOf})`
    : `Fed funds rate now: ${pct}%`;
}

function formatEffrDate(iso: string): string {
  const d = Date.parse(`${iso}T12:00:00Z`);
  if (!Number.isFinite(d)) return "";
  return new Date(d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
