import { getEmbedModel, getLlmClient } from "@/lib/ai/client";
import {
  hasInternationalExposure,
  isDemandMarket,
  isForeignCountryMacroMarket,
  isFxMarket,
  isFuelMarket,
  isRatesMarket,
  isUsDomesticContext,
  isUsMacroMarket,
  marketMatchesRisk,
} from "@/lib/hedge/explain";
import { ensureMarketIndex, saveMarketIndex } from "./index";
import { shouldSkipMarket } from "./filters";
import {
  filterWeatherByLocation,
  hubHasRainSeries,
  isRainMarket,
  isWrongCityRainMarket,
  marketMatchesHub,
  resolveWeatherHub,
  weatherLocationScore,
} from "./locations";
import {
  horizonFitScore,
  isWithinHorizonSlack,
  parseHorizonMonths,
} from "./horizon";
import type { IndexedMarket, MarketIndex } from "./types";

async function embedTexts(texts: string[]): Promise<number[][]> {
  const client = getLlmClient();
  const model = getEmbedModel();
  const vectors: number[][] = [];
  const batchSize = 64;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const response = await client.embeddings.create({
      model,
      input: batch,
    });
    const ordered = [...response.data].sort((a, b) => a.index - b.index);
    for (const row of ordered) {
      vectors.push(row.embedding);
    }
  }

  return vectors;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export async function ensureEmbeddings(index?: MarketIndex): Promise<MarketIndex> {
  const current = index ?? (await ensureMarketIndex());
  const embeddings = { ...(current.embeddings || {}) };
  const missing = current.markets.filter((m) => !embeddings[m.ticker]);

  if (missing.length === 0) {
    return current;
  }

  const vectors = await embedTexts(missing.map((m) => m.embedText));
  missing.forEach((market, i) => {
    embeddings[market.ticker] = vectors[i]!;
  });

  const updated: MarketIndex = {
    ...current,
    embeddings,
  };
  await saveMarketIndex(updated);
  return updated;
}

export type RetrievedMarket = IndexedMarket & { score: number; matchedRisk: string };

function hasWord(hay: string, word: string): boolean {
  if (!word) return false;
  return new RegExp(`(?:^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[^a-z0-9]|$)`, "i").test(hay);
}

