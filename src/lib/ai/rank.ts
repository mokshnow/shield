import { midStrikeScore } from "@/lib/hedge/explain";
import { cleanKalshiText, shortenDisplayTitle } from "@/lib/kalshi/titles";
import { shouldSkipMarket } from "@/lib/markets/filters";
import {
  daysUntilClose,
  horizonFitScore,
  parseHorizonMonths,
} from "@/lib/markets/horizon";
import { resolveWeatherHub, weatherLocationScore } from "@/lib/markets/locations";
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
  const hurtByRain = /\brain\b|precip|car wash/i.test(riskBlob);
  const hurtByDemand =
    /fewer customers|recession|unemployment|demand slow|consumer spend|retail sales|cyclical|discretionary/i.test(
      riskBlob,
    );
  const hurtByFxStrongUsd =
    /strong(er)? dollar|usd (rise|up|strengthen)|foreign currency weak|yen fall|euro fall|import cost/i.test(
      riskBlob,
    );
  const hurtByFxWeakUsd =
    /weak(er)? dollar|usd (fall|down|weaken)|foreign currency strong|yen rise|euro rise|export/i.test(riskBlob);
  const hurtByCommodityUp =
    /commodity prices? rise|oil (up|rise|higher)|gas (up|rise|higher)|cost(s)? rise|more expensive|input cost/i.test(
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
  const isRecession = /recession|nber/i.test(hay);
  const isUnempAbove =
    /unemployment|u-?3|jobless/i.test(hay) && /above|over|spike|max|high|rise/i.test(hay);
  const isGdpGrowthAbove = /\bgdp\b/i.test(hay) && /above|over|increase|more than/i.test(hay);
  const isRetailWeak =
    /retail/i.test(hay) && /below|decline|fall|negative|contract|decrease/i.test(hay);
  const isFx = /eur\/?usd|usd\/?jpy|gbp\/?usd|aud\/?usd|fx|peso|yen|euro|pound|exchange/i.test(hay);
  const isFxAbove = isFx && /above|over/i.test(hay);
  const isCommodity =
    /brent|wti|crude|oil|gold|silver|copper|coffee|corn|diesel|gasoline|nat ?gas|gas price/i.test(hay);
  const isCommodityAbove = isCommodity && /above|over/i.test(hay);

  if (hurtByHike && (isHold || isCut)) return "no";
  if (hurtByHike && (isHike || isFundsAbove)) return "yes";
  if (hurtByCut && isCut) return "yes";
  if (hurtByCut && (isHike || isHold)) return "no";
  if (hurtByRain && isRainAbove) return "yes";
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

function heuristicRank(
  candidates: RetrievedMarket[],
  max = 5,
  context?: {
    location?: string;
    business?: string;
    horizon?: string;
    risks?: RiskExtraction;
  },
): RankResponse {
  const loc = `${context?.location || ""} ${context?.business || ""}`.toLowerCase();
  const riskText = [
    context?.business || "",
    ...(context?.risks?.risks || []).flatMap((r) => [r.name, r.hurtIf, r.searchQuery]),
  ]
    .join(" ")
    .toLowerCase();
  const wantHikeHedge =
    /hike|rates? go up|floating|interest rates? rise|mortgage|loan|fed rate/i.test(riskText);
  const wantDemandHedge =
    /fewer customers|recession|unemployment|consumer|retail sales|cyclical|discretionary|car wash|cafe|café|restaurant|salon|gym|retail|shop/i.test(
      riskText,
    );

  const horizonMonths = parseHorizonMonths(context?.horizon);
  const severityByRisk = new Map(
    (context?.risks?.risks || []).map((r) => [r.name.toLowerCase(), r.severity] as const),
  );
  const weather = resolveWeatherHub(context?.location, context?.business);
  const scored = [...candidates]
    .filter((c) => c.title.length < 160) // drop multi-condition mega markets
    .filter((c) => !shouldSkipMarket(c))
    .map((c) => {
    let boost = c.score;
    const matchedSev = severityByRisk.get((c.matchedRisk || "").toLowerCase());
    if (matchedSev === "high") boost += 0.55;
    else if (matchedSev === "medium") boost += 0.15;
    else if (matchedSev === "low") boost -= 0.1;
    const hay = `${c.title} ${c.ticker} ${c.category} ${c.seriesTicker || ""} ${c.yesSubTitle || ""}`.toLowerCase();
    boost += weatherLocationScore(c, weather.hub, {
      matched: weather.matched,
      isProxy: weather.isProxy,
    });
    // Prefer mid-priced strikes (~30–70¢) for the side we'd buy
    const side = pickHedgeSide(c, {
      business: context?.business,
      risks: context?.risks,
    });
    const sideAsk = side === "yes" ? c.yesAsk : c.noAsk;
    boost += midStrikeScore(sideAsk);
    if (/austin|texas/.test(loc) && /austin|texas|hurcoasttex|dallas|houston|rainaus|raindal|rainhou/.test(hay)) boost += 0.25;
    if (/heat|outdoor|temp|venue|wedding/.test(loc) && (/>\s*\d+|above|high temp|heat|maximum temperature/.test(hay))) {
      boost += 0.25;
    }
    if (/cold|below|ice cream|50|70/.test(loc) && /low|cold|below|minimum temperature|<\s*\d+/.test(hay)) {
      boost += 0.3;
    }
    if (/\brain\b|precip|car wash/.test(loc) && /\brain\b|precip|inches|kxrain/.test(hay)) {
      boost += 0.5;
    }
    if (/\brain\b|precip|car wash/.test(loc) && /temp|temperature|highny|lowtnyc/.test(hay) && !(/\brain\b|precip|kxrain/.test(hay))) {
      boost -= 0.4;
    }
    if (wantHikeHedge || /\brain\b|car wash/.test(riskText)) {
      if (/temp|temperature|highny|lowtnyc|hightatl|minimum temperature|maximum temperature/.test(hay) && !(/\brain\b|precip|kxrain/.test(hay))) {
        boost -= 0.85;
      }
    }
    // Car washes do better when it's hot — never prefer mild/low-temp bands as hedges
    if (/car wash|auto detail|detailing/.test(riskText)) {
      if (/low|minimum|below|lowtnyc|<\s*\d+/.test(hay) && /temp|temperature/.test(hay)) {
        boost -= 1.0;
      }
      // Temperature is not an energy/cost hedge
      if (/energy|electric|utility|power|natural gas/.test(c.matchedRisk || "") && /temp|temperature/.test(hay)) {
        boost -= 1.1;
      }
    }
    if (/los angeles|california/.test(loc) && /los angeles|california|lax|la\b/.test(hay)) {
      boost += 0.45;
    }
    if (/storm|hurricane|\brain\b/.test(loc) && /hurricane|storm|\brain\b/.test(hay)) boost += 0.35;
    if (/election|ukraine|president|nominee|congress|senate/.test(hay) && !/election|vote|politic|regulation|tariff/.test(riskText)) {
      boost -= 0.95;
    }
    // Fed fillers for cafes / SMBs unless rates are an explicit risk
    if (!wantHikeHedge && /kxfed|feddecision|fed hike|fed holds|federal funds|effr|fomc/.test(hay)) {
      boost -= 0.65;
    }
    if (/recession|unemployment|gdp/.test(hay) && /venue|wedding|hospitality|hotel|retail|coffee|cafe|café|restaurant|car wash|truck/.test(loc)) {
      // Mild demand proxy only — do not prefer Fed CPI
      if (/recession|unemployment/.test(hay) && !/kxfed|feddecision|federal funds/.test(hay)) {
        boost += 0.08;
      }
    }
    if (/hike|interest|floating|loan|mortgage|fed/.test(riskText) && /hike|feddecision|effr|fed funds|kxfed/.test(hay)) {
      boost += 0.4;
    }
    if (/fx|forex|currency|euro|yen|peso|pound|import|export|usd/.test(riskText) && /eur|jpy|gbp|fx|peso|yen|euro|kxeur|kxusd|kxgbp/.test(hay)) {
      boost += 0.5;
    }
    if (
      /coffee|cafe|café/.test(riskText) &&
      /coffee|kxcoffee/.test(hay)
    ) {
      boost += 0.55;
    }
    if (
      /oil|brent|wti|crude|gold|copper|diesel|gasoline|fuel|energy|nat ?gas|commodity/.test(riskText) &&
      /oil|brent|wti|crude|gold|copper|diesel|gas|natgas|kxbrent|kxwti|kxgold|kxcopper|aaagas|kxnatgas/.test(hay)
    ) {
      boost += 0.5;
    }
    if (/\brain\b|precip|inclement|car wash|coffee|cafe|café|restaurant/.test(riskText) && /\brain\b|precip|inches|kxrain/.test(hay)) {
      boost += 0.45;
    }
    // Consumer / cyclical SMBs — prefer recession & unemployment over Fed fillers
    if (wantDemandHedge) {
      if (/recession|nber|kxrecss|unemployment|u-?3|kxu3|jobless/i.test(hay)) boost += 0.65;
      if (/\bgdp\b|kxgdp/i.test(hay) && !/kxfed|feddecision|federal funds/i.test(hay)) boost += 0.4;
      if (/retail sales|kxretail/i.test(hay)) boost += 0.45;
      if (/kxfed|feddecision|fed hike|federal funds|effr|fomc/i.test(hay) && !wantHikeHedge) {
        boost -= 0.5;
      }
    }
    // Prefer Fed funds level / exact 25bps; demote holds and rare mega-hikes
    if (wantHikeHedge) {
      if (/fed funds above|federal funds.*above|effr/i.test(hay)) boost += 0.55;
      if (/\bhike\b/.test(hay) && /25\s*bps/i.test(hay) && !/>\s*25/.test(hay)) boost += 0.4;
      if (/\bhike\b/.test(hay) && !/0\s*bps|holds?|maintain|>\s*25/i.test(hay)) boost += 0.25;
      if (/holds? rates|maintain|0\s*bps|fed holds/i.test(hay)) boost -= 0.55;
      if (/\bcut\b/.test(hay) && !/\bhike\b/.test(hay)) boost -= 0.35;
    }
    // Near-settled quotes leave almost no hedge payoff
    if (c.yesAsk >= 0.88 || c.yesAsk <= 0.12 || c.noAsk >= 0.88 || c.noAsk <= 0.12) {
      boost -= 1.2;
    }
    if (/-T\d+|be >|above|over|recession/.test(c.ticker + c.title)) boost += 0.1;
    if (/-B\d/.test(c.ticker)) boost -= 0.08;
    // Prefer some liquidity
    if (c.volume + c.openInterest > 100) boost += 0.05;
    boost += horizonFitScore(c.closeTime, horizonMonths);
    return { c, boost };
  });

  scored.sort((a, b) => b.boost - a.boost);

  const picked: typeof scored = [];
  const seriesCount = new Map<string, number>();
  const riskCount = new Map<string, number>();

  for (const row of scored) {
    const series = row.c.seriesTicker || row.c.eventTicker.split("-")[0] || row.c.ticker;
    const sCount = seriesCount.get(series) || 0;
    const rCount = riskCount.get(row.c.matchedRisk) || 0;
    if (sCount >= 1) continue;
    if (rCount >= 3) continue;
    seriesCount.set(series, sCount + 1);
    riskCount.set(row.c.matchedRisk, rCount + 1);
    picked.push(row);
    if (picked.length >= max) break;
  }

  const hedges = picked.map((row, i) => {
    const c = row.c;
    const side = pickHedgeSide(c, {
      business: context?.business,
      risks: context?.risks,
    });
    const displayTitle = shortenDisplayTitle(c.title, c.yesSubTitle);
    const locationNote =
      /austin|texas/.test(loc) && !/austin|texas/.test(displayTitle.toLowerCase())
        ? " Exact Austin markets may be closed today — this is the closest open weather/macro proxy."
        : "";
    return {
      ticker: c.ticker,
      side,
      relevance: Math.max(0.4, Math.min(0.95, row.boost || 0.5 - i * 0.04)),
      matchedRisk: c.matchedRisk,
      rationale: `Buy ${side.toUpperCase()} on “${displayTitle}” — pays when “${c.matchedRisk}” hits.${locationNote}`,
      caveat:
        "Kalshi contracts are imperfect hedges — they may not move one-for-one with your actual business loss.",
    };
  });

  return {
    overview:
      "Shield matched open Kalshi markets to your described risks. Review each rationale before trading — this is a recommendation, not advice.",
    hedges,
  };
}

export async function rankHedges(input: {
  risks: RiskExtraction;
  candidates: RetrievedMarket[];
  notional: number;
  horizon?: string;
  location?: string;
  business?: string;
}): Promise<RankResponse> {
  if (input.candidates.length === 0) {
    return {
      overview: "No suitable open Kalshi markets were found for these risks right now.",
      hedges: [],
    };
  }

  if (!hasLlmKey()) {
    return heuristicRank(input.candidates, 5, {
      location: input.location,
      business: input.business || input.risks.businessSummary,
      horizon: input.horizon,
      risks: input.risks,
    });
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
- For rain / precipitation risk, only pick markets about rain/precipitation/inches of rain — never temperature as a rain proxy.
- For car washes: prefer rain, recession/unemployment, energy/natgas, and rates — never mild low-temperature markets (car washes do better when it is hot). Never use temperature as an energy-cost hedge.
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

  const fallback = () =>
    heuristicRank(input.candidates, 5, {
      location: input.location,
      business: input.business || input.risks.businessSummary,
      horizon: input.horizon,
      risks: input.risks,
    });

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

    // One contract per series — avoid three nearly identical gas/FX strikes
    const seriesSeen = new Set<string>();
    const deduped = hedges.filter((h) => {
      const market = byTicker.get(h.ticker);
      const series =
        market?.seriesTicker || market?.eventTicker.split("-")[0] || h.ticker.split("-")[0] || h.ticker;
      if (seriesSeen.has(series)) return false;
      seriesSeen.add(series);
      return true;
    }).slice(0, 5);

    if (deduped.length === 0) {
      return fallback();
    }
    return { overview: parsed.data.overview, hedges: deduped };
  } catch {
    return fallback();
  }
}
