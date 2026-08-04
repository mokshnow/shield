import {
  daysUntilClose,
  horizonWindowDays,
  parseHorizonMonths,
} from "@/lib/markets/horizon";
import type { Side } from "./size";

/**
 * One plain line: when this Kalshi contract pays (market outcome — not business impact).
 * Example: "Buy YES — pays if rain is above 5 inches."
 */
export function buildPaysWhenLine(input: {
  side: Side;
  title: string;
  matchedRisk: string;
}): string {
  const condition = marketOutcomePhrase(input.title);
  const side = input.side.toUpperCase();

  if (input.side === "yes") {
    return `Buy ${side} — pays if ${condition}.`;
  }
  return `Buy ${side} — pays if ${negateOutcome(condition)}.`;
}

/**
 * Visible one-liner on the card (no hover needed).
 * Example: "Covers Heavy Rain — pays if rain is above 5 inches."
 */
export function buildHedgeSummary(input: {
  matchedRisk: string;
  paysWhen: string;
}): string {
  const pays = input.paysWhen
    .replace(/^Buy\s+(YES|NO)\s*[—\-]\s*/i, "")
    .replace(/\.$/, "")
    .trim();
  return `Covers ${input.matchedRisk} — ${pays}.`;
}

/**
 * Deeper "Why This Hedge" copy: market outcome → how it hits this business → why the contract helps.
 * Plain sentences any owner can follow. Works for any business + market pair.
 */
export function buildWhyHedge(input: {
  business: string;
  matchedRisk: string;
  title: string;
  side: Side;
  paysWhen: string;
}): string {
  const biz = cleanBusinessLabel(input.business);
  const service = businessServicePhrase(biz);
  const hay = `${input.title} ${input.matchedRisk} ${input.paysWhen}`.toLowerCase();
  const outcome = marketOutcomePhrase(input.title);
  const paysBit = input.paysWhen.replace(/^Buy\s+(YES|NO)\s*[—\-]\s*/i, "").replace(/\.$/, "").trim();

  if (/unemployment|u-?3|jobless/.test(hay)) {
    return (
      `If unemployment rises, people lose jobs and income. ` +
      `Spending drops on ${service}. ` +
      `This contract ${paysBit}, so the payout can help when demand falls.`
    );
  }

  if (/recession|nber/.test(hay)) {
    return (
      `If a recession hits, people cut back on spending. ` +
      `That means lower demand for ${service}. ` +
      `This contract ${paysBit}, so you get paid if the economy turns down.`
    );
  }

  if (/\bgdp\b/.test(hay)) {
    if (input.side === "no") {
      return (
        `If GDP growth stays weak, people and businesses spend less. ` +
        `That means lower demand for ${service}. ` +
        `This contract ${paysBit}, so the payout can help in a slowdown.`
      );
    }
    return (
      `Strong GDP usually means healthier spending. ` +
      `This contract ${paysBit}. Use it only if that outcome lines up with how ${biz} gets hurt.`
    );
  }

  if (/\brain\b|precip|inches/.test(hay)) {
    return (
      `If rain and snow pick up, people put off visits. ` +
      `That means less revenue for ${service}. ` +
      `This contract ${paysBit}, so you get paid when weather cuts demand.`
    );
  }

  if (/temp|temperature|heat|cold|°/.test(hay)) {
    return (
      `Extreme temperatures change who shows up. ` +
      `That can cut visits for ${service}. ` +
      `This contract ${paysBit}, so the payout can help when weather keeps customers away.`
    );
  }

  if (
    /fed funds|federal funds|effr|rate hike|fed hike|fed holds|interest/.test(hay) ||
    /interest rates|fed rate/.test(input.matchedRisk.toLowerCase())
  ) {
    if (/holds? rates|maintain|0\s*bps/.test(hay) && input.side === "no") {
      return (
        `If the Fed does not hold rates steady, borrowing can get more expensive. ` +
        `Floating mortgage or loan payments for ${biz} can go up. ` +
        `Buying NO here ${paysBit}, so the payout can offset higher payments.`
      );
    }
    if (/\bhike\b|25\s*bps/.test(hay)) {
      return (
        `If the Fed hikes rates, floating mortgage or loan payments cost more. ` +
        `That squeezes cash for ${biz}. ` +
        `This contract ${paysBit}, so the payout can help when financing gets more expensive.`
      );
    }
    return (
      `If interest rates rise, floating mortgage or loan payments cost more. ` +
      `That squeezes cash for ${biz}. ` +
      `This contract ${paysBit}, so the payout can help when financing gets more expensive.`
    );
  }

  if (/natural gas|nat ?gas|energy|electric|power|brent|wti|oil|diesel|gasoline|fuel|gas above|gas price/.test(hay)) {
    return (
      `If energy or fuel prices rise, your bills and input costs go up. ` +
      `That cuts into profit for ${biz}. ` +
      `This contract ${paysBit}, so you get paid when those costs jump.`
    );
  }

  if (/coffee|bean/.test(hay)) {
    return (
      `If coffee prices rise, what you pay for beans goes up. ` +
      `That squeezes margins for ${biz}. ` +
      `This contract ${paysBit}, so the payout can help when bean costs jump.`
    );
  }

  if (/eur|usd|jpy|gbp|fx|peso|yen|euro|pound|exchange/.test(hay)) {
    return (
      `If exchange rates move against you, imports or overseas costs get more expensive. ` +
      `That hurts cash flow for ${biz}. ` +
      `This contract ${paysBit}, so the payout can offset a bad FX move.`
    );
  }

  // Generic fallback tied to the matched risk
  return (
    `This market is linked to your “${input.matchedRisk}” risk. ` +
    `If ${outcome || "that outcome"} happens, it can hurt ${biz}. ` +
    `This contract ${paysBit}, so the payout can help when that risk hits.`
  );
}