/** Keyword fallback when embeddings are unavailable. */
function keywordScore(
  query: string,
  market: IndexedMarket,
  horizonMonths?: number,
  location?: string,
): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  if (tokens.length === 0) return 0;
  const hay = `${market.embedText} ${market.ticker} ${market.seriesTicker || ""}`.toLowerCase();
  let hits = 0;
  for (const t of tokens) {
    // Word-boundary match so "rain" does not hit "Ukraine"
    if (hasWord(hay, t)) hits += 1;
  }
  let score = hits / tokens.length;

  const { hub, matched, isProxy } = resolveWeatherHub(location, query);
  score += weatherLocationScore(market, hub, { matched, isProxy });

  // Location boosts for city-specific weather series (legacy extras)
  if (/austin|texas|tx\b/.test(query) && /austin|highaus|texas|rainaus/.test(hay)) {
    score += 0.2;
  }
  if (/nyc|new york|manhattan/.test(query) && /nyc|new york|kxhighny|kxlowtnyc|kxrainnyc|kxrainnycm/.test(hay)) {
    score += 0.35;
  }
  if (/los angeles|california|socal|\bla\b/.test(query) && /los angeles|california|lax|rainlax|la\b|socal/.test(hay)) {
    score += 0.2;
  }
  if (/chicago/.test(query) && /chicago|rainchim|highchi/.test(hay)) score += 0.2;
  if (/miami|florida/.test(query) && /miami|rainmia|highmia/.test(hay)) score += 0.2;
  if (/seattle/.test(query) && /seattle|rainsea/.test(hay)) score += 0.2;
  if (/dallas|houston|denver|san francisco|\bsf\b/.test(query) && /dallas|houston|denver|san francisco|raindal|rainhou|rainden|rainsfo/.test(hay)) {
    score += 0.2;
  }
  if (/heat|temperature|temp|outdoor|storm|hurricane/.test(query) && /temp|heat|hurricane|storm|weather|climate/.test(hay)) {
    score += 0.15;
  }
  if (/cold|below|low temp|50|70/.test(query) && /low|cold|below|minimum|<\s*\d+|temp/.test(hay)) {
    score += 0.25;
  }
  if (/\brain\b|precip|rainfall|inches/.test(query) && (/\brain\b|precip|rainfall|inches|kxrain/.test(hay))) {
    const localRain = marketMatchesHub(market, hub) && isRainMarket(market);
    const wrongCityRain = isWrongCityRainMarket(market, hub);
    if (localRain) {
      score += 0.65;
    } else if (wrongCityRain && hubHasRainSeries(hub) && matched) {
      score -= 1.25;
    } else if (!matched && !isProxy) {
      score += 0.5;
    } else if (!hubHasRainSeries(hub)) {
      score += 0.35;
    }
  }
  // Rain-only risk queries must not retrieve temperature markets
  if (
    /heavy rain|inclement weather|rainfall|\brain\b.*inches|kxrain/.test(query) &&
    /temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature/.test(hay) &&
    !(/\brain\b|precip|kxrain/.test(hay))
  ) {
    score -= 1.25;
  }
  // Don't treat rain, energy, or food-cost risk as a temperature match
  if (
    /\brain\b|precip|rainfall|energy|electric|utility|power|natural gas|food|dairy|milk|grocery|coffee bean|costs? rise|prices? rise/.test(
      query,
    ) &&
    /temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature/.test(hay) &&
    !(/\brain\b|precip|kxrain/.test(hay)) &&
    !(/cold|heat|weather|temp/.test(query) && !/food|dairy|energy|grocery|coffee/.test(query))
  ) {
    score -= 0.75;
  }
  // Food / dairy costs never map to weather temperature markets
  if (/food|dairy|milk|grocery/.test(query) && /temp|temperature|highny|lowtnyc|°/.test(hay)) {
    score -= 1.0;
  }
  // Cold Weather risk queries: prefer true cold strikes (<X); mild bands weaker
  if (/cold weather|temperatures stay cold|low temp|below 50|overnight lows/.test(query)) {
    if (/<\s*\d+|below\b|or below/i.test(hay) && /temp|temperature|minimum|lowt/.test(hay)) {
      score += 0.75;
    }
    if (/>\s*\d+|above\b|or above/i.test(hay) && /temp|temperature|minimum|lowt/.test(hay)) {
      score += 0.2;
    }
    if (/-B\d/i.test(market.ticker) || /\d+\s*[-–to]+\s*\d+\s*°/i.test(hay)) {
      score -= 0.15;
    }
    if (/high|highest|maximum|highny|hightatl|highaus|highmia/.test(hay) && /temp|temperature/.test(hay) && !/minimum|lowt/.test(hay)) {
      score -= 0.95;
    }
  }
  // Hot Weather risk queries: prefer high / above strikes
  if (/hot weather|extreme heat|heat wave|temperatures stay hot/.test(query)) {
    if (/>\s*\d+|above\b|or above|high|highest|maximum/i.test(hay) && /temp|temperature/.test(hay)) {
      score += 0.65;
    }
    if (/<\s*\d+|below\b|or below|low|lowest|minimum/i.test(hay) && /temp|temperature/.test(hay)) {
      score -= 0.6;
    }
  }
  // Hard-reject election / geopolitics fillers unless the risk is political
  const wantsPolitics = /election|vote|politic|regulation|tariff|nominee|president/.test(query);
  if (!wantsPolitics && /election|president|ukraine|vote|nominee|congress|senate/.test(hay)) {
    score -= 0.85;
  }
  // Fed / rate markets only when the risk is about rates/loans — not food CPI leakage
  const wantsRates =
    /hike|rate hike|interest|fomc|fed decision|floating|loan|mortgage|effr|fed funds|kxfed/.test(
      query,
    );
  if (
    !wantsRates &&
    /kxfed|feddecision|fed hike|fed holds|federal funds|effr|fomc|rate hike|rate cut/.test(hay)
  ) {
    score -= 0.55;
  }
  // Demand / recession risk queries must not retrieve temperature or rain markets
  if (
    /recession|unemployment|gdp|consumer|retail sales|fewer customers|demand|nber|economic slowdown/.test(
      query,
    ) &&
    /temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature|high temp|low temp|°/.test(
      hay,
    ) &&
    !(/\brain\b|precip|kxrain/.test(hay))
  ) {
    score -= 1.35;
  }
  if (
    /recession|unemployment|gdp|consumer|retail|fewer customers|demand/.test(query) &&
    /recession|unemployment|u-?3|gdp|retail|consumer|nber|kxu3|kxgdp|kxrecss|kxretail/.test(hay)
  ) {
    score += 0.55;
  }
  // Demand risk should not pull Fed / CPI fillers
  if (
    /recession|unemployment|gdp|consumer|retail|fewer customers|demand/.test(query) &&
    !/hike|interest|fed decision|floating|loan|mortgage/.test(query) &&
    /kxfed|feddecision|fed hike|federal funds|effr|cpi|inflation/.test(hay)
  ) {
    score -= 0.45;
  }
  if (wantsRates && /hike|feddecision|fed decision|effr|fed funds|kxfed/.test(hay)) {
    score += 0.35;
  }
  if (
    /fx|forex|currency|eurusd|usdjpy|gbpusd|audusd|exchange|euro|yen|peso|pound/.test(query) &&
    /eur|usd|jpy|gbp|aud|fx|peso|yen|euro|pound|exchange|kxeur|kxusd|kxgbp/.test(hay)
  ) {
    score += 0.45;
  }
  if (/coffee|kxcoffee|egg|kxeggs|kxegg/.test(query) && /coffee|kxcoffee|egg|kxeggs|kxegg/.test(hay)) {
    score += 0.55;
  }
  if (
    /oil|brent|wti|crude|gold|silver|copper|corn|diesel|gasoline|nat ?gas|energy|electric|utility|power|commodity/.test(
      query,
    ) &&
    /oil|brent|wti|crude|gold|silver|copper|corn|diesel|gas|natgas|kxnatgas|energy|commodity|kxbrent|kxwti|kxgold|kxcopper|aaagas|diesel/.test(
      hay,
    )
  ) {
    score += 0.45;
  }
  // Inflation / CPI prints
  if (
    /inflation|cpi|core cpi|core pce|consumer prices?|kxcpi|kxpce/.test(query) &&
    /cpi|inflation|pce|kxcpi|kxeconstatcpi|kxcpicore|kxpce|uscpicyear/.test(hay)
  ) {
    score += 0.55;
  }
  // Prefer threshold "rise more than / above" CPI markets over exact MoM buckets
  if (
    /inflation|cpi|core cpi|core pce|consumer prices?/.test(query) &&
    /rise more than|above|over/.test(hay) &&
    /cpi|inflation|pce/.test(hay)
  ) {
    score += 0.2;
  }
  if (
    /inflation|cpi|core cpi|core pce|consumer prices?/.test(query) &&
    /exactly|econstatcpi/.test(hay)
  ) {
    score -= 0.25;
  }
  // Food / dairy — prefer grocery/food/eggs, not Fed CPI prints
  if (
    /food|dairy|milk|grocery|egg|coffee|corn|wheat|cocoa/.test(query) &&
    /food|dairy|milk|grocery|coffee|corn|egg|wheat|cocoa/.test(hay)
  ) {
    score += 0.35;
  }
  if (/food|dairy|milk|grocery|egg/.test(query) && /kxfed|feddecision|federal funds|election/.test(hay)) {
    score -= 0.5;
  }
  // Food risk should not pull headline CPI when ingredient markets exist
  if (
    /food|dairy|milk|grocery|egg|coffee/.test(query) &&
    !/inflation|cpi|pce/.test(query) &&
    /(?:\bcpi\b|inflation|pce|kxcpi|kxeconstatcpi)/.test(hay) &&
    !/food|egg|coffee|dairy|grocery/.test(hay)
  ) {
    score -= 0.4;
  }
  // FX risk queries must not retrieve macro/weather/commodity fillers
  if (
    /fx|forex|currency|eurusd|usdjpy|gbpusd|exchange|euro|yen|pound/.test(query) &&
    !/eur|jpy|gbp|fx|peso|yen|euro|pound|exchange|kxeur|kxusd|kxgbp/.test(hay)
  ) {
    score -= 1.0;
  }
  if (
    /fx|forex|currency|eurusd|usdjpy|gbpusd|exchange|euro|yen|pound/.test(query) &&
    /temp|temperature|highny|lowtnyc|recession|unemployment|kxfed|feddecision|diesel|aaagas/.test(
      hay,
    )
  ) {
    score -= 1.25;
  }
  if (/fx|forex|currency|eurusd|usdjpy|gbpusd|exchange/.test(query) && isFxMarket(market.title, market.ticker)) {
    score += 0.55;
  }
  // Fuel/diesel risk must not retrieve temperature markets
  if (
    /diesel|fuel|gasoline|gas price|aaagas|kxdiesel|kxaaagas|oil prices|brent|wti/.test(query) &&
    /temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature|°/.test(hay) &&
    !(/\brain\b|precip|kxrain/.test(hay))
  ) {
    score -= 1.35;
  }
  // Energy (utility) risk must not retrieve temperature as energy proxy
  if (
    /energy costs|natural gas|natgas|electric|utility|power/.test(query) &&
    /temp|temperature|highny|lowtnyc|°/.test(hay) &&
    !(/\brain\b|precip|kxrain|natgas|electric|utility/.test(hay))
  ) {
    score -= 1.25;
  }
  // Rates risk must not retrieve recession/demand markets
  if (
    wantsRates &&
    isDemandMarket(market.title, market.ticker) &&
    !/hike|interest|fed|effr|fomc/.test(query)
  ) {
    score -= 1.0;
  }
  // Demand risk must not retrieve Fed markets (already partial) or FX
  if (
    /recession|unemployment|gdp|consumer|retail|fewer customers|demand/.test(query) &&
    isRatesMarket(market.title, market.ticker) &&
    !wantsRates
  ) {
    score -= 0.85;
  }
  if (
    /recession|unemployment|gdp|consumer|retail|fewer customers|demand/.test(query) &&
    isFxMarket(market.title, market.ticker)
  ) {
    score -= 0.75;
  }
  if (
    /recession|unemployment|gdp|consumer|retail|fewer customers|demand/.test(query) &&
    isFuelMarket(market.title, market.ticker) &&
    !/diesel|fuel|gas|oil|energy/.test(query)
  ) {
    score -= 0.65;
  }
  // US domestic recession hedges — reject foreign GDP/macro, prefer US series
  if (
    /recession|unemployment|gdp|consumer|retail|fewer customers|demand/.test(query) &&
    isUsDomesticContext(location) &&
    !hasInternationalExposure(location, undefined, query)
  ) {
    if (isForeignCountryMacroMarket(market.title, market.ticker)) {
      score -= 2.25;
    }
    if (isUsMacroMarket(market.title, market.ticker)) {
      score += 0.45;
    }
  }

  score += horizonFitScore(market.closeTime, horizonMonths);

  return score;
}

