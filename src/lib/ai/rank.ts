import {
  classifyMarket,
  hasInternationalExposure,
  isDemandMarket,
  isForeignCountryMacroMarket,
  isFxMarket,
  isFuelMarket,
  isRatesMarket,
  isUsDomesticContext,
  isUsMacroMarket,
  marketMatchesRisk,
  midStrikeScore,
} from "@/lib/hedge/explain";
import { severityRankFromMap } from "@/lib/hedge/severity";
import { cleanKalshiText, shortenDisplayTitle } from "@/lib/kalshi/titles";
import { shouldSkipMarket } from "@/lib/markets/filters";
import {
  daysUntilClose,
  horizonFitScore,
  parseHorizonMonths,
} from "@/lib/markets/horizon";
import {
  filterWeatherByLocation,
  hubHasRainSeries,
  isRainMarket,
  isWrongCityRainMarket,
  marketMatchesHub,
  resolveWeatherHub,
  shouldExcludeWrongCityWeatherMarket,
  type WeatherMarketRef,
  weatherLocationScore,
} from "@/lib/markets/locations";
import { z } from "zod";
import type { RetrievedMarket } from "@/lib/markets/embed";
import type { RiskExtraction } from "./risks";
import { getChatModel, getOpenAI, hasLlmKey } from "./client";

export const RankedHedgeSchema = z.object({
  ticker: z.string(),
  side: z.enum(["yes", "no"]),
  relevance: z.number().min(0).max(1),
  rationale: z.string(),
  caveat: z.string(),
  matchedRisk: z.string().optional(),
});

export const RankResponseSchema = z.object({
  hedges: z.array(RankedHedgeSchema).max(5),
  overview: z.string(),
});

export type RankedHedge = z.infer<typeof RankedHedgeSchema>;
export type RankResponse = z.infer<typeof RankResponseSchema>;

