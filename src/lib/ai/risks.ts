import { z } from "zod";
import {
  findEnterpriseProfile,
  genericEnterpriseRiskSeeds,
  isEnterpriseBusiness,
  resolveAppMode,
  seedsToRiskFactors,
  type AppMode,
} from "@/lib/enterprise/profiles";
import { hubHasRainSeries, resolveWeatherHub } from "@/lib/markets/locations";
import { getChatModel, getOpenAI, hasLlmKey } from "./client";

export const RiskFactorSchema = z.object({
  name: z.string(),
  description: z.string(),
  hurtIf: z.string().describe("What outcome hurts the business"),
  searchQuery: z.string().describe("Keywords to find Kalshi markets for this risk"),
  severity: z.enum(["high", "medium", "low"]),
});

export const RiskExtractionSchema = z.object({
  businessSummary: z.string(),
  risks: z.array(RiskFactorSchema).min(2).max(6),
});

export type RiskExtraction = z.infer<typeof RiskExtractionSchema>;
export type RiskFactor = z.infer<typeof RiskFactorSchema>;

const SMALL_WORDS = new Set(["and", "or", "of", "the", "a", "an", "&"]);

function titleCaseRisk(s: string): string {
  const words = s.replace(/\s+/g, " ").trim().split(" ");
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (lower === "&") return "&";
      if (i > 0 && SMALL_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function cleanThing(raw: string): string {
  return raw
    .replace(/\b(commodity|supply(?:\s+chain)?|input|wholesale|retail)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Plain shop-owner titles for any scenario.
 * Format: "{Thing} Prices Rise", "{Thing} Costs Rise", "Heavy Rain", "Cold Weather", etc.
 */
export function simplifyRiskName(name: string, location?: string): string {
  let n = name.trim().replace(/\s+/g, " ");
  // Strip severity even when glued (e.g. Spikehigh)
  n = n.replace(/(?:\s+|-)?(high|medium|low)\s*$/i, "").trim();
  n = n.replace(/(high|medium|low)$/i, "").trim();

  if (location?.trim()) {
    const loc = location.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    n = n.replace(new RegExp(`^${loc}[,:]?\\s+`, "i"), "");
  }
  n = n.replace(
    /^(NYC|New York(?:\s+City)?|Los Angeles|LA|Chicago|Austin|Houston|Dallas|Miami|Seattle|Boston|SF|San Francisco|Texas|California|Florida|US|U\.S\.)[,:]?\s+/i,
    "",
  );

  // Exact / near-exact preferred titles (match the whole name)
  const replacements: [RegExp, string][] = [
    [/^coffee(?:\s+bean)?(?:\s+commodity)?(?:\s+prices?)?(?:\s+(?:spike|surge|increase|rise))?$/i, "Coffee Bean Prices Rise"],
    [/^food\s*(?:&|and)\s*dairy(?:\s+supply)?(?:\s+inflation)?(?:\s+(?:spike|surge))?$/i, "Food Costs Rise"],
    [/^food(?:\s+supply)?(?:\s+(?:inflation|costs?|prices?))?(?:\s+(?:spike|surge|rise))?$/i, "Food Costs Rise"],
    [/^dairy(?:\s+(?:price|cost|supply|inflation)s?)?(?:\s+(?:spike|surge|rise))?$/i, "Dairy Costs Rise"],
    [/^heavy\s+rainfall(?:\s*(?:&|and)\s*inclement\s+weather)?$/i, "Heavy Rain & Inclement Weather"],
    [/^rainfall(?:\s*(?:&|and)\s*inclement\s+weather)$/i, "Heavy Rain & Inclement Weather"],
    [/^inclement\s+weather$/i, "Inclement Weather"],
    [/^heavy\s+rain(?:fall)?$/i, "Heavy Rain"],
    [/^rain(?:\s+(?:slows\s+demand|keeps\s+customers\s+home))?$/i, "Heavy Rain"],
    [/^cold(?:\s+or\s+rainy)?\s+weather$/i, "Cold Weather"],
    [/^(?:heat(?:\s+wave)?|extreme\s+heat|hot\s+weather)$/i, "Hot Weather"],
    [/^(?:extreme|severe|bad)\s+weather$/i, "Bad Weather"],
    [/^floating[- ]rate(?:\s+(?:loan|debt))?\s+costs?$/i, "Interest Rates Rise"],
    [/^fed(?:eral\s+reserve)?(?:\s+interest)?\s+rate\s+hike$/i, "Fed Rate Hike"],
    [/^interest\s+rates?\s+(?:hike|rise|increase)$/i, "Interest Rates Rise"],
    [/^loan\s+rates?\s+(?:hike|rise|increase)?$/i, "Interest Rates Rise"],
    [/^diesel(?:\s+fuel)?(?:\s+prices?)?(?:\s+(?:spike|surge|rise|increase))?$/i, "Diesel Prices Rise"],
    [/^fuel(?:\s+prices?)?(?:\s+(?:spike|surge|rise|increase))?$/i, "Fuel Prices Rise"],
    [/^gas(?:oline)?(?:\s+prices?)?(?:\s+(?:spike|surge|rise|increase))?$/i, "Gas Prices Rise"],
    [/^(?:crude\s+)?oil(?:\s+prices?)?(?:\s+(?:spike|surge|rise|increase))?$/i, "Oil Prices Rise"],
    [/^brent(?:\s+crude)?(?:\s+prices?)?(?:\s+(?:spike|surge|rise))?$/i, "Oil Prices Rise"],
    [/^natural\s+gas(?:\s+prices?)?(?:\s+(?:spike|surge|rise))?$/i, "Natural Gas Prices Rise"],
    [/^energy(?:\s+(?:prices?|costs?))?(?:\s+(?:spike|surge|rise|increase))?$/i, "Energy Costs Rise"],
    [/^(?:electric(?:ity)?|utility|power)(?:\s+(?:prices?|costs?|bills?))?(?:\s+(?:spike|surge|rise))?$/i, "Energy Costs Rise"],
    [/^gold(?:\s+prices?)?(?:\s+(?:spike|surge|rise|fall|move))?$/i, "Gold Prices Move"],
    [/^copper(?:\s+prices?)?(?:\s+(?:spike|surge|rise))?$/i, "Copper Prices Rise"],
    [/^(?:eur\/?usd|euro\s+(?:appreciation|strength(?:ens)?|rises?))$/i, "Euro Strengthens"],
    [/^(?:usd\/?jpy|yen\s+(?:appreciation|strength(?:ens)?|rises?))$/i, "Yen Strengthens"],
    [/^(?:gbp\/?usd|pound\s+(?:appreciation|strength(?:ens)?|rises?))$/i, "Pound Strengthens"],
    [/^dollar\s+(?:appreciation|strength(?:ens)?|rises?)$/i, "Dollar Strengthens"],
    [/^(?:fx\s+(?:volatility|risk|moves?)|currency\s+(?:moves?\s+)?against\s+you|adverse\s+fx)$/i, "Currency Against You"],
    [/^(?:demand\s+(?:slowdown|decline|drop|weakness)|fewer\s+customers|recession(?:\s+risk)?)$/i, "Recession"],
    [/^unemployment\s+(?:rise|increase|spike)$/i, "Unemployment Rises"],
    [/^economic\s+(?:slowdown|downturn|strain)$/i, "Recession"],
  ];

  for (const [pattern, replacement] of replacements) {
    if (pattern.test(n)) return replacement;
  }

  // Generic formula: "{Thing} (commodity) price(s) spike/surge/…" → "{Thing} Prices Rise/Fall"
  const laborOrCostInflation = n.match(
    /^(.+?)\s+costs?\s+inflation(?:\s+(?:spike|surge|rise))?$/i,
  );
  if (laborOrCostInflation) {
    const thing = cleanThing(laborOrCostInflation[1]);
    if (thing) return titleCaseRisk(`${thing} Costs Rise`);
  }
  const priceUp = n.match(
    /^(.+?)\s+(?:commodity\s+)?(?:prices?|costs?)\s+(?:spike|surge|increase|rise|escalation)$/i,
  );
  if (priceUp) {
    const thing = cleanThing(priceUp[1]);
    if (thing) {
      // Prefer the commodity word when business context is prepended (e.g. "Trucking Fuel")
      const commodity = thing.match(
        /\b(fuel|diesel|gas|gasoline|oil|coffee(?:\s+beans?)?|wheat|corn|copper|gold|dairy|food|labor|milk|energy|electric(?:ity)?|power)\b/i,
      );
          const label = commodity ? commodity[1] : thing;
          const isCost = /labor|wage|payroll|food|dairy|milk|energy|electric|utility|power/i.test(
            label,
          );
      return titleCaseRisk(`${label} ${isCost ? "Costs" : "Prices"} Rise`);
    }
  }
  const priceDown = n.match(
    /^(.+?)\s+(?:commodity\s+)?(?:prices?|costs?)\s+(?:drop|fall|decline|crash|collapse)$/i,
  );
  if (priceDown) {
    const thing = cleanThing(priceDown[1]);
    if (thing) return titleCaseRisk(`${thing} Prices Fall`);
  }
  const inflation = n.match(
    /^(.+?)\s+(?:supply\s+)?(?:chain\s+)?inflation(?:\s+(?:spike|surge))?$/i,
  );
  if (inflation) {
    const thing = cleanThing(inflation[1]).replace(/\bcosts?\b/gi, "").trim();
    if (thing) return titleCaseRisk(`${thing} Costs Rise`);
  }

  // Fallback jargon cleanup for anything else
  n = n
    .replace(/\bcommodity\b/gi, "")
    .replace(/\bsupply(?:\s+chain)?\b/gi, "")
    .replace(/\b(spike|surge|escalation|increase)\b/gi, "Rise")
    .replace(/\b(drop|decline|crash|collapse)\b/gi, "Fall")
    .replace(/\binflation\b/gi, "Costs")
    .replace(/\brainfall\b/gi, "Rain")
    .replace(/\bappreciation\b/gi, "Strengthens")
    .replace(/\bdepreciation\b/gi, "Weakens")
    .replace(/\bvolatility\b/gi, "Moves")
    .replace(/\b(fomc|effr|cpi|ppi|pce)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  // Cap length: keep first ~6 words
  const parts = n.split(" ").filter(Boolean);
  if (parts.length > 6) n = parts.slice(0, 6).join(" ");

  return titleCaseRisk(n);
}

/** Demo / LOB families for ensure-* injection and tailored descriptions. */
type LobProfile =
  | "trucking"
  | "carWash"
  | "iceCream"
  | "cafe"
  | "restaurant"
  | "construction"
  | "consumer";

/** How recession / demand risks show up for this business. */
type DemandProfile = "consumer" | "trucking" | "carWash" | "construction" | "generic";

/** QSR chains, food brands, and generic food-service keywords — not an exhaustive brand list. */
const FOOD_SERVICE_RE =
  /restaurant|food service|diner|bistro|eatery|catering|food truck|qsr|fast food|fast casual|quick service|mexican grill|pizzeria|taqueria|grill|kitchen|bakery|pizza|burger|taco|burrito|sandwich|deli|takeout|take-out|drive[\s-]thru|drive[\s-]through|dining|wings|sushi|ramen|noodle|steakhouse|steak house|bbq|barbecue|seafood|chipotle|mcdonald|starbucks|wendy|taco bell|subway|panera|dunkin|domino|papa john|burger king|sonic|arbys|popeyes|culver|in-n-out|five guys|shake shack|sweetgreen|cava|qdoba|pizza hut|kfc|chick-fil-a|chick fil a|panda express|olive garden|applebee|ihop|denny|buffalo wild|wingstop|jersey mike|firehouse subs|potbelly|noodles|cmg|qsr chain/i;

export function isFoodServiceBusiness(business: string, location?: string): boolean {
  return FOOD_SERVICE_RE.test(`${business} ${location || ""}`.toLowerCase());
}

function lobProfile(business: string, location?: string): LobProfile | null {
  const text = `${business} ${location || ""}`.toLowerCase();
  if (/truck|fleet|freight|logistics|hauling|courier|delivery fleet/.test(text)) {
    return "trucking";
  }
  if (/car wash|auto detail|detailing/.test(text)) return "carWash";
  if (/ice cream|gelato|soft serve|frozen yogurt|froyo/.test(text)) return "iceCream";
  if (/coffee|cafe|café|espresso|roaster|starbucks|dunkin|peet|blue bottle|coffee shop/.test(text)) {
    return "cafe";
  }
  if (isFoodServiceBusiness(business, location)) return "restaurant";
  if (/construction|contractor|roofing|landscap|lawn care|plumb|hvac install/.test(text)) {
    return "construction";
  }
  if (isConsumerCyclicalBusiness(business, location)) return "consumer";
  return null;
}

function demandProfile(business: string, location?: string): DemandProfile {
  const lob = lobProfile(business, location);
  if (lob === "trucking") return "trucking";
  if (lob === "carWash") return "carWash";
  if (lob === "construction") return "construction";
  if (lob === "restaurant" || lob === "cafe" || isFoodServiceBusiness(business, location)) {
    return "consumer";
  }
  if (lob) return "consumer";
  return "generic";
}

const GENERIC_CANNED_DESCRIPTIONS = new Set([
  "rain and snow lead to fewer customers.",
  "bad weather leads to fewer customers.",
  "cold days mean fewer customers.",
  "the colder it gets, the fewer customers show up.",
  "extreme heat leads to fewer customers.",
  "extreme heat changes who shows up.",
  "economic slowdown leads to lower demand.",
  "floating mortgage or loan payments go up.",
  "higher power and gas bills cut into profit.",
  "fuel costs go up.",
  "higher bean costs squeeze margins.",
  "food and supply costs go up.",
  "currency moves change what you pay or earn.",
]);

function isGenericCannedDescription(description: string): boolean {
  return GENERIC_CANNED_DESCRIPTIONS.has(description.toLowerCase().replace(/\s+/g, " ").trim());
}

function descriptionMismatchesBusiness(description: string, business: string): boolean {
  const d = description.toLowerCase();
  const profile = demandProfile(business);
  if (profile === "trucking" && /fewer customers|foot traffic|walk-?in/.test(d)) return true;
  if (profile === "trucking" && /lower demand/.test(d) && !/freight|shipping|haul/.test(d)) {
    return true;
  }
  if (profile === "carWash" && /fewer customers/.test(d)) return true;
  if (profile === "construction" && /fewer customers/.test(d)) return true;
  if (
    (profile === "consumer" || isFoodServiceBusiness(business)) &&
    /lower demand/.test(d) &&
    !/fewer customers|fewer (?:car )?washes|fewer jobs|less freight/.test(d)
  ) {
    return true;
  }
  return false;
}

/**
 * Plain shop-owner line for common risk names — tailored to THIS business.
 * Owners are not quants; keep cause → effect in everyday words.
 */
function defaultDescriptionForRisk(name: string, business?: string, location?: string): string | null {
  const n = name.toLowerCase();
  const ent = findEnterpriseProfile(business || "", location);
  if (ent) {
    const seed = ent.risks.find((r) => r.name.toLowerCase() === n || n.includes(r.name.toLowerCase().split(" ")[0]));
    if (seed && /recession|dollar|interest|trade|tariff|energy|unemployment|antitrust/i.test(n)) {
      const exact = ent.risks.find((r) => r.name.toLowerCase() === name.toLowerCase());
      if (exact) return exact.description;
    }
    if (/recession|fewer customers|unemployment|demand/.test(n)) {
      if (ent.id === "apple") return "Consumer demand softens and iPhone and services growth slows.";
      if (ent.id === "microsoft") return "IT budgets freeze and cloud and software deal cycles slow.";
      if (ent.id === "salesforce") return "Enterprise software budgets shrink and seat expansions stall.";
    }
    if (/dollar|fx|currency|euro|yen/.test(n)) {
      return "FX moves compress overseas revenue when converted to USD.";
    }
    if (/interest|fed rate|rates? rise/.test(n)) {
      return "Higher rates raise financing costs and pressure valuations.";
    }
    if (/tariff|trade|china|antitrust|regulation/.test(n)) {
      return "Trade or regulatory friction raises costs and constrains growth.";
    }
    if (/energy|electric|utility|natural gas/.test(n)) {
      return "Higher power costs lift operating and datacenter spend.";
    }
  }

  const profile = demandProfile(business || "", location);

  if (/rain|snow|inclement|bad weather|precip/.test(n)) {
    switch (profile) {
      case "trucking":
        return "Rain and snow slow routes and cut shipping volume.";
      case "carWash":
        return "Rain and snow mean fewer washes.";
      case "construction":
        return "Rain and snow delay jobs and slow work.";
      case "consumer":
        return "Rain and snow lead to fewer customers.";
      default:
        return "Rain and snow disrupt day-to-day operations.";
    }
  }
  if (/cold weather/.test(n)) {
    switch (profile) {
      case "trucking":
        return "Cold weather slows routes and cuts freight volume.";
      case "carWash":
        return "Cold days mean fewer washes.";
      case "construction":
        return "Cold weather slows outdoor work.";
      case "consumer":
        return "Cold days mean fewer customers.";
      default:
        return "Cold weather disrupts operations.";
    }
  }
  if (/hot weather|heat/.test(n)) {
    switch (profile) {
      case "trucking":
        return "Extreme heat slows drivers and cuts freight volume.";
      case "carWash":
        return "Extreme heat leads to fewer washes.";
      case "construction":
        return "Extreme heat slows outdoor work.";
      case "consumer":
        return "Extreme heat leads to fewer customers.";
      default:
        return "Extreme heat disrupts operations.";
    }
  }
  if (/recession|fewer customers|unemployment|demand/.test(n)) {
    switch (profile) {
      case "trucking":
        return "Economic slowdown means less freight to haul.";
      case "carWash":
        return "Economic slowdown means fewer car washes.";
      case "construction":
        return "Economic slowdown means fewer jobs.";
      case "consumer":
        return "Economic slowdown leads to fewer customers.";
      default:
        return "Economic slowdown leads to lower demand.";
    }
  }
  if (/interest|rate|loan|mortgage|fed rate/.test(n)) {
    return "Floating mortgage or loan payments go up.";
  }
  if (/energy|electric|utility|power|natural gas/.test(n)) {
    return "Higher power and gas bills cut into profit.";
  }
  if (/coffee/.test(n)) return "Higher bean costs squeeze margins.";
  if (/food|dairy/.test(n)) return "Food and supply costs go up.";
  if (/fuel|diesel|gas prices|oil/.test(n)) {
    return profile === "trucking"
      ? "Higher fuel costs squeeze freight margins."
      : "Fuel costs go up.";
  }
  if (/euro|yen|pound|dollar|currency|fx/.test(n)) {
    return "Currency moves change what you pay or earn.";
  }
  return null;
}

function looksTooAi(description: string): boolean {
  return (
    /deters?|discretionary|negatively impacts?|operational|foot traffic|eat into|cash flow|drivers from|precipitation|strain leads|impacts? (your|our|the)/i.test(
      description,
    ) || description.split(/\s+/).length > 14
  );
}

function simplifyRiskDescription(
  description: string,
  context?: { name?: string; business?: string; location?: string },
): string {
  let d = description.replace(/\s+/g, " ").trim();
  const sentence = d.split(/(?<=[.!?])\s+/)[0] || d;
  d = sentence.replace(/\s+/g, " ").trim();

  const name = context?.name || "";
  const business = context?.business || "";
  const location = context?.location;
  const fallback = defaultDescriptionForRisk(name, business, location);

  const shouldReplace =
    !d ||
    isGenericCannedDescription(d) ||
    descriptionMismatchesBusiness(d, business) ||
    looksTooAi(d);

  if (fallback && shouldReplace) return fallback;
  if (!d && fallback) return fallback;

  if (looksTooAi(d)) {
    // Unknown risk name but corporate tone — shorten to something readable
    d = d
      .replace(/\bdeters?\b/gi, "keeps away")
      .replace(/\bdiscretionary\b/gi, "")
      .replace(/\bnegatively impacts?\b/gi, "hurts")
      .replace(/\boperational costs?\b/gi, "costs")
      .replace(/\bfoot traffic\b/gi, "customers")
      .replace(/\beat into(?:\s+your)?\s+cash flow\b/gi, "go up")
      .replace(/\s+/g, " ")
      .trim();
    if (fallback && (isGenericCannedDescription(d) || !d)) return fallback;
  } else {
    d = d
      .replace(/\bdeters?\b/gi, "keeps away")
      .replace(/\bdiscretionary\b/gi, "")
      .replace(/\bfoot traffic\b/gi, "customers")
      .replace(/\s+/g, " ")
      .trim();
  }

  if (d.length > 80) d = `${d.slice(0, 77).replace(/\s+\S*$/, "")}…`;
  return d || fallback || d;
}

/** Retail / discretionary SMBs hurt when consumers pull back. */
export function isConsumerCyclicalBusiness(business: string, location?: string): boolean {
  if (isFoodServiceBusiness(business, location)) return true;
  const text = `${business} ${location || ""}`.toLowerCase();
  return /car wash|auto detail|detailing|laundry|dry clean|salon|barbershop|spa|nail|gym|fitness|yoga|coffee|cafe|café|restaurant|food service|ice cream|gelato|bakery|brewery|bar|pub|retail|shop|store|boutique|hotel|motel|tourism|hospitality|venue|wedding|cinema|theater|entertainment|bowling|arcade|pet groom|dog wash|landscap|lawn care|florist|gift shop/.test(
    text,
  );
}

/** Fleet / freight operators — diesel, freight demand, route weather. */
export function isTruckingBusiness(business: string, location?: string): boolean {
  return lobProfile(business, location) === "trucking";
}

const DEMAND_SEARCH_QUERY =
  "recession KXRECSSNBER KXNBERRECESSQ unemployment KXU3 KXU3MAX GDP KXGDP consumer demand retail sales KXRETAIL fewer customers";

const DIESEL_SEARCH_QUERY =
  "diesel KXDIESEL KXDIESELW KXAAAGAS KXAAAGASW gasoline fuel gas price";

const COFFEE_SEARCH_QUERY = "coffee KXCOFFEEMON coffee bean price";

const FOOD_SEARCH_QUERY = "dairy milk food grocery coffee corn";

const ENERGY_SEARCH_QUERY =
  "natural gas KXNATGASMON KXNATGAS electricity utility power energy";

const INTEREST_RATE_SEARCH_QUERY =
  "Fed rate hike FOMC decision KXFEDDECISION FEDHIKE EFFR federal funds interest rates meeting floating mortgage";

const MAX_RISKS = 6;

function riskHay(r: RiskFactor): string {
  return `${r.name} ${r.hurtIf} ${r.searchQuery} ${r.description}`;
}

function hasDemandRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /fewer customers|unemployment|recession|demand|consumer|retail sales|cyclical|freight/i.test(
      riskHay(r),
    ),
  );
}

function hasFuelOrDieselRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /diesel|fuel prices|fuel costs|gas prices|gasoline|oil prices|brent|wti|crude/i.test(riskHay(r)),
  );
}

function hasRainRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /heavy rain|rainfall|\brain\b|snow|precip|inclement/i.test(riskHay(r)),
  );
}

function hasRainOrWeatherRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /rain|snow|weather|storm|hurricane|precip|inclement|cold weather|hot weather|heat/i.test(
      riskHay(r),
    ),
  );
}

function hasColdWeatherRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) => /cold weather|freezing|low temp|below.*(?:55|60)/i.test(riskHay(r)));
}

function hasHotWeatherRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) => /hot weather|heat wave|extreme heat|high temp/i.test(riskHay(r)));
}

function hasCoffeeRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) => /coffee|bean|espresso|roast/i.test(riskHay(r)));
}

function hasFoodCostRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /food costs?|dairy|milk|grocery|supply cost|ingredient/i.test(riskHay(r)),
  );
}

function hasEnergyRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /energy|electric|utility|power|natural gas|natgas/i.test(riskHay(r)),
  );
}

function hasInterestRateRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /interest rate|fed rate|fed hike|fomc|effr|floating|mortgage|loan rate/i.test(riskHay(r)),
  );
}

function hasFxRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /dollar|fx|currency|euro|yen|pound|exchange|eurusd|usdjpy/i.test(riskHay(r)),
  );
}

function hasTradeOrRegulationRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /tariff|trade|china|antitrust|regulation|geopolitic|export control/i.test(riskHay(r)),
  );
}

function stripSmbWeatherRisks(risks: RiskFactor[]): RiskFactor[] {
  return risks.filter(
    (r) =>
      !/^(heavy rain|cold weather|hot weather|bad weather|inclement weather)\b/i.test(
        r.name.trim(),
      ),
  );
}