function scoreMarket(
  query: string,
  market: IndexedMarket,
  matchedRisk: string,
  horizonMonths: number | undefined,
  location?: string,
  queryVec?: number[],
  emb?: number[],
): RetrievedMarket {
  const base =
    emb && queryVec
      ? cosine(queryVec, emb)
      : keywordScore(query, market, horizonMonths, location);
  return {
    ...market,
    score: base + (emb && queryVec ? horizonFitScore(market.closeTime, horizonMonths) : 0),
    matchedRisk,
  };
}

export async function retrieveMarketsForRisks(
  risks: { name: string; query: string }[],
  options?: {
    topKPerRisk?: number;
    maxTotal?: number;
    horizon?: string;
    location?: string;
    mode?: "smb" | "enterprise";
  },
): Promise<RetrievedMarket[]> {
  const topK = options?.topKPerRisk ?? 12;
  const maxTotal = options?.maxTotal ?? 40;
  const horizonMonths = parseHorizonMonths(options?.horizon);
  const location = options?.location;
  const enterpriseMode = options?.mode === "enterprise";

  // Keyword retrieval only during hedge requests — per-risk embedding
  // calls add multi-second latency on Gemini free tier.
  const index = await ensureMarketIndex();
  const markets = index.markets.filter((m) => !shouldSkipMarket(m));

  const byTicker = new Map<string, RetrievedMarket>();

  for (const risk of risks) {
    const { hub, matched, isProxy } = resolveWeatherHub(location, risk.query, markets);
    const isRainRisk = /heavy rain|bad weather|rainfall|inclement|\brain\b/i.test(risk.name + risk.query);
    const isTempRisk = /cold weather|hot weather|temperature|extreme heat|low temp/i.test(
      risk.name + risk.query,
    );

    const scored = markets
      .map((market) =>
        scoreMarket(risk.query, market, risk.name, horizonMonths, location),
      )
      .map((m) => {
        if (!enterpriseMode) return m;
        const hay = `${m.title} ${m.ticker}`.toLowerCase();
        let score = m.score;
        if (/\brain\b|precip|kxrain|temp|temperature|°/.test(hay) && !isRainRisk && !isTempRisk) {
          score -= 1.2;
        }
        if (/eur|jpy|gbp|fx|dollar|dxy|kxfed|feddecision|effr|recession|unemployment|natgas/.test(hay)) {
          score += 0.35;
        }
        return { ...m, score };
      })
      .sort((a, b) => b.score - a.score);

    // If we have enough near-horizon matches, drop far-dated noise for this risk
    const near = scored.filter((m) => isWithinHorizonSlack(m.closeTime, horizonMonths));
    let shortlist = (near.length >= Math.min(4, topK) ? near : scored).slice(0, topK * 2);

    const weatherCtx = {
      hub,
      matched,
      isProxy,
      availableMarkets: markets,
    };

    // Hard exclude wrong-city rain/temp when hub has local markets in the index
    if ((isRainRisk || isTempRisk) && (matched || isProxy) && !enterpriseMode) {
      shortlist = filterWeatherByLocation(shortlist, weatherCtx);
    }

    shortlist = shortlist.slice(0, topK);

    for (const item of shortlist) {
      if (
        !marketMatchesRisk({
          marketTitle: item.title,
          marketTicker: item.ticker,
          matchedRisk: item.matchedRisk,
          location,
          riskText: risk.query,
        })
      ) {
        continue;
      }
      const existing = byTicker.get(item.ticker);
      if (!existing || item.score > existing.score) {
        byTicker.set(item.ticker, item);
      }
    }
  }

  return [...byTicker.values()].sort((a, b) => b.score - a.score).slice(0, maxTotal);
}
