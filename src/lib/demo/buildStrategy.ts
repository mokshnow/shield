import { pickHedgeSide } from "@/lib/ai/rank";
import { fetchLiveQuotes, kalshiMarketUrl } from "@/lib/kalshi/client";
import { shortenDisplayTitle } from "@/lib/kalshi/titles";
import {
  buildPaysWhenLine,
  marketMatchesRisk,
  midStrikeScore,
} from "@/lib/hedge/explain";
import { sizeBinaryHedge, type Side } from "@/lib/hedge/size";
import { retrieveMarketsForRisks } from "@/lib/markets/embed";
import { isNearSettledMarket, isPoorHedgeAsk, shouldSkipMarket } from "@/lib/markets/filters";
import { ensureMarketIndex } from "@/lib/markets/index";
import type { IndexedMarket } from "@/lib/markets/types";
import {
  riskDefsForKinds,
  type HedgeRiskKind,
  type RiskKindDef,
  type RiskTone,
} from "./strategyRisks";

export type ShopProduct = {
  id: string;
  kind: HedgeRiskKind;
  riskLabel: string;
  riskName: string;
  ticker: string;
  eventTicker: string;
  title: string;
  side: Side;
  contracts: number;
  askPrice: number;
  estimatedCost: number;
  payoutIfWins: number;
  netIfWins: number;
  maxLoss: number;
  chance: number;
  kalshiUrl: string;
  closeTime: string;
  paysWhen: string;
};

export type ShopSection = {
  kind: HedgeRiskKind;
  label: string;
  shortLabel: string;
  blurb: string;
  tone: RiskTone;
  products: ShopProduct[];
};

export type StrategyBuilderResponse = {
  sections: ShopSection[];
  notional: number;
  marketIndexSyncedAt: string;
  disclaimer: string;
};

/** @deprecated kept for any leftover imports — shop uses ShopProduct */
export type StrategyLeg = ShopProduct & {
  yesAsk?: number;
  noAsk?: number;
  weight?: number;
  allocatedNotional?: number;
};

/** @deprecated */
export type StrategyRecommendation = {
  id: string;
  style: "single" | "combo";
  name: string;
  subtitle: string;
  kinds: HedgeRiskKind[];
  legs: StrategyLeg[];
  totalCost: number;
  maxLoss: number;
  maxGain: number;
  chanceOfProfit: number;
};

