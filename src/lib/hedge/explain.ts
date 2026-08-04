import {
  daysUntilClose,
  horizonWindowDays,
  parseHorizonMonths,
} from "@/lib/markets/horizon";
import { isFoodServiceBusiness } from "@/lib/ai/risks";
import type { Side } from "./size";

type BusinessProfile = "trucking" | "carWash" | "construction" | "consumer" | "generic";

function businessProfile(business: string): BusinessProfile {
  const b = cleanBusinessLabel(business).toLowerCase();
  if (/truck|fleet|freight|logistics|hauling|courier|delivery fleet/.test(b)) return "trucking";
  if (/car wash|auto detail|detailing/.test(b)) return "carWash";
  if (/construction|contractor|roofing|landscap|lawn care|plumb|hvac install/.test(b)) {
    return "construction";
  }
  if (
    isFoodServiceBusiness(business) ||
    /salon|barber|spa|nail|gym|fitness|yoga|coffee|cafe|café|restaurant|food service|ice cream|gelato|bakery|retail|shop|store|boutique|hotel|motel|hospitality|venue|wedding/.test(
      b,
    )
  ) {
    return "consumer";
  }
  return "generic";
}

/** Classify a Kalshi market from title + ticker (not matchedRisk — "Heavy Rain" must not imply rain). */
export function classifyMarket(title: string, ticker = ""): {
  isTemp: boolean;
  isRain: boolean;
  isLowTemp: boolean;
  isHighTemp: boolean;
} {
  const hay = `${title} ${ticker}`.toLowerCase();
  const isTemp = /temp|temperature|°|highny|lowtnyc|hightatl|highaus|hightlax|lowtlax|highmia|highchi/.test(
    hay,
  );
  const isRain = /\brain\b|precip|kxrain|rainfall|inches/.test(hay) && !isTemp;
  const isLowTemp =
    isTemp && /low|lowest|minimum|below|<\s*\d+|lowtnyc|lowtlax|lowlax/.test(hay);
  const isHighTemp =
    isTemp && /high|highest|maximum|above|>\s*\d+|highny|hightatl|highaus|highmia|highchi/.test(hay);
  return { isTemp, isRain, isLowTemp, isHighTemp };
}

/** Reject impossible pairings (e.g. Heavy Rain ↔ min-temp band). */
export function marketMatchesRisk(input: {
  marketTitle: string;
  marketTicker: string;
  matchedRisk: string;
}): boolean {
  const { isTemp, isRain, isLowTemp, isHighTemp } = classifyMarket(
    input.marketTitle,
    input.marketTicker,
  );
  const risk = input.matchedRisk.toLowerCase();

  if (/heavy rain|\brain\b|inclement weather|precipitation/.test(risk)) {
    return isRain;
  }
  if (/cold weather/.test(risk)) {
    return isTemp && (isLowTemp || !isHighTemp);
  }
  if (/hot weather/.test(risk)) {
    return isTemp && (isHighTemp || !isLowTemp);
  }
  if (/bad weather/.test(risk)) {
    return isTemp || isRain;
  }
  return true;
}

/**
 * One plain line: when this Kalshi contract pays (market outcome — not business impact).
 * Example: "Buy YES — pays if rain is above 5 inches."
 */
