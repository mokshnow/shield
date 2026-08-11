import { promises as fs } from "fs";
import path from "path";
import {
  fetchAllSeries,
  fetchOpenEvents,
  fetchOpenMarketsPage,
  parseCount,
  parseDollars,
} from "@/lib/kalshi/client";
import { cleanKalshiText, kalshiDisplayTitle } from "@/lib/kalshi/titles";
import { cacheDir } from "@/lib/dataPath";
import type { IndexedMarket, MarketIndex } from "./types";

function getCacheDir(): string {
  return cacheDir();
}

function getIndexPath(): string {
  return path.join(getCacheDir(), "market-index.json");
}

/** Categories useful for business hedging. Sports/entertainment are noisy. */
const HEDGE_CATEGORIES = new Set([
  "Economics",
  "Financials",
  "Climate and Weather",
  "Politics",
  "Elections",
  "World",
  "Science and Technology",
  "Social",
  "Companies",
  "Health",
  "Commodities",
  "Crypto",
]);

/** Always try these series first — SMB staples (weather/commodities/fuel) before Fed/macro. */
const PRIORITY_SERIES: { ticker: string; category: string; title: string }[] = [
  // Weather / climate (foot traffic) — multi-city rain where Kalshi lists it
  { ticker: "KXRAINNYCM", category: "Climate and Weather", title: "Monthly rain in New York" },
  { ticker: "RAINNYCM", category: "Climate and Weather", title: "Monthly rain in New York" },
  { ticker: "KXRAINDNYC", category: "Climate and Weather", title: "Daily rain in NYC" },
  { ticker: "KXRAINNYC", category: "Climate and Weather", title: "NYC rain" },
  { ticker: "KXRAINAUSM", category: "Climate and Weather", title: "Rain Austin" },
  { ticker: "KXRAINLAXM", category: "Climate and Weather", title: "Rain Los Angeles" },
  { ticker: "KXRAINCHIM", category: "Climate and Weather", title: "Rain Chicago" },
  { ticker: "KXRAINMIAM", category: "Climate and Weather", title: "Rain Miami" },
  { ticker: "KXRAINMIA", category: "Climate and Weather", title: "Miami rain" },
  { ticker: "KXRAINSEA", category: "Climate and Weather", title: "Seattle rain" },
  { ticker: "KXRAINSEAM", category: "Climate and Weather", title: "Rain Seattle" },
  { ticker: "KXRAINDALM", category: "Climate and Weather", title: "Rain Dallas" },
  { ticker: "KXRAINHOU", category: "Climate and Weather", title: "Houston rain" },
  { ticker: "KXRAINHOUM", category: "Climate and Weather", title: "Rain Houston" },
  { ticker: "KXRAINDENM", category: "Climate and Weather", title: "Rain Denver" },
  { ticker: "KXRAINSFOM", category: "Climate and Weather", title: "Rain San Francisco" },
  { ticker: "KXRAINNO", category: "Climate and Weather", title: "New Orleans rain" },
  { ticker: "KXHIGHNY", category: "Climate and Weather", title: "Highest temperature in NYC" },
  { ticker: "KXLOWTNYC", category: "Climate and Weather", title: "Lowest temperature in NYC" },
  { ticker: "HIGHAUS", category: "Climate and Weather", title: "Highest temperature in Austin" },
  { ticker: "KXHIGHTATL", category: "Climate and Weather", title: "Atlanta max temperature" },
  { ticker: "HIGHCHI", category: "Climate and Weather", title: "Highest temperature in Chicago" },
  { ticker: "HIGHMIA", category: "Climate and Weather", title: "Highest temperature in Miami" },
  { ticker: "KXHIGHTLAX", category: "Climate and Weather", title: "Los Angeles high temperature" },
  { ticker: "KXLOWTLAX", category: "Climate and Weather", title: "Los Angeles low temperature" },
  { ticker: "LOWLAX", category: "Climate and Weather", title: "Lowest temperature in Los Angeles" },
  { ticker: "HIGHLA", category: "Climate and Weather", title: "Highest temperature in Los Angeles" },
  { ticker: "KXHURCOASTTEX", category: "Climate and Weather", title: "Hurricane hits coastal Texas" },
  { ticker: "KXHURCMAJ", category: "Climate and Weather", title: "Number of major hurricanes" },
  // Commodities / energy / fuel (input costs)
  { ticker: "KXCOFFEEMON", category: "Commodities", title: "Coffee monthly" },
  { ticker: "KXEGGS", category: "Economics", title: "Egg prices" },
  { ticker: "KXEGGPRICEM", category: "Economics", title: "Egg prices monthly" },
  { ticker: "KXCOCOAMON", category: "Commodities", title: "Cocoa monthly" },
  { ticker: "KXWHEATW", category: "Commodities", title: "Wheat weekly" },
  { ticker: "KXWHEAT", category: "Economics", title: "Average wheat price" },
  { ticker: "KXNATGASMON", category: "Commodities", title: "Natural gas monthly" },
  { ticker: "KXNATGASW", category: "Commodities", title: "Natural gas weekly" },
  { ticker: "KXAAAGASW", category: "Economics", title: "US gas price weekly" },
  { ticker: "KXAAAGASD", category: "Economics", title: "US gas price daily" },
  { ticker: "KXDIESELD", category: "Economics", title: "Diesel daily" },
  { ticker: "KXDIESELW", category: "Economics", title: "Diesel weekly" },
  { ticker: "KXBRENTMON", category: "Commodities", title: "Brent monthly" },
  { ticker: "KXBRENTW", category: "Commodities", title: "Brent weekly" },
  { ticker: "KXBRENTD", category: "Commodities", title: "Brent daily" },
  { ticker: "KXWTI", category: "Commodities", title: "WTI oil" },
  { ticker: "KXWTIW", category: "Commodities", title: "WTI weekly" },
  { ticker: "KXWTIMONTHLY", category: "Commodities", title: "WTI monthly" },
  { ticker: "KXCORNMON", category: "Commodities", title: "Corn monthly" },
  { ticker: "KXGOLDMON", category: "Commodities", title: "Gold monthly" },
  { ticker: "KXGOLDW", category: "Commodities", title: "Gold weekly" },
  { ticker: "KXGOLDD", category: "Commodities", title: "Gold daily" },
  { ticker: "KXSILVERMON", category: "Commodities", title: "Silver monthly" },
  { ticker: "KXCOPPERMON", category: "Commodities", title: "Copper monthly" },
  { ticker: "KXCOPPERW", category: "Commodities", title: "Copper weekly" },
  // Near-term Fed / rates (only when business has rate exposure)
  { ticker: "KXFEDDECISION", category: "Economics", title: "Fed meeting decision" },
  { ticker: "KXFED", category: "Economics", title: "Fed funds rate after meeting" },
  { ticker: "KXFEDHIKE", category: "Economics", title: "Next Fed rate hike" },
  { ticker: "KXEFFR", category: "Economics", title: "Effective federal funds rate" },
  { ticker: "KXRATECUT", category: "Economics", title: "Fed rate cut" },
  { ticker: "RATECUT", category: "Economics", title: "Fed rate cut" },
  { ticker: "FEDRATEMIN", category: "Economics", title: "How low will the Fed rate go" },
  { ticker: "KXRECSSNBER", category: "Economics", title: "NBER recession" },
  { ticker: "KXNBERRECESSQ", category: "Economics", title: "Next recession start quarter" },
  { ticker: "KXIMFRECESS", category: "Economics", title: "IMF global recession" },
  { ticker: "KXCPI", category: "Economics", title: "Monthly CPI rise" },
  { ticker: "KXECONSTATCPI", category: "Economics", title: "CPI month-over-month" },
  { ticker: "KXCPICOREA", category: "Economics", title: "Core CPI annually" },
  { ticker: "KXCPICOREYOY", category: "Economics", title: "Core CPI year-over-year" },
  { ticker: "KXPCECORE", category: "Economics", title: "Core PCE inflation" },
  { ticker: "KXUSCPIYEAR", category: "Economics", title: "US headline CPI year" },
  { ticker: "KXGDP", category: "Economics", title: "US real GDP growth" },
  { ticker: "KXGDPUSMIN", category: "Economics", title: "Negative US GDP growth" },
  { ticker: "KXU3", category: "Economics", title: "US unemployment rate" },
  { ticker: "KXU3MAX", category: "Economics", title: "Unemployment max" },
  { ticker: "KXRETAIL", category: "Economics", title: "US retail sales growth" },
  // FX / foreign currency
  { ticker: "KXEURUSD", category: "Financials", title: "EUR/USD" },
  { ticker: "KXUSDJPY", category: "Financials", title: "USD/JPY" },
  { ticker: "KXGBPUSD", category: "Financials", title: "GBP/USD" },
  { ticker: "KXAUDUSD", category: "Financials", title: "AUD/USD" },
  { ticker: "KXEURUSDH", category: "Financials", title: "EUR/USD over/under" },
  { ticker: "KXUSDJPYH", category: "Financials", title: "USD/JPY over/under" },
  { ticker: "FXEURO", category: "Economics", title: "Euro/USD exchange rate" },
  { ticker: "FXPESO", category: "Economics", title: "USD/Mexican peso" },
  { ticker: "JPY", category: "Economics", title: "USD/JPY exchange rate" },
  { ticker: "KXCNY", category: "Economics", title: "USD/RMB exchange rate" },
];

