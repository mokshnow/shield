import { extractRisks } from "@/lib/ai/risks";
import type { RiskExtraction } from "@/lib/ai/risks";
import { pickHedgeSide, rankHedges } from "@/lib/ai/rank";
import {
  generateWhyHedges,
  normalizeWhyHedgeTicker,
  type WhyHedgeInput,
} from "@/lib/ai/whyHedge";
import { fetchLiveQuotes, kalshiMarketUrl } from "@/lib/kalshi/client";
import { shortenDisplayTitle } from "@/lib/kalshi/titles";
import { formatEffrContext, getCurrentEffr } from "@/lib/macro/effr";
import { retrieveMarketsForRisks } from "@/lib/markets/embed";
import {
  isFedFundsLevelMarket,
  isNearSettledMarket,
  isPoorHedgeAsk,
  shouldSkipMarket,
} from "@/lib/markets/filters";
import { ensureMarketIndex } from "@/lib/markets/index";
import { resolveWeatherHub, shouldExcludeWrongCityWeatherMarket, weatherProxyNote } from "@/lib/markets/locations";
import type { IndexedMarket } from "@/lib/markets/types";
import {
  buildHedgeSummary,
  buildPaysWhenLine,
  describeHorizonFit,
  marketMatchesRisk,
  midStrikeScore,
  resolveMatchedRisk,
  type HorizonFit,
} from "./explain";
import { severityRankForMatchedRisk } from "./severity";
import { sizeBinaryHedge, type Side } from "./size";

export type HedgeRequest = {
  business: string;
  notional: number;
  location?: string;
  horizon?: string;
  mode?: "smb" | "enterprise";
};

export type HedgeRecommendation = {
  ticker: string;
  eventTicker: string;
  title: string;
  category: string;
  side: Side;
  relevance: number;
  rationale: string;
  caveat: string;
  matchedRisk: string;
  paysWhen: string;
  /** One-line card summary (covers risk + pays if). */
  hedgeSummary: string;
  /** Deeper causal explanation for Why This Hedge. */
  whyHedge: string;
  /** Optional live context (e.g. current Fed funds rate). */
  marketContext?: string;
  /** Weather location proxy note when not local. */
  locationNote?: string;
  /** How well close date fits the user's horizon. */
  horizonFit?: HorizonFit;
  closeTime: string;
  contracts: number;
  askPrice: number;
  estimatedCost: number;
  payoutIfWins: number;
  netIfWins: number;
  maxLoss: number;
  yesAsk: number;
  noAsk: number;
  volume: number;
  openInterest: number;
  kalshiUrl: string;
};

export type HedgeResponse = {
  businessSummary: string;
  overview: string;
  risks: {
    name: string;
    description: string;
    hurtIf: string;
    severity: string;
  }[];
  recommendations: HedgeRecommendation[];
  marketIndexSyncedAt: string;
  marketCount: number;
  disclaimer: string;
};

type RankedPick = {
  ticker: string;
  side: Side;
  relevance: number;
  rationale: string;
  caveat: string;
  matchedRisk?: string;
};

