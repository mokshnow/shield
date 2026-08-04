import { z } from "zod";
import { getChatModel, getOpenAI, hasLlmKey } from "./client";
import { resolveWeatherHub } from "@/lib/markets/locations";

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

/**
 * Plain shop-owner line for common risk names — works for ANY business.
 * Owners are not quants; keep cause → effect in everyday words.
 */
function defaultDescriptionForRisk(name: string): string | null {
  const n = name.toLowerCase();
  if (/rain|snow|inclement|bad weather|precip/.test(n)) {
    return "Rain and snow lead to fewer customers.";
  }
  if (/cold weather/.test(n)) return "Cold days mean fewer customers.";
  if (/hot weather|heat/.test(n)) return "Hot days mean fewer customers.";
  if (/recession|fewer customers|unemployment|demand/.test(n)) {
    return "Economic slowdown leads to lower demand.";
  }
  if (/interest|rate|loan|mortgage|fed rate/.test(n)) {
    return "Floating mortgage or loan payments go up.";
  }
  if (/energy|electric|utility|power|natural gas/.test(n)) {
    return "Higher power and gas bills cut into profit.";
  }
  if (/coffee/.test(n)) return "Higher bean costs squeeze margins.";
  if (/food|dairy/.test(n)) return "Food and supply costs go up.";
  if (/fuel|diesel|gas prices|oil/.test(n)) return "Fuel costs go up.";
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
  context?: { name?: string; business?: string },
): string {
  let d = description.replace(/\s+/g, " ").trim();
  const sentence = d.split(/(?<=[.!?])\s+/)[0] || d;
  d = sentence.replace(/\s+/g, " ").trim();

  const name = context?.name || "";
  const canned = defaultDescriptionForRisk(name);
  // Known risk types always get the same plain line — any business, any owner
  if (canned) return canned;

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
  } else {
    d = d
      .replace(/\bdeters?\b/gi, "keeps away")
      .replace(/\bdiscretionary\b/gi, "")
      .replace(/\bfoot traffic\b/gi, "customers")
      .replace(/\s+/g, " ")
      .trim();
  }

  if (d.length > 80) d = `${d.slice(0, 77).replace(/\s+\S*$/, "")}…`;
  return d;
}

/** Retail / discretionary SMBs hurt when consumers pull back. */
export function isConsumerCyclicalBusiness(business: string, location?: string): boolean {
  const text = `${business} ${location || ""}`.toLowerCase();
  return /car wash|auto detail|detailing|laundry|dry clean|salon|barbershop|spa|nail|gym|fitness|yoga|coffee|cafe|café|restaurant|food service|ice cream|gelato|bakery|brewery|bar|pub|retail|shop|store|boutique|hotel|motel|tourism|hospitality|venue|wedding|cinema|theater|entertainment|bowling|arcade|pet groom|dog wash|landscap|lawn care|florist|gift shop/.test(
    text,
  );
}

const DEMAND_SEARCH_QUERY =
  "recession KXRECSSNBER KXNBERRECESSQ unemployment KXU3 KXU3MAX GDP KXGDP consumer demand retail sales KXRETAIL fewer customers";

function hasDemandRisk(risks: RiskFactor[]): boolean {
  return risks.some((r) =>
    /fewer customers|unemployment|recession|demand|consumer|retail sales|cyclical/i.test(
      `${r.name} ${r.hurtIf} ${r.searchQuery} ${r.description}`,
    ),
  );
}