/**
 * Strip API prompt boilerplate so UI copy never shows internal instructions.
 * e.g. "Car Wash business. Identify the main hedgeable risks…" → "Car Wash"
 */
export function cleanBusinessLabel(business: string): string {
  let b = business.replace(/\s+/g, " ").trim();
  b = b.replace(/\bIdentify the main hedgeable risks[\s\S]*$/i, "").trim();
  b = b.replace(/\bIdentify the major risks[\s\S]*$/i, "").trim();
  b = b.replace(/[.]+$/g, "").trim();
  b = b.replace(/\s+business$/i, "").trim();
  return b || "your business";
}

/** Short phrase for how customers buy from this business. */
function businessServicePhrase(business: string): string {
  const b = cleanBusinessLabel(business).toLowerCase();
  if (/car wash|auto detail|detailing/.test(b)) return "services like car washes";
  if (/coffee|cafe|café/.test(b)) return "coffee shops like yours";
  if (/restaurant|diner|food service|bakery|ice cream|gelato/.test(b)) return "restaurants and food spots like yours";
  if (/salon|barber|spa|nail/.test(b)) return "salons and shops like yours";
  if (/gym|fitness|yoga/.test(b)) return "gyms and fitness studios like yours";
  if (/hotel|motel|hospitality/.test(b)) return "hotels and stays like yours";
  if (/truck|fleet|freight|logistics/.test(b)) return "trucking and freight work like yours";
  if (/laundry|dry clean/.test(b)) return "laundry services like yours";
  if (/retail|shop|store|boutique/.test(b)) return "shops like yours";
  if (/venue|wedding|event/.test(b)) return "venues and events like yours";

  if (b.length > 2 && b !== "your business") return `${b} businesses like yours`;
  return "businesses like yours";
}

export type HorizonFit = {
  label: string;
  status: "match" | "stretch" | "far";
  daysUntilClose: number;
};

/** Human-readable horizon fit for the card badge. */
export function describeHorizonFit(
  closeTime: string,
  horizon?: string,
  now = Date.now(),
): HorizonFit | undefined {
  const days = daysUntilClose(closeTime, now);
  if (days === null || days <= 0) return undefined;

  const months = parseHorizonMonths(horizon) ?? 3;
  const { targetDays, maxDays } = horizonWindowDays(months);
  const daysRounded = Math.max(1, Math.round(days));
  const daySpan = `${daysRounded} day${daysRounded === 1 ? "" : "s"}`;
  const horizonLabel = `${months}-Month Horizon`;

  if (days <= targetDays) {
    return {
      label: `Closes in ${daySpan} · Matches ${horizonLabel}`,
      status: "match",
      daysUntilClose: days,
    };
  }
  if (days <= maxDays) {
    return {
      label: `Closes in ${daySpan} · Past ${horizonLabel}`,
      status: "stretch",
      daysUntilClose: days,
    };
  }
  return {
    label: `Closes in ${daySpan} · Longer Than ${horizonLabel}`,
    status: "far",
    daysUntilClose: days,
  };
}