export async function runHedgePipeline(
  input: HedgeRequest & { risks?: RiskExtraction },
): Promise<HedgeResponse> {
  if (!input.business.trim()) {
    throw new Error("Business description is required");
  }
  if (!Number.isFinite(input.notional) || input.notional <= 0) {
    throw new Error("Notional must be a positive number");
  }

  // Index sync and risk extraction are independent — run together
  const [index, risks] = await Promise.all([
    ensureMarketIndex(),
    input.risks
      ? Promise.resolve(input.risks)
      : extractRisks(input),
  ]);

  const candidates = await retrieveMarketsForRisks(
    risks.risks.map((r) => ({
      name: r.name,
      query: `${r.searchQuery} ${r.hurtIf} ${r.description} ${input.location || ""}`,
    })),
    {
      topKPerRisk: 12,
      maxTotal: 40,
      horizon: input.horizon,
      location: input.location,
      mode: input.mode,
    },
  );

  const ranked = await rankHedges({
    risks,
    candidates,
    notional: input.notional,
    horizon: input.horizon,
    location: input.location,
    business: input.business,
    availableMarkets: index.markets,
    mode: input.mode,
  });

  const weather = resolveWeatherHub(input.location, input.business, index.markets);
  const hasWeatherRisk = risks.risks.some((r) =>
    /rain|snow|weather|storm|cold weather|hot weather|heat|precip|inclement/i.test(
      `${r.name} ${r.searchQuery}`,
    ),
  );
  const skipWeatherLocationFilter =
    input.mode === "enterprise" || !hasWeatherRisk;
  const weatherFilterCtx = {
    hub: weather.hub,
    matched: weather.matched,
    isProxy: weather.isProxy,
    availableMarkets: index.markets,
  };

  const byTicker = new Map<string, IndexedMarket & { matchedRisk?: string }>();
  for (const c of candidates) {
    byTicker.set(c.ticker, c);
  }
  // Also allow lookup from full index if ranker somehow references indexed tickers
  for (const m of index.markets) {
    if (!byTicker.has(m.ticker)) byTicker.set(m.ticker, m);
  }

  // Prefer ranked picks; backfill from retrieval if live filters wipe the list
  const picks: RankedPick[] = [
    ...ranked.hedges,
    ...candidates
      .filter((c) => !ranked.hedges.some((h) => h.ticker === c.ticker))
      .filter((c) => !shouldSkipMarket(c))
      .slice(0, 12)
      .map((c) => {
        const side = pickHedgeSide(c, {
          business: input.business,
          risks,
        });
        return {
          ticker: c.ticker,
          side,
          relevance: Math.min(0.75, c.score),
          rationale: `Buy ${side.toUpperCase()} on “${shortenDisplayTitle(c.title, c.yesSubTitle)}” — pays when “${c.matchedRisk}” hits.`,
          caveat:
            "Kalshi contracts are imperfect hedges — they may not move one-for-one with your actual business loss.",
          matchedRisk: c.matchedRisk,
        };
      }),
  ];

  const needsEffr = picks.some((h) => {
    const m = byTicker.get(h.ticker);
    return m && isFedFundsLevelMarket(m);
  });
  const [liveQuotes, effr] = await Promise.all([
    fetchLiveQuotes(picks.map((h) => h.ticker)),
    needsEffr ? getCurrentEffr() : Promise.resolve(null),
  ]);
  const effrContext = effr ? formatEffrContext(effr) : undefined;

  type SizedPick = HedgeRecommendation & { _sev: number; _mid: number };

  const sizedPicks: SizedPick[] = [];
  const whyHedgeInputs: WhyHedgeInput[] = [];

  for (const hedge of picks) {
    const market = byTicker.get(hedge.ticker);
    if (!market) continue;
    if (shouldSkipMarket(market)) continue;
    if (
      !skipWeatherLocationFilter &&
      shouldExcludeWrongCityWeatherMarket(market, weatherFilterCtx)
    ) {
      continue;
    }

    const title = shortenDisplayTitle(market.title, market.yesSubTitle);
    const retrievalRisk =
      ("matchedRisk" in market ? market.matchedRisk : undefined) || hedge.matchedRisk;
    if (
      retrievalRisk &&
      !marketMatchesRisk({
        marketTitle: title,
        marketTicker: market.ticker,
        matchedRisk: retrievalRisk,
        location: input.location,
        business: input.business,
        riskText: risks.risks.map((r) => `${r.name} ${r.searchQuery}`).join(" "),
      })
    ) {
      continue;
    }

    const live = liveQuotes.get(hedge.ticker);
    // Skip markets that closed or failed to quote since the last index sync
    if (live && !/^(open|active)$/i.test(live.status)) continue;

    const yesAsk = live?.yesAsk ?? market.yesAsk;
    const noAsk = live?.noAsk ?? market.noAsk;
    // Live quotes can be near-settled even if the cached index looked fine
    if (isNearSettledMarket(yesAsk, noAsk)) continue;

    const sized = sizeBinaryHedge({
      notional: input.notional,
      side: hedge.side,
      yesAsk,
      noAsk,
    });
    // Final gate: the ask the user would actually pay must leave room for a hedge
    if (isPoorHedgeAsk(sized.askPrice)) continue;

    const volume = live?.volume ?? market.volume;
    const openInterest = live?.openInterest ?? market.openInterest;
    const closeTime = live?.closeTime ?? market.closeTime;

    const matchedRisk = resolveMatchedRisk({
      fromRanker: hedge.matchedRisk,
      fromRetrieval: "matchedRisk" in market ? market.matchedRisk : undefined,
      riskNames: risks.risks.map((r) => r.name),
      marketTitle: title,
      marketTicker: market.ticker,
    });
    if (!matchedRisk) continue;
    if (
      !marketMatchesRisk({
        marketTitle: title,
        marketTicker: market.ticker,
        matchedRisk,
        location: input.location,
        business: input.business,
        riskText: risks.risks.map((r) => `${r.name} ${r.searchQuery}`).join(" "),
      })
    ) {
      continue;
    }
    const paysWhen = buildPaysWhenLine({
      side: hedge.side,
      title,
      yesSubTitle: market.yesSubTitle,
      ticker: market.ticker,
      matchedRisk,
    });
    const hedgeSummary = buildHedgeSummary({ matchedRisk, paysWhen });
    whyHedgeInputs.push({
      ticker: market.ticker,
      business: input.business,
      matchedRisk,
      title,
      side: hedge.side,
      paysWhen,
      yesSubTitle: market.yesSubTitle,
    });
    const horizonFit = describeHorizonFit(closeTime, input.horizon);
    const locationNote = weatherProxyNote({
      market,
      hub: weather.hub,
      matched: weather.matched,
      isProxy: weather.isProxy,
      proxyFromHub: weather.proxyFromHub,
      location: input.location,
    });

    sizedPicks.push({
      ticker: market.ticker,
      eventTicker: market.eventTicker,
      title,
      category: market.category,
      side: hedge.side,
      relevance: hedge.relevance,
      rationale: hedge.rationale,
      caveat: hedge.caveat,
      matchedRisk,
      paysWhen,
      hedgeSummary,
      whyHedge: "",
      marketContext: isFedFundsLevelMarket(market) ? effrContext : undefined,
      locationNote,
      horizonFit,
      closeTime,
      contracts: sized.contracts,
      askPrice: sized.askPrice,
      estimatedCost: sized.estimatedCost,
      payoutIfWins: sized.payoutIfWins,
      netIfWins: sized.netIfWins,
      maxLoss: sized.maxLoss,
      yesAsk,
      noAsk,
      volume,
      openInterest,
      kalshiUrl: kalshiMarketUrl(market.ticker, market.eventTicker),
      _sev: severityRankForMatchedRisk(matchedRisk, risks.risks),
      _mid: midStrikeScore(sized.askPrice),
    });
  }

  const whyHedgeByTicker = await generateWhyHedges(whyHedgeInputs);
  for (const pick of sizedPicks) {
    pick.whyHedge =
      whyHedgeByTicker.get(normalizeWhyHedgeTicker(pick.ticker)) ?? pick.whyHedge;
  }

  // High-severity first, then mid-priced strikes, then relevance
  sizedPicks.sort((a, b) => {
    if (a._sev !== b._sev) return a._sev - b._sev;
    if (b._mid !== a._mid) return b._mid - a._mid;
    return b.relevance - a.relevance;
  });

  const recommendations: HedgeRecommendation[] = [];
  const seenSeries = new Set<string>();

  for (const pick of sizedPicks) {
    if (recommendations.length >= 5) break;
    const market = byTicker.get(pick.ticker);
    const series =
      market?.seriesTicker ||
      market?.eventTicker.split("-")[0] ||
      pick.ticker.split("-")[0] ||
      pick.ticker;
    if (seenSeries.has(series)) continue;
    seenSeries.add(series);
    const { _sev: _s, _mid: _m, ...rec } = pick;
    recommendations.push(rec);
  }

  return {
    businessSummary: risks.businessSummary,
    overview: ranked.overview,
    risks: risks.risks.map((r) => ({
      name: r.name,
      description: r.description,
      hurtIf: r.hurtIf,
      severity: r.severity,
    })),
    recommendations,
    marketIndexSyncedAt: index.syncedAt,
    marketCount: index.markets.length,
    disclaimer:
      "Shield provides educational market recommendations only — not financial, investment, or insurance advice. Kalshi contracts may be imperfect hedges and can expire worthless.",
  };
}
