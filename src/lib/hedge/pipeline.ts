import { extractRisks } from "@/lib/ai/risks";
import type { RiskExtraction } from "@/lib/ai/risks";
import { pickHedgeSide, rankHedges } from "@/lib/ai/rank";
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
import type { IndexedMarket } from "@/lib/markets/types";
import { buildPaysWhenLine, resolveMatchedRisk } from "./explain";
import { sizeBinaryHedge, type Side } from "./size";

export type HedgeRequest = {
  business: string;
  notional: number;
  location?: string;
  horizon?: string;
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
  /** Optional live context (e.g. current Fed funds rate). */
  marketContext?: string;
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

const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

function riskSeverityOrder(
  matchedRisk: string | undefined,
  risks: { name: string; severity: string }[],
): number {
  if (!matchedRisk) return 9;
  const key = matchedRisk.toLowerCase();
  const hit = risks.find((r) => r.name.toLowerCase() === key);
  return hit ? (SEVERITY_RANK[hit.severity] ?? 9) : 9;
}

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
      query: `${r.searchQuery} ${r.hurtIf} ${r.description}`,
    })),
    { topKPerRisk: 12, maxTotal: 40, horizon: input.horizon },
  );

  const ranked = await rankHedges({
    risks,
    candidates,
    notional: input.notional,
    horizon: input.horizon,
    location: input.location,
    business: input.business,
  });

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
  ].sort((a, b) => {
    const sev =
      riskSeverityOrder(a.matchedRisk, risks.risks) -
      riskSeverityOrder(b.matchedRisk, risks.risks);
    if (sev !== 0) return sev;
    return (b.relevance || 0) - (a.relevance || 0);
  });

  const needsEffr = picks.some((h) => {
    const m = byTicker.get(h.ticker);
    return m && isFedFundsLevelMarket(m);
  });
  const [liveQuotes, effr] = await Promise.all([
    fetchLiveQuotes(picks.map((h) => h.ticker)),
    needsEffr ? getCurrentEffr() : Promise.resolve(null),
  ]);
  const effrContext = effr ? formatEffrContext(effr) : undefined;

  const recommendations: HedgeRecommendation[] = [];
  const seenSeries = new Set<string>();

  for (const hedge of picks) {
    if (recommendations.length >= 5) break;

    const market = byTicker.get(hedge.ticker);
    if (!market) continue;
    if (shouldSkipMarket(market)) continue;

    const series =
      market.seriesTicker || market.eventTicker.split("-")[0] || market.ticker.split("-")[0] || market.ticker;
    if (seenSeries.has(series)) continue;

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

    const title = shortenDisplayTitle(market.title, market.yesSubTitle);
    const matchedRisk = resolveMatchedRisk({
      fromRanker: hedge.matchedRisk,
      fromRetrieval: "matchedRisk" in market ? market.matchedRisk : undefined,
      riskNames: risks.risks.map((r) => r.name),
    });
    const paysWhen = buildPaysWhenLine({
      side: hedge.side,
      title,
      matchedRisk,
    });

    seenSeries.add(series);
    recommendations.push({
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
      marketContext: isFedFundsLevelMarket(market) ? effrContext : undefined,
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
    });
  }

  recommendations.sort((a, b) => {
    const sev =
      riskSeverityOrder(a.matchedRisk, risks.risks) -
      riskSeverityOrder(b.matchedRisk, risks.risks);
    if (sev !== 0) return sev;
    return b.relevance - a.relevance;
  });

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