function ensureEnterpriseRisks(
  data: RiskExtraction,
  business: string,
  location?: string,
): RiskExtraction {
  const profile = findEnterpriseProfile(business, location);
  const seeds = profile
    ? profile.risks
    : isEnterpriseBusiness(business, location)
      ? genericEnterpriseRiskSeeds(business)
      : genericEnterpriseRiskSeeds(business);

  const injections: RiskFactor[] = [];
  for (const seed of seeds) {
    const nameKey = seed.name.toLowerCase();
    const already =
      data.risks.some((r) => r.name.toLowerCase() === nameKey) ||
      (/recession|unemployment|demand/i.test(nameKey) && hasDemandRisk(data.risks)) ||
      (/dollar|fx|currency/i.test(nameKey) && hasFxRisk(data.risks)) ||
      (/interest|fed rate|rates? rise/i.test(nameKey) && hasInterestRateRisk(data.risks)) ||
      (/energy/i.test(nameKey) && hasEnergyRisk(data.risks)) ||
      (/tariff|trade|antitrust|regulation/i.test(nameKey) && hasTradeOrRegulationRisk(data.risks));
    if (!already) injections.push({ ...seed });
  }

  const merged = mergeInjectedRisks(data, injections, stripSmbWeatherRisks);
  return merged;
}