/** Prefer mid-priced strikes (~30–70¢) for usable hedge economics. */
export function midStrikeScore(ask: number): number {
  if (!Number.isFinite(ask) || ask <= 0) return 0;
  if (ask >= 0.3 && ask <= 0.7) {
    // Peak near 50¢
    return 0.4 - Math.abs(ask - 0.5) * 0.5;
  }
  if (ask > 0.7 && ask < 0.88) return -0.2;
  if (ask > 0.12 && ask < 0.3) return -0.15;
  return -0.45;
}

/** Turn a market title into a plain “pays if …” outcome phrase. */
function marketOutcomePhrase(title: string): string {
  let t = title.replace(/[.?!]+$/, "").trim();
  t = t.replace(/^will\s+(?:the\s+)?/i, "");
  // Drop month tags like (Aug) — the card already shows close time
  t = t.replace(/\s*\(([A-Za-z]{3,9})(?:\s+\d{1,2},?\s*\d{0,4})?\)\s*$/i, "").trim();
  // Drop trailing em-dash duplicate strike (" — above 2.5%")
  t = t.replace(/\s*[—\-]\s*(above|below|over|under)\s*.*$/i, "").trim();
  // Drop leading city when the card is already location-scoped
  t = t.replace(
    /^(NYC|New York(?:\s+City)?|LA|Los Angeles|Chicago|Austin|Miami|Boston|Dallas|Houston|Seattle|Denver|SF|San Francisco|New Orleans)\s+/i,
    "",
  );

  // "rain above 5 inches" → "rain is above 5 inches"
  if (
    /\b(above|below|over|under|between)\b/i.test(t) &&
    !/\bis\s+(above|below|over|under|between)\b/i.test(t)
  ) {
    t = t.replace(/\b(above|below|over|under|between)\b/i, "is $1");
  }

  // "real GDP increase by more than 2.5%" → "GDP growth is above 2.5%"
  t = t.replace(
    /^(?:\*?real\*?\s+)?gdp\s+increase\s+by\s+more\s+than\s+([\d.]+%?)/i,
    "GDP growth is above $1",
  );

  // "Fed hike 25bps" → "the Fed hikes rates by 25bps"
  t = t.replace(/^fed\s+hike\s+(>? ?\d+\s*bps)$/i, "the Fed hikes rates by $1");
  t = t.replace(/^fed\s+cut\s+(>? ?\d+\s*bps)$/i, "the Fed cuts rates by $1");
  t = t.replace(/^fed\s+holds\s+rates$/i, "the Fed holds rates");

  return t;
}

function negateOutcome(condition: string): string {
  if (/\bis\s+(above|below|over|under|between)\b/i.test(condition)) {
    return condition.replace(/\bis\s+/i, "is not ");
  }
  if (/^fed\s+holds/i.test(condition)) {
    return condition.replace(/^fed\s+holds/i, "Fed does not hold");
  }
  return `it is not the case that ${condition}`;
}

/** Pick the best risk name for a market from ranker + retrieval + risk list. */
export function resolveMatchedRisk(input: {
  fromRanker?: string;
  fromRetrieval?: string;
  riskNames: string[];
}): string {
  const names = input.riskNames;
  const normalize = (s: string) => s.trim().toLowerCase();

  const exact = (candidate?: string) => {
    if (!candidate) return null;
    const hit = names.find((n) => normalize(n) === normalize(candidate));
    return hit || null;
  };

  const fuzzy = (candidate?: string) => {
    if (!candidate) return null;
    const c = normalize(candidate);
    const hit = names.find((n) => {
      const nrm = normalize(n);
      return nrm.includes(c) || c.includes(nrm);
    });
    return hit || null;
  };

  return (
    exact(input.fromRanker) ||
    exact(input.fromRetrieval) ||
    fuzzy(input.fromRanker) ||
    fuzzy(input.fromRetrieval) ||
    names[0] ||
    "Risk"
  );
}
