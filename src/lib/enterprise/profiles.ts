import type { RiskFactor } from "@/lib/ai/risks";

export type AppMode = "smb" | "enterprise";

export type EnterpriseRiskSeed = {
  name: string;
  description: string;
  hurtIf: string;
  searchQuery: string;
  severity: "high" | "medium" | "low";
};

export type EnterpriseProfile = {
  id: string;
  label: string;
  /** Regex matched against business (+ location) text */
  match: RegExp;
  defaultLocation: string;
  defaultNotional: number;
  internationalExposure: true;
  sectorLens: string;
  risks: EnterpriseRiskSeed[];
};

export const SMB_SUGGESTIONS = ["Car Wash", "Trucking", "Ice Cream", "Coffee Shop"] as const;

export const ENTERPRISE_PROFILES: EnterpriseProfile[] = [
  {
    id: "apple",
    label: "Apple",
    match: /\b(apple|aapl)\b/i,
    defaultLocation: "Cupertino",
    defaultNotional: 500_000,
    internationalExposure: true,
    sectorLens: "Consumer hardware + China supply chain",
    risks: [
      {
        name: "Dollar Strengthens",
        description: "A stronger dollar compresses overseas revenue when converted to USD.",
        hurtIf: "USD strengthens against CNY EUR JPY or broad dollar index rises",
        searchQuery:
          "dollar strengthens USD DXY KXDXY EURUSD GBPUSD USDJPY KXEURUSD KXUSDJPY FX exchange",
        severity: "high",
      },
      {
        name: "Recession",
        description: "Consumer demand softens and iPhone and services growth slows.",
        hurtIf: "recession unemployment consumer spending retail sales decline",
        searchQuery:
          "recession KXRECSSNBER KXNBERRECESSQ unemployment KXU3 KXU3MAX GDP KXGDP retail sales KXRETAIL consumer demand",
        severity: "high",
      },
      {
        name: "Interest Rates Rise",
        description: "Higher rates raise the cost of cash and capital returns pressure.",
        hurtIf: "Fed hikes floating rates federal funds EFFR rise",
        searchQuery: "fed hike KXFED feddecision federal funds EFFR FOMC interest rates rise",
        severity: "high",
      },
      {
        name: "Trade Tariffs Rise",
        description: "Tariffs and China trade friction raise device and supply-chain costs.",
        hurtIf: "tariffs trade war China regulation export controls escalate",
        searchQuery:
          "tariff trade China China tariffs KXTARIFF regulation export control geopolitics",
        severity: "high",
      },
      {
        name: "Energy Costs Rise",
        description: "Higher power costs lift retail, logistics, and data-center spend.",
        hurtIf: "natural gas electricity utility power prices rise",
        searchQuery: "natural gas KXNATGASMON electricity utility power energy",
        severity: "medium",
      },
    ],
  },
  {
    id: "microsoft",
    label: "Microsoft",
    match: /\b(microsoft|msft|azure)\b/i,
    defaultLocation: "Redmond",
    defaultNotional: 500_000,
    internationalExposure: true,
    sectorLens: "Cloud / software + datacenters",
    risks: [
      {
        name: "Interest Rates Rise",
        description: "Higher rates lift financing costs and pressure growth valuations.",
        hurtIf: "Fed hikes floating rates federal funds EFFR rise",
        searchQuery: "fed hike KXFED feddecision federal funds EFFR FOMC interest rates rise",
        severity: "high",
      },
      {
        name: "Recession",
        description: "IT budgets freeze and cloud and software deal cycles slow.",
        hurtIf: "recession unemployment enterprise IT spend GDP soft",
        searchQuery:
          "recession KXRECSSNBER unemployment KXU3 GDP KXGDP retail sales KXRETAIL IT spend demand",
        severity: "high",
      },
      {
        name: "Dollar Strengthens",
        description: "FX translation reduces international cloud and Office revenue in USD.",
        hurtIf: "USD strengthens EURUSD GBPUSD FX moves against overseas revenue",
        searchQuery: "dollar strengthens USD DXY KXDXY EURUSD KXEURUSD FX exchange",
        severity: "high",
      },
      {
        name: "Energy Costs Rise",
        description: "Datacenter power and cooling bills rise with gas and electricity.",
        hurtIf: "natural gas electricity utility power prices rise",
        searchQuery: "natural gas KXNATGASMON electricity utility power energy datacenter",
        severity: "high",
      },
      {
        name: "Antitrust Regulation",
        description: "Regulatory actions constrain product bundling and cloud growth.",
        hurtIf: "antitrust regulation DOJ FTC EU competition enforcement",
        searchQuery: "antitrust regulation DOJ FTC competition policy microsoft EU",
        severity: "medium",
      },
    ],
  },
  {
    id: "salesforce",
    label: "Salesforce",
    match: /\b(salesforce|crm)\b/i,
    defaultLocation: "San Francisco",
    defaultNotional: 500_000,
    internationalExposure: true,
    sectorLens: "SaaS / enterprise IT spend",
    risks: [
      {
        name: "Recession",
        description: "Enterprise software budgets shrink and seat expansions stall.",
        hurtIf: "recession unemployment SaaS demand IT spend soft",
        searchQuery:
          "recession KXRECSSNBER unemployment KXU3 GDP KXGDP retail sales KXRETAIL SaaS demand",
        severity: "high",
      },
      {
        name: "Interest Rates Rise",
        description: "Higher rates slow customer CapEx and pressure SaaS multiples.",
        hurtIf: "Fed hikes floating rates federal funds EFFR rise",
        searchQuery: "fed hike KXFED feddecision federal funds EFFR FOMC interest rates rise",
        severity: "high",
      },
      {
        name: "Dollar Strengthens",
        description: "A strong dollar cuts international subscription revenue in USD terms.",
        hurtIf: "USD strengthens FX translation overseas revenue",
        searchQuery: "dollar strengthens USD DXY KXDXY EURUSD KXEURUSD FX exchange",
        severity: "medium",
      },
      {
        name: "Unemployment Rises",
        description: "Hiring freezes cut CRM seats and professional-services attach.",
        hurtIf: "unemployment rises jobless claims labor market soft",
        searchQuery: "unemployment KXU3 KXU3MAX jobless labor",
        severity: "medium",
      },
    ],
  },
];