const STALE_MS = 60 * 60 * 1000; // 1 hour

const SERIES_USEFUL_RE =
  /temp|heat|hurricane|storm|rain|precip|recession|unemployment|jobless|layoff|retail sales|consumer|cpi|inflation|fed rate|fed hike|fed decision|fomc|effr|rate cut|rate hike|federal funds|gdp|oil|gas|brent|wti|crude|gold|silver|copper|coffee|corn|natural gas|diesel|gasoline|eur\/?usd|usd\/?jpy|gbp\/?usd|aud\/?usd|fx|forex|exchange rate|currency|peso|yen|euro/;

let memoryIndex: MarketIndex | null = null;

function toIndexed(
  market: {
    ticker: string;
    event_ticker: string;
    title?: string;
    yes_sub_title: string;
    no_sub_title: string;
    close_time: string;
    yes_bid_dollars: string;
    yes_ask_dollars: string;
    no_bid_dollars: string;
    no_ask_dollars: string;
    last_price_dollars: string;
    volume_fp: string;
    volume_24h_fp: string;
    open_interest_fp: string;
    rules_primary?: string;
  },
  event: { title: string; category?: string; series_ticker?: string },
): IndexedMarket {
  const category = event.category || "Unknown";
  const yesSub = cleanKalshiText(market.yes_sub_title || "");
  const noSub = cleanKalshiText(market.no_sub_title || "");
  const marketTitle = cleanKalshiText(market.title || "");
  const eventTitle = cleanKalshiText(event.title || "");
  const title = kalshiDisplayTitle({
    marketTitle: market.title,
    eventTitle: event.title,
    yesSubTitle: yesSub,
  });
  const embedText = [title, marketTitle, yesSub, noSub, category, eventTitle, market.rules_primary?.slice(0, 280) || ""]
    .filter(Boolean)
    .join(" | ");

  return {
    ticker: market.ticker,
    eventTicker: market.event_ticker,
    seriesTicker: event.series_ticker,
    title,
    yesSubTitle: yesSub,
    noSubTitle: noSub,
    category,
    eventTitle: eventTitle || title,
    closeTime: market.close_time,
    yesBid: parseDollars(market.yes_bid_dollars),
    yesAsk: parseDollars(market.yes_ask_dollars),
    noBid: parseDollars(market.no_bid_dollars),
    noAsk: parseDollars(market.no_ask_dollars),
    lastPrice: parseDollars(market.last_price_dollars),
    volume: parseCount(market.volume_fp),
    volume24h: parseCount(market.volume_24h_fp),
    openInterest: parseCount(market.open_interest_fp),
    rulesPrimary: market.rules_primary,
    embedText,
  };
}

