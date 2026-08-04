/**
 * Map user location → Kalshi weather hubs (rain / temp series).
 * When no local series exists, we fall back to NYC and surface a proxy note.
 */

export type WeatherHub = {
  id: string;
  cityLabel: string;
  /** Match against location + business text */
  match: RegExp;
  rainSeries: string[];
  tempSeries: string[];
  /** Keywords injected into rain risk searchQuery */
  rainKeywords: string;
};

export const WEATHER_HUBS: WeatherHub[] = [
  {
    id: "nyc",
    cityLabel: "NYC",
    match: /\b(nyc|new york|manhattan|brooklyn|queens|bronx|staten)\b/i,
    rainSeries: ["KXRAINNYCM", "RAINNYCM", "KXRAINNYC", "RAINNYC", "KXRAINDNYC", "KXRAINNY", "RAINNY"],
    tempSeries: ["KXHIGHNY", "KXLOWTNYC"],
    rainKeywords: "rain NYC New York KXRAINNYCM KXRAINNYC inches precipitation",
  },
  {
    id: "austin",
    cityLabel: "Austin",
    match: /\b(austin)\b/i,
    rainSeries: ["KXRAINAUSM"],
    tempSeries: ["HIGHAUS"],
    rainKeywords: "rain Austin KXRAINAUSM Texas inches precipitation",
  },
  {
    id: "la",
    cityLabel: "Los Angeles",
    match: /\b(los angeles|\bla\b|lax|socal)\b/i,
    rainSeries: ["KXRAINLAXM"],
    tempSeries: ["KXHIGHTLAX", "KXLOWTLAX", "LOWLAX", "HIGHLA"],
    rainKeywords: "rain Los Angeles LA KXRAINLAXM inches precipitation",
  },
  {
    id: "chicago",
    cityLabel: "Chicago",
    match: /\b(chicago|\bchi\b|illinois)\b/i,
    rainSeries: ["KXRAINCHIM"],
    tempSeries: ["HIGHCHI"],
    rainKeywords: "rain Chicago KXRAINCHIM inches precipitation",
  },
  {
    id: "miami",
    cityLabel: "Miami",
    match: /\b(miami|florida|\bfl\b)\b/i,
    rainSeries: ["KXRAINMIAM", "KXRAINMIA", "RAINMIA"],
    tempSeries: ["HIGHMIA"],
    rainKeywords: "rain Miami KXRAINMIAM KXRAINMIA inches precipitation",
  },
  {
    id: "seattle",
    cityLabel: "Seattle",
    match: /\b(seattle|washington|\bwa\b)\b/i,
    rainSeries: ["KXRAINSEA", "KXRAINSEAM", "RAINSEA"],
    tempSeries: [],
    rainKeywords: "rain Seattle KXRAINSEA KXRAINSEAM inches precipitation",
  },
  {
    id: "dallas",
    cityLabel: "Dallas",
    match: /\b(dallas|\bdfw\b)\b/i,
    rainSeries: ["KXRAINDALM"],
    tempSeries: [],
    rainKeywords: "rain Dallas KXRAINDALM Texas inches precipitation",
  },
  {
    id: "houston",
    cityLabel: "Houston",
    match: /\b(houston)\b/i,
    rainSeries: ["KXRAINHOU", "KXRAINHOUM", "RAINHOU"],
    tempSeries: [],
    rainKeywords: "rain Houston KXRAINHOU KXRAINHOUM Texas inches precipitation",
  },
  {
    id: "denver",
    cityLabel: "Denver",
    match: /\b(denver|colorado|\bco\b)\b/i,
    rainSeries: ["KXRAINDENM"],
    tempSeries: [],
    rainKeywords: "rain Denver KXRAINDENM inches precipitation",
  },
  {
    id: "sf",
    cityLabel: "San Francisco",
    match: /\b(san francisco|\bsf\b|bay area)\b/i,
    rainSeries: ["KXRAINSFOM"],
    tempSeries: [],
    rainKeywords: "rain San Francisco SF KXRAINSFOM inches precipitation",
  },
  {
    id: "neworleans",
    cityLabel: "New Orleans",
    match: /\b(new orleans|\bnola\b)\b/i,
    rainSeries: ["KXRAINNO", "RAINNO"],
    tempSeries: [],
    rainKeywords: "rain New Orleans KXRAINNO inches precipitation",
  },
  {
    id: "atlanta",
    cityLabel: "Atlanta",
    match: /\b(atlanta|georgia|\bga\b)\b/i,
    rainSeries: [],
    tempSeries: ["KXHIGHTATL"],
    rainKeywords: "rain Atlanta Georgia precipitation weather",
  },
  {
    id: "texas",
    cityLabel: "Texas",
    match: /\b(texas|\btx\b)\b/i,
    rainSeries: ["KXRAINAUSM", "KXRAINDALM", "KXRAINHOU", "KXRAINHOUM"],
    tempSeries: ["HIGHAUS", "KXHURCOASTTEX"],
    rainKeywords: "rain Texas Austin Dallas Houston KXRAINAUSM inches precipitation",
  },
];

