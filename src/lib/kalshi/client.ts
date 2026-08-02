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
    next: { revalidate: 0 },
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
