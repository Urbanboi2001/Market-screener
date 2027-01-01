export interface UniverseOption {
  code: string;
  label: string;
}

export interface MarketHealthPoint {
  date: string;
  benchmark_close: number | null;
  total_stocks: number | null;
  advances: number | null;
  declines: number | null;
  unchanged: number | null;
  median_return_pct: number | null;
  total_turnover_cr: number | null;
  pct_above_20d: number | null;
  pct_above_50d: number | null;
  pct_above_100d: number | null;
  pct_above_200d: number | null;
  nh_1m: number | null;
  nl_1m: number | null;
  net_hl_1m: number | null;
  net_hl_sma9_1m: number | null;
  nh_3m: number | null;
  nl_3m: number | null;
  net_hl_3m: number | null;
  net_hl_sma9_3m: number | null;
  nh_1y: number | null;
  nl_1y: number | null;
  net_hl_1y: number | null;
  net_hl_sma9_1y: number | null;
  ad_ratio_20d: number | null;
  ad_ratio_40d: number | null;
  ad_line_cum: number | null;
}

export interface MarketHealthResponse {
  has_data: boolean;
  universe: string;
  universe_label: string;
  available_universes: UniverseOption[];
  range: string;
  latest_date: string | null;
  kpis: {
    advances: number;
    declines: number;
    unchanged: number;
    total_stocks: number;
    median_return_pct: number | null;
    total_turnover_cr: number | null;
    benchmark_close: number | null;
    benchmark_change_pct: number | null;
  } | null;
  latest_internals: {
    participation: Record<"20D" | "50D" | "100D" | "200D", { value: number | null; status: string }>;
    new_highs_lows: Record<
      "1M" | "3M" | "1Y",
      { nh: number | null; nl: number | null; net: number | null; sma9: number | null; status: string }
    >;
    advance_decline: {
      "20D": { value: number | null; status: string };
      "40D": { value: number | null; status: string };
      AD_LINE: { value: number | null; status: string };
      advances: number | null;
      declines: number | null;
    };
  } | null;
  series: MarketHealthPoint[];
}

export interface ActionItem {
  symbol: string;
  company_name: string;
  industry: string | null;
  close: number | null;
  pct_change_1d: number | null;
  vol_ratio_20: number | null;
  rs_rating: number | null;
  mansfield_rs: number | null;
  market_cap_cr: number | null;
  avg_turnover_20_cr: number | null;
}

export interface TodaysActionResponse {
  latest_date: string | null;
  universe: string;
  buckets: {
    up_4pct_vol?: { total_count: number; items: ActionItem[] };
    breakouts?: { total_count: number; items: ActionItem[] };
    new_52w_highs?: { total_count: number; items: ActionItem[] };
    leaders_slipping?: { total_count: number; items: ActionItem[] };
  };
}

export interface QuarterlyMetric {
  q: string;
  rev: number | null;
  rev_qoq?: number | null;
  rev_yoy: number | null;
  pat: number | null;
  pat_qoq?: number | null;
  pat_yoy: number | null;
  eps?: number | null;
  eps_qoq?: number | null;
  eps_yoy?: number | null;
}

export interface ScreenerStock {
  symbol: string;
  company_name: string;
  industry: string | null;
  close: number | null;
  pct_change_1d: number | null;
  rs_rating: number | null;
  rs_3m_rating?: number | null;
  rs_3m_crossed_75_10d?: boolean;
  mansfield_rs: number | null;
  market_cap_cr: number | null;
  pe_ratio: number | null;
  pat_qoq_q1?: number | null;
  pat_qoq_q2?: number | null;
  pat_qoq_2q_min?: number | null;
  rev_qoq_q1?: number | null;
  pat_yoy_q1?: number | null;
  pat_yoy_q2?: number | null;
  pat_yoy_2q_min?: number | null;
  rev_yoy_q1?: number | null;
  eps_q1?: number | null;
  eps_qoq_q1?: number | null;
  eps_yoy_q1?: number | null;
  latest_quarter?: string | null;
  dma_20: number | null;
  dma_50: number | null;
  dma_150: number | null;
  dma_200: number | null;
  dist_dma_200_pct: number | null;
  dma_200_rising: boolean;
  avg_turnover_20_cr: number | null;
  turnover_cr: number | null;
  vol_ratio_20: number | null;
  ret_1m: number | null;
  ret_3m: number | null;
  ret_6m: number | null;
  ret_1y: number | null;
  pct_from_52w_high: number | null;
  is_new_high_1y: boolean;
  is_up_4pct_vol: boolean;
  is_breakout: boolean;
  is_leader_slipping: boolean;
  in_watchlist: boolean;
}

export interface ScreenerResponse {
  latest_date: string | null;
  total: number;
  page: number;
  limit: number;
  industries: string[];
  items: ScreenerStock[];
}