/** Choose YES/NO so the contract pays when the business is hurt. */
export function pickHedgeSide(
  market: { title: string; yesSubTitle?: string; ticker: string; matchedRisk?: string },
  context: { business?: string; risks?: RiskExtraction },
): "yes" | "no" {
  const hay = `${market.title} ${market.yesSubTitle || ""} ${market.ticker} ${market.matchedRisk || ""}`.toLowerCase();
  const riskBlob = [
    context.business || "",
    ...(context.risks?.risks || []).flatMap((r) => [r.name, r.hurtIf, r.description, r.searchQuery]),
  ]
    .join(" ")
    .toLowerCase();

  const hurtByHike =
    /hike|rates? go up|rising rates|floating|interest (rate )?payment|mortgage|loan|won't be able to (cover|make)/i.test(
      riskBlob,
    );
  const hurtByCut = /rate cut|lower rates hurt|saver|deposit|bank net interest/i.test(riskBlob);
  // Driven by risk names / hurtIf — works for any line of business
  const hurtByRain = /heavy rain|inclement|bad weather|\brain\b|precip/i.test(riskBlob);
  const hurtByCold =
    /cold weather|temperatures stay cold|temperatures stay cold or drop|overnight lows|low temp|below 50/i.test(
      riskBlob,
    );
  const hurtByHeat = /hot weather|extreme heat|temperatures stay hot|heat wave/i.test(riskBlob);
  const hurtByDemand =
    /fewer customers|recession|unemployment|demand slow|consumer spend|retail sales|cyclical|economic slowdown/i.test(
      riskBlob,
    );
  const hurtByFxStrongUsd =
    /strong(er)? dollar|usd (rise|up|strengthen)|foreign currency weak|yen fall|euro fall|import cost/i.test(
      riskBlob,
    );
  const hurtByFxWeakUsd =
    /weak(er)? dollar|usd (fall|down|weaken)|foreign currency strong|yen rise|euro rise|export/i.test(riskBlob);
  const hurtByCommodityUp =
    /commodity prices? rise|oil (up|rise|higher)|gas (up|rise|higher)|cost(s)? rise|prices? rise|more expensive|input cost|inflation|cpi/i.test(
      riskBlob,
    );
  const hurtByCommodityDown =
    /commodity prices? fall|oil (down|fall|lower|crash)|inventory|producer|sell oil/i.test(riskBlob);

  // "Fed holds / maintains / 0bps" — pays on no change
  const isHold =
    /holds? rates|maintain|fed holds|hike 0bps|0\s*bps|no change|unchanged/i.test(hay) ||
    /h0\b|-h0$/i.test(market.ticker.toLowerCase());
  const isHike = /\bhike\b|> ?25\s*bps|rate hike/i.test(hay) && !isHold;
  const isCut = /\bcut\b|rate cut/i.test(hay) && !isHold;
  const isFundsAbove = /fed funds above|above \d/i.test(hay) && /fed|funds|kxfed/i.test(hay);
  const isRainAbove = /\brain\b/i.test(hay) && /above/i.test(hay);
  // Min/max temp series — strike direction must match the weather risk
  const isMinTempMarket =
    /minimum temperature|lowest temp|low temp|lowtnyc|lowtlax|\blowlax\b/i.test(hay);
  const isMaxTempMarket =
    /maximum temperature|highest temp|high temp|highny|hightatl|highaus|highmia|highchi/i.test(hay);
  // YES pays when it is actually cold
  const isColdStrike =
    (/temp|temperature|°/i.test(hay) || isMinTempMarket) &&
    (/<\s*\d+|below\b|or below|°\s*or below/i.test(hay) || /below/i.test(market.yesSubTitle || ""));
  // YES pays when it is warm / hot
  const isWarmStrike =
    (/temp|temperature|°/i.test(hay) || isMinTempMarket || isMaxTempMarket) &&
    (/>\s*\d+|above\b|or above|°\s*or above/i.test(hay) || /above/i.test(market.yesSubTitle || ""));
  // Narrow bands like "69-70°" / "-B69.5"
  const isTempBucket =
    (/temp|temperature|°/i.test(hay) || isMinTempMarket) &&
    (/-B\d/i.test(market.ticker) || /\d+\s*[-–to]+\s*\d+\s*°/i.test(hay) || /to\s+\d+/i.test(market.yesSubTitle || ""));
  const isTempHigh =
    isMaxTempMarket ||
    (/temp|temperature|°/i.test(hay) && /high|highest|maximum/i.test(hay) && !isMinTempMarket);
  const isTempLow = isMinTempMarket || (/temp|temperature|°/i.test(hay) && /low|lowest|minimum/i.test(hay));
  const isRecession = /recession|nber/i.test(hay);
  const isUnempAbove =
    /unemployment|u-?3|jobless/i.test(hay) && /above|over|spike|max|high|rise/i.test(hay);
  const isGdpGrowthAbove = /\bgdp\b/i.test(hay) && /above|over|increase|more than/i.test(hay);
  const isRetailWeak =
    /retail/i.test(hay) && /below|decline|fall|negative|contract|decrease/i.test(hay);
  const isFx = /eur\/?usd|usd\/?jpy|gbp\/?usd|aud\/?usd|fx|peso|yen|euro|pound|exchange/i.test(hay);
  const isFxAbove = isFx && /above|over/i.test(hay);
  const isCommodity =
    /brent|wti|crude|oil|gold|silver|copper|coffee|corn|egg|wheat|cocoa|diesel|gasoline|nat ?gas|gas price|cpi|inflation|pce/i.test(
      hay,
    );
  const isCommodityAbove = isCommodity && /above|over|rise more than|rise by more than/i.test(hay);

  if (hurtByHike && (isHold || isCut)) return "no";
  if (hurtByHike && (isHike || isFundsAbove)) return "yes";
  if (hurtByCut && isCut) return "yes";
  if (hurtByCut && (isHike || isHold)) return "no";
  if (hurtByRain && isRainAbove) return "yes";
  // Cold Weather risk (any business): pay when it is cold — not when the low sits in a mild band
  if (hurtByCold) {
    if (isColdStrike) return "yes"; // e.g. minimum <63° / 62° or below
    if (isWarmStrike) return "no"; // e.g. minimum >70° — NO pays if cooler
    if (isTempBucket) return "no"; // e.g. 69-70° band — NO pays if colder than that band
    if (isTempHigh) return "no";
    if (isTempLow) return "no"; // bare min-temp without a cold strike → don't default YES
  }
  // Hot Weather risk (any business): pay when it is hot
  if (hurtByHeat) {
    if (isWarmStrike || (isTempHigh && !isColdStrike)) return "yes";
    if (isColdStrike) return "no";
    if (isTempBucket) return "no"; // NO on a cool band ≈ warmer / not that cool
  }
  // Consumer slowdown: pay on recession / higher unemployment / weak retail; NO on strong GDP
  if (hurtByDemand && (isRecession || isUnempAbove || isRetailWeak)) return "yes";
  if (hurtByDemand && isGdpGrowthAbove) return "no";
  // EURUSD "above X" YES ≈ stronger euro / weaker USD
  if (hurtByFxWeakUsd && isFxAbove) return "yes";
  if (hurtByFxStrongUsd && isFxAbove) return "no";
  if (hurtByCommodityUp && isCommodityAbove) return "yes";
  if (hurtByCommodityDown && isCommodityAbove) return "no";

  return "yes";
}

type RankContext = {
  location?: string;
  business?: string;
  horizon?: string;
  risks?: RiskExtraction;
  availableMarkets?: WeatherMarketRef[];
  mode?: "smb" | "enterprise";
};

type RankScoringEnv = {
  loc: string;
  riskText: string;
  wantHikeHedge: boolean;
  wantDemandHedge: boolean;
  wantColdHedge: boolean;
  wantHeatHedge: boolean;
  wantRainHedge: boolean;
  wantFuelHedge: boolean;
  wantFxHedge: boolean;
  wantFoodHedge: boolean;
  wantEnergyHedge: boolean;
  enterpriseMode: boolean;
  horizonMonths: ReturnType<typeof parseHorizonMonths>;
  severityByRisk: Map<string, string>;
  weather: ReturnType<typeof resolveWeatherHub>;
  availableMarkets: WeatherMarketRef[];
};

