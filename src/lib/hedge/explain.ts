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

const WEATHER_RISK =
  /cold weather|hot weather|bad weather|inclement weather|heavy rain|\brain\b|precipitation/i;
const DEMAND_RISK =
  /recession|unemployment|u-?3|jobless|\bgdp\b|nber|retail sales|fewer customers|demand slow|economic slowdown/i;
const RATES_RISK =
  /interest rates?|fed rate|loan|mortgage|floating|fomc|effr|rate hike|rate cut/i;
const ENERGY_RISK =
  /energy|natural gas|fuel|diesel|gasoline|oil|electric|power|utility/i;
const FUEL_RISK =
  /diesel|fuel|gasoline|gas prices|oil prices|brent|wti|crude|aaagas/i;
const UTILITY_ENERGY_RISK = /energy costs|natural gas|natgas|electric|utility|power/i;
const FOOD_RISK = /food|dairy|coffee|milk|grocery|egg|ingredient/i;
const INFLATION_RISK = /inflation|cpi|core cpi|core pce|consumer prices?/i;
const FX_RISK =
  /euro|yen|pound|dollar|currency|fx|forex|exchange rate|eur\/?usd|usd\/?jpy|gbp\/?usd/i;
const COMMODITY_RISK = /gold|silver|copper|corn|wheat|commodity|input prices/i;

function marketHay(title: string, ticker: string): string {
  return `${title} ${ticker}`.toLowerCase();
}

/** Macro demand markets — recession, unemployment, GDP, retail; never weather. */
export function isDemandMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  return /recession|nber|kxrecss|unemployment|u-?3|kxu3|jobless|\bgdp\b|kxgdp|retail sales|kxretail|consumer spend/.test(
    hay,
  );
}

/** Foreign-country GDP/unemployment/recession — not a US SMB demand hedge. */
const FOREIGN_MACRO_COUNTRY_RE =
  /\b(brazil|brazilian|china|chinese|eurozone|euro area|european union|united kingdom|british|britain|\buk\b|japan|japanese|mexico|mexican|india|indian|canada|canadian|australia|australian|germany|german|france|french|south korea|korean|argentina|colombia|south africa|turkey|turkish|indonesia|saudi|global gdp|world gdp|imf global)\b/i;

const US_MACRO_MARKET_RE =
  /\b(us|u\.s\.|united states|american)\b.*(?:gdp|unemployment|recession|retail)|(?:gdp|unemployment|recession|retail).*\b(us|u\.s\.|united states|american)\b|nber recession|us gdp|us unemployment|us retail/i;

const US_MACRO_TICKER_RE = /^KXGDP(?:US|$|-)|^KXU3|^KXRECSS|^KXNBER|^KXRETAIL/i;
const FOREIGN_MACRO_TICKER_RE = /^KXGDP(?!US|$|-)[A-Z0-9]/;

const US_LOCATION_RE =
  /\b(us|u\.s\.|usa|united states|america|american|nyc|new york|manhattan|brooklyn|queens|bronx|staten|austin|texas|los angeles|\bla\b|lax|chicago|miami|florida|seattle|dallas|houston|denver|san francisco|bay area|new orleans|\bnola\b|atlanta|georgia|california|illinois|washington|colorado|ohio|pennsylvania|massachusetts|arizona|nevada|oregon|tennessee|north carolina|virginia|new jersey|connecticut|maryland|michigan|minnesota|wisconsin|missouri|indiana)\b/i;

const FOREIGN_LOCATION_RE =
  /\b(brazil|brazilian|china|chinese|mexico|mexican|uk|united kingdom|london|europe|eurozone|japan|tokyo|india|canada|toronto|vancouver|australia|sydney|germany|france|paris|korea|seoul|argentina|colombia|south africa|turkey|indonesia|saudi|dubai|singapore|hong kong|taiwan|vietnam|philippines|thailand|nigeria|egypt|israel|ireland|spain|italy|netherlands|sweden|norway|denmark|finland|poland|portugal|greece|austria|belgium|switzerland|new zealand)\b/i;

export function isForeignCountryMacroMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  if (!isDemandMarket(title, ticker)) return false;
  const tickerUpper = ticker.trim().toUpperCase();
  if (FOREIGN_MACRO_COUNTRY_RE.test(hay)) return true;
  if (FOREIGN_MACRO_TICKER_RE.test(tickerUpper)) return true;
  if (US_MACRO_MARKET_RE.test(hay) || US_MACRO_TICKER_RE.test(tickerUpper)) return false;
  return false;
}

