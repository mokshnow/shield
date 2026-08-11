import type { RiskFactor } from "@/lib/ai/risks";

export type HedgeRiskKind =
  | "interest"
  | "energy"
  | "forex"
  | "recession"
  | "inflation"
  | "tariffs"
  | "weather"
  | "food";

export type RiskTone =
  | "rates"
  | "energy"
  | "fx"
  | "recession"
  | "inflation"
  | "tariffs"
  | "weather"
  | "food";

export type RiskKindDef = {
  kind: HedgeRiskKind;
  label: string;
  shortLabel: string;
  blurb: string;
  /** Accent tone for risk selection cards */
  tone: RiskTone;
  risk: RiskFactor;
};

export const HEDGE_RISK_KINDS: RiskKindDef[] = [
  {
    kind: "interest",
    label: "Interest Rates",
    shortLabel: "Rates",
    blurb: "Fed hikes, floating loans, mortgage resets",
    tone: "rates",
    risk: {
      name: "Interest Rates Rise",
      description: "Higher policy rates lift borrowing and refinancing costs.",
      hurtIf: "Fed hikes federal funds EFFR floating rates rise",
      searchQuery:
        "fed hike fed decision FOMC federal funds EFFR interest rates rate hike",
      severity: "high",
    },
  },
  {
    kind: "energy",
    label: "Energy",
    shortLabel: "Energy",
    blurb: "Fuel, diesel, power, gas, and oil",
    tone: "energy",
    risk: {
      name: "Energy Costs Rise",
      description: "Higher fuel, power, and oil costs lift operating expenses.",
      hurtIf:
        "diesel gasoline fuel gas natural gas electricity utility power oil WTI Brent energy prices rise",
      searchQuery:
        "diesel gasoline fuel gas price natural gas electricity utility power energy oil WTI Brent crude",
      severity: "high",
    },
  },
  {
    kind: "forex",
    label: "Forex",
    shortLabel: "FX",
    blurb: "USD vs EUR, JPY, GBP and peers",
    tone: "fx",
    risk: {
      name: "Dollar Strengthens",
      description: "FX moves change import costs or overseas revenue.",
      hurtIf: "USD strengthens EURUSD USDJPY GBPUSD exchange rate",
      searchQuery: "dollar EURUSD USDJPY GBPUSD FX forex exchange rate",
      severity: "high",
    },
  },
  {
    kind: "recession",
    label: "Recession",
    shortLabel: "Recession",
    blurb: "Demand, unemployment, and sales slowdowns",
    tone: "recession",
    risk: {
      name: "Recession",
      description: "Softer demand cuts tickets, freight, and retail volume.",
      hurtIf: "recession unemployment GDP retail sales consumer demand decline",
      searchQuery:
        "recession unemployment GDP retail sales consumer demand NBER",
      severity: "high",
    },
  },
  {
    kind: "inflation",
    label: "Inflation",
    shortLabel: "Inflation",
    blurb: "Sticky CPI and input price pressure",
    tone: "inflation",
    risk: {
      name: "Inflation Rises",
      description: "Higher CPI lifts wages, rent, and wholesale costs.",
      hurtIf: "CPI inflation core inflation core PCE consumer prices rise",
      searchQuery: "CPI KXCPI inflation core CPI PCE KXPCECORE consumer prices",
      severity: "high",
    },
  },
  {
    kind: "tariffs",
    label: "Trade Tariffs",
    shortLabel: "Tariffs",
    blurb: "Import duties and trade friction",
    tone: "tariffs",
    risk: {
      name: "Trade Tariffs Rise",
      description: "Tariffs raise landed costs for imported goods and parts.",
      hurtIf: "tariffs trade war China regulation export controls escalate",
      searchQuery: "tariff trade China trade war regulation export",
      severity: "high",
    },
  },
  {
    kind: "weather",
    label: "Weather",
    shortLabel: "Weather",
    blurb: "Rain, heat, cold, and storm disruption",
    tone: "weather",
    risk: {
      name: "Bad Weather",
      description: "Harsh weather cuts foot traffic and delays operations.",
      hurtIf: "heavy rain heat cold temperature storm precipitation",
      searchQuery:
        "rain rainfall precipitation temperature heat cold storm inches",
      severity: "high",
    },
  },
  {
    kind: "food",
    label: "Food Costs",
    shortLabel: "Food",
    blurb: "Coffee, dairy, grocery, and ingredient prices",
    tone: "food",
    risk: {
      name: "Food Costs Rise",
      description: "Higher ingredient and grocery prices squeeze margins.",
      hurtIf: "food dairy milk grocery coffee corn egg wheat cocoa ingredient prices rise",
      searchQuery: "food dairy milk grocery coffee corn egg eggs KXEGGS wheat cocoa",
      severity: "high",
    },
  },
];

export function riskDefsForKinds(kinds: HedgeRiskKind[]): RiskKindDef[] {
  const set = new Set(kinds);
  return HEDGE_RISK_KINDS.filter((d) => set.has(d.kind));
}

export function isHedgeRiskKind(value: string): value is HedgeRiskKind {
  return HEDGE_RISK_KINDS.some((d) => d.kind === value);
}