function buildRankScoringEnv(context?: RankContext): RankScoringEnv {
  const loc = `${context?.location || ""} ${context?.business || ""}`.toLowerCase();
  const riskText = [
    context?.business || "",
    ...(context?.risks?.risks || []).flatMap((r) => [r.name, r.hurtIf, r.searchQuery]),
  ]
    .join(" ")
    .toLowerCase();
  const availableMarkets = context?.availableMarkets ?? [];
  const enterpriseMode = context?.mode === "enterprise";
  return {
    loc,
    riskText,
    wantHikeHedge:
      /hike|rates? go up|floating|interest rates? rise|mortgage|loan|fed rate/i.test(riskText),
    wantDemandHedge: /recession|fewer customers|unemployment|economic slowdown|demand/i.test(riskText),
    wantColdHedge:
      !enterpriseMode && /cold weather|temperatures stay cold|low temp|below 50/i.test(riskText),
    wantHeatHedge:
      !enterpriseMode && /hot weather|extreme heat|temperatures stay hot|heat wave/i.test(riskText),
    wantRainHedge:
      !enterpriseMode && /heavy rain|inclement|\brain\b|precip/i.test(riskText),
    wantFuelHedge: /diesel|fuel prices|gas prices|gasoline|oil prices|brent|wti|crude/i.test(riskText),
    wantFxHedge:
      /euro|yen|pound|currency|fx|forex|exchange|eur\/?usd|usd\/?jpy|gbp\/?usd|dollar strengthen/i.test(
        riskText,
      ),
    wantFoodHedge: /food costs|dairy|milk|grocery|coffee bean/i.test(riskText),
    wantEnergyHedge: /energy costs|natural gas|natgas|electric|utility|power|datacenter/i.test(riskText),
    enterpriseMode,
    horizonMonths: parseHorizonMonths(context?.horizon),
    severityByRisk: new Map(
      (context?.risks?.risks || []).map((r) => [r.name.toLowerCase(), r.severity] as const),
    ),
    weather: resolveWeatherHub(context?.location, context?.business, availableMarkets),
    availableMarkets,
  };
}

function applyWeatherLocationFilter(
  candidates: RetrievedMarket[],
  env: RankScoringEnv,
): RetrievedMarket[] {
  if (env.enterpriseMode) return candidates;
  if (!env.weather.matched && !env.weather.isProxy) return candidates;
  return filterWeatherByLocation(candidates, {
    hub: env.weather.hub,
    matched: env.weather.matched,
    isProxy: env.weather.isProxy,
    availableMarkets: env.availableMarkets,
  });
}