export interface StockDetailResponse {
  symbol: string;
  company_name: string;
  isin: string | null;
  industry: string | null;
  indices: string[];
  in_watchlist: boolean;
  latest_date: string;
  summary: {
    close: number | null;
    pct_change_1d: number | null;
    rs_rating: number | null;
    rs_3m_rating?: number | null;
    mansfield_rs: number | null;
    market_cap_cr: number | null;
    pe_ratio: number | null;
    pat_qoq_q1?: number | null;
    pat_qoq_q2?: number | null;
    pat_qoq_2q_min?: number | null;
    rev_qoq_q1?: number | null;
    pat_yoy_q1?: number | null;
    pat_yoy_q2?: number | null;
    pat_yoy_2q_min?: number | null;
    rev_yoy_q1?: number | null;
    eps_q1?: number | null;
    eps_qoq_q1?: number | null;
    eps_yoy_q1?: number | null;
    latest_quarter?: string | null;
    dma_20: number | null;
    dma_50: number | null;
    ema_50: number | null;
    dma_100: number | null;
    dma_150: number | null;
    dma_200: number | null;
    dist_dma_200_pct: number | null;
    dma_200_rising: boolean;
    avg_turnover_20_cr: number | null;
    turnover_cr: number | null;
    vol_ratio_20: number | null;
    ret_1m: number | null;
    ret_3m: number | null;
    ret_6m: number | null;
    ret_1y: number | null;
    high_52w: number | null;
    pct_from_52w_high: number | null;
    rsi_14?: number | null;
    roc_25?: number | null;
  };
  series: Array<{
    date: string;
    open: number | null;
    high: number | null;
    low: number | null;
    close: number | null;
    volume: number | null;
    turnover_cr: number | null;
    dma_20: number | null;
    dma_50: number | null;
    dma_200: number | null;
    rs_rating: number | null;
    rs_3m_rating?: number | null;
    mansfield_rs: number | null;
    rsi_14?: number | null;
    roc_25?: number | null;
  }>;
  quarters?: QuarterlyMetric[];
  indicator_live_ctx?: {
    prevRsiState: { avgGain: number; avgLoss: number; close: number } | null;
    lastRsiState: { avgGain: number; avgLoss: number; close: number } | null;
    roc25BaseForLast: number | null;
    roc25BaseForNext: number | null;
  };
}

export interface HistoricalScanStockSeries {
  s: number;
  c: Array<number | null>;
  hi: Array<number | null>;
  lo: Array<number | null>;
  rs: Array<number | null>;
  r3: Array<number | null>;
  m: Array<number | null>;
  d: Array<number | null>;
  t: Array<number | null>;
  f: number[];
}

export interface HistoricalScanDataset {
  dates: string[];
  benchmarks: Record<string, Array<number | null>>;
  stocks: Record<string, HistoricalScanStockSeries>;
}

export interface HistoricalScanItem {
  symbol: string;
  company_name: string;
  industry: string | null;
  in_watchlist: boolean;
  entry_price: number;
  end_price: number;
  fwd_return_pct: number;
  max_gain_pct: number | null;
  max_drawdown_pct: number | null;
  rs_rating: number | null;
  rs_3m_rating: number | null;
  rs_3m_crossed_75_10d?: boolean;
  mansfield_rs: number | null;
  end_rs_3m_rating: number | null;
  dist_dma_200_pct: number | null;
  dma_200_rising: boolean;
  stage2: boolean;
  avg_turnover_20_cr: number | null;
  market_cap_cr: number | null;
  pe_ratio: number | null;
  is_new_high_1y: boolean;
  is_breakout: boolean;
}

export interface HistoricalScanSummary {
  count: number;
  winners: number;
  losers: number;
  win_rate_pct: number | null;
  avg_return_pct: number | null;
  median_return_pct: number | null;
  avg_max_gain_pct: number | null;
  avg_max_drawdown_pct: number | null;
  benchmark_return_pct: number | null;
  alpha_pct: number | null;
  best: { symbol: string; fwd_return_pct: number } | null;
  worst: { symbol: string; fwd_return_pct: number } | null;
}

export interface HistoricalScanResponse {
  start_date: string;
  end_date: string;
  available_dates: string[];
  universe: string;
  total: number;
  page: number;
  limit: number;
  industries: string[];
  summary: HistoricalScanSummary;
  items: HistoricalScanItem[];
}

export interface IndustryRow {
  industry: string;
  stock_count: number;
  avg_rs: number | null;
  avg_mrs: number | null;
  pct_above_50d: number | null;
  pct_above_200d: number | null;
  median_1d: number | null;
  median_1m: number | null;
  median_3m: number | null;
  total_turnover_cr: number | null;
  leaders_count: number;
}

export interface Watchlist {
  id: number;
  name: string;
  created_at: string;
  items: Array<{
    symbol: string;
    company_name: string;
    industry: string | null;
    close: number | null;
    pct_change_1d: number | null;
    rs_rating: number | null;
    rs_3m_rating?: number | null;
    mansfield_rs: number | null;
    market_cap_cr: number | null;
    pe_ratio: number | null;
    pat_qoq_q1?: number | null;
    pat_qoq_q2?: number | null;
    pat_qoq_2q_min?: number | null;
    rev_qoq_q1?: number | null;
    pat_yoy_q1?: number | null;
    pat_yoy_q2?: number | null;
    pat_yoy_2q_min?: number | null;
    rev_yoy_q1?: number | null;
    eps_q1?: number | null;
    eps_qoq_q1?: number | null;
    eps_yoy_q1?: number | null;
    latest_quarter?: string | null;
    dma_200: number | null;
    dist_dma_200_pct: number | null;
    avg_turnover_20_cr: number | null;
  }>;
}

export interface SyncStatusResponse {
  live_state: {
    running: boolean;
    stage: string;
    percent: number;
    message: string;
    last_error: string | null;
    started_at: string | null;
    finished_at: string | null;
  };
  database: {
    latest_trade_date: string | null;
    symbols_available: number;
  };
  last_run: {
    id: number;
    started_at: string;
    finished_at: string | null;
    status: string;
    mode: string;
    symbols_synced: number;
    latest_trade_date: string | null;
    message: string;
  } | null;
}