export function isUsMacroMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  if (!isDemandMarket(title, ticker)) return false;
  if (isForeignCountryMacroMarket(title, ticker)) return false;
  const tickerUpper = ticker.trim().toUpperCase();
  return US_MACRO_MARKET_RE.test(hay) || US_MACRO_TICKER_RE.test(tickerUpper);
}

/** True when the business operates in the US without explicit foreign location. */
export function isUsDomesticContext(location?: string, business?: string): boolean {
  const text = `${location || ""} ${business || ""}`.trim();
  if (!text) return true;
  if (US_LOCATION_RE.test(text)) return true;
  if (FOREIGN_LOCATION_RE.test(text) && !US_LOCATION_RE.test(text)) return false;
  return !FOREIGN_LOCATION_RE.test(text);
}

export function hasInternationalExposure(
  location?: string,
  business?: string,
  riskText?: string,
): boolean {
  const blob = `${location || ""} ${business || ""} ${riskText || ""}`;
  if (
    /\b(apple|aapl|microsoft|msft|salesforce|crm|oracle|google|amazon|amzn|meta|nvidia|multinational|corporation)\b/i.test(
      blob,
    )
  ) {
    return true;
  }
  return /fx|forex|currency|exchange rate|euro|yen|peso|import|export|overseas|international|foreign|global|brazil|china|mexico|europe|\buk\b|canada|australia|asia|emerging market/i.test(
    blob,
  );
}

function demandMacroMatchesDomesticContext(input: {
  marketTitle: string;
  marketTicker: string;
  matchedRisk: string;
  location?: string;
  business?: string;
  riskText?: string;
}): boolean {
  if (!DEMAND_RISK.test(input.matchedRisk.trim())) return true;
  if (!isDemandMarket(input.marketTitle, input.marketTicker)) return true;
  if (hasInternationalExposure(input.location, input.business, input.riskText)) return true;
  if (!isUsDomesticContext(input.location, input.business)) return true;
  return !isForeignCountryMacroMarket(input.marketTitle, input.marketTicker);
}

export function isRatesMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  if (isDemandMarket(title, ticker)) return false;
  return /kxfed|feddecision|fed hike|fed holds|federal funds|effr|fomc|rate hike|rate cut/.test(hay);
}

export function isFuelMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  return /diesel|gasoline|aaagas|fuel|kxdiesel|kxaaagas|brent|wti|crude|\boil\b|kxbrent|kxwti/.test(hay);
}

export function isUtilityEnergyMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  return /natural gas|natgas|electric|utility|power|kxnatgas/.test(hay);
}

export function isEnergyMarket(title: string, ticker = ""): boolean {
  return isFuelMarket(title, ticker) || isUtilityEnergyMarket(title, ticker);
}

export function isFoodMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  // Prefer food / grocery / ingredient commodities — not headline CPI alone
  return /coffee|dairy|milk|corn|grocery|food|egg|wheat|cocoa|kxcoffee|kxeggs|kxegg|kxcorn|kxwheat|kxcocoa|cpifood/.test(
    hay,
  );
}

/** Headline / core CPI & PCE inflation prints — not food-only or Fed rate markets. */
export function isInflationMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  if (isRatesMarket(title, ticker) || isDemandMarket(title, ticker)) return false;
  if (isFoodMarket(title, ticker) && !/cpi|inflation|pce/.test(hay)) return false;
  return /(?:\bcpi\b|inflation|core cpi|core pce|\bpce\b|kxcpi|kxeconstatcpi|kxcpicore|kxpce|uscpicyear|cpiyoy)/.test(
    hay,
  );
}

export function isFxMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  if (isDemandMarket(title, ticker) || isRatesMarket(title, ticker)) return false;
  if (isFoodMarket(title, ticker) || isFuelMarket(title, ticker)) return false;
  return /eur\/?usd|usd\/?jpy|gbp\/?usd|aud\/?usd|fx|kxeur|kxusd|kxgbp|peso|yen|euro|pound|exchange/.test(
    hay,
  );
}

