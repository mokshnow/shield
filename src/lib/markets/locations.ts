/**
 * Map user location → Kalshi weather hubs (rain / temp series).
 * When no local series exists, proxy to the nearest hub with open rain markets.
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
  lat: number;
  lng: number;
};

export type WeatherHubResolution = {
  hub: WeatherHub;
  /** True when we matched the user's location (not a silent NYC default). */
  matched: boolean;
  /** True when location was given but no local rain — using a proxy hub. */
  isProxy: boolean;
  /** User's matched hub when isProxy due to missing local rain. */
  proxyFromHub?: WeatherHub;
};

export type WeatherMarketRef = {
  title: string;
  ticker: string;
  seriesTicker?: string;
  category?: string;
};

export type WeatherFilterContext = {
  hub: WeatherHub;
  matched: boolean;
  isProxy: boolean;
  availableMarkets: WeatherMarketRef[];
};

export const WEATHER_HUBS: WeatherHub[] = [
  {
    id: "nyc",
    cityLabel: "NYC",
    match: /\b(nyc|new york|manhattan|brooklyn|queens|bronx|staten)\b/i,
    rainSeries: ["KXRAINNYCM", "RAINNYCM", "KXRAINNYC", "RAINNYC", "KXRAINDNYC", "KXRAINNY", "RAINNY"],
    tempSeries: ["KXHIGHNY", "KXLOWTNYC"],
    rainKeywords:
      "rain NYC New York monthly rain KXRAINNYCM KXRAINNYC KXRAINDNYC inches precipitation",
    lat: 40.7128,
    lng: -74.006,
  },
  {
    id: "austin",
    cityLabel: "Austin",
    match: /\b(austin)\b/i,
    rainSeries: ["KXRAINAUSM"],
    tempSeries: ["HIGHAUS"],
    rainKeywords: "rain Austin KXRAINAUSM Texas inches precipitation",
    lat: 30.2672,
    lng: -97.7431,
  },
  {
    id: "la",
    cityLabel: "Los Angeles",
    match: /\b(los angeles|\bla\b|lax|socal)\b/i,
    rainSeries: ["KXRAINLAXM"],
    tempSeries: ["KXHIGHTLAX", "KXLOWTLAX", "LOWLAX", "HIGHLA"],
    rainKeywords: "rain Los Angeles LA KXRAINLAXM inches precipitation",
    lat: 34.0522,
    lng: -118.2437,
  },
  {
    id: "chicago",
    cityLabel: "Chicago",
    match: /\b(chicago|\bchi\b|illinois)\b/i,
    rainSeries: ["KXRAINCHIM"],
    tempSeries: ["HIGHCHI"],
    rainKeywords: "rain Chicago KXRAINCHIM inches precipitation",
    lat: 41.8781,
    lng: -87.6298,
  },
  {
    id: "miami",
    cityLabel: "Miami",
    match: /\b(miami|florida|\bfl\b)\b/i,
    rainSeries: ["KXRAINMIAM", "KXRAINMIA", "RAINMIA"],
    tempSeries: ["HIGHMIA"],
    rainKeywords: "rain Miami KXRAINMIAM KXRAINMIA inches precipitation",
    lat: 25.7617,
    lng: -80.1918,
  },
  {
    id: "seattle",
    cityLabel: "Seattle",
    match: /\b(seattle|washington|\bwa\b)\b/i,
    rainSeries: ["KXRAINSEA", "KXRAINSEAM", "RAINSEA"],
    tempSeries: [],
    rainKeywords: "rain Seattle KXRAINSEA KXRAINSEAM inches precipitation",
    lat: 47.6062,
    lng: -122.3321,
  },
  {
    id: "dallas",
    cityLabel: "Dallas",
    match: /\b(dallas|\bdfw\b)\b/i,
    rainSeries: ["KXRAINDALM"],
    tempSeries: [],
    rainKeywords: "rain Dallas KXRAINDALM Texas inches precipitation",
    lat: 32.7767,
    lng: -96.797,
  },
  {
    id: "houston",
    cityLabel: "Houston",
    match: /\b(houston)\b/i,
    rainSeries: ["KXRAINHOU", "KXRAINHOUM", "RAINHOU"],
    tempSeries: [],
    rainKeywords: "rain Houston KXRAINHOU KXRAINHOUM Texas inches precipitation",
    lat: 29.7604,
    lng: -95.3698,
  },
  {
    id: "denver",
    cityLabel: "Denver",
    match: /\b(denver|colorado|\bco\b)\b/i,
    rainSeries: ["KXRAINDENM"],
    tempSeries: [],
    rainKeywords: "rain Denver KXRAINDENM inches precipitation",
    lat: 39.7392,
    lng: -104.9903,
  },
  {
    id: "sf",
    cityLabel: "San Francisco",
    match: /\b(san francisco|\bsf\b|bay area)\b/i,
    rainSeries: ["KXRAINSFOM"],
    tempSeries: [],
    rainKeywords: "rain San Francisco SF KXRAINSFOM inches precipitation",
    lat: 37.7749,
    lng: -122.4194,
  },
  {
    id: "neworleans",
    cityLabel: "New Orleans",
    match: /\b(new orleans|\bnola\b)\b/i,
    rainSeries: ["KXRAINNO", "RAINNO"],
    tempSeries: [],
    rainKeywords: "rain New Orleans KXRAINNO inches precipitation",
    lat: 29.9511,
    lng: -90.0715,
  },
  {
    id: "atlanta",
    cityLabel: "Atlanta",
    match: /\b(atlanta|georgia|\bga\b)\b/i,
    rainSeries: [],
    tempSeries: ["KXHIGHTATL"],
    rainKeywords: "rain Atlanta Georgia precipitation weather",
    lat: 33.749,
    lng: -84.388,
  },
  {
    id: "texas",
    cityLabel: "Texas",
    match: /\b(texas|\btx\b)\b/i,
    rainSeries: ["KXRAINAUSM", "KXRAINDALM", "KXRAINHOU", "KXRAINHOUM"],
    tempSeries: ["HIGHAUS", "KXHURCOASTTEX"],
    rainKeywords: "rain Texas Austin Dallas Houston KXRAINAUSM inches precipitation",
    lat: 31.0,
    lng: -99.0,
  },
];