function ensureConsumerDemandRisk(
  data: RiskExtraction,
  business: string,
  location?: string,
): RiskExtraction {
  if (!isConsumerCyclicalBusiness(business, location) || hasDemandRisk(data.risks)) {
    return data;
  }
  return {
    ...data,
    risks: [
      {
        name: "Recession",
        description: "Economic slowdown leads to lower demand.",
        hurtIf: "recession, rising unemployment, or weak consumer spending",
        searchQuery: DEMAND_SEARCH_QUERY,
        severity: "high" as const,
      },
      ...data.risks,
    ].slice(0, 6),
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

function normalizeRiskExtraction(
  data: RiskExtraction,
  location?: string,
  business?: string,
): RiskExtraction {
  const normalized: RiskExtraction = {
    ...data,
    risks: data.risks.map((r) => ({
      ...r,
      name: simplifyRiskName(r.name, location),
      description: simplifyRiskDescription(r.description, {
        name: r.name,
        business: business || data.businessSummary,
      }),
    })),
  };
  const withDemand = ensureConsumerDemandRisk(
    normalized,
    business || data.businessSummary || "",
    location,
  );
  const biz = business || data.businessSummary || "";
  return {
    ...withDemand,
    risks: sortRisksBySeverity(
      withDemand.risks.map((r) => ({
        ...r,
        description: simplifyRiskDescription(r.description, {
          name: r.name,
          business: biz,
        }),
      })),
    ),
  };
}

function heuristicRisks(input: {
  business: string;
  location?: string;
}): RiskExtraction {
  const text = `${input.business} ${input.location || ""}`.toLowerCase();
  const risks: RiskExtraction["risks"] = [];

  if (
    /weather|heat|cold|rain|storm|hurricane|outdoor|venue|farm|agricultur|construction|hotel|tourism|wedding|ice cream|scoop|parlor|food service|restaurant|coffee|cafe|café|car wash|laundry|salon|gym|retail/.test(
      text,
    )
  ) {
    const loc = input.location || "";
    const coldSensitive = /ice cream|gelato|soft serve|outdoor|patio|beach|pool/.test(text);
    const rainSensitive = /rain|car wash|precip|coffee|cafe|café|restaurant|laundry/.test(text);
    if (coldSensitive) {
      risks.push({
        name: "Cold Weather",
        description: "People buy less when it's cold.",
        hurtIf: "temperatures stay cold",
        searchQuery: `low temperature cold weather below 50 ${loc} NYC New York temperature`,
        severity: "high",
      });
    }
    if (rainSensitive || !coldSensitive) {
      risks.push({
        name: coldSensitive
          ? "Heavy Rain"
          : rainSensitive
            ? "Heavy Rain & Inclement Weather"
            : "Bad Weather",
        description: coldSensitive
          ? "Cold days mean fewer customers."
          : "Rain and snow lead to fewer customers.",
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
    risks.push({
      name: "Coffee Bean Prices Rise",
      description: "Higher bean costs squeeze margins.",
      hurtIf: "coffee commodity prices rise",
      searchQuery: "coffee KXCOFFEEMON coffee bean price",
      severity: "high",
    });
    risks.push({
      name: "Food Costs Rise",
      description: "Milk and food inputs get more expensive.",
      hurtIf: "food or dairy prices rise",
      searchQuery: "dairy milk food grocery coffee corn",
      severity: "medium",
    });
  }

  // Utilities / HVAC / equipment — cafes, restaurants, car washes, cold storage, etc.
  if (
    /coffee|cafe|café|restaurant|food service|ice cream|gelato|car wash|laundry|hotel|motel|gym|warehouse|cold storage|refrigerat|bakery|brewery|manufactur|data center|truck|fleet/.test(
      text,
    ) ||
    /energy|electric|utility|power bill|hvac|heating|cooling/.test(text)
  ) {
    risks.push({
      name: "Energy Costs Rise",
      description: "Higher power and gas bills cut into profit.",
      hurtIf: "energy, electricity, or natural gas prices rise",
      searchQuery: "natural gas KXNATGASMON energy oil Brent WTI electricity utility power",
      severity: "medium",
    });
  }

  if (risks.length === 0 || isConsumerCyclicalBusiness(input.business, input.location)) {
    risks.push({
      name: "Recession",
      description: "Economic slowdown leads to lower demand.",
      hurtIf: "recession, rising unemployment, or weak consumer spending",
      searchQuery: DEMAND_SEARCH_QUERY,
      severity: "high",
    });
  }

  // Most brick-and-mortar SMBs carry a mortgage or floating-rate loan
  const smbWithDebt =
    /coffee|cafe|café|restaurant|food service|ice cream|gelato|car wash|laundry|hotel|motel|gym|bakery|brewery|retail|shop|store|salon|barbershop|bar|pub|venue|wedding|warehouse|office|clinic|dental|truck|fleet|manufactur/.test(
      text,
    );
  if (
    smbWithDebt ||
    /rate|mortgage|loan|credit|bank|financ|housing|real estate|interest|fed hike|floating/.test(text)
  ) {
    risks.push({
      name: "Interest Rates Rise",
      description: "Floating mortgage or loan payments go up.",
      hurtIf: "Fed rate hike or higher floating interest payments",
      searchQuery:
        "Fed rate hike FOMC decision KXFEDDECISION FEDHIKE EFFR federal funds interest rates meeting floating mortgage",
      severity: "medium",
    });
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
    risks.push({
      name: "Recession",
      description: "Economic slowdown leads to lower demand.",
      hurtIf: "recession, rising unemployment, or weak consumer spending",
      searchQuery: DEMAND_SEARCH_QUERY,
      severity: "high",
    });
  }

  return normalizeRiskExtraction(
    {
      businessSummary: input.business.slice(0, 200),
      risks: risks.slice(0, 5),
    },
    input.location,
    input.business,
  );
}

export async function extractRisks(input: {
  business: string;
  location?: string;
  horizon?: string;
  notional: number;
}): Promise<RiskExtraction> {
  if (!hasLlmKey()) {
    return heuristicRisks(input);
  }

  const client = getOpenAI();
  const prompt = `You are the risk brain for Shield. A user describes ANY business; you list the major risks that matter for that business so we can find Kalshi hedges.

Think from scratch for THIS business — do not use a fixed industry template. Ask: what can materially hurt revenue or margins over the horizon?

Scan every category below and INCLUDE each one that clearly applies (skip ones that do not):
1. Key inputs they buy (beans, food, fuel, parts, commodities, materials)
2. Energy / utilities (electricity, natural gas, HVAC, power-heavy ops)
3. Weather / foot traffic (rain, cold, heat, storms — if location or walk-ins matter)
4. Customer demand (recession, unemployment, fewer customers)
5. Financing / rates — INCLUDE for most SMBs (cafes, restaurants, car washes, shops, hotels, etc.). Many carry a mortgage or floating-rate loan; Fed hikes raise payments. Skip only for businesses that clearly have no property/debt exposure.
6. FX / currency (imports, exports, overseas costs or revenue)
7. Labor costs (if staffing is a big cost)
8. Elections / policy — ONLY if the user clearly mentions politics, regulation, or elections

For cafes, restaurants, car washes, ice cream, retail shops, salons, gyms, and similar consumer SMBs:
- ALWAYS include "Recession" — these are cyclical; a weak economy, rising unemployment, or soft retail spending cuts visits.
- Also prioritize rain/weather (when outdoor or wash/walk-in), key inputs, energy/utilities, and Interest Rates Rise (mortgage / floating loan) when relevant.
- Do NOT invent election risks unless politics is mentioned. Fed markets belong only under an Interest Rates risk — never as a filler for coffee, rain, food, or demand.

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

"description" = one short plain sentence ANY shop owner would get (under ~12 words). Same simple tone for every business — cafe, trucking, salon, car wash, etc. No jargon. No corporate AI.
Pattern: "{cause} → simple effect."
GOOD (use this tone for every industry):
- "Rain and snow lead to fewer customers."
- "Economic slowdown leads to lower demand."
- "Floating mortgage or loan payments go up."
- "Higher power and gas bills cut into profit."
- "Fuel costs go up."
- "Higher bean costs squeeze margins."
BAD (never write like this):
- "Rainy weather deters drivers from getting their cars washed."
- "Higher loan payments eat into cash flow."
- "Frequent precipitation negatively impacts foot traffic."
- "Economic strain leads drivers to skip discretionary purchases."
Avoid: deters, discretionary, operational, negatively impacts, foot traffic, eat into cash flow, precipitation.
Prefer: fewer customers, lower demand, payments go up, bills go up, costs go up.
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
            "For ANY business, return JSON with major hedgeable risks. Always use short plain shop-owner descriptions any owner would understand — never corporate or AI tone. For consumer SMBs always include Recession. Risk names like Energy Costs Rise, Heavy Rain, Recession.",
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
    const normalized = normalizeRiskExtraction(parsed.data, input.location, input.business);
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