/** Heuristic boost score shared by pure heuristic rank and LLM hybrid re-rank. */
export function scoreCandidate(
  c: RetrievedMarket,
  context?: RankContext,
  env?: RankScoringEnv,
): number {
  const e = env ?? buildRankScoringEnv(context);
  let boost = c.score;
  const matchedSev = e.severityByRisk.get((c.matchedRisk || "").toLowerCase());
  if (matchedSev === "high") boost += 0.55;
  else if (matchedSev === "medium") boost += 0.15;
  else if (matchedSev === "low") boost -= 0.1;
  const hay = `${c.title} ${c.ticker} ${c.category} ${c.seriesTicker || ""} ${c.yesSubTitle || ""}`.toLowerCase();
  boost += weatherLocationScore(c, e.weather.hub, {
    matched: e.weather.matched,
    isProxy: e.weather.isProxy,
  });
  const side = pickHedgeSide(c, {
    business: context?.business,
    risks: context?.risks,
  });
  const sideAsk = side === "yes" ? c.yesAsk : c.noAsk;
  boost += midStrikeScore(sideAsk);
  // Enterprise: prefer FX / Fed / macro / energy; demote weather fillers
  if (e.enterpriseMode) {
    if (/\brain\b|precip|kxrain|temp|temperature|°|highny|lowt/.test(hay)) boost -= 1.35;
    if (/eur|jpy|gbp|fx|dollar|dxy|kxeur|kxusd|kxgbp/.test(hay) && e.wantFxHedge) boost += 0.7;
    if (/kxfed|feddecision|fed hike|federal funds|effr|fomc/.test(hay) && e.wantHikeHedge) {
      boost += 0.55;
    }
    if (/recession|nber|kxrecss|unemployment|u-?3|kxu3|jobless|\bgdp\b|kxgdp|retail/i.test(hay) && e.wantDemandHedge) {
      boost += 0.55;
    }
    if (/natgas|natural gas|electric|utility|kxnatgas/.test(hay) && e.wantEnergyHedge) {
      boost += 0.45;
    }
    if (/tariff|trade|china|antitrust|regulation/.test(hay)) boost += 0.4;
  }
  if (/austin|texas/.test(e.loc) && /austin|texas|hurcoasttex|dallas|houston|rainaus|raindal|rainhou/.test(hay)) {
    boost += 0.25;
  }
  if (
    /heat|outdoor|temp|venue|wedding/.test(e.loc) &&
    e.wantHeatHedge &&
    />\s*\d+|above|high temp|heat|maximum temperature/.test(hay)
  ) {
    boost += 0.25;
  }
  if (e.wantRainHedge && /\brain\b|precip|inches|kxrain/.test(hay)) {
    const localRain = marketMatchesHub(c, e.weather.hub) && isRainMarket(c);
    const wrongCityRain = isWrongCityRainMarket(c, e.weather.hub);
    if (localRain) {
      boost += 0.65;
    } else if (
      wrongCityRain &&
      hubHasRainSeries(e.weather.hub) &&
      (e.weather.matched || e.weather.isProxy)
    ) {
      boost -= 1.35;
    } else if (!e.weather.matched && !e.weather.isProxy) {
      boost += 0.55;
    } else if (!hubHasRainSeries(e.weather.hub)) {
      boost += 0.35;
    }
  }
  if (e.wantRainHedge && /temp|temperature|highny|lowtnyc/.test(hay) && !(/\brain\b|precip|kxrain/.test(hay))) {
    boost -= 0.5;
  }
  if (/heavy rain|inclement|\brain\b/i.test(c.matchedRisk || "") && classifyMarket(c.title, c.ticker).isTemp) {
    boost -= 1.5;
  }
  if (
    !marketMatchesRisk({
      marketTitle: c.title,
      marketTicker: c.ticker,
      matchedRisk: c.matchedRisk || "",
      location: context?.location,
      business: context?.business,
      riskText: e.riskText,
    })
  ) {
    boost -= 2;
  }
  if ((e.wantHikeHedge || e.wantRainHedge) && !e.wantColdHedge && !e.wantHeatHedge) {
    if (
      /temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature/.test(hay) &&
      !(/\brain\b|precip|kxrain/.test(hay))
    ) {
      boost -= 0.85;
    }
  }
  if (
    /food|dairy|milk|grocery|coffee bean|costs? rise|energy|natural gas|fuel/i.test(c.matchedRisk || "") &&
    /temp|temperature|°/.test(hay)
  ) {
    boost -= 1.2;
  }
  if (
    /diesel|fuel|gas prices|gasoline|oil prices|brent|wti|crude/i.test(c.matchedRisk || "") &&
    classifyMarket(c.title, c.ticker).isTemp
  ) {
    boost -= 1.5;
  }
  if (
    /interest|fed rate|loan|mortgage/i.test(c.matchedRisk || "") &&
    isDemandMarket(c.title, c.ticker)
  ) {
    boost -= 1.25;
  }
  if (
    /recession|fewer customers|unemployment|demand/i.test(c.matchedRisk || "") &&
    isRatesMarket(c.title, c.ticker)
  ) {
    boost -= 1.25;
  }
  if (
    /euro|yen|pound|currency|fx/i.test(c.matchedRisk || "") &&
    !isFxMarket(c.title, c.ticker)
  ) {
    boost -= 1.2;
  }
  if (e.wantFuelHedge && classifyMarket(c.title, c.ticker).isTemp) {
    boost -= 1.35;
  }
  if (e.wantFxHedge && !isFxMarket(c.title, c.ticker) && !/eur|jpy|gbp|fx|peso|yen|euro/.test(hay)) {
    boost -= 1.0;
  }
  if (e.wantFoodHedge && /temp|temperature|highny|lowtnyc|°/.test(hay)) {
    boost -= 1.25;
  }
  if (
    e.wantEnergyHedge &&
    /temp|temperature|highny|lowtnyc|°/.test(hay) &&
    !(/\brain\b|precip|kxrain/.test(hay))
  ) {
    boost -= 1.35;
  }
  if (e.wantHikeHedge && isDemandMarket(c.title, c.ticker)) {
    boost -= 1.0;
  }
  if (e.wantDemandHedge && isRatesMarket(c.title, c.ticker) && !e.wantHikeHedge) {
    boost -= 0.85;
  }
  if (
    e.wantDemandHedge &&
    isFuelMarket(c.title, c.ticker) &&
    !/diesel|fuel|gas|oil|energy/.test(c.matchedRisk || "")
  ) {
    boost -= 0.75;
  }
  if (e.wantColdHedge) {
    const coldYes = /<\s*\d+|below\b|or below/i.test(hay);
    const warmYes = />\s*\d+|above\b|or above/i.test(hay);
    const bucket = /-B\d/i.test(c.ticker) || /\d+\s*[-–to]+\s*\d+\s*°/i.test(hay);
    if (coldYes && /temp|temperature|lowt|minimum/.test(hay)) boost += 1.05;
    if (warmYes && /temp|temperature|lowt|minimum|high/.test(hay)) boost += 0.35;
    if (bucket && /temp|temperature|minimum/.test(hay)) boost += 0.15;
    if (
      /high|highest|maximum|highny|hightatl|highaus|highmia|highchi/.test(hay) &&
      /temp|temperature/.test(hay) &&
      !/minimum|lowt/.test(hay)
    ) {
      boost -= 1.15;
    }
    if (bucket && !coldYes && side === "yes") boost -= 0.9;
    if (/cold weather/i.test(c.matchedRisk || "") && /temp|temperature|climate|weather|lowt/.test(hay)) {
      boost += 0.2;
    }
  }
  if (e.wantHeatHedge) {
    if (/>\s*\d+|above\b|or above|high|highest|maximum/i.test(hay) && /temp|temperature/.test(hay)) {
      boost += 0.85;
    }
    if (
      /<\s*\d+|below\b|or below|low|lowest|minimum/i.test(hay) &&
      /temp|temperature/.test(hay) &&
      !/high|maximum/.test(hay)
    ) {
      boost -= 0.7;
    }
  }
  if (/los angeles|california/.test(e.loc) && /los angeles|california|lax|la\b/.test(hay)) {
    boost += 0.45;
  }
  if (/storm|hurricane|\brain\b/.test(e.loc) && /hurricane|storm|\brain\b/.test(hay)) boost += 0.35;
  if (
    /election|ukraine|president|nominee|congress|senate/.test(hay) &&
    !/election|vote|politic|regulation|tariff/.test(e.riskText)
  ) {
    boost -= 0.95;
  }
  if (!e.wantHikeHedge && /kxfed|feddecision|fed hike|fed holds|federal funds|effr|fomc/.test(hay)) {
    boost -= 0.65;
  }
  if (
    /recession|unemployment|gdp/.test(hay) &&
    /venue|wedding|hospitality|hotel|retail|coffee|cafe|café|restaurant|car wash|truck/.test(e.loc)
  ) {
    if (/recession|unemployment/.test(hay) && !/kxfed|feddecision|federal funds/.test(hay)) {
      boost += 0.08;
    }
  }
  if (/hike|interest|floating|loan|mortgage|fed/.test(e.riskText) && /hike|feddecision|effr|fed funds|kxfed/.test(hay)) {
    boost += 0.4;
  }
  if (
    /fx|forex|currency|euro|yen|peso|pound|import|export|usd/.test(e.riskText) &&
    /eur|jpy|gbp|fx|peso|yen|euro|kxeur|kxusd|kxgbp/.test(hay)
  ) {
    boost += 0.5;
  }
  if (/coffee|cafe|café/.test(e.riskText) && /coffee|kxcoffee/.test(hay)) {
    boost += 0.55;
  }
  if (
    /oil|brent|wti|crude|gold|copper|diesel|gasoline|fuel|energy|nat ?gas|commodity/.test(e.riskText) &&
    /oil|brent|wti|crude|gold|copper|diesel|gas|natgas|kxbrent|kxwti|kxgold|kxcopper|aaagas|kxnatgas/.test(hay)
  ) {
    boost += 0.5;
  }
  if (e.wantDemandHedge) {
    if (/recession|nber|kxrecss|unemployment|u-?3|kxu3|jobless/i.test(hay)) boost += 0.65;
    if (/\bgdp\b|kxgdp/i.test(hay) && !/kxfed|feddecision|federal funds/i.test(hay)) boost += 0.4;
    if (/retail sales|kxretail/i.test(hay)) boost += 0.45;
    if (
      isUsDomesticContext(context?.location, context?.business) &&
      !hasInternationalExposure(context?.location, context?.business, e.riskText)
    ) {
      if (isForeignCountryMacroMarket(c.title, c.ticker)) boost -= 2.25;
      if (isUsMacroMarket(c.title, c.ticker)) boost += 0.4;
    }
    if (
      /temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature|°/.test(hay) &&
      !(/\brain\b|precip|kxrain/.test(hay))
    ) {
      boost -= 1.5;
    }
    if (/kxfed|feddecision|fed hike|federal funds|effr|fomc/i.test(hay) && !e.wantHikeHedge) {
      boost -= 0.5;
    }
  }
  if (e.wantHikeHedge) {
    if (/fed funds above|federal funds.*above|effr/i.test(hay)) boost += 0.55;
    if (/\bhike\b/.test(hay) && /25\s*bps/i.test(hay) && !/>\s*25/.test(hay)) boost += 0.4;
    if (/\bhike\b/.test(hay) && !/0\s*bps|holds?|maintain|>\s*25/i.test(hay)) boost += 0.25;
    if (/holds? rates|maintain|0\s*bps|fed holds/i.test(hay)) boost -= 0.55;
    if (/\bcut\b/.test(hay) && !/\bhike\b/.test(hay)) boost -= 0.35;
  }
  if (c.yesAsk >= 0.88 || c.yesAsk <= 0.12 || c.noAsk >= 0.88 || c.noAsk <= 0.12) {
    boost -= 1.2;
  }
  if (/-T\d+|be >|above|over|recession/.test(c.ticker + c.title)) boost += 0.1;
  if (/-B\d/.test(c.ticker)) boost -= 0.08;
  if (c.volume + c.openInterest > 100) boost += 0.05;
  boost += horizonFitScore(c.closeTime, e.horizonMonths);
  return boost;
}