const DEFAULT_HUB = WEATHER_HUBS.find((h) => h.id === "nyc")!;

function hubDistanceKm(a: WeatherHub, b: WeatherHub): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Nearest hub (by lat/lng) that has open rain markets in the index. */
export function findClosestRainProxyHub(
  fromHub: WeatherHub,
  markets: WeatherMarketRef[],
): WeatherHub | null {
  let best: WeatherHub | null = null;
  let bestDist = Infinity;

  for (const hub of WEATHER_HUBS) {
    if (hub.id === fromHub.id) continue;
    if (!hubHasLocalRainMarkets(hub, markets)) continue;
    const dist = hubDistanceKm(fromHub, hub);
    if (dist < bestDist) {
      bestDist = dist;
      best = hub;
    }
  }

  return best;
}

export function resolveWeatherHub(
  location?: string,
  business?: string,
  indexMarkets?: WeatherMarketRef[],
): WeatherHubResolution {
  const text = `${location || ""} ${business || ""}`.trim();
  if (!text) {
    return { hub: DEFAULT_HUB, matched: false, isProxy: false };
  }

  let matchedHub: WeatherHub | undefined;
  for (const hub of WEATHER_HUBS) {
    if (hub.match.test(text)) {
      matchedHub = hub;
      break;
    }
  }

  if (matchedHub) {
    if (indexMarkets && !hubHasLocalRainMarkets(matchedHub, indexMarkets)) {
      const closest = findClosestRainProxyHub(matchedHub, indexMarkets);
      if (closest) {
        return {
          hub: closest,
          matched: true,
          isProxy: true,
          proxyFromHub: matchedHub,
        };
      }
    }
    return { hub: matchedHub, matched: true, isProxy: false };
  }

  // Location provided but unknown — NYC if it has rain, else nearest hub with open rain
  if ((location || "").trim()) {
    if (indexMarkets && hubHasLocalRainMarkets(DEFAULT_HUB, indexMarkets)) {
      return { hub: DEFAULT_HUB, matched: false, isProxy: true };
    }
    const closest = indexMarkets ? findClosestRainProxyHub(DEFAULT_HUB, indexMarkets) : null;
    return {
      hub: closest ?? DEFAULT_HUB,
      matched: false,
      isProxy: true,
    };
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

export function hubHasRainSeries(hub: WeatherHub): boolean {
  return hub.rainSeries.length > 0;
}

export function hubHasTempSeries(hub: WeatherHub): boolean {
  return hub.tempSeries.length > 0;
}

export function hubHasLocalRainMarkets(
  hub: WeatherHub,
  markets: Iterable<WeatherMarketRef>,
): boolean {
  if (!hubHasRainSeries(hub)) return false;
  for (const market of markets) {
    if (isRainMarket(market) && marketMatchesHub(market, hub)) return true;
  }
  return false;
}

export function hubHasLocalTempMarkets(
  hub: WeatherHub,
  markets: Iterable<WeatherMarketRef>,
): boolean {
  if (!hubHasTempSeries(hub)) return false;
  for (const market of markets) {
    if (isTempMarket(market) && marketMatchesHub(market, hub)) return true;
  }
  return false;
}

export function isRainMarket(market: {
  title: string;
  ticker: string;
  seriesTicker?: string;
  category?: string;
}): boolean {
  const hay = `${market.title} ${market.ticker} ${market.seriesTicker || ""}`.toLowerCase();
  return /\brain\b|precip|kxrain|rainfall|inches/.test(hay);
}

/** True when market is rain in a different city than the resolved hub. */
export function isWrongCityRainMarket(
  market: WeatherMarketRef,
  hub: WeatherHub,
): boolean {
  if (!isRainMarket(market) || marketMatchesHub(market, hub)) return false;
  for (const other of WEATHER_HUBS) {
    if (other.id === hub.id) continue;
    if (other.rainSeries.length === 0) continue;
    if (marketMatchesHub(market, other)) return true;
  }
  return isRainMarket(market);
}

export function isTempMarket(market: WeatherMarketRef): boolean {
  const hay = `${market.title} ${market.ticker} ${market.seriesTicker || ""}`.toLowerCase();
  return (
    /temp|temperature|°/.test(hay) ||
    /highny|lowtnyc|hightatl|highaus|hightlax|highmia|highchi|lowlax|highla/.test(hay)
  );
}

/** True when market is temperature in a different city than the resolved hub. */
export function isWrongCityTempMarket(
  market: WeatherMarketRef,
  hub: WeatherHub,
): boolean {
  if (!isTempMarket(market) || marketMatchesHub(market, hub)) return false;
  for (const other of WEATHER_HUBS) {
    if (other.id === hub.id) continue;
    if (other.tempSeries.length === 0) continue;
    if (marketMatchesHub(market, other)) return true;
  }
  return false;
}

/**
 * Hard exclude wrong-city rain/temp when the hub has local markets available
 * in the index or retrieved candidate set.
 */
export function shouldExcludeWrongCityWeatherMarket(
  market: WeatherMarketRef,
  ctx: WeatherFilterContext,
): boolean {
  if (!ctx.matched && !ctx.isProxy) return false;

  if (
    isRainMarket(market) &&
    isWrongCityRainMarket(market, ctx.hub) &&
    hubHasLocalRainMarkets(ctx.hub, ctx.availableMarkets)
  ) {
    return true;
  }

  if (
    isTempMarket(market) &&
    isWrongCityTempMarket(market, ctx.hub) &&
    hubHasLocalTempMarkets(ctx.hub, ctx.availableMarkets)
  ) {
    return true;
  }

  return false;
}

export function filterWeatherByLocation<T extends WeatherMarketRef>(
  markets: T[],
  ctx: WeatherFilterContext,
): T[] {
  return markets.filter((m) => !shouldExcludeWrongCityWeatherMarket(m, ctx));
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
  const local = marketMatchesHub(market, hub);
  const wrongCityRain = isWrongCityRainMarket(market, hub);

  if (local) {
    // Strong boost for hub-local rain (e.g. KXRAINNYCM for NYC)
    if (isRainMarket(market) && opts.matched) return 1.15;
    return opts.matched ? 0.75 : 0.15;
  }

  // Hub has its own rain series — hard demote other-city rain (Miami for NYC, etc.)
  if (wrongCityRain && hubHasRainSeries(hub) && opts.matched) return -2.25;
  if (wrongCityRain && hubHasRainSeries(hub) && opts.isProxy) return -0.55;

  // Wrong-city weather when user specified a location (temp / other)
  if (opts.matched || opts.isProxy) return -0.75;
  return 0;
}

export function weatherProxyNote(input: {
  market: WeatherMarketRef;
  hub: WeatherHub;
  matched: boolean;
  isProxy: boolean;
  proxyFromHub?: WeatherHub;
  location?: string;
}): string | undefined {
  if (!isWeatherMarket(input.market)) return undefined;
  const local = marketMatchesHub(input.market, input.hub);

  if (input.matched && local) return undefined;

  if (input.isProxy && input.proxyFromHub) {
    return `No open rain markets for ${input.proxyFromHub.cityLabel} — using ${input.hub.cityLabel} (${Math.round(hubDistanceKm(input.proxyFromHub, input.hub))} km away) as the nearest proxy.`;
  }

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