function makeRecessionRisk(business: string, location?: string): RiskFactor {
  return {
    name: "Recession",
    description:
      defaultDescriptionForRisk("Recession", business, location) ||
      "Economic slowdown leads to lower demand.",
    hurtIf: "recession, rising unemployment, or weak demand",
    searchQuery: DEMAND_SEARCH_QUERY,
    severity: "high",
  };
}

function makeHeavyRainRisk(business: string, location?: string): RiskFactor {
  const { hub } = resolveWeatherHub(location, business);
  return {
    name: "Heavy Rain",
    description:
      defaultDescriptionForRisk("Heavy Rain", business, location) ||
      "Rain and snow disrupt day-to-day operations.",
    hurtIf: "heavy rain or bad weather",
    searchQuery: hub.rainKeywords,
    severity: "high",
  };
}

function makeColdWeatherRisk(business: string, location?: string): RiskFactor {
  const { hub } = resolveWeatherHub(location, business);
  const tempKeys = hub.tempSeries.length
    ? hub.tempSeries.join(" ")
    : "KXLOWTNYC LOWLAX low temperature";
  return {
    name: "Cold Weather",
    description:
      defaultDescriptionForRisk("Cold Weather", business, location) ||
      "Cold weather disrupts operations.",
    hurtIf: "temperatures stay cold or drop",
    searchQuery: `low temperature minimum cold below under <55 <60 or below ${tempKeys} ${hub.cityLabel}`,
    severity: "high",
  };
}

function makeHotWeatherRisk(business: string, location?: string): RiskFactor {
  const { hub } = resolveWeatherHub(location, business);
  const tempKeys = hub.tempSeries.length ? hub.tempSeries.join(" ") : "KXHIGHNY high temperature";
  return {
    name: "Hot Weather",
    description:
      defaultDescriptionForRisk("Hot Weather", business, location) ||
      "Extreme heat disrupts operations.",
    hurtIf: "temperatures stay hot or rise",
    searchQuery: `high temperature heat maximum above over KXHIGHNY ${tempKeys} ${hub.cityLabel}`,
    severity: "high",
  };
}

function makeDieselRisk(business: string, location?: string): RiskFactor {
  return {
    name: "Diesel Prices Rise",
    description:
      defaultDescriptionForRisk("Diesel Prices Rise", business, location) ||
      "Higher fuel costs squeeze freight margins.",
    hurtIf: "diesel or fuel prices rise",
    searchQuery: DIESEL_SEARCH_QUERY,
    severity: "high",
  };
}

function makeCoffeeRisk(business: string, location?: string): RiskFactor {
  return {
    name: "Coffee Bean Prices Rise",
    description:
      defaultDescriptionForRisk("Coffee Bean Prices Rise", business, location) ||
      "Higher bean costs squeeze margins.",
    hurtIf: "coffee commodity prices rise",
    searchQuery: COFFEE_SEARCH_QUERY,
    severity: "high",
  };
}

function makeFoodCostRisk(
  business: string,
  location?: string,
  severity: "high" | "medium" = "medium",
): RiskFactor {
  return {
    name: "Food Costs Rise",
    description:
      defaultDescriptionForRisk("Food Costs Rise", business, location) ||
      "Food and supply costs go up.",
    hurtIf: "food or dairy prices rise",
    searchQuery: FOOD_SEARCH_QUERY,
    severity,
  };
}