function seriesKey(market: RetrievedMarket): string {
  return market.seriesTicker || market.eventTicker.split("-")[0] || market.ticker;
}

function compareBySeverityThenBoost(
  a: { boost: number; matchedRisk?: string; locationBoost?: number },
  b: { boost: number; matchedRisk?: string; locationBoost?: number },
  severityByRisk: Map<string, string>,
): number {
  const sevA = severityRankFromMap(a.matchedRisk, severityByRisk);
  const sevB = severityRankFromMap(b.matchedRisk, severityByRisk);
  if (sevA !== sevB) return sevA - sevB;
  const locA = a.locationBoost ?? 0;
  const locB = b.locationBoost ?? 0;
  if (locA !== locB) return locB - locA;
  return b.boost - a.boost;
}

function rainLocationBoost(
  market: RetrievedMarket,
  env: RankScoringEnv,
): number {
  if (!isRainMarket(market)) return 0;
  if (marketMatchesHub(market, env.weather.hub)) return 1;
  if (
    isWrongCityRainMarket(market, env.weather.hub) &&
    hubHasRainSeries(env.weather.hub) &&
    env.weather.matched
  ) {
    return -1;
  }
  return 0;
}

function pickScoredCandidates(
  scored: { c: RetrievedMarket; boost: number }[],
  max: number,
  context?: RankContext,
): { c: RetrievedMarket; boost: number }[] {
  const env = buildRankScoringEnv(context);
  const picked: typeof scored = [];
  const seriesCount = new Map<string, number>();
  const riskCount = new Map<string, number>();

  for (const row of scored) {
    if (
      !marketMatchesRisk({
        marketTitle: row.c.title,
        marketTicker: row.c.ticker,
        matchedRisk: row.c.matchedRisk || "",
        location: context?.location,
        business: context?.business,
        riskText: env.riskText,
      })
    ) {
      continue;
    }
    const series = seriesKey(row.c);
    const sCount = seriesCount.get(series) || 0;
    const rCount = riskCount.get(row.c.matchedRisk) || 0;
    if (sCount >= 1) continue;
    if (rCount >= 3) continue;
    seriesCount.set(series, sCount + 1);
    riskCount.set(row.c.matchedRisk, rCount + 1);
    picked.push(row);
    if (picked.length >= max) break;
  }

  return picked;
}