export function isCommodityMarket(title: string, ticker = ""): boolean {
  const hay = marketHay(title, ticker);
  const { isTemp, isRain } = classifyMarket(title, ticker);
  if (isTemp || isRain) return false;
  if (
    isDemandMarket(title, ticker) ||
    isRatesMarket(title, ticker) ||
    isFxMarket(title, ticker) ||
    isFoodMarket(title, ticker) ||
    isFuelMarket(title, ticker) ||
    isUtilityEnergyMarket(title, ticker)
  ) {
    return false;
  }
  return /gold|silver|copper|corn|wheat|kxgold|kxsilver|kxcopper|kxcorn|kxcoffee/.test(hay);
}

function riskMatchesEnergyMarket(riskLower: string, title: string, ticker: string): boolean {
  if (FUEL_RISK.test(riskLower)) {
    return isFuelMarket(title, ticker);
  }
  if (UTILITY_ENERGY_RISK.test(riskLower)) {
    return isUtilityEnergyMarket(title, ticker) || isFuelMarket(title, ticker);
  }
  if (ENERGY_RISK.test(riskLower)) {
    return isEnergyMarket(title, ticker);
  }
  return false;
}

/** Reject impossible pairings (e.g. Recession ↔ min-temp band, Heavy Rain ↔ temp). */
export function marketMatchesRisk(input: {
  marketTitle: string;
  marketTicker: string;
  matchedRisk: string;
  location?: string;
  business?: string;
  riskText?: string;
}): boolean {
  const risk = input.matchedRisk.trim();
  if (!risk) return false;

  const title = input.marketTitle;
  const ticker = input.marketTicker;
  const { isTemp, isRain, isLowTemp, isHighTemp } = classifyMarket(title, ticker);
  const riskLower = risk.toLowerCase();
  const geoCtx = {
    marketTitle: title,
    marketTicker: ticker,
    matchedRisk: risk,
    location: input.location,
    business: input.business,
    riskText: input.riskText,
  };

  // Temperature markets only cover weather risks — never recession, rates, fuel, etc.
  if (isTemp) {
    if (!WEATHER_RISK.test(risk)) return false;
    if (/heavy rain|\brain\b|inclement weather|precipitation/.test(riskLower)) return false;
    if (/cold weather/.test(riskLower)) return isLowTemp || !isHighTemp;
    if (/hot weather/.test(riskLower)) return isHighTemp || !isLowTemp;
    if (/bad weather/.test(riskLower)) return true;
    return false;
  }

  // Rain markets only cover rain / inclement weather risks
  if (isRain) {
    return /heavy rain|\brain\b|inclement weather|precipitation|bad weather/.test(riskLower);
  }

  // Demand / macro risks require matching macro markets — never temp, rain, Fed, diesel, FX
  if (DEMAND_RISK.test(riskLower)) {
    return isDemandMarket(title, ticker) && demandMacroMatchesDomesticContext(geoCtx);
  }
  if (RATES_RISK.test(riskLower)) {
    return isRatesMarket(title, ticker);
  }
  if (FX_RISK.test(riskLower)) {
    return isFxMarket(title, ticker);
  }
  if (ENERGY_RISK.test(riskLower)) {
    return riskMatchesEnergyMarket(riskLower, title, ticker);
  }
  if (INFLATION_RISK.test(riskLower)) {
    return isInflationMarket(title, ticker);
  }
  if (FOOD_RISK.test(riskLower)) {
    return isFoodMarket(title, ticker);
  }
  if (COMMODITY_RISK.test(riskLower)) {
    return isCommodityMarket(title, ticker);
  }

  // Weather risks require weather markets
  if (/heavy rain|\brain\b|inclement weather|precipitation/.test(riskLower)) {
    return isRain;
  }
  if (/cold weather/.test(riskLower)) {
    return isTemp && (isLowTemp || !isHighTemp);
  }
  if (/hot weather/.test(riskLower)) {
    return isTemp && (isHighTemp || !isLowTemp);
  }
  if (/bad weather/.test(riskLower)) {
    return isRain || isTemp;
  }

  // Bidirectional: classified markets reject mismatched risk families
  if (isDemandMarket(title, ticker)) {
    return DEMAND_RISK.test(riskLower) && demandMacroMatchesDomesticContext(geoCtx);
  }
  if (isRatesMarket(title, ticker)) {
    return RATES_RISK.test(riskLower);
  }
  if (isFxMarket(title, ticker)) {
    return FX_RISK.test(riskLower);
  }
  if (isInflationMarket(title, ticker)) {
    return INFLATION_RISK.test(riskLower);
  }
  if (isFoodMarket(title, ticker)) {
    return FOOD_RISK.test(riskLower);
  }
  if (isFuelMarket(title, ticker)) {
    return FUEL_RISK.test(riskLower) || ENERGY_RISK.test(riskLower);
  }
  if (isUtilityEnergyMarket(title, ticker)) {
    return UTILITY_ENERGY_RISK.test(riskLower) || ENERGY_RISK.test(riskLower);
  }
  if (isCommodityMarket(title, ticker)) {
    return COMMODITY_RISK.test(riskLower) || FOOD_RISK.test(riskLower) || FUEL_RISK.test(riskLower);
  }

  return false;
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

const CITY_PREFIX =
  /^(NYC|New York(?:\s+City)?|LA|Los Angeles|Chicago|Austin|Miami|Boston|Dallas|Houston|Seattle|Denver|SF|San Francisco|New Orleans)\b/i;

function extractLocationFromTitle(title: string): string | null {
  const m = title.match(CITY_PREFIX);
  return m ? m[1]! : null;
}

function extractDateHintFromTitle(title: string): string | null {
  const m = title.match(/\(([A-Za-z]{3,9})(?:\s+(\d{1,2}))?(?:,?\s*(\d{4}))?\)/);
  if (!m) return null;
  const [, month, day, year] = m;
  if (day && year) return `${month} ${day}, ${year}`;
  if (day) return `${month} ${day}`;
  return month || null;
}

/** Add city/date from the market title when the outcome phrase stripped them. */
function enrichOutcomeCondition(condition: string, title: string): string {
  let out = condition;
  const loc = extractLocationFromTitle(title);
  const when = extractDateHintFromTitle(title);

  if (loc && !out.toLowerCase().includes(loc.toLowerCase().slice(0, 3))) {
    out = out.replace(
      /^(rain|snow|precipitation|the low|the high)\b/i,
      (_, lead: string) => `${lead} in ${loc}`,
    );
  }
  if (when && !out.toLowerCase().includes(when.toLowerCase().slice(0, 3))) {
    out = `${out} on ${when}`;
  }
  return out;
}

type HurtContext = {
  profile: BusinessProfile;
  biz: string;
  service: string;
  isRestaurant: boolean;
};

function businessHurtFromRisk(matchedRisk: string, ctx: HurtContext): string {
  const risk = matchedRisk.toLowerCase();
  const { profile, biz, service, isRestaurant } = ctx;

  if (/heavy rain|\brain\b|precipitation|inclement weather|bad weather/.test(risk)) {
    const label = risk.includes("rain") ? "Heavy rain" : matchedRisk;
    if (profile === "trucking") {
      return `${label} slows routes and cuts freight volume for ${biz}, so hauling revenue drops`;
    }
    if (profile === "carWash") {
      return `${label} keeps cars dirty longer, so fewer people pay for washes at ${biz}`;
    }
    if (profile === "construction") {
      return `${label} delays jobs and stalls billable work for ${biz}`;
    }
    if (isRestaurant) {
      return `${label} keeps people home, so ${biz} serves fewer orders`;
    }
    if (profile === "consumer") {
      return `${label} keeps people home, so ${service} see less revenue`;
    }
    return `${label} slows day-to-day work and cuts revenue at ${biz}`;
  }

  if (/cold weather/.test(risk)) {
    if (profile === "trucking") {
      return `Cold weather slows routes and cuts freight volume for ${biz}`;
    }
    if (profile === "carWash") return `Cold days mean fewer washes at ${biz}`;
    if (profile === "construction") return `Cold weather slows outdoor work for ${biz}`;
    if (isRestaurant) return `Cold weather keeps people home, so ${biz} serves fewer orders`;
    if (profile === "consumer") return `Cold weather keeps customers away from ${service}`;
    return `Cold weather disrupts operations and revenue at ${biz}`;
  }

  if (/hot weather/.test(risk)) {
    if (profile === "trucking") {
      return `Extreme heat slows drivers and cuts freight volume for ${biz}`;
    }
    if (profile === "carWash") return `Extreme heat leads to fewer washes at ${biz}`;
    if (profile === "construction") return `Extreme heat slows outdoor work for ${biz}`;
    if (isRestaurant) return `Extreme heat changes dining patterns, so ${biz} may see fewer orders`;
    if (profile === "consumer") return `Extreme heat changes who shows up at ${service}`;
    return `Extreme heat disrupts operations at ${biz}`;
  }

  if (/unemployment|u-?3|jobless/.test(risk)) {
    if (profile === "trucking") {
      return `Higher unemployment means less freight to haul, so revenue drops at ${biz}`;
    }
    if (profile === "carWash") return `Job losses mean fewer washes at ${biz}`;
    if (profile === "construction") return `Job losses mean fewer projects for ${biz}`;
    if (isRestaurant) return `When people lose jobs, they eat out less and ${biz} serves fewer orders`;
    if (profile === "consumer") return `Job losses mean fewer customers for ${service}`;
    return `Higher unemployment cuts spending that ${biz} relies on`;
  }

  if (/recession|nber|fewer customers|demand slow|economic slowdown/.test(risk)) {
    if (profile === "trucking") {
      return `A recession means less freight to haul, so revenue drops at ${biz}`;
    }
    if (profile === "carWash") return `A slowdown means fewer car washes at ${biz}`;
    if (profile === "construction") return `A slowdown means fewer jobs and bids for ${biz}`;
    if (isRestaurant) {
      return `In a recession, people eat out less and ${biz} serves fewer orders`;
    }
    if (profile === "consumer") return `A slowdown means fewer customers for ${service}`;
    return `An economic slowdown cuts demand and revenue at ${biz}`;
  }

  if (/\bgdp\b/.test(risk)) {
    if (profile === "trucking") {
      return `Weak GDP growth means less freight to haul for ${biz}`;
    }
    if (isRestaurant) return `Weak growth means people spend less dining out at ${biz}`;
    if (profile === "consumer") return `Weak growth means fewer customers for ${service}`;
    return `Weak GDP growth cuts spending that ${biz} relies on`;
  }

  if (/interest rates?|fed rate|loan|mortgage|floating/.test(risk)) {
    return `Higher interest rates raise floating loan or mortgage payments for ${biz}`;
  }

  if (/energy costs|natural gas|electric|utility|power/.test(risk)) {
    return `Higher power and utility bills cut into profit at ${biz}`;
  }

  if (/diesel|fuel|gas prices|gasoline|oil/.test(risk)) {
    if (profile === "trucking") {
      return `Higher fuel prices squeeze freight margins for ${biz}`;
    }
    return `Higher fuel and energy costs cut into profit at ${biz}`;
  }

  if (/coffee/.test(risk)) {
    return `Higher coffee prices squeeze margins at ${biz}`;
  }

  if (/food|dairy|milk|grocery|input prices|commodity/.test(risk)) {
    if (isRestaurant) {
      return `Higher food and ingredient prices squeeze margins at ${biz}`;
    }
    return `Higher supply and input costs cut into profit at ${biz}`;
  }

  if (/euro|yen|pound|dollar|currency|fx|forex|exchange rate/.test(risk)) {
    return `A weaker dollar or bad FX move raises import costs for ${biz}`;
  }

  return `${matchedRisk} can hurt revenue or margins at ${biz}`;
}

function hedgeBenefitSentence(
  side: Side,
  condition: string,
  matchedRisk: string,
  market: ReturnType<typeof classifyMarket>,
): string {
  const sideLabel = side.toUpperCase();
  const riskLower = matchedRisk.toLowerCase();

  if (market.isTemp && /cold weather/.test(riskLower) && side === "no") {
    const hay = condition.toLowerCase();
    if (/outside|or above|or below|not in/.test(hay)) {
      return `Buying ${sideLabel} pays when ${condition} — including colder readings — so the payout can offset business lost to cold weather`;
    }
  }

  if (/\bgdp\b/.test(riskLower) && side === "yes") {
    return `Buying ${sideLabel} pays when ${condition}; only use this if stronger growth would actually hurt ${matchedRisk.toLowerCase()} for your business`;
  }

  return `Buying ${sideLabel} pays when ${condition}, so the payout can help offset losses from ${matchedRisk.toLowerCase()}`;
}

/**
 * Deeper "Why This Hedge" copy: market outcome → how it hits this business → why the contract helps.
 * Composed from the specific market strike, matched risk, business profile, and side — not canned templates.
 */
export function buildWhyHedge(input: {
  business: string;
  matchedRisk: string;
  title: string;
  side: Side;
  paysWhen: string;
  yesSubTitle?: string;
  ticker?: string;
}): string {
  const biz = cleanBusinessLabel(input.business);
  const service = businessServicePhrase(biz);
  const profile = businessProfile(biz);
  const isRestaurant = isFoodServiceBusiness(input.business);
  const market = classifyMarket(input.title, input.ticker || "");

  const phrases = marketOutcomePhrases({
    title: input.title,
    yesSubTitle: input.yesSubTitle,
    ticker: input.ticker,
  });
  const rawCondition = input.side === "yes" ? phrases.yes : phrases.no;
  const condition = enrichOutcomeCondition(rawCondition, input.title);

  const hurtCtx: HurtContext = { profile, biz, service, isRestaurant };
  const hurt = businessHurtFromRisk(input.matchedRisk, hurtCtx);
  const benefit = hedgeBenefitSentence(input.side, condition, input.matchedRisk, market);

  return `This contract pays if ${condition}. ${hurt}. ${benefit}.`;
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

  // "Recession in 2025" → "a recession is declared in 2025"
  t = t.replace(/^recession in (\d{4})$/i, "a recession is declared in $1");
  t = t.replace(/^recession by (.+)$/i, "a recession is declared by $1");
  t = t.replace(/^nber declares recession/i, "a recession is declared");

  // "rain above 5 inches" → "rain is above 5 inches"
  if (
    /\b(above|below|over|under|between)\b/i.test(t) &&
    !/\bis\s+(above|below|over|under|between)\b/i.test(t)
  ) {
    t = t.replace(/\b(above|below|over|under|between)\b/i, "is $1");
  }

  // Commodity price strikes: lowercase the commodity name (after "is" is inserted)
  t = t.replace(
    /^(Coffee|Diesel|Gasoline|Oil|Corn|Wheat|Milk|Gold|Silver|Copper|Natural gas)\s+is\s+/i,
    (_, c: string) => `${c.toLowerCase()} is `,
  );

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

  const title = input.marketTitle;
  const ticker = input.marketTicker;
  const marketDemand = isDemandMarket(title, ticker);
  const marketRates = isRatesMarket(title, ticker);
  const marketFx = isFxMarket(title, ticker);
  const marketFood = isFoodMarket(title, ticker);
  const marketFuel = isFuelMarket(title, ticker);
  const marketUtility = isUtilityEnergyMarket(title, ticker);

  if (isTemp) {
    if (isLowTemp) {
      return pick(/cold weather/i, /bad weather/i, /inclement/i) || pick(/weather/i) || "";
    }
    if (isHighTemp) {
      return pick(/hot weather/i, /bad weather/i) || pick(/weather/i) || "";
    }
    return (
      pick(/cold weather/i, /hot weather/i, /bad weather/i, /inclement/i) ||
      pick(/weather/i) ||
      ""
    );
  }

  if (isRain) {
    return pick(/heavy rain|rain|inclement|bad weather/i) || "";
  }

  if (marketDemand) {
    return pick(/^recession$/i, /fewer customers/i, /unemployment/i, /demand/i) || "";
  }

  if (marketRates) {
    return pick(/interest rates|fed rate|loan|mortgage/i) || "";
  }

  if (marketFx) {
    return (
      pick(/euro|yen|pound|dollar|currency|fx/i) ||
      pick(/eur\/?usd|usd\/?jpy|gbp\/?usd/i) ||
      ""
    );
  }

  if (marketFood) {
    return pick(/food|dairy|coffee|milk/i) || "";
  }

  if (marketFuel) {
    return (
      pick(/diesel|fuel|gas prices|gasoline|oil prices|oil/i) ||
      pick(/energy|natural gas/i) ||
      ""
    );
  }

  if (marketUtility) {
    return pick(/energy costs|energy|natural gas|electric|utility|power/i) || "";
  }

  if (isCommodityMarket(title, ticker)) {
    return (
      pick(/gold|silver|copper|corn|wheat|commodity|input prices|coffee|food|diesel|fuel|oil/i) ||
      ""
    );
  }

  // Unknown market type — only keep the label if it still passes the gate
  if (
    marketMatchesRisk({
      marketTitle: title,
      marketTicker: ticker,
      matchedRisk: input.riskName,
    })
  ) {
    return input.riskName;
  }
  return "";
}