async function resolvePrioritySeries(): Promise<{ ticker: string; category: string; title: string }[]> {
  const byTicker = new Map(PRIORITY_SERIES.map((s) => [s.ticker, s]));
  try {
    const all = await fetchAllSeries();
    for (const s of all) {
      const category = s.category || "";
      if (!HEDGE_CATEGORIES.has(category)) continue;
      const blob = `${s.ticker} ${s.title} ${(s.tags || []).join(" ")}`.toLowerCase();
      // Require keyword match — do not pull every Economics series (rate-limits sync)
      if (!SERIES_USEFUL_RE.test(blob)) continue;
      if (!byTicker.has(s.ticker)) {
        byTicker.set(s.ticker, {
          ticker: s.ticker,
          category: category || "Unknown",
          title: s.title,
        });
      }
    }
  } catch {
    // fall back to static list
  }

  const staticTickers = new Set(PRIORITY_SERIES.map((s) => s.ticker));
  const extras = [...byTicker.values()].filter((s) => !staticTickers.has(s.ticker)).slice(0, 24);
  return [...PRIORITY_SERIES, ...extras];
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchSeriesMarketsWithRetry(seriesTicker: string, attempts = 4) {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchOpenMarketsPage({
        limit: 200,
        seriesTicker,
        excludeMve: true,
      });
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!/429|too many requests/i.test(message) || i === attempts - 1) throw error;
      await sleep(400 * (i + 1) * (i + 1));
    }
  }
  throw lastError;
}