function toHeuristicRankedHedge(
  c: RetrievedMarket,
  boost: number,
  index: number,
  context?: RankContext,
): RankedHedge {
  const side = pickHedgeSide(c, {
    business: context?.business,
    risks: context?.risks,
  });
  const displayTitle = shortenDisplayTitle(c.title, c.yesSubTitle);
  const loc = `${context?.location || ""} ${context?.business || ""}`.toLowerCase();
  const locationNote =
    /austin|texas/.test(loc) && !/austin|texas/.test(displayTitle.toLowerCase())
      ? " Exact Austin markets may be closed today — this is the closest open weather/macro proxy."
      : "";
  return {
    ticker: c.ticker,
    side,
    relevance: Math.max(0.4, Math.min(0.95, boost || 0.5 - index * 0.04)),
    matchedRisk: c.matchedRisk,
    rationale: `Buy ${side.toUpperCase()} on “${displayTitle}” — pays when “${c.matchedRisk}” hits.${locationNote}`,
    caveat:
      "Kalshi contracts are imperfect hedges — they may not move one-for-one with your actual business loss.",
  };
}

function heuristicRank(candidates: RetrievedMarket[], max = 5, context?: RankContext): RankResponse {
  const env = buildRankScoringEnv(context);
  const filtered = applyWeatherLocationFilter(candidates, env);
  const scored = [...filtered]
    .filter((c) => c.title.length < 160)
    .filter((c) => !shouldSkipMarket(c))
    .map((c) => ({
      c,
      boost: scoreCandidate(c, context, env),
      matchedRisk: c.matchedRisk,
      locationBoost: rainLocationBoost(c, env),
    }))
    .sort((a, b) =>
      compareBySeverityThenBoost(
        { boost: a.boost, matchedRisk: a.matchedRisk, locationBoost: a.locationBoost },
        { boost: b.boost, matchedRisk: b.matchedRisk, locationBoost: b.locationBoost },
        env.severityByRisk,
      ),
    );

  const picked = pickScoredCandidates(scored, max, context);
  const hedges = picked.map((row, i) => toHeuristicRankedHedge(row.c, row.boost, i, context));

  return {
    overview:
      "Shield matched open Kalshi markets to your described risks. Review each rationale before trading — this is a recommendation, not advice.",
    hedges,
  };
}

