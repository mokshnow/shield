import { extractRisks } from "@/lib/ai/risks";
import type { RiskExtraction } from "@/lib/ai/risks";
import { rankHedges } from "@/lib/ai/rank";
import { kalshiMarketUrl } from "@/lib/kalshi/client";
import { shortenDisplayTitle } from "@/lib/kalshi/titles";
import { retrieveMarketsForRisks } from "@/lib/markets/embed";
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

  const recommendations: HedgeRecommendation[] = [];

  for (const hedge of ranked.hedges) {
    const market = byTicker.get(hedge.ticker);
    if (!market) continue;

    const sized = sizeBinaryHedge({
      notional: input.notional,
      side: hedge.side,
      yesAsk: market.yesAsk,
      noAsk: market.noAsk,
    });

    const title = shortenDisplayTitle(market.title);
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
      closeTime: market.closeTime,
      contracts: sized.contracts,
      askPrice: sized.askPrice,
      estimatedCost: sized.estimatedCost,
      payoutIfWins: sized.payoutIfWins,
      netIfWins: sized.netIfWins,
      maxLoss: sized.maxLoss,
      yesAsk: market.yesAsk,
      noAsk: market.noAsk,
      volume: market.volume,
      openInterest: market.openInterest,
      kalshiUrl: kalshiMarketUrl(market.ticker, market.eventTicker),
    });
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