const GENERIC_ENTERPRISE_RE =
  /\b(oracle|google|alphabet|amazon|amzn|meta|facebook|nvidia|nvda|netflix|nflx|adobe|ibm|intel|cisco|tesla|tsla|uber|airbnb|spotify|paypal|block|square|shopify|snowflake|datadog|palantir|broadcom|qualcomm|samsung|sony|toyota|jpmorgan|goldman|bank of america|wells fargo|visa|mastercard|enterprise|corporation|inc\.|corp\.|public company|multinational)\b/i;

export function resolveAppMode(mode?: string | null): AppMode {
  return mode === "enterprise" ? "enterprise" : "smb";
}

export function findEnterpriseProfile(
  business: string,
  location?: string,
): EnterpriseProfile | null {
  const text = `${business} ${location || ""}`;
  for (const profile of ENTERPRISE_PROFILES) {
    if (profile.match.test(text)) return profile;
  }
  return null;
}

export function isEnterpriseBusiness(business: string, location?: string): boolean {
  if (findEnterpriseProfile(business, location)) return true;
  return GENERIC_ENTERPRISE_RE.test(`${business} ${location || ""}`);
}

/** Generic full-stack seeds when enterprise mode but no named profile. */
export function genericEnterpriseRiskSeeds(business: string): EnterpriseRiskSeed[] {
  const label = business.replace(/\s+/g, " ").trim().slice(0, 40) || "the company";
  return [
    {
      name: "Recession",
      description: `Economic slowdown cuts demand for ${label}.`,
      hurtIf: "recession unemployment GDP soft consumer or enterprise demand",
      searchQuery:
        "recession KXRECSSNBER unemployment KXU3 GDP KXGDP retail sales KXRETAIL demand",
      severity: "high",
    },
    {
      name: "Interest Rates Rise",
      description: "Higher Fed rates raise debt costs and discount future cash flows.",
      hurtIf: "Fed hikes federal funds EFFR rise",
      searchQuery: "fed hike KXFED feddecision federal funds EFFR FOMC interest rates rise",
      severity: "high",
    },
    {
      name: "Dollar Strengthens",
      description: "FX moves reduce overseas revenue or raise import costs in USD.",
      hurtIf: "USD strengthens FX adverse currency move",
      searchQuery: "dollar strengthens USD DXY KXDXY EURUSD KXEURUSD FX exchange",
      severity: "high",
    },
    {
      name: "Energy Costs Rise",
      description: "Higher power and fuel costs lift operating expenses.",
      hurtIf: "natural gas electricity utility energy prices rise",
      searchQuery: "natural gas KXNATGASMON electricity utility power energy",
      severity: "medium",
    },
  ];
}

export function seedsToRiskFactors(seeds: EnterpriseRiskSeed[]): RiskFactor[] {
  return seeds.map((s) => ({ ...s }));
}

export function enterpriseChipProfiles(): Pick<
  EnterpriseProfile,
  "id" | "label" | "defaultLocation" | "defaultNotional"
>[] {
  return ENTERPRISE_PROFILES.map((p) => ({
    id: p.id,
    label: p.label,
    defaultLocation: p.defaultLocation,
    defaultNotional: p.defaultNotional,
  }));
}