/** Re-order LLM picks by heuristic score; backfill from pure heuristic rank if needed. */
function hybridRankLlmPicks(
  llmHedges: RankedHedge[],
  candidates: RetrievedMarket[],
  context: RankContext,
  max = 5,
): RankedHedge[] {
  const byTicker = new Map(candidates.map((c) => [c.ticker, c]));
  const env = buildRankScoringEnv(context);
  const filteredCandidates = applyWeatherLocationFilter(candidates, env);

  const scored = llmHedges
    .flatMap((h) => {
      const market = byTicker.get(h.ticker);
      if (!market || shouldSkipMarket(market)) return [];
      const matchedRisk = h.matchedRisk || market.matchedRisk || "";
      if (
        !marketMatchesRisk({
          marketTitle: market.title,
          marketTicker: market.ticker,
          matchedRisk,
          location: context.location,
          business: context.business,
          riskText: env.riskText,
        })
      ) {
        return [];
      }
      return [{
        hedge: h,
        market,
        boost: scoreCandidate(market, context, env),
        matchedRisk,
        locationBoost: rainLocationBoost(market, env),
      }];
    })
    .sort((a, b) =>
      compareBySeverityThenBoost(
        { boost: a.boost, matchedRisk: a.matchedRisk, locationBoost: a.locationBoost },
        { boost: b.boost, matchedRisk: b.matchedRisk, locationBoost: b.locationBoost },
        env.severityByRisk,
      ),
    );

  const seriesSeen = new Set<string>();
  const tickerSeen = new Set<string>();
  const picked: RankedHedge[] = [];

  for (const row of scored) {
    const series = seriesKey(row.market);
    if (seriesSeen.has(series)) continue;
    seriesSeen.add(series);
    tickerSeen.add(row.hedge.ticker);
    picked.push(row.hedge);
    if (picked.length >= max) return picked;
  }

  for (const h of heuristicRank(filteredCandidates, max, context).hedges) {
    if (picked.length >= max) break;
    if (tickerSeen.has(h.ticker)) continue;
    const market = byTicker.get(h.ticker);
    const series = market ? seriesKey(market) : h.ticker.split("-")[0] || h.ticker;
    if (seriesSeen.has(series)) continue;
    seriesSeen.add(series);
    tickerSeen.add(h.ticker);
    picked.push(h);
  }

  return picked;
}