type ScoredPick = {
  def: RiskKindDef;
  market: IndexedMarket & { score: number; matchedRisk: string };
  side: Side;
  yesAsk: number;
  noAsk: number;
  closeTime: string;
  rankScore: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function chanceFromAsk(side: Side, yesAsk: number, noAsk: number): number {
  const ask = side === "yes" ? yesAsk : noAsk;
  if (!Number.isFinite(ask) || ask <= 0) return 0.5;
  return Math.min(0.95, Math.max(0.05, ask));
}

function toProduct(pick: ScoredPick, notional: number): ShopProduct | null {
  const sized = sizeBinaryHedge({
    notional,
    side: pick.side,
    yesAsk: pick.yesAsk,
    noAsk: pick.noAsk,
  });
  if (isPoorHedgeAsk(sized.askPrice)) return null;

  const title = shortenDisplayTitle(pick.market.title, pick.market.yesSubTitle);
  const paysWhen = buildPaysWhenLine({
    side: pick.side,
    title,
    yesSubTitle: pick.market.yesSubTitle,
    ticker: pick.market.ticker,
    matchedRisk: pick.def.risk.name,
  });

  return {
    id: `${pick.def.kind}-${pick.market.ticker}-${pick.side}`,
    kind: pick.def.kind,
    riskLabel: pick.def.label,
    riskName: pick.def.risk.name,
    ticker: pick.market.ticker,
    eventTicker: pick.market.eventTicker,
    title,
    side: pick.side,
    contracts: sized.contracts,
    askPrice: sized.askPrice,
    estimatedCost: sized.estimatedCost,
    payoutIfWins: sized.payoutIfWins,
    netIfWins: sized.netIfWins,
    maxLoss: sized.maxLoss,
    chance: chanceFromAsk(pick.side, pick.yesAsk, pick.noAsk),
    kalshiUrl: kalshiMarketUrl(pick.market.ticker, pick.market.eventTicker),
    closeTime: pick.closeTime,
    paysWhen,
  };
}

async function picksForDef(
  def: RiskKindDef,
  business: string,
  horizon?: string,
  location?: string,
  limit = 6,
): Promise<ScoredPick[]> {
  const riskExtraction = {
    businessSummary: business,
    risks: [def.risk],
  };
  const retrieved = await retrieveMarketsForRisks(
    [
      {
        name: def.risk.name,
        query: `${def.risk.searchQuery} ${def.risk.hurtIf} ${def.risk.description} ${location || ""}`,
      },
    ],
    { topKPerRisk: 28, maxTotal: 28, horizon, location, mode: "smb" },
  );

  const candidates = retrieved
    .filter((m) => !shouldSkipMarket(m))
    .filter((m) =>
      marketMatchesRisk({
        marketTitle: m.title,
        marketTicker: m.ticker,
        matchedRisk: def.risk.name,
        business,
        location,
        riskText: `${def.risk.name} ${def.risk.searchQuery}`,
      }),
    )
    .slice(0, 20);

  if (candidates.length === 0) return [];

  const quotes = await fetchLiveQuotes(candidates.map((c) => c.ticker));
  const scored: ScoredPick[] = [];
  const seenSeries = new Set<string>();

  for (const market of candidates) {
    const live = quotes.get(market.ticker);
    if (live && !/^(open|active)$/i.test(live.status)) continue;
    const yesAsk = live?.yesAsk ?? market.yesAsk;
    const noAsk = live?.noAsk ?? market.noAsk;
    if (isNearSettledMarket(yesAsk, noAsk)) continue;

    const side = pickHedgeSide(market, { business, risks: riskExtraction });
    const ask = side === "yes" ? yesAsk : noAsk;
    if (isPoorHedgeAsk(ask)) continue;

    const series =
      market.seriesTicker || market.eventTicker.split("-")[0] || market.ticker;
    // Prefer variety across series, but allow a couple from same family
    const seriesKey = series.toUpperCase();
    const seriesCount = [...seenSeries].filter((s) => s === seriesKey).length;
    if (seriesCount >= 2) continue;

    const rankScore =
      market.score * 10 +
      midStrikeScore(ask) * 3 +
      Math.min(2, Math.log10(Math.max(1, market.volume + 1)));

    scored.push({
      def,
      market,
      side,
      yesAsk,
      noAsk,
      closeTime: live?.closeTime ?? market.closeTime,
      rankScore,
    });
    seenSeries.add(seriesKey);
  }

  scored.sort((a, b) => b.rankScore - a.rankScore);
  return scored.slice(0, limit);
}

/**
 * Shop catalog: markets grouped by selected risk kind (no combos).
 */
export async function buildStrategyRecommendations(input: {
  kinds: HedgeRiskKind[];
  notional: number;
  horizon?: string;
  location?: string;
}): Promise<StrategyBuilderResponse> {
  const defs = riskDefsForKinds(input.kinds);
  if (defs.length === 0) {
    throw new Error("Select at least one risk to hedge");
  }
  if (!Number.isFinite(input.notional) || input.notional <= 0) {
    throw new Error("Notional must be positive");
  }

  const index = await ensureMarketIndex();
  const business = `Business hedging ${defs.map((d) => d.label).join(", ")}${
    input.location ? ` in ${input.location}` : ""
  }${input.horizon ? ` over ${input.horizon}` : ""}`;

  const sections: ShopSection[] = [];
  for (const def of defs) {
    const picks = await picksForDef(def, business, input.horizon, input.location, 6);
    const products: ShopProduct[] = [];
    for (const pick of picks) {
      const product = toProduct(pick, input.notional);
      if (product) products.push(product);
    }
    if (products.length === 0) continue;
    sections.push({
      kind: def.kind,
      label: def.label,
      shortLabel: def.shortLabel,
      blurb: def.blurb,
      tone: def.tone,
      products,
    });
  }

  return {
    sections,
    notional: input.notional,
    marketIndexSyncedAt: index.syncedAt,
    disclaimer: sections.length
      ? ""
      : "No suitable open Kalshi markets were found for the selected risks right now.",
  };
}
