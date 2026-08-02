export type KalshiMarket = {
  ticker: string;
  event_ticker: string;
  market_type: string;
  title?: string;
  subtitle?: string;
  yes_sub_title: string;
  no_sub_title: string;
  status: string;
  open_time: string;
  close_time: string;
  yes_bid_dollars: string;
  yes_ask_dollars: string;
  no_bid_dollars: string;
  no_ask_dollars: string;
  last_price_dollars: string;
  volume_fp: string;
  volume_24h_fp: string;
  open_interest_fp: string;
  rules_primary?: string;
  rules_secondary?: string;
  notional_value_dollars?: string;
};

export type KalshiEvent = {
  event_ticker: string;
  series_ticker?: string;
  title: string;
  sub_title?: string;
  category?: string;
  markets?: KalshiMarket[];
};

export type GetMarketsResponse = {
  markets: KalshiMarket[];
  cursor: string;
};

export type GetEventsResponse = {
  events: KalshiEvent[];
  cursor: string;
};