const DEFAULT_HUB = WEATHER_HUBS.find((h) => h.id === "nyc")!;

export function resolveWeatherHub(location?: string, business?: string): {
  hub: WeatherHub;
  /** True when we matched the user's location (not a silent NYC default). */
  matched: boolean;
  /** True when location was given but no hub matched — using NYC proxy. */
  isProxy: boolean;
} {
  const text = `${location || ""} ${business || ""}`.trim();
  if (!text) {
    return { hub: DEFAULT_HUB, matched: false, isProxy: false };
  }
  for (const hub of WEATHER_HUBS) {
    if (hub.match.test(text)) {
      return { hub, matched: true, isProxy: false };
    }
  }
  // Location provided but unknown — NYC as closest liquid rain market
  if ((location || "").trim()) {
    return { hub: DEFAULT_HUB, matched: false, isProxy: true };
  }
  return { hub: DEFAULT_HUB, matched: false, isProxy: false };
}

export function isWeatherMarket(market: {
  title: string;
  ticker: string;
  seriesTicker?: string;
  category?: string;
}): boolean {
  const hay = `${market.title} ${market.ticker} ${market.seriesTicker || ""} ${market.category || ""}`.toLowerCase();
  return (
    /climate|weather/.test(hay) ||
    /\brain\b|precip|kxrain|rainfall|inches/.test(hay) ||
    /temp|temperature|highny|lowtnyc|hightatl|highaus|hightlax/.test(hay)
  );
}

export function marketMatchesHub(
  market: { title: string; ticker: string; seriesTicker?: string },
  hub: WeatherHub,
): boolean {
  const series = (market.seriesTicker || "").toUpperCase();
  const ticker = market.ticker.toUpperCase();
  const title = market.title.toLowerCase();
  const all = [...hub.rainSeries, ...hub.tempSeries].map((s) => s.toUpperCase());
  if (all.some((s) => series === s || ticker.startsWith(`${s}-`) || ticker === s)) {
    return true;
  }
  const city = hub.cityLabel.toLowerCase();
  if (city === "nyc") {
    return /nyc|new york/.test(title) || /rainnyc|highny|lowtnyc/.test(ticker.toLowerCase());
  }
  if (city === "los angeles") {
    return /los angeles|\bla\b|lax/.test(title) || /rainlax|hightlax|lowtlax/.test(ticker.toLowerCase());
  }
  return title.includes(city.toLowerCase()) || ticker.toLowerCase().includes(hub.id);
}

/** Score boost/penalty for weather markets given the resolved hub. */
export function weatherLocationScore(
  market: { title: string; ticker: string; seriesTicker?: string; category?: string },
  hub: WeatherHub,
  opts: { matched: boolean; isProxy: boolean },
): number {
  if (!isWeatherMarket(market)) return 0;
  if (marketMatchesHub(market, hub)) return opts.matched ? 0.55 : 0.15;
  // Wrong-city weather when user specified a location
  if (opts.matched || opts.isProxy) return -0.55;
  return 0;
}

export function weatherProxyNote(input: {
  market: { title: string; ticker: string; seriesTicker?: string; category?: string };
  hub: WeatherHub;
  matched: boolean;
  isProxy: boolean;
  location?: string;
}): string | undefined {
  if (!isWeatherMarket(input.market)) return undefined;
  const local = marketMatchesHub(input.market, input.hub);

  if (input.matched && local) return undefined;

  if (input.matched && !local) {
    return `Closest open weather market — not ${input.hub.cityLabel}-specific.`;
  }

  if (input.isProxy) {
    const loc = input.location?.trim() || "your city";
    return `Using ${input.hub.cityLabel} rain as a proxy for ${loc} — add a supported city for a closer match.`;
  }

  if (!input.matched && local && /nyc|new york/i.test(input.market.title + input.market.ticker)) {
    return "Using NYC rain — add your city for a closer local market.";
  }

  return undefined;
}