function makeEnergyRisk(business: string, location?: string): RiskFactor {
  return {
    name: "Energy Costs Rise",
    description:
      defaultDescriptionForRisk("Energy Costs Rise", business, location) ||
      "Higher power and gas bills cut into profit.",
    hurtIf: "energy, electricity, or natural gas prices rise",
    searchQuery: ENERGY_SEARCH_QUERY,
    severity: "medium",
  };
}

function makeInterestRateRisk(business: string, location?: string): RiskFactor {
  return {
    name: "Interest Rates Rise",
    description:
      defaultDescriptionForRisk("Interest Rates Rise", business, location) ||
      "Floating mortgage or loan payments go up.",
    hurtIf: "Fed rate hike or higher floating interest payments",
    searchQuery: INTEREST_RATE_SEARCH_QUERY,
    severity: "medium",
  };
}

const SEVERITY_ORDER: Record<"high" | "medium" | "low", number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function sortRisksBySeverity(risks: RiskFactor[]): RiskFactor[] {
  return [...risks].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
  );
}

function mergeInjectedRisks(
  data: RiskExtraction,
  injections: RiskFactor[],
  postProcess?: (risks: RiskFactor[]) => RiskFactor[],
): RiskExtraction {
  if (injections.length === 0 && !postProcess) return data;
  let risks = [...injections, ...data.risks];
  if (postProcess) risks = postProcess(risks);
  const seen = new Set<string>();
  risks = sortRisksBySeverity(risks).filter((r) => {
    const key = r.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    ...data,
    risks: risks.slice(0, MAX_RISKS),
  };
}

function ensureConsumerDemandRisk(
  data: RiskExtraction,
  business: string,
  location?: string,
): RiskExtraction {
  if (!isConsumerCyclicalBusiness(business, location) || hasDemandRisk(data.risks)) {
    return data;
  }
  return mergeInjectedRisks(data, [makeRecessionRisk(business, location)]);
}

/** Restaurants, QSR chains, and named food brands — food costs, walk-in weather, recession. */
function ensureFoodServiceRisks(
  data: RiskExtraction,
  business: string,
  location?: string,
): RiskExtraction {
  if (!isFoodServiceBusiness(business, location)) return data;
  const lob = lobProfile(business, location);
  if (lob === "cafe" || lob === "iceCream") return data;

  const injections: RiskFactor[] = [];
  if (!hasFoodCostRisk(data.risks)) {
    injections.push(makeFoodCostRisk(business, location, "high"));
  }
  if (!hasDemandRisk(data.risks)) {
    injections.push(makeRecessionRisk(business, location));
  }
  if (!hasRainRisk(data.risks)) {
    injections.push(makeHeavyRainRisk(business, location));
  }
  if (!hasEnergyRisk(data.risks)) {
    injections.push(makeEnergyRisk(business, location));
  }
  if (!hasInterestRateRisk(data.risks)) {
    injections.push(makeInterestRateRisk(business, location));
  }
  return mergeInjectedRisks(data, injections);
}

/** Per-LOB injection — only adds missing high-value risks; never wipes good AI output. */
function ensureLobExposureRisks(
  data: RiskExtraction,
  business: string,
  location?: string,
): RiskExtraction {
  const profile = lobProfile(business, location);
  if (!profile) return data;

  const injections: RiskFactor[] = [];

  switch (profile) {
    case "trucking":
      if (!hasFuelOrDieselRisk(data.risks)) injections.push(makeDieselRisk(business, location));
      if (!hasDemandRisk(data.risks)) injections.push(makeRecessionRisk(business, location));
      if (!hasRainRisk(data.risks)) injections.push(makeHeavyRainRisk(business, location));
      if (!hasInterestRateRisk(data.risks)) {
        injections.push(makeInterestRateRisk(business, location));
      }
      return mergeInjectedRisks(data, injections, (risks) =>
        hasFuelOrDieselRisk(risks)
          ? risks.filter((r) => !/^energy costs rise$/i.test(r.name.trim()))
          : risks,
      );

    case "carWash":
      // Rain cuts washes — not cold temps as the primary weather risk
      if (!hasRainRisk(data.risks)) injections.push(makeHeavyRainRisk(business, location));
      if (!hasEnergyRisk(data.risks)) injections.push(makeEnergyRisk(business, location));
      if (!hasInterestRateRisk(data.risks)) {
        injections.push(makeInterestRateRisk(business, location));
      }
      break;

    case "iceCream":
      if (!hasColdWeatherRisk(data.risks)) injections.push(makeColdWeatherRisk(business, location));
      if (!hasFoodCostRisk(data.risks)) injections.push(makeFoodCostRisk(business, location, "high"));
      if (!hasEnergyRisk(data.risks)) injections.push(makeEnergyRisk(business, location));
      break;

    case "cafe":
      if (!hasCoffeeRisk(data.risks)) injections.push(makeCoffeeRisk(business, location));
      if (!hasFoodCostRisk(data.risks)) injections.push(makeFoodCostRisk(business, location));
      if (!hasRainRisk(data.risks)) injections.push(makeHeavyRainRisk(business, location));
      if (!hasEnergyRisk(data.risks)) injections.push(makeEnergyRisk(business, location));
      if (!hasInterestRateRisk(data.risks)) {
        injections.push(makeInterestRateRisk(business, location));
      }
      break;

    case "restaurant":
      // Handled by ensureFoodServiceRisks — keep profile for demand descriptions
      break;

    case "construction":
      if (!hasRainRisk(data.risks)) injections.push(makeHeavyRainRisk(business, location));
      if (!hasHotWeatherRisk(data.risks)) injections.push(makeHotWeatherRisk(business, location));
      if (!hasDemandRisk(data.risks)) injections.push(makeRecessionRisk(business, location));
      if (!hasFuelOrDieselRisk(data.risks)) injections.push(makeDieselRisk(business, location));
      break;

    case "consumer":
      if (!hasRainRisk(data.risks)) injections.push(makeHeavyRainRisk(business, location));
      if (!hasInterestRateRisk(data.risks)) {
        injections.push(makeInterestRateRisk(business, location));
      }
      break;
  }

  return mergeInjectedRisks(data, injections);
}

function ensureLocationRainSearchQuery(
  risks: RiskFactor[],
  business: string,
  location?: string,
): RiskFactor[] {
  const { hub, matched } = resolveWeatherHub(location, business);
  if (!matched || !hubHasRainSeries(hub)) return risks;

  return risks.map((r) => {
    if (!/heavy rain|bad weather|rainfall|inclement/i.test(r.name)) return r;
    const hasLocalSeries = hub.rainSeries.some((s) =>
      r.searchQuery.toUpperCase().includes(s),
    );
    if (hasLocalSeries) return r;
    return {
      ...r,
      searchQuery: `${hub.rainKeywords} ${r.searchQuery}`.trim(),
    };
  });
}

function normalizeRiskExtraction(
  data: RiskExtraction,
  location?: string,
  business?: string,
  mode: AppMode = "smb",
): RiskExtraction {
  const normalized: RiskExtraction = {
    ...data,
    risks: data.risks.map((r) => ({
      ...r,
      name: simplifyRiskName(r.name, location),
      description: simplifyRiskDescription(r.description, {
        name: r.name,
        business: business || data.businessSummary,
        location,
      }),
    })),
  };
  const biz = business || data.businessSummary || "";

  if (mode === "enterprise") {
    const withEnterprise = ensureEnterpriseRisks(normalized, biz, location);
    return {
      ...withEnterprise,
      risks: sortRisksBySeverity(
        withEnterprise.risks.map((r) => ({
          ...r,
          description: simplifyRiskDescription(r.description, {
            name: r.name,
            business: biz,
            location,
          }),
        })),
      ).slice(0, MAX_RISKS),
    };
  }

  const withDemand = ensureConsumerDemandRisk(normalized, biz, location);
  const withFood = ensureFoodServiceRisks(withDemand, biz, location);
  const withLob = ensureLobExposureRisks(withFood, biz, location);
  const withRainQuery = ensureLocationRainSearchQuery(withLob.risks, biz, location);
  return {
    ...withLob,
    risks: sortRisksBySeverity(
      withRainQuery.map((r) => ({
        ...r,
        description: simplifyRiskDescription(r.description, {
          name: r.name,
          business: biz,
          location,
        }),
      })),
    ).slice(0, MAX_RISKS),
  };
}

function heuristicRisks(input: {
  business: string;
  location?: string;
  mode?: AppMode;
}): RiskExtraction {
  const mode = resolveAppMode(input.mode);
  if (mode === "enterprise") {
    const profile = findEnterpriseProfile(input.business, input.location);
    const seeds = profile
      ? profile.risks
      : genericEnterpriseRiskSeeds(input.business);
    return normalizeRiskExtraction(
      {
        businessSummary: input.business.slice(0, 200),
        risks: seedsToRiskFactors(seeds).slice(0, 5),
      },
      input.location,
      input.business,
      "enterprise",
    );
  }

  const text = `${input.business} ${input.location || ""}`.toLowerCase();
  const risks: RiskExtraction["risks"] = [];

  if (
    /weather|heat|cold|rain|storm|hurricane|outdoor|venue|farm|agricultur|construction|hotel|tourism|wedding|ice cream|scoop|parlor|food service|restaurant|coffee|cafe|café|car wash|laundry|salon|gym|retail|truck|fleet|freight|logistics|hauling|courier/.test(
      text,
    ) ||
    isFoodServiceBusiness(input.business, input.location)
  ) {
    const loc = input.location || "";
    const coldSensitive = /ice cream|gelato|soft serve|outdoor|patio|beach|pool|scoop|parlor/.test(text);
    const heatSensitive = /outdoor|venue|wedding|farm|agricultur|construction|heat|patio|pool|beach/.test(text);
    const rainSensitive =
      /rain|truck|fleet|freight|logistics|car wash|precip|coffee|cafe|café|restaurant|laundry|salon|gym|retail|hotel|tourism|venue|wedding|outdoor|ice cream|gelato|construction|contractor|roofing|landscap/.test(
        text,
      ) || isFoodServiceBusiness(input.business, input.location);
    if (coldSensitive) {
      const { hub } = resolveWeatherHub(input.location, input.business);
      const tempKeys = hub.tempSeries.length
        ? hub.tempSeries.join(" ")
        : "KXLOWTNYC LOWLAX low temperature";
      risks.push({
        name: "Cold Weather",
        description:
          defaultDescriptionForRisk("Cold Weather", input.business, input.location) ||
          "Cold weather disrupts operations.",
        hurtIf: "temperatures stay cold or drop",
        searchQuery: `low temperature minimum cold below under <55 <60 or below KXLOWTNYC LOWLAX ${tempKeys} ${hub.cityLabel} ${loc}`,
        severity: "high",
      });
    }
    if (heatSensitive && !coldSensitive) {
      const { hub } = resolveWeatherHub(input.location, input.business);
      const tempKeys = hub.tempSeries.length
        ? hub.tempSeries.join(" ")
        : "KXHIGHNY high temperature";
      risks.push({
        name: "Hot Weather",
        description:
          defaultDescriptionForRisk("Hot Weather", input.business, input.location) ||
          "Extreme heat disrupts operations.",
        hurtIf: "temperatures stay hot or rise",
        searchQuery: `high temperature heat maximum above over KXHIGHNY ${tempKeys} ${hub.cityLabel} ${loc}`,
        severity: "high",
      });
    }
    if (rainSensitive || (!coldSensitive && !heatSensitive)) {
      const rainName = rainSensitive ? "Heavy Rain" : "Bad Weather";
      risks.push({
        name: rainName,
        description:
          defaultDescriptionForRisk(rainName, input.business, input.location) ||
          "Bad weather disrupts operations.",
        hurtIf: "heavy rain or bad weather",
        searchQuery: rainSensitive
          ? (() => {
              const { hub } = resolveWeatherHub(input.location, input.business);
              return hub.rainKeywords;
            })()
          : `high temperature heat hurricane storm weather climate ${loc}`,
        severity: "high",
      });
    }
  }

  if (/coffee|cafe|café/.test(text)) {
    risks.push(makeCoffeeRisk(input.business, input.location));
    risks.push(makeFoodCostRisk(input.business, input.location));
  }

  if (/ice cream|gelato|soft serve|frozen yogurt|froyo/.test(text)) {
    risks.push(makeFoodCostRisk(input.business, input.location, "high"));
  }

  if (/restaurant|food service|diner|bistro|eatery|catering/.test(text) || isFoodServiceBusiness(input.business, input.location)) {
    risks.push(makeFoodCostRisk(input.business, input.location, "high"));
  }

  // Utilities / HVAC / equipment — cafes, restaurants, car washes, cold storage, etc.
  // Trucking gets diesel via ensureTruckingExposureRisks, not generic energy.
  if (
    !isTruckingBusiness(input.business, input.location) &&
    (/coffee|cafe|café|restaurant|food service|ice cream|gelato|car wash|laundry|hotel|motel|gym|warehouse|cold storage|refrigerat|bakery|brewery|manufactur|data center/.test(
      text,
    ) ||
      isFoodServiceBusiness(input.business, input.location) ||
      /energy|electric|utility|power bill|hvac|heating|cooling/.test(text))
  ) {
    risks.push(makeEnergyRisk(input.business, input.location));
  }

  if (
    risks.length === 0 ||
    isConsumerCyclicalBusiness(input.business, input.location) ||
    isTruckingBusiness(input.business, input.location)
  ) {
    risks.push(makeRecessionRisk(input.business, input.location));
  }

  // Most brick-and-mortar SMBs carry a mortgage or floating-rate loan
  const smbWithDebt =
    /coffee|cafe|café|restaurant|food service|ice cream|gelato|car wash|laundry|hotel|motel|gym|bakery|brewery|retail|shop|store|salon|barbershop|bar|pub|venue|wedding|warehouse|office|clinic|dental|truck|fleet|manufactur|construction|contractor|chipotle|mcdonald|starbucks|pizza|burger|qsr|fast food/.test(
      text,
    ) ||
    isFoodServiceBusiness(input.business, input.location);
  if (
    smbWithDebt ||
    /rate|mortgage|loan|credit|bank|financ|housing|real estate|interest|fed hike|floating/.test(text)
  ) {
    risks.push(makeInterestRateRisk(input.business, input.location));
  }

  if (
    /fx|forex|currency|exchange rate|euro|yen|peso|usd\/|eur\/|jpy|gbp|cny|rmb|import|export|overseas|foreign|dollar/.test(
      text,
    )
  ) {
    const pairHints: string[] = [];
    if (/euro|eur\b|europe/.test(text)) pairHints.push("EURUSD EUR/USD euro");
    if (/yen|jpy|japan/.test(text)) pairHints.push("USDJPY USD/JPY yen");
    if (/pound|gbp|uk|britain/.test(text)) pairHints.push("GBPUSD GBP/USD pound");
    if (/peso|mexico|mxn/.test(text)) pairHints.push("peso FXPESO USD/MXN");
    if (/yuan|cny|rmb|china/.test(text)) pairHints.push("CNY USD/RMB yuan");
    if (/aud|australia/.test(text)) pairHints.push("AUDUSD AUD/USD");
    risks.push({
      name: /euro|eur\b/.test(text)
        ? "Euro Strengthens"
        : /yen|jpy/.test(text)
          ? "Yen Strengthens"
          : "Currency Against You",
      description: "FX moves change what you pay or earn abroad.",
      hurtIf: /strong(er)? dollar|usd rise|dollar up|yen fall|euro fall|currency weak/.test(text)
        ? "USD strengthens or foreign currency weakens against the dollar"
        : /weak(er)? dollar|usd fall|dollar down|yen rise|euro rise|currency strong/.test(text)
          ? "USD weakens or foreign currency strengthens against the dollar"
          : "Adverse FX move versus the dollar",
      searchQuery:
        pairHints.join(" ") ||
        "EURUSD USDJPY GBPUSD FX forex exchange rate currency euro yen pound",
      severity: "high",
    });
  }

  if (
    /commodity|commodities|oil|brent|wti|crude|gas price|gasoline|diesel|fuel|gold|silver|copper|corn|wheat|nat ?gas|natural gas|jet fuel|energy price/.test(
      text,
    ) &&
    !/coffee|cafe|café/.test(text)
  ) {
    const cmdHints: string[] = [];
    if (/brent/.test(text)) cmdHints.push("Brent KXBRENTMON crude oil");
    if (/wti|crude|oil/.test(text)) cmdHints.push("WTI KXWTI crude oil");
    if (/gas price|gasoline|fuel|petrol/.test(text)) cmdHints.push("gas price KXAAAGASW gasoline");
    if (/diesel/.test(text)) cmdHints.push("diesel KXDIESELD");
    if (/gold/.test(text)) cmdHints.push("gold KXGOLDMON");
    if (/silver/.test(text)) cmdHints.push("silver KXSILVERMON");
    if (/copper/.test(text)) cmdHints.push("copper KXCOPPERMON");
    if (/corn|grain|agricultur/.test(text)) cmdHints.push("corn KXCORNMON");
    if (/nat ?gas|natural gas/.test(text)) cmdHints.push("natural gas KXNATGASMON");
    const cmdName = /diesel/.test(text)
      ? "Diesel Prices Rise"
      : /gas price|gasoline|fuel|petrol/.test(text)
        ? "Fuel Prices Rise"
        : /oil|brent|wti|crude/.test(text)
          ? "Oil Prices Rise"
          : /copper/.test(text)
            ? "Copper Prices Rise"
            : /gold/.test(text)
              ? "Gold Prices Move"
              : /nat ?gas|natural gas/.test(text)
                ? "Natural Gas Prices Rise"
                : "Input Prices Rise";
    risks.push({
      name: cmdName,
      description: "Higher input prices squeeze margins.",
      hurtIf: /price (go |goes |going )?up|cost(s)? rise|more expensive|higher oil|higher gas/.test(text)
        ? "Commodity prices rise"
        : /price (go |goes |going )?down|cheaper|lower oil|crash/.test(text)
          ? "Commodity prices fall"
          : "Adverse commodity price move",
      searchQuery:
        cmdHints.join(" ") || "oil Brent WTI gold copper gasoline diesel commodity price",
      severity: "high",
    });
  }

  if (risks.length === 0) {
    risks.push(makeRecessionRisk(input.business, input.location));
  }

  return normalizeRiskExtraction(
    {
      businessSummary: input.business.slice(0, 200),
      risks: risks.slice(0, 5),
    },
    input.location,
    input.business,
    mode,
  );
}

export async function extractRisks(input: {
  business: string;
  location?: string;
  horizon?: string;
  notional: number;
  mode?: AppMode;
}): Promise<RiskExtraction> {
  const mode = resolveAppMode(input.mode);
  if (!hasLlmKey()) {
    return heuristicRisks(input);
  }

  const client = getOpenAI();
  const enterpriseBlock =
    mode === "enterprise"
      ? `
MODE: ENTERPRISE (public company / corporate treasury).
- ALWAYS cover full-stack corporate risks: FX (Dollar Strengthens / EURUSD), Interest Rates Rise, Recession (demand/IT spend/consumer as fits THIS company), Energy Costs Rise when datacenters or heavy ops apply, Trade Tariffs / China regulation / Antitrust when geopolitics or regulation matters.
- Do NOT invent SMB walk-in weather (Heavy Rain, Cold Weather, Hot Weather) as primary risks for Apple, Microsoft, Salesforce, or similar enterprises.
- Descriptions: short CFO-plain lines tailored to THIS company (e.g. Apple recession → consumer/iPhone soft; Microsoft → IT/cloud budgets; Salesforce → SaaS seats).
- searchQuery should target Kalshi macro/FX/Fed/energy/tariff markets — not city rain/temp series.
`
      : "";

  const prompt = `You are the risk brain for Shield. A user describes ANY business; you list the major risks that matter for that business so we can find Kalshi hedges.
${enterpriseBlock}
Think from scratch for THIS business — do not use a fixed industry template. Ask: what can materially hurt revenue or margins over the horizon?

Scan every category below and INCLUDE each one that clearly applies (skip ones that do not):
1. Key inputs they buy (beans, food, fuel, parts, commodities, materials)
2. Energy / utilities (electricity, natural gas, HVAC, power-heavy ops)
3. Weather / foot traffic (rain, cold, heat, storms — if location or walk-ins matter)${
    mode === "enterprise" ? " — SKIP for large enterprises unless explicitly weather-exposed" : ""
  }
4. Customer demand (recession, unemployment, fewer customers)
5. Financing / rates — INCLUDE for most SMBs (cafes, restaurants, car washes, shops, hotels, etc.). Many carry a mortgage or floating-rate loan; Fed hikes raise payments. Skip only for businesses that clearly have no property/debt exposure.
6. FX / currency (imports, exports, overseas costs or revenue)
7. Labor costs (if staffing is a big cost)
8. Elections / policy — ONLY if the user clearly mentions politics, regulation, or elections${
    mode === "enterprise" ? " — OR trade/tariffs/antitrust clearly apply to this corporation" : ""
  }

For cafes, restaurants, car washes, ice cream, retail shops, salons, gyms, outdoor venues, and similar businesses:
- ALWAYS include "Recession" when demand is cyclical.
- Include weather risks that fit THIS business (Cold Weather if cold cuts visits, Heavy Rain if rain cuts visits, Hot Weather if heat hurts). searchQuery must match the risk: Cold → low/min temp below-X markets; Rain → rain series; Hot → high temp.
- Also prioritize key inputs, energy/utilities, and Interest Rates Rise when relevant.
- Do NOT invent election risks unless politics is mentioned. Fed markets belong only under an Interest Rates risk.

For trucking, fleet, freight, logistics, hauling, and courier businesses:
- ALWAYS include "Diesel Prices Rise" (high) — NOT generic "Energy Costs Rise". searchQuery: diesel KXDIESEL KXAAAGAS fuel gas.
- ALWAYS include "Recession" (high) — freight demand drops in slowdowns.
- ALWAYS include "Heavy Rain" (high) — rain/snow slow routes.
- Include Interest Rates Rise when fleet debt / equipment loans apply.

For car wash and auto detailing:
- ALWAYS include "Heavy Rain" (high) — rain means fewer washes. Do NOT use Cold Weather as the primary weather risk.
- ALWAYS include "Recession" (high).
- Include Energy Costs Rise and Interest Rates Rise when relevant.

For ice cream, gelato, and frozen dessert shops:
- ALWAYS include "Cold Weather" (high) — cold cuts walk-in traffic.
- ALWAYS include "Recession" (high).
- ALWAYS include "Food Costs Rise" (high) — dairy and ingredients.
- Include Energy Costs Rise for refrigeration/freezers.

For restaurants, diners, food service, catering, QSR chains, and named food brands (Chipotle, McDonald's, Starbucks, pizza, burger, taco, etc.):
- Treat ANY restaurant chain or food brand as food service even if the name alone doesn't say "restaurant".
- ALWAYS include "Food Costs Rise" (high).
- ALWAYS include "Recession" (high) — description: "Economic slowdown leads to fewer customers." (NOT generic "lower demand")
- ALWAYS include "Heavy Rain" (high) when walk-in traffic matters.
- Include Energy Costs Rise and Interest Rates Rise when relevant.

For cafes, coffee shops, and roasters:
- ALWAYS include "Coffee Bean Prices Rise" (high).
- ALWAYS include "Recession" (high) and "Heavy Rain" (high).
- Include Food Costs Rise, Energy Costs Rise, and Interest Rates Rise when relevant.

For construction, contractors, roofing, landscaping, and outdoor trades:
- ALWAYS include "Heavy Rain" (high) — delays jobs.
- ALWAYS include "Hot Weather" (high) — slows outdoor work.
- ALWAYS include "Recession" (high) — fewer jobs in slowdowns.
- Include fuel/diesel when equipment-heavy.

For retail shops, salons, gyms, hotels, and other discretionary consumer businesses:
- ALWAYS include "Recession" (high).
- Include Heavy Rain when walk-in traffic matters.
- Include Interest Rates Rise for brick-and-mortar with debt.

Return 3–6 major risks. List high-severity risks first, then medium, then low. Prefer complete coverage of the important exposures over a short partial list.
Avoid sports/entertainment markets unless clearly relevant.
Only include risks that could plausibly map to public prediction markets (macro, weather, commodities, FX, rates, politics).

Risk "name" format (same simple shop-owner tone for every business):
- 3–6 words, plain English
- Prices/costs up: "{Thing} Prices Rise" or "{Thing} Costs Rise" (e.g. "Coffee Bean Prices Rise", "Energy Costs Rise", "Fuel Prices Rise", "Food Costs Rise")
- Weather: "Heavy Rain", "Heavy Rain & Inclement Weather", "Cold Weather", "Hot Weather"
- Rates: "Interest Rates Rise" (preferred) or "Fed Rate Hike"
- FX: "Euro Strengthens", "Yen Strengthens", "Dollar Strengthens", "Currency Against You"
- Demand: "Recession" (required for car washes, retail, cafes, restaurants, salons, gyms, and other discretionary consumer businesses — not "Fewer Customers")
- Never put city/location in the name
- Never use jargon: spike, surge, commodity, inflation, supply chain, FOMC, CPI, EFFR, volatility, appreciation

"description" = one short plain sentence THIS owner would get (under ~12 words). Tailor the effect to THIS business — how does this risk actually hurt them? No jargon. No corporate AI.
Pattern: "{cause} → simple effect on THIS business."
GOOD (business-specific):
- Cafe: "Rain and snow lead to fewer customers."
- Trucking: "Rain and snow slow routes and cut shipping volume."
- Car wash: "Rain and snow mean fewer washes."
- Cafe: "Economic slowdown leads to fewer customers."
- Trucking: "Economic slowdown means less freight to haul."
- Any SMB with debt: "Floating mortgage or loan payments go up."
- "Higher power and gas bills cut into profit."
- Trucking: "Higher fuel costs squeeze freight margins."
- Cafe: "Higher bean costs squeeze margins."
BAD (never write like this):
- Generic copy-paste that ignores the business (e.g. "fewer customers" for a trucking company)
- "Rainy weather deters drivers from getting their cars washed."
- "Higher loan payments eat into cash flow."
- "Frequent precipitation negatively impacts foot traffic."
- "Economic strain leads drivers to skip discretionary purchases."
Avoid: deters, discretionary, operational, negatively impacts, foot traffic, eat into cash flow, precipitation.
Prefer plain cause → effect words: fewer customers/washes/jobs, less freight, payments go up, bills go up, costs go up.
"hurtIf" = the concrete outcome that hurts them.
"searchQuery" = keywords for short-dated Kalshi markets (horizon-aware). Rain → rain/rainfall plus the user's city series when known (Austin→KXRAINAUSM, LA→KXRAINLAXM, Chicago→KXRAINCHIM, Miami→KXRAINMIAM, Seattle→KXRAINSEA, Dallas→KXRAINDALM, Houston→KXRAINHOU, Denver→KXRAINDENM, SF→KXRAINSFOM, NYC→KXRAINNYCM) — never temperature as a rain proxy. Coffee → coffee KXCOFFEEMON. Energy → natural gas KXNATGASMON oil Brent WTI. Fuel → diesel gasoline. Food → dairy milk grocery (NOT CPI/Fed). Demand / Recession → recession KXRECSSNBER unemployment KXU3 GDP KXGDP retail sales KXRETAIL (NOT Fed rate cut). Interest Rates Rise → Fed decision/hike/EFFR/floating mortgage. Never put election/Ukraine in searchQuery unless the risk is political.

Return STRICT JSON:
{
  "businessSummary": string,
  "risks": [
    {
      "name": string,
      "description": string,
      "hurtIf": string,
      "searchQuery": string,
      "severity": "high" | "medium" | "low"
    }
  ]
}

Business: ${input.business}
Location: ${input.location || "unspecified"}
Horizon: ${input.horizon || "unspecified"}
Mode: ${mode}
Dollars to protect: $${input.notional}`;

  try {
    const response = await client.chat.completions.create({
      model: getChatModel(),
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            mode === "enterprise"
              ? "For ENTERPRISE corporations, return JSON with major hedgeable corporate risks (FX, rates, recession/demand, energy, trade/regulation). Short CFO-plain descriptions. Do NOT invent SMB weather risks. Follow ALWAYS-include rules in the user prompt."
              : "For ANY business, return JSON with major hedgeable risks. Use short plain descriptions tailored to THIS business. Never corporate or AI tone. Named food brands and QSR chains (Chipotle, McDonald's, Starbucks, etc.) are food service — require Food Costs Rise, Recession, Heavy Rain. Follow per-industry ALWAYS-include rules in the user prompt.",
        },
        { role: "user", content: prompt },
      ],
    });

    const text = response.choices[0]?.message?.content || "{}";
    const parsed = RiskExtractionSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      return heuristicRisks(input);
    }
    // Dedupe by simplified name; normalize already sorts high → medium → low
    const normalized = normalizeRiskExtraction(
      parsed.data,
      input.location,
      input.business,
      mode,
    );
    const seen = new Set<string>();
    normalized.risks = sortRisksBySeverity(
      normalized.risks.filter((r) => {
        const key = r.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
    return normalized;
  } catch {
    // Gemini free tier often returns 429 — keep the demo working via heuristics
    return heuristicRisks(input);
  }
}
