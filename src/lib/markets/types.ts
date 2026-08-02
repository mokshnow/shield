export type IndexedMarket = {
  ticker: string;
  eventTicker: string;
  seriesTicker?: string;
  title: string;
  yesSubTitle: string;
  noSubTitle: string;
  category: string;
  eventTitle: string;
  closeTime: string;
  yesBid: number;
  yesAsk: number;
  noBid: number;
  noAsk: number;
  lastPrice: number;
  volume: number;
  volume24h: number;
  openInterest: number;
  rulesPrimary?: string;
  embedText: string;
};

export type MarketIndex = {
  syncedAt: string;
  markets: IndexedMarket[];
  embeddings?: Record<string, number[]>;
};