export async function rankHedges(input: {
  risks: RiskExtraction;
  candidates: RetrievedMarket[];
  notional: number;
  horizon?: string;
  location?: string;
  business?: string;
  availableMarkets?: WeatherMarketRef[];
  mode?: "smb" | "enterprise";
}): Promise<RankResponse> {
  if (input.candidates.length === 0) {
    return {
      overview: "No suitable open Kalshi markets were found for these risks right now.",
      hedges: [],
    };
  }

  const rankContext: RankContext = {
    location: input.location,
    business: input.business || input.risks.businessSummary,
    horizon: input.horizon,
    risks: input.risks,
    availableMarkets: input.availableMarkets,
    mode: input.mode,
  };

  if (!hasLlmKey()) {
    return heuristicRank(input.candidates, 5, rankContext);
  }

  const client = getOpenAI();
  const horizonMonths = parseHorizonMonths(input.horizon);
  const byTicker = new Map(input.candidates.map((c) => [c.ticker, c]));
  const candidatePayload = input.candidates.slice(0, 24).map((c) => {
    const days = daysUntilClose(c.closeTime);
    return {
      ticker: c.ticker,
      title: shortenDisplayTitle(cleanKalshiText(c.title), cleanKalshiText(c.yesSubTitle)),
      category: c.category,
      yesSubTitle: cleanKalshiText(c.yesSubTitle),
      noSubTitle: cleanKalshiText(c.noSubTitle),
      closeTime: c.closeTime,
      daysUntilClose: days !== null ? Math.round(days) : null,
      yesAsk: c.yesAsk,
      noAsk: c.noAsk,
      volume: c.volume,
      openInterest: c.openInterest,
      matchedRisk: c.matchedRisk,
      retrievalScore: Number(c.score.toFixed(3)),
    };
  });

  const horizonDays = horizonMonths ? horizonMonths * 30 : null;
  const prompt = `You are Shield's hedge ranking engine. Pick the best 3-5 Kalshi markets to hedge this business.

Business summary: ${input.risks.businessSummary}
Business: ${input.business || input.risks.businessSummary}
Risks: ${JSON.stringify(input.risks.risks)}
Dollars to protect: $${input.notional}
Horizon preference: ${input.horizon || "any"}${horizonDays ? ` (~${horizonDays} days)` : ""}

Candidate markets (JSON):
${JSON.stringify(candidatePayload)}

Rules:
- Only use tickers from the candidate list.
- matchedRisk MUST be exactly one of the risk names from the Risks list above (the risk this market hedges).
- In rationale, quote the market title EXACTLY as given (no markdown, no ** asterisks, no rewriting).
- Keep rationale to one short sentence: buy SIDE because it pays when [risk] hits.
- CRITICAL side selection: buy the side that pays when the business is HURT.
  * If hurt by rate hikes / higher floating interest: buy YES on hike / "fed funds above X%"; buy NO on "Fed holds rates" / cuts / 0bps.
  * If hurt by fewer customers / recession / unemployment: buy YES on recession or unemployment-above; buy NO on strong GDP growth "above X%".
  * If hurt by rain: buy YES on rain above X inches.
  * If hurt by FX (stronger USD / weaker foreign currency): buy NO on EURUSD/GBPUSD "above"; for USDJPY "above" buy YES (more yen per dollar = stronger USD).
  * If hurt by rising commodity prices: buy YES on oil/gold/gas "above X".
  * Never buy YES on "Fed holds rates" when the user is hurt by rates going up.
- Prefer mid-priced contracts (yesAsk/noAsk roughly 0.30–0.70) over lottery tickets or near-certain prices.
- Prefer hedges that cover high-severity risks first; list those markets before medium/low in the hedges array.
- For car wash / retail / cafe / restaurant / salon / gym (cyclical consumer SMBs): STRONGLY prefer recession, unemployment (KXU3), and GDP markets for "Recession" — ahead of Fed rate markets.
- Prefer "Fed funds above X%" (or exact hike 25bps) over "holds rates" for floating-rate risk.
- Never recommend "hike >25bps" / mega-hike buckets — the Fed almost always moves in 25bps steps.
- Never recommend multi-condition combo markets (e.g. hike AND dissents).
- Never pick markets where yesAsk or noAsk is ≥0.88 or ≤0.12 — near-certain prices leave almost no hedge payoff.
- STRONGLY prefer short-dated contracts: daysUntilClose should be within the user's horizon when possible (at most ~2× the horizon).
- Do NOT pick multi-year markets (e.g. close in 2028–2035) when any candidate closes within ~${horizonDays ? Math.round(horizonDays * 2) : 180} days for the same risk.
- Prefer liquid markets (higher volume / open interest) among similarly timed contracts.
- Weather risks apply to ANY business where weather matters (not just ice cream or car wash):
  * Cold Weather → prefer markets where YES means cold (minimum temp below X / "or below"). For mild bands like 69-70° or "above 70°", buy NO so the hedge pays when it is colder than that.
  * Hot Weather → prefer high / above temperature markets (buy YES when hot).
  * Heavy Rain → rain / inches markets only — never temperature as a rain proxy.
- Never assign a temperature market to Food Costs, Energy, or Interest Rates — temp only covers Cold/Hot/Bad Weather risks.
- matchedRisk must fit the market type (temp→Cold/Hot Weather, rain→Heavy Rain, unemployment→Recession, etc.).
- For coffee / cafe / restaurant / SMB foot-traffic businesses: prefer rain, coffee, energy/natgas, fuel, food — NEVER pick Fed or election markets unless a risk is explicitly about interest rates or politics.
- Never pick unrelated elections or geopolitics (e.g. Ukraine elections) unless a risk is explicitly political.
- Never pick Fed / EFFR / FOMC markets for coffee, food, energy, or weather risks.
- Reject irrelevant sports/entertainment unless clearly tied to the business.
- Be honest about basis risk in caveats.

Return STRICT JSON:
{
  "overview": string,
  "hedges": [
    {
      "ticker": string,
      "side": "yes" | "no",
      "relevance": number,
      "matchedRisk": string,
      "rationale": string,
      "caveat": string
    }
  ]
}`;

  const fallback = () => heuristicRank(input.candidates, 5, rankContext);

  try {
    const response = await client.chat.completions.create({
      model: getChatModel(),
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You rank Kalshi markets for business hedging. Prefer rain/coffee/fuel/energy for SMBs. Side must pay when the business is hurt. Never pick Fed or election fillers unless the risk is rates or politics. Never pick hike >25bps or ~99¢ markets. Prefer short-dated contracts. JSON only.",
        },
        { role: "user", content: prompt },
      ],
    });

    const text = response.choices[0]?.message?.content || "{}";
    const parsed = RankResponseSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      return fallback();
    }

    const allowed = new Set(input.candidates.map((c) => c.ticker));
    const hedges = parsed.data.hedges
      .filter((h) => allowed.has(h.ticker))
      .filter((h) => {
        const market = byTicker.get(h.ticker);
        return market ? !shouldSkipMarket(market) : false;
      })
      .filter((h) => {
        const market = byTicker.get(h.ticker);
        if (!market) return false;
        const matchedRisk = h.matchedRisk || market.matchedRisk || "";
        return marketMatchesRisk({
          marketTitle: market.title,
          marketTicker: market.ticker,
          matchedRisk,
          location: input.location,
          business: input.business || input.risks.businessSummary,
          riskText: [
            input.business || "",
            ...(input.risks?.risks || []).flatMap((r) => [r.name, r.hurtIf, r.searchQuery]),
          ].join(" "),
        });
      })
      .filter((h) => {
        const market = byTicker.get(h.ticker);
        if (!market) return false;
        const env = buildRankScoringEnv(rankContext);
        return !shouldExcludeWrongCityWeatherMarket(market, {
          hub: env.weather.hub,
          matched: env.weather.matched,
          isProxy: env.weather.isProxy,
          availableMarkets: env.availableMarkets,
        });
      })
      .map((h) => {
        const market = byTicker.get(h.ticker);
        if (!market) return h;
        const matchedRisk = h.matchedRisk || market.matchedRisk;
        const corrected = pickHedgeSide(market, {
          business: input.business || input.risks.businessSummary,
          risks: input.risks,
        });
        if (corrected === h.side) {
          return { ...h, matchedRisk };
        }
        const displayTitle = shortenDisplayTitle(market.title, market.yesSubTitle);
        return {
          ...h,
          matchedRisk,
          side: corrected,
          rationale: `Buy ${corrected.toUpperCase()} on “${displayTitle}” so the hedge pays when “${matchedRisk || "the risk"}” hits.`,
        };
      });

    const hybrid = hybridRankLlmPicks(hedges, input.candidates, rankContext, 5);

    if (hybrid.length === 0) {
      return fallback();
    }
    return { overview: parsed.data.overview, hedges: hybrid };
  } catch {
    return fallback();
  }
}
