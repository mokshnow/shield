import type { GetEventsResponse, GetMarketsResponse, KalshiEvent, KalshiMarket } from "./types";

const DEFAULT_BASE = "https://external-api.kalshi.com/trade-api/v2";

function baseUrl(): string {
  return process.env.KALSHI_API_BASE?.replace(/\/$/, "") || DEFAULT_BASE;
}

async function getJson<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const url = new URL(`${baseUrl()}${path}`);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Kalshi ${path} failed (${response.status}): ${body.slice(0, 200)}`);
  }

  return response.json() as Promise<T>;
}

export async function fetchOpenMarketsPage(options: {
  limit?: number;
  cursor?: string;
  seriesTicker?: string;
  excludeMve?: boolean;
}): Promise<GetMarketsResponse> {
  return getJson<GetMarketsResponse>("/markets", {
    status: "open",
    limit: options.limit ?? 200,
    cursor: options.cursor,
    series_ticker: options.seriesTicker,
    mve_filter: options.excludeMve === false ? undefined : "exclude",
  });
}

export async function fetchOpenEventsPage(options: {
  limit?: number;
  cursor?: string;
  withNestedMarkets?: boolean;
}): Promise<GetEventsResponse> {
  return getJson<GetEventsResponse>("/events", {
    status: "open",
    limit: options.limit ?? 100,
    cursor: options.cursor,
    with_nested_markets: options.withNestedMarkets === false ? "false" : "true",
  });
}

/** Paginate open events (with nested markets) up to maxEvents. */
export async function fetchOpenEvents(maxEvents = 400): Promise<KalshiEvent[]> {
  const events: KalshiEvent[] = [];
  let cursor: string | undefined;

  while (events.length < maxEvents) {
    const page = await fetchOpenEventsPage({
      limit: Math.min(200, maxEvents - events.length),
      cursor,
      withNestedMarkets: true,
    });
    events.push(...page.events);
    if (!page.cursor || page.events.length === 0) break;
    cursor = page.cursor;
  }

  return events;
}

export async function fetchAllSeries(): Promise<
  { ticker: string; title: string; category?: string; frequency?: string; tags?: string[] }[]
> {
  const data = await getJson<{
    series: { ticker: string; title: string; category?: string; frequency?: string; tags?: string[] }[];
  }>("/series", { limit: 20000 });
  return data.series || [];
}

export async function fetchMarket(ticker: string): Promise<KalshiMarket> {
  const data = await getJson<{ market: KalshiMarket }>(`/markets/${encodeURIComponent(ticker)}`);
  return data.market;
}

export type LiveQuote = {
  ticker: string;
  yesAsk: number;
  noAsk: number;
  yesBid: number;
  noBid: number;
  lastPrice: number;
  volume: number;
  openInterest: number;
  closeTime: string;
  status: string;
};

/** Fetch current quotes for tickers in parallel (used on every hedge run). */
export async function fetchLiveQuotes(tickers: string[]): Promise<Map<string, LiveQuote>> {
  const unique = [...new Set(tickers.filter(Boolean))];
  const settled = await Promise.all(
    unique.map(async (ticker) => {
      try {
        const m = await fetchMarket(ticker);
        return {
          ticker,
          yesAsk: parseDollars(m.yes_ask_dollars),
          noAsk: parseDollars(m.no_ask_dollars),
          yesBid: parseDollars(m.yes_bid_dollars),
          noBid: parseDollars(m.no_bid_dollars),
          lastPrice: parseDollars(m.last_price_dollars),
          volume: parseCount(m.volume_fp),
          openInterest: parseCount(m.open_interest_fp),
          closeTime: m.close_time,
          status: m.status,
        } satisfies LiveQuote;
      } catch {
        return null;
      }
    }),
  );

  const map = new Map<string, LiveQuote>();
  for (const quote of settled) {
    if (quote) map.set(quote.ticker, quote);
  }
  return map;
}

export function parseDollars(value: string | undefined | null): number {
  if (!value) return 0;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

export function parseCount(value: string | undefined | null): number {
  if (!value) return 0;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

export function kalshiMarketUrl(ticker: string, eventTicker?: string): string {
  const series = eventTicker?.split("-")[0]?.toLowerCase() || ticker.split("-")[0]?.toLowerCase();
  if (series && eventTicker) {
    return `https://kalshi.com/markets/${series}/${eventTicker.toLowerCase()}/${ticker.toLowerCase()}`;
  }
  return `https://kalshi.com/markets/${ticker.toLowerCase()}`;
}