export function buildPaysWhenLine(input: {
  side: Side;
  title: string;
  yesSubTitle?: string;
  ticker?: string;
  matchedRisk: string;
}): string {
  const phrases = marketOutcomePhrases(input);
  const condition = input.side === "yes" ? phrases.yes : phrases.no;
  const side = input.side.toUpperCase();
  return `Buy ${side} — pays if ${condition}.`;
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
  const profile = businessProfile(biz);
  const market = classifyMarket(input.title);
  const hay = `${input.title} ${input.matchedRisk} ${input.paysWhen}`.toLowerCase();
  const outcome = marketOutcomePhrases(input).yes;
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

  if (market.isRain) {
    switch (profile) {
      case "trucking":
        return (
          `If rain and snow pick up, routes slow and shipping volume drops. ` +
          `That cuts freight revenue for ${service}. ` +
          `This contract ${paysBit}, so you get paid when wet weather disrupts hauling.`
        );
      case "carWash":
        return (
          `If rain and snow pick up, fewer people need a wash. ` +
          `That means less revenue for ${service}. ` +
          `This contract ${paysBit}, so you get paid when weather cuts demand.`
        );
      case "construction":
        return (
          `If rain and snow pick up, jobs get delayed and work slows. ` +
          `That means less revenue for ${service}. ` +
          `This contract ${paysBit}, so you get paid when weather disrupts work.`
        );
      case "consumer":
        return (
          `If rain and snow pick up, people put off visits. ` +
          `That means less revenue for ${service}. ` +
          `This contract ${paysBit}, so you get paid when weather cuts demand.`
        );
      default:
        return (
          `If rain and snow pick up, day-to-day operations slow down. ` +
          `That hurts revenue for ${service}. ` +
          `This contract ${paysBit}, so you get paid when wet weather disrupts business.`
        );
    }
  }

  if (market.isTemp) {
    const isColdStrike = /<\s*\d+|below\b|or below/i.test(hay);
    const isWarmStrike = />\s*\d+|above\b|or above/i.test(hay);
    const isBucket = /-B\d/i.test(input.title + input.paysWhen) || /\d+\s*[-–to]+\s*\d+\s*°/i.test(hay);
    const demandHit =
      profile === "trucking"
        ? `routes slow and freight volume drops for ${service}`
        : profile === "carWash"
          ? `fewer washes for ${service}`
          : profile === "construction"
            ? `outdoor work slows for ${service}`
            : profile === "consumer"
              ? `fewer customers show up for ${service}`
              : `operations slow for ${service}`;
    if (/cold weather/i.test(input.matchedRisk)) {
      if (input.side === "no" && (isWarmStrike || isBucket)) {
        return (
          `If it gets colder than this mild temperature range, ${demandHit}. ` +
          `Buying NO means you get paid when the reading is not in that warmer band — including when it turns cold. ` +
          `This contract ${paysBit}, so the payout can help when cold weather hurts business.`
        );
      }
      if (input.side === "yes" && isColdStrike) {
        return (
          `If temperatures turn cold, ${demandHit}. ` +
          `This contract ${paysBit}, so you get paid when cold weather hurts business.`
        );
      }
      return (
        `Cold weather means ${demandHit}. ` +
        `This contract ${paysBit}. Prefer “below X°” (buy YES) or mild bands / “above X°” (buy NO).`
      );
    }
    if (/hot weather/i.test(input.matchedRisk)) {
      const heatHit =
        profile === "trucking"
          ? `extreme heat slows drivers and cuts freight volume for ${service}`
          : profile === "carWash"
            ? `extreme heat leads to fewer washes for ${service}`
            : profile === "construction"
              ? `extreme heat slows outdoor work for ${service}`
              : profile === "consumer"
                ? `extreme heat changes who shows up for ${service}`
                : `extreme heat disrupts operations for ${service}`;
      return (
        `If it gets very hot, ${heatHit}. ` +
        `This contract ${paysBit}, so the payout can help when heat hurts your business.`
      );
    }
    return (
      `Extreme temperatures disrupt operations. ` +
      `That can hurt ${service}. ` +
      `This contract ${paysBit}, so the payout can help when weather keeps business away.`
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

/** Prompt suffix from ShieldApp — split here, never with /ing business/ (corrupts "Trucking"). */
const PROMPT_BOILERPLATE =
  /\.\s*Identify the (?:main hedgeable|major) risks\b[\s\S]*$/i;

const PROMPT_PREFIX =
  /^(.+?)\s+business\.\s*Identify the (?:main hedgeable|major) risks\b/i;

/**
 * Strip API prompt boilerplate so UI copy never shows internal instructions.
 * e.g. "Car Wash business. Identify the main hedgeable risks…" → "Car Wash"
 */
export function cleanBusinessLabel(business: string): string {
  const raw = business.replace(/\s+/g, " ").trim();

  // Prefer prefix capture — never touches "-ing" inside words like "Trucking".
  const fromPrompt = raw.match(PROMPT_PREFIX);
  if (fromPrompt?.[1]) return fromPrompt[1].trim() || "your business";

  let b = raw;

  // Freeform text: anchored cut at ". Identify …" if present.
  const cut = b.search(PROMPT_BOILERPLATE);
  if (cut >= 0) {
    b = b.slice(0, cut).trim();
  } else {
    b = b.replace(/\bIdentify the main hedgeable risks[\s\S]*$/i, "").trim();
    b = b.replace(/\bIdentify the major risks[\s\S]*$/i, "").trim();
  }

  b = b.replace(/[.]+$/g, "").trim();
  b = b.replace(/\s+business$/i, "").trim();

  // Guard: if a bad strip merged "ing" + "Ident…" into "ign", restore the -ing word.
  if (/[a-z]{3,}ign$/i.test(b) && !/\b\w+ign\b/i.test(raw)) {
    const stem = b.slice(0, -3);
    if (new RegExp(`\\b${stem}ing\\b`, "i").test(raw)) b = `${stem}ing`;
  }

  return b || "your business";
}

/** Short phrase for how customers buy from this business. */
function businessServicePhrase(business: string): string {
  const b = cleanBusinessLabel(business).toLowerCase();
  if (/car wash|auto detail|detailing/.test(b)) return "services like car washes";
  if (/coffee|cafe|café/.test(b)) return "coffee shops like yours";
  if (/ice cream|gelato/.test(b)) return "ice cream";
  if (isFoodServiceBusiness(business) || /restaurant|diner|food service|bakery/.test(b)) {
    return "restaurants and food spots like yours";
  }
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

type OutcomePhraseInput = {
  title: string;
  yesSubTitle?: string;
  ticker?: string;
};

function formatTemp(n: number): string {
  return Number.isInteger(n) ? `${n}°` : `${n}°`;
}

function formatTempRange(low: number, high: number): string {
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(n));
  return `${fmt(low)}–${fmt(high)}°`;
}

function tempReadingLabel(title: string, yesSubTitle?: string): "low" | "high" {
  const hay = `${title} ${yesSubTitle || ""}`.toLowerCase();
  if (/high|highest|maximum/.test(hay)) return "high";
  if (/low|lowest|minimum/.test(hay)) return "low";
  return "low";
}

function theReading(label: "low" | "high"): string {
  return label === "low" ? "the low" : "the high";
}

function parseTempBucket(hay: string): { low: number; high: number } | null {
  const m =
    hay.match(/(\d+(?:\.\d+)?)\s*(?:°\s*)?[-–]\s*(\d+(?:\.\d+)?)\s*°?/i) ||
    hay.match(/(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s*°?/i) ||
    hay.match(/(\d+(?:\.\d+)?)to(\d+(?:\.\d+)?)\s*°?/i);
  if (!m) return null;
  return { low: parseFloat(m[1]!), high: parseFloat(m[2]!) };
}

function parseWarmStrike(hay: string): number | null {
  const m =
    hay.match(/>\s*(\d+(?:\.\d+)?)\s*°?/i) ||
    hay.match(/\babove\s+(\d+(?:\.\d+)?)\s*°?/i) ||
    hay.match(/(\d+(?:\.\d+)?)\s*°?\s+or\s+above/i);
  return m ? parseFloat(m[1]!) : null;
}

function parseColdStrike(hay: string): number | null {
  const m =
    hay.match(/<\s*(\d+(?:\.\d+)?)\s*°?/i) ||
    hay.match(/\bbelow\s+(\d+(?:\.\d+)?)\s*°?/i) ||
    hay.match(/(\d+(?:\.\d+)?)\s*°?\s+or\s+below/i);
  return m ? parseFloat(m[1]!) : null;
}

/** Temperature markets get explicit YES/NO phrasing instead of generic negation. */
function buildTempOutcomePhrases(input: OutcomePhraseInput): { yes: string; no: string } | null {
  const { isTemp } = classifyMarket(input.title, input.ticker || "");
  if (!isTemp) return null;

  const hay = `${input.title} ${input.yesSubTitle || ""} ${input.ticker || ""}`;
  const reading = theReading(tempReadingLabel(input.title, input.yesSubTitle));
  const isBucket =
    /-B\d/i.test(input.ticker || "") ||
    /\d+\s*[-–to]+\s*\d+\s*°/i.test(hay) ||
    /\d+to\d+\s*°?/i.test(hay);

  if (isBucket) {
    const bucket = parseTempBucket(hay);
    if (bucket) {
      const band = formatTempRange(bucket.low, bucket.high);
      return {
        yes: `${reading} is in the ${band} band`,
        no: `${reading} is outside ${band}`,
      };
    }
  }

  const warm = parseWarmStrike(hay);
  if (warm !== null) {
    const strike = formatTemp(warm);
    return {
      yes: `${reading} is above ${strike}`,
      no: `${reading} is ${strike} or below`,
    };
  }

  const cold = parseColdStrike(hay);
  if (cold !== null) {
    const strike = formatTemp(cold);
    return {
      yes: `${reading} is below ${strike}`,
      no: `${reading} is ${strike} or above`,
    };
  }

  return null;
}

function marketOutcomePhrases(input: OutcomePhraseInput): { yes: string; no: string } {
  const temp = buildTempOutcomePhrases(input);
  if (temp) return temp;
  const yes = marketOutcomePhrase(input.title);
  return { yes, no: negateOutcome(yes) };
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
  const above = condition.match(/^(.+?)\s+is\s+above\s+(.+)$/i);
  if (above) return `${above[1]} is ${above[2]} or below`;

  const below = condition.match(/^(.+?)\s+is\s+below\s+(.+)$/i);
  if (below) return `${below[1]} is ${below[2]} or above`;

  const over = condition.match(/^(.+?)\s+is\s+over\s+(.+)$/i);
  if (over) return `${over[1]} is ${over[2]} or under`;

  const under = condition.match(/^(.+?)\s+is\s+under\s+(.+)$/i);
  if (under) return `${under[1]} is ${under[2]} or over`;

  const between = condition.match(/^(.+?)\s+is\s+between\s+(.+?)\s+and\s+(.+)$/i);
  if (between) return `${between[1]} is not between ${between[2]} and ${between[3]}`;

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
  /** Market title/ticker so we can reject impossible pairings (e.g. food risk ↔ temperature). */
  marketTitle?: string;
  marketTicker?: string;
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

  const raw =
    exact(input.fromRanker) ||
    exact(input.fromRetrieval) ||
    fuzzy(input.fromRanker) ||
    fuzzy(input.fromRetrieval) ||
    names[0] ||
    "Risk";

  return alignRiskToMarket({
    riskName: raw,
    riskNames: names,
    marketTitle: input.marketTitle || "",
    marketTicker: input.marketTicker || "",
  });
}

/**
 * Keep risk labels honest: temperature ≠ food costs, rain ≠ rates, etc.
 */
export function alignRiskToMarket(input: {
  riskName: string;
  riskNames: string[];
  marketTitle: string;
  marketTicker: string;
}): string {
  const { isTemp, isRain, isLowTemp, isHighTemp } = classifyMarket(
    input.marketTitle,
    input.marketTicker,
  );
  const names = input.riskNames;
  const pick = (...patterns: RegExp[]) =>
    names.find((n) => patterns.some((p) => p.test(n))) || null;

  const isRates = /fed|effr|fomc|interest|bps|hike|rate cut|federal funds/.test(
    `${input.marketTitle} ${input.marketTicker}`.toLowerCase(),
  );
  const isDemand = /recession|unemployment|u-?3|gdp|nber|retail sales/.test(
    `${input.marketTitle} ${input.marketTicker}`.toLowerCase(),
  );
  const isEnergy = /natural gas|natgas|brent|wti|oil|diesel|gasoline|fuel|energy|electric/.test(
    `${input.marketTitle} ${input.marketTicker}`.toLowerCase(),
  );
  const isFoodCmd =
    /coffee|dairy|milk|corn|grocery|food/.test(
      `${input.marketTitle} ${input.marketTicker}`.toLowerCase(),
    ) &&
    !isTemp &&
    !isRates;

  if (isTemp) {
    // Temperature markets never cover Heavy Rain — remap to Cold/Hot/Bad Weather
    if (isLowTemp) {
      return pick(/cold weather/i, /bad weather/i, /inclement/i) || pick(/weather/i) || input.riskName;
    }
    if (isHighTemp) {
      return pick(/hot weather/i, /bad weather/i) || pick(/weather/i) || input.riskName;
    }
    return (
      pick(/cold weather/i, /hot weather/i, /bad weather/i, /inclement/i) ||
      pick(/weather/i) ||
      input.riskName
    );
  }

  if (isRain) {
    return pick(/heavy rain|rain|inclement|weather/i) || input.riskName;
  }

  if (isDemand && !isRates) {
    return pick(/^recession$/i, /fewer customers/i, /unemployment/i, /demand/i) || input.riskName;
  }

  if (isRates) {
    return pick(/interest rates|fed rate|loan|mortgage/i) || input.riskName;
  }

  if (isEnergy) {
    return pick(/energy|natural gas|fuel|oil|diesel|gas prices/i) || input.riskName;
  }

  if (isFoodCmd) {
    return pick(/food|dairy|coffee|milk/i) || input.riskName;
  }

  // Reject clearly impossible pairings from the model
  if (/food|dairy|coffee bean/i.test(input.riskName) && isTemp) {
    return pick(/cold|hot|weather/i) || input.riskName;
  }
  if (/energy|fuel|natural gas/i.test(input.riskName) && isTemp) {
    return pick(/cold|hot|weather/i) || input.riskName;
  }
  if (/heavy rain|inclement|\brain\b/i.test(input.riskName) && isTemp) {
    return pick(/cold weather|hot weather|bad weather|inclement/i) || input.riskName;
  }

  return input.riskName;
}