async function ingestSeriesMarkets(
  seriesList: { ticker: string; category: string; title: string }[],
  ingest: (
    market: Parameters<typeof toIndexed>[0] & { status?: string },
    event: { title: string; category?: string; series_ticker?: string },
  ) => void,
) {
  // Priority static series first (lower concurrency), then extras
  const staticCount = PRIORITY_SERIES.length;
  const batches = [
    { items: seriesList.slice(0, staticCount), concurrency: 3 },
    { items: seriesList.slice(staticCount), concurrency: 2 },
  ];

  for (const batchGroup of batches) {
    const { items, concurrency } = batchGroup;
    for (let i = 0; i < items.length; i += concurrency) {
      const batch = items.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async (series) => {
          try {
            const page = await fetchSeriesMarketsWithRetry(series.ticker);
            for (const market of page.markets) {
              ingest(market, {
                // Prefer the contract's own title so we don't show generic series names
                title: market.title || series.title,
                category: series.category,
                series_ticker: series.ticker,
              });
            }
          } catch {
            // Series may not have open markets, or may still be rate-limited
          }
        }),
      );
      await sleep(120);
    }
  }
}

export async function syncMarketIndex(options?: {
  maxEvents?: number;
  force?: boolean;
}): Promise<MarketIndex> {
  if (!options?.force) {
    const existing = await loadMarketIndex();
    if (existing && Date.now() - Date.parse(existing.syncedAt) < STALE_MS) {
      return existing;
    }
  }

  const byTicker = new Map<string, IndexedMarket>();

  const ingest = (
    market: Parameters<typeof toIndexed>[0] & { status?: string },
    event: { title: string; category?: string; series_ticker?: string },
  ) => {
    if (market.status && !["active", "open", "initialized"].includes(market.status)) {
      return;
    }
    const volume = parseCount(market.volume_fp);
    const oi = parseCount(market.open_interest_fp);
    const yesAsk = parseDollars(market.yes_ask_dollars);
    const noAsk = parseDollars(market.no_ask_dollars);
    if (volume <= 0 && oi <= 0 && yesAsk <= 0 && noAsk <= 0) return;
    byTicker.set(market.ticker, toIndexed(market, event));
  };

  // Ingest high-value series BEFORE bulk events so short-term Fed markets survive rate limits
  const seriesList = await resolvePrioritySeries();
  await ingestSeriesMarkets(seriesList, ingest);

  try {
    const events = await fetchOpenEvents(options?.maxEvents ?? 200);
    for (const event of events) {
      const category = event.category || "Unknown";
      if (!HEDGE_CATEGORIES.has(category) && category !== "Unknown") continue;
      for (const market of event.markets || []) {
        if (!byTicker.has(market.ticker)) {
          ingest(market, event);
        }
      }
    }
  } catch {
    // Events pagination can 429; priority series above are enough for hedging demos
  }

  const markets = [...byTicker.values()];
  const liquidity = (m: IndexedMarket) => m.volume + m.openInterest * 2 + m.volume24h;
  const daysOut = (m: IndexedMarket) => {
    const close = Date.parse(m.closeTime);
    return Number.isFinite(close) ? (close - Date.now()) / (1000 * 60 * 60 * 24) : Number.POSITIVE_INFINITY;
  };

  // Prefer nearer settlements when ranking within the same liquidity band
  markets.sort((a, b) => {
    const liq = liquidity(b) - liquidity(a);
    if (Math.abs(liq) > 50) return liq;
    return daysOut(a) - daysOut(b);
  });

  const prioritySeries = new Set(seriesList.map((s) => s.ticker));
  const priority = markets.filter(
    (m) =>
      (m.seriesTicker && prioritySeries.has(m.seriesTicker)) ||
      [...prioritySeries].some((s) => m.eventTicker.startsWith(`${s}-`) || m.ticker.startsWith(`${s}-`)),
  );
  const prioritySet = new Set(priority.map((m) => m.ticker));
  const shortDated = markets.filter((m) => !prioritySet.has(m.ticker) && daysOut(m) <= 180);
  const rest = markets.filter((m) => !prioritySet.has(m.ticker) && daysOut(m) > 180);
  // Keep priority + near-term markets first so multi-year series don't crowd them out
  const trimmed = [...priority, ...shortDated, ...rest].slice(0, 1500);

  const index: MarketIndex = {
    syncedAt: new Date().toISOString(),
    markets: trimmed,
  };

  await fs.mkdir(getCacheDir(), { recursive: true });
  await fs.writeFile(getIndexPath(), JSON.stringify(index), "utf8");
  memoryIndex = index;
  return index;
}

export async function loadMarketIndex(): Promise<MarketIndex | null> {
  if (memoryIndex) return memoryIndex;

  try {
    const raw = await fs.readFile(getIndexPath(), "utf8");
    const parsed = JSON.parse(raw) as MarketIndex;
    memoryIndex = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export async function ensureMarketIndex(): Promise<MarketIndex> {
  const existing = await loadMarketIndex();
  if (existing && existing.markets.length > 0) {
    const hasMarkdownTitles = existing.markets.some((m) => m.title.includes("**"));
    if (!hasMarkdownTitles) {
      const fresh = Date.now() - Date.parse(existing.syncedAt) < STALE_MS;
      // Never block hedge/demo on a full Kalshi re-sync — refresh in background if stale
      if (!fresh) {
        void syncMarketIndex({ force: true }).catch(() => undefined);
      }
      return existing;
    }
  }
  return syncMarketIndex({ force: true });
}

export async function saveMarketIndex(index: MarketIndex): Promise<void> {
  await fs.mkdir(getCacheDir(), { recursive: true });
  await fs.writeFile(getIndexPath(), JSON.stringify(index), "utf8");
  memoryIndex = index;
}
