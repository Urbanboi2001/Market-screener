export type TransactionAction = "Buy" | "Sell";

export interface PortfolioTransaction {
  id: string;
  symbol: string; // NSE ticker e.g. SHADOWFAX
  name: string; // Display name e.g. Shadowfax
  date: string; // YYYY-MM-DD
  action: TransactionAction;
  shares: number;
  price: number;
  notes?: string;
}

export interface PortfolioRiskSettings {
  maxRiskPerTradePct: number; // Default 2.0% (for 2% Risk Stop Loss column & existing holdings audit)
  maxPortfolioHeatPct: number; // Default 6.0%
  maxPositionAllocPct: number; // Default 25.0%
  capitalOverride: number | null; // Optional manual capital override for position sizing
}

export interface PortfolioData {
  transactions: PortfolioTransaction[];
  manualPrices: Record<string, number>; // Fallback prices if symbol not in NSE feed
  riskSettings: PortfolioRiskSettings;
}

export interface HoldingSummary {
  symbol: string;
  name: string;
  currentPrice: number;
  priceSource: "groww_live" | "nse" | "manual" | "cost";
  dayChange: number | null;
  dayChangePct: number | null;
  dayPL: number;
  stopLoss2Pct: number | null;
  stopLossDistancePct: number | null;
  sharesHeld: number;
  totalBoughtShares: number;
  totalSoldShares: number;
  avgBuyPrice: number;
  currentValue: number;
  totalInvested: number;
  realizedAmount: number;
  realizedPL: number;
  unrealizedPL: number;
  netTotalPL: number;
  totalReturnPct: number;
  pctOfTotalValue: number;
  portfolioImpactPct: number;
  capitalAtRisk: number;
  portfolioHeatPct: number;
  transactionsCount: number;
  rsRating?: number | null;
  mansfieldRs?: number | null;
  peRatio?: number | null;
  industry?: string | null;
}

export interface PortfolioEdgeMetrics {
  winningHoldings: number;
  losingHoldings: number;
  winPct: number;
  lossPct: number;
  avgWin: number;
  avgLoss: number;
  winLossRatio: number;
  portfolioEdge: number;
}

export interface PortfolioSummaryResult {
  holdings: HoldingSummary[];
  totals: {
    holdingsCount: number;
    totalShares: number;
    totalPortfolioValue: number;
    totalInvested: number;
    totalRealizedAmount: number;
    netRealizedPL: number;
    netUnrealizedPL: number;
    netTotalPL: number;
    overallReturnPct: number;
    todayPL: number;
    todayPLPct: number | null;
    hasLiveQuotes: boolean;
    totalCapitalAtRisk: number;
    totalPortfolioHeatPct: number;
    effectiveCapitalBase: number;
    maxRiskPerTradeAmount: number;
    remainingPortfolioHeat: number;
  };
  edge: PortfolioEdgeMetrics;
}

export const DEFAULT_RISK_SETTINGS: PortfolioRiskSettings = {
  maxRiskPerTradePct: 2.0,
  maxPortfolioHeatPct: 6.0,
  maxPositionAllocPct: 25.0,
  capitalOverride: null,
};

// Initial holdings seeded directly from the user's attached Excel workbook
export const INITIAL_PORTFOLIO_DATA: PortfolioData = {
  transactions: [
    {
      id: "tx_seed_shadowfax_1",
      symbol: "SHADOWFAX",
      name: "Shadowfax",
      date: "2026-11-11",
      action: "Buy",
      shares: 86,
      price: 288.0,
    },
    {
      id: "tx_seed_shantigold_1",
      symbol: "SHANTIGOLD",
      name: "Shanti Gold",
      date: "2026-11-11",
      action: "Buy",
      shares: 92,
      price: 272.45,
    },
    {
      id: "tx_seed_shantigold_2",
      symbol: "SHANTIGOLD",
      name: "Shanti Gold",
      date: "2026-11-23",
      action: "Sell",
      shares: 80,
      price: 212.33,
    },
    {
      id: "tx_seed_ather_1",
      symbol: "ATHERENERG",
      name: "Ather",
      date: "2026-11-19",
      action: "Buy",
      shares: 5,
      price: 1924.9,
    },
    {
      id: "tx_seed_jsll_1",
      symbol: "JSLL",
      name: "Jeena Sikho",
      date: "2026-11-11",
      action: "Buy",
      shares: 69,
      price: 361.68,
    },
    {
      id: "tx_seed_kpl_1",
      symbol: "KPL",
      name: "Kwality Pharma",
      date: "2026-11-19",
      action: "Buy",
      shares: 2,
      price: 4284.0,
    },
    {
      id: "tx_seed_sudeep_1",
      symbol: "SUDEEPPHRM",
      name: "Sudeep",
      date: "2026-11-27",
      action: "Buy",
      shares: 5,
      price: 1309.45,
    },
    {
      id: "groww_file_1796009400001009194",
      symbol: "GROWW",
      name: "Billionbrains Garage Ventures (Groww)",
      date: "2026-11-30",
      action: "Buy",
      shares: 25,
      price: 224.4,
      notes: "Groww Excel · #01009194",
    },
    {
      id: "groww_file_1100000011344602",
      symbol: "JSLL",
      name: "Jeena Sikho",
      date: "2026-12-07",
      action: "Sell",
      shares: 69,
      price: 350.46,
      notes: "Groww Excel · #11344602",
    },
    {
      id: "groww_file_1300000070872479",
      symbol: "SYNCOMF",
      name: "Syncom Formulations",
      date: "2026-12-07",
      action: "Buy",
      shares: 555,
      price: 30.22,
      notes: "Groww Excel · #70872479",
    },
    {
      id: "groww_file_1300000101433626",
      symbol: "SYNCOMF",
      name: "Syncom Formulations",
      date: "2026-12-10",
      action: "Sell",
      shares: 555,
      price: 27.2,
      notes: "Groww Excel · #01433626",
    },
  ],
  manualPrices: {
    SHADOWFAX: 315.95,
    SHANTIGOLD: 213.5,
    ATHERENERG: 1947.0,
    JSLL: 350.46,
    KPL: 4147.9,
    SUDEEPPHRM: 1469.6,
    GROWW: 224.4,
    SYNCOMF: 27.2,
  },
  riskSettings: { ...DEFAULT_RISK_SETTINGS },
};

export interface LiveStockQuote {
  symbol: string;
  company_name?: string;
  close: number | null;
  day_change?: number | null;
  day_change_pct?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  prev_close?: number | null;
  is_live?: boolean;
  updated_at?: string | null;
  rs_rating?: number | null;
  mansfield_rs?: number | null;
  pe_ratio?: number | null;
  industry?: string | null;
}

/**
 * Computes Portfolio Summary, Realized/Unrealized P/L, 2% Risk Stop-Loss,
 * Portfolio Impact %, Today's Live P/L, and Portfolio Edge matching the attached Excel workbook formulas.
 */
export function computePortfolioSummary(
  data: PortfolioData,
  liveQuotes: Record<string, LiveStockQuote>
): PortfolioSummaryResult {
  const settings = { ...DEFAULT_RISK_SETTINGS, ...(data.riskSettings || {}) };
  const bySymbol = new Map<string, PortfolioTransaction[]>();
  const symbolOrder: string[] = [];

  for (const tx of data.transactions || []) {
    const sym = tx.symbol.trim().toUpperCase();
    if (!sym) continue;
    if (!bySymbol.has(sym)) {
      bySymbol.set(sym, []);
      symbolOrder.push(sym);
    }
    bySymbol.get(sym)!.push({ ...tx, symbol: sym });
  }

  // First pass: per-holding cash flows, shares, and values
  const draftHoldings: HoldingSummary[] = [];
  let prevDayPortfolioValue = 0;
  let hasLiveQuotes = false;

  for (const sym of symbolOrder) {
    const txs = bySymbol.get(sym)!;
    const latestName = txs.find((t) => t.name?.trim())?.name || liveQuotes[sym]?.company_name || sym;

    let buyShares = 0;
    let sellShares = 0;
    let totalInvested = 0;
    let realizedAmount = 0;
    let lastTxPrice = 0;

    for (const t of txs) {
      const qty = Math.max(0, Number(t.shares) || 0);
      const px = Math.max(0, Number(t.price) || 0);
      const amt = qty * px;
      if (px > 0) lastTxPrice = px;
      if (t.action === "Buy") {
        buyShares += qty;
        totalInvested += amt;
      } else {
        sellShares += qty;
        realizedAmount += amt;
      }
    }

    const sharesHeld = Math.max(0, buyShares - sellShares);
    const avgBuyPrice = buyShares > 0 ? totalInvested / buyShares : 0;

    const quote = liveQuotes[sym];
    let currentPrice = lastTxPrice;
    let priceSource: "groww_live" | "nse" | "manual" | "cost" = "cost";
    if (quote?.close && quote.close > 0) {
      currentPrice = quote.close;
      priceSource = quote.is_live ? "groww_live" : "nse";
      if (quote.is_live) hasLiveQuotes = true;
    } else if (data.manualPrices?.[sym] && data.manualPrices[sym] > 0) {
      currentPrice = data.manualPrices[sym];
      priceSource = "manual";
    }

    const dayChange =
      typeof quote?.day_change === "number" && Number.isFinite(quote.day_change)
        ? quote.day_change
        : typeof quote?.prev_close === "number" && quote.prev_close > 0 && currentPrice > 0
          ? Number((currentPrice - quote.prev_close).toFixed(2))
          : null;
    const dayChangePct =
      typeof quote?.day_change_pct === "number" && Number.isFinite(quote.day_change_pct)
        ? quote.day_change_pct
        : dayChange !== null && typeof quote?.prev_close === "number" && quote.prev_close > 0
          ? Number(((dayChange / quote.prev_close) * 100).toFixed(2))
          : null;
    const dayPL = sharesHeld > 0 && dayChange !== null ? dayChange * sharesHeld : 0;
    if (sharesHeld > 0 && currentPrice > 0) {
      const prevPx = dayChange !== null ? currentPrice - dayChange : currentPrice;
      prevDayPortfolioValue += Math.max(0, prevPx) * sharesHeld;
    }

    const currentValue = currentPrice * sharesHeld;
    // Matches Excel sheet formulas I11 (Realized P/L) & I12 (Unrealized P/L)
    const realizedPL = buyShares > 0 ? realizedAmount - sellShares * avgBuyPrice : 0;
    const unrealizedPL = buyShares > 0 ? currentValue - sharesHeld * avgBuyPrice : 0;
    const netTotalPL = currentValue + realizedAmount - totalInvested;
    const totalReturnPct = totalInvested > 0 ? (netTotalPL / totalInvested) * 100 : 0;

    draftHoldings.push({
      symbol: sym,
      name: latestName,
      currentPrice,
      priceSource,
      dayChange,
      dayChangePct,
      dayPL,
      stopLoss2Pct: null,
      stopLossDistancePct: null,
      sharesHeld,
      totalBoughtShares: buyShares,
      totalSoldShares: sellShares,
      avgBuyPrice,
      currentValue,
      totalInvested,
      realizedAmount,
      realizedPL,
      unrealizedPL,
      netTotalPL,
      totalReturnPct,
      pctOfTotalValue: 0,
      portfolioImpactPct: 0,
      capitalAtRisk: 0,
      portfolioHeatPct: 0,
      transactionsCount: txs.length,
      rsRating: quote?.rs_rating ?? null,
      mansfieldRs: quote?.mansfield_rs ?? null,
      peRatio: quote?.pe_ratio ?? null,
      industry: quote?.industry ?? null,
    });
  }

  const totalPortfolioValue = draftHoldings.reduce((s, h) => s + h.currentValue, 0);
  const grandTotalInvested = draftHoldings.reduce((s, h) => s + h.totalInvested, 0);
  const totalRealizedAmount = draftHoldings.reduce((s, h) => s + h.realizedAmount, 0);
  const netRealizedPL = draftHoldings.reduce((s, h) => s + h.realizedPL, 0);
  const netUnrealizedPL = draftHoldings.reduce((s, h) => s + h.unrealizedPL, 0);
  const netTotalPL = draftHoldings.reduce((s, h) => s + h.netTotalPL, 0);
  const overallReturnPct = grandTotalInvested > 0 ? (netTotalPL / grandTotalInvested) * 100 : 0;
  const totalShares = draftHoldings.reduce((s, h) => s + h.sharesHeld, 0);
  const todayPL = draftHoldings.reduce((s, h) => s + h.dayPL, 0);
  const todayPLPct =
    prevDayPortfolioValue > 0 ? (todayPL / prevDayPortfolioValue) * 100 : null;

  const effectiveCapitalBase =
    settings.capitalOverride && settings.capitalOverride > 0
      ? settings.capitalOverride
      : totalPortfolioValue;
  const riskFrac = (settings.maxRiskPerTradePct || 2.0) / 100;
  const maxRiskPerTradeAmount = effectiveCapitalBase * riskFrac;

  // Second pass: weights, portfolio impact, and 2% Risk Stop-Loss per Excel formula
  let totalCapitalAtRisk = 0;
  const holdings = draftHoldings.map((h) => {
    const pctOfTotalValue = totalPortfolioValue > 0 ? (h.currentValue / totalPortfolioValue) * 100 : 0;
    const portfolioImpactPct = grandTotalInvested > 0 ? (h.netTotalPL / grandTotalInvested) * 100 : 0;

    let stopLoss2Pct: number | null = null;
    let stopLossDistancePct: number | null = null;
    let capitalAtRisk = 0;
    let portfolioHeatPct = 0;

    if (h.sharesHeld > 0 && h.currentPrice > 0 && effectiveCapitalBase > 0) {
      stopLoss2Pct = Math.max(0, h.currentPrice - maxRiskPerTradeAmount / h.sharesHeld);
      stopLossDistancePct = ((h.currentPrice - stopLoss2Pct) / h.currentPrice) * 100;
      capitalAtRisk = (h.currentPrice - stopLoss2Pct) * h.sharesHeld;
      portfolioHeatPct = (capitalAtRisk / effectiveCapitalBase) * 100;
      totalCapitalAtRisk += capitalAtRisk;
    }

    return {
      ...h,
      pctOfTotalValue,
      portfolioImpactPct,
      stopLoss2Pct,
      stopLossDistancePct,
      capitalAtRisk,
      portfolioHeatPct,
    };
  });

  // Portfolio Edge metrics (exact match to Excel Rows 30-38)
  const winners = holdings.filter((h) => h.netTotalPL > 0);
  const losers = holdings.filter((h) => h.netTotalPL < 0);
  const winningHoldings = winners.length;
  const losingHoldings = losers.length;
  const decided = winningHoldings + losingHoldings;
  const winPct = decided > 0 ? winningHoldings / decided : 0;
  const lossPct = decided > 0 ? losingHoldings / decided : 0;
  const avgWin =
    winningHoldings > 0 ? winners.reduce((s, h) => s + h.netTotalPL, 0) / winningHoldings : 0;
  const avgLoss =
    losingHoldings > 0
      ? Math.abs(losers.reduce((s, h) => s + h.netTotalPL, 0) / losingHoldings)
      : 0;
  const winLossRatio = avgLoss > 0 ? avgWin / avgLoss : 0;
  const portfolioEdge = lossPct > 0 && avgLoss > 0 ? (winPct / lossPct) * (avgWin / avgLoss) : 0;

  const totalPortfolioHeatPct =
    effectiveCapitalBase > 0 ? (totalCapitalAtRisk / effectiveCapitalBase) * 100 : 0;
  const remainingPortfolioHeat =
    effectiveCapitalBase * ((settings.maxPortfolioHeatPct || 6.0) / 100) - totalCapitalAtRisk;

  return {
    holdings,
    totals: {
      holdingsCount: holdings.length,
      totalShares,
      totalPortfolioValue,
      totalInvested: grandTotalInvested,
      totalRealizedAmount,
      netRealizedPL,
      netUnrealizedPL,
      netTotalPL,
      overallReturnPct,
      todayPL,
      todayPLPct,
      hasLiveQuotes,
      totalCapitalAtRisk,
      totalPortfolioHeatPct,
      effectiveCapitalBase,
      maxRiskPerTradeAmount,
      remainingPortfolioHeat,
    },
    edge: {
      winningHoldings,
      losingHoldings,
      winPct,
      lossPct,
      avgWin,
      avgLoss,
      winLossRatio,
      portfolioEdge,
    },
  };
}

export const LS_PORTFOLIO_KEY = "marketpulse_nse_portfolio_v1";
export const PORTFOLIO_UPDATED_EVENT = "marketpulse:portfolio-updated";

export function notifyPortfolioUpdated(data?: PortfolioData): void {
  if (typeof window === "undefined") return;
  if (data) {
    try {
      window.localStorage.setItem(LS_PORTFOLIO_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }
  window.dispatchEvent(new Event(PORTFOLIO_UPDATED_EVENT));
}

export async function fetchPortfolioData(): Promise<PortfolioData> {
  let localFallback: PortfolioData | null = null;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(LS_PORTFOLIO_KEY);
      if (raw) localFallback = JSON.parse(raw) as PortfolioData;
    } catch {
      // ignore
    }
  }
  try {
    const res = await fetch("/api/portfolio", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as { storage?: string; portfolio?: PortfolioData };
      if (json.portfolio) {
        if (json.storage === "none" && localFallback) {
          return localFallback;
        }
        return json.portfolio;
      }
    }
  } catch {
    // fallback to localStorage / seed
  }
  return localFallback || INITIAL_PORTFOLIO_DATA;
}

/**
 * Maps a YYYY-MM-DD trade date to the matching (or nearest next) trading bar
 * within the visible chart series. Returns null if the trade falls outside the range.
 */
export function snapTradeDateToSeries(txDate: string, seriesDates: string[]): string | null {
  if (!txDate || seriesDates.length === 0) return null;
  const first = seriesDates[0];
  const last = seriesDates[seriesDates.length - 1];
  if (txDate < first) return null;

  if (txDate > last) {
    const diffDays =
      (new Date(`${txDate}T00:00:00Z`).getTime() - new Date(`${last}T00:00:00Z`).getTime()) /
      86_400_000;
    // If trade was entered today (before EOD sync), pin to latest available EOD bar
    if (diffDays <= 5) return last;
    return null;
  }

  for (const d of seriesDates) {
    if (d === txDate) return d;
    if (d > txDate) return d;
  }
  return last;
}

export interface TrailingStopResult {
  trailPct: number;
  startDate: string;
  endDate: string | null;
  isOpen: boolean;
  entryPrice: number;
  peakSinceEntry: number;
  currentTrailingSL: number;
  breached: boolean;
  bufferPct: number;
  profitLocked: boolean;
  profitLockedPct: number;
  byDate: Map<string, number>;
}

/**
 * Computes a step-up Trailing Stop-Loss (default 5%) from entry date onwards.
 * Tracks the highest closing price reached since entry (initialized to entry price)
 * so the stop-loss only ratchets UP and never moves down on pullbacks.
 */
export function computeTrailingStopMetrics(
  series: Array<{ date: string; close: number | null }>,
  transactions: PortfolioTransaction[],
  trailPct = 5,
  fallbackCurrentClose?: number | null
): TrailingStopResult | null {
  if (!transactions || transactions.length === 0) return null;

  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date));

  let runningShares = 0;
  let cycleStartDate: string | null = null;
  let cycleEndDate: string | null = null;
  let cycleBoughtShares = 0;
  let cycleBoughtAmt = 0;

  for (const tx of sorted) {
    if (tx.action === "Buy") {
      if (runningShares === 0) {
        cycleStartDate = tx.date;
        cycleEndDate = null;
        cycleBoughtShares = 0;
        cycleBoughtAmt = 0;
      }
      runningShares += tx.shares;
      cycleBoughtShares += tx.shares;
      cycleBoughtAmt += tx.shares * tx.price;
    } else {
      runningShares = Math.max(0, runningShares - tx.shares);
      if (runningShares === 0 && cycleStartDate) {
        cycleEndDate = tx.date;
      }
    }
  }

  if (!cycleStartDate || cycleBoughtShares <= 0) return null;

  const entryPrice = cycleBoughtAmt / cycleBoughtShares;
  const factor = 1 - trailPct / 100;
  const byDate = new Map<string, number>();

  let peak = entryPrice;
  let lastValidClose: number | null = fallbackCurrentClose ?? null;

  for (const bar of series) {
    if (bar.close !== null && Number.isFinite(bar.close)) {
      lastValidClose = bar.close;
    }
    if (bar.date < cycleStartDate) continue;
    if (cycleEndDate && bar.date > cycleEndDate) continue;

    if (bar.close !== null && Number.isFinite(bar.close) && bar.close > peak) {
      peak = bar.close;
    }
    byDate.set(bar.date, Number((peak * factor).toFixed(2)));
  }

  // If the buy happened today (after latest EOD bar), still evaluate peak using latest close/entry
  if (byDate.size === 0 && series.length > 0) {
    const lastBar = series[series.length - 1];
    if (lastBar.close !== null && Number.isFinite(lastBar.close) && lastBar.close > peak) {
      peak = lastBar.close;
    }
  }

  const currentTrailingSL = Number((peak * factor).toFixed(2));
  const refClose = lastValidClose ?? entryPrice;
  const breached = currentTrailingSL > 0 && refClose <= currentTrailingSL;
  const bufferPct =
    currentTrailingSL > 0 ? ((refClose - currentTrailingSL) / currentTrailingSL) * 100 : 0;
  const profitLocked = currentTrailingSL > entryPrice;
  const profitLockedPct =
    entryPrice > 0 ? ((currentTrailingSL - entryPrice) / entryPrice) * 100 : 0;

  return {
    trailPct,
    startDate: cycleStartDate,
    endDate: cycleEndDate,
    isOpen: runningShares > 0,
    entryPrice,
    peakSinceEntry: Number(peak.toFixed(2)),
    currentTrailingSL,
    breached,
    bufferPct,
    profitLocked,
    profitLockedPct,
    byDate,
  };
}

export interface PortfolioEquityPoint {
  date: string; // YYYY-MM-DD
  portfolioValue: number; // Market value of open holdings
  openCostBasis: number; // Cost basis of open holdings
  totalBought: number; // Cumulative capital deployed
  realizedPL: number;
  unrealizedPL: number;
  netPL: number;
  returnPct: number;
  isLivePoint?: boolean;
}

export interface IntradayCandleLite {
  timestamp: string;
  date: string;
  timeLabel: string;
  close: number;
}

export interface IntradayPortfolioPoint {
  timestamp: string;
  timeLabel: string;
  portfolioValue: number;
  openCostBasis: number;
  dayPL: number;
  dayPLPct: number;
  unrealizedPL: number;
  isLivePoint?: boolean;
}

function getTodayIstDateClient(): string {
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

/**
 * Replays all portfolio transactions chronologically against daily EOD stock histories
 * and appends/updates today's point with live Groww LTP quotes when available.
 */
export function computePortfolioEquitySeries(
  data: PortfolioData,
  stockSeriesBySymbol: Record<string, Array<{ date: string; close: number | null }>>,
  liveQuotes: Record<string, LiveStockQuote>
): PortfolioEquityPoint[] {
  const txs = [...(data.transactions || [])]
    .filter((t) => t.symbol?.trim() && t.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (txs.length === 0) return [];

  const firstTxDate = txs[0].date;
  const todayIst = getTodayIstDateClient();
  const hasAnyLive = Object.values(liveQuotes).some((q) => q.is_live && q.close && q.close > 0);

  // Build price lookup per symbol -> date -> close
  const priceMaps = new Map<string, Map<string, number>>();
  const dateSet = new Set<string>();

  for (const tx of txs) {
    if (tx.date >= firstTxDate) dateSet.add(tx.date);
  }

  const allSymbols = Array.from(new Set(txs.map((t) => t.symbol.trim().toUpperCase())));
  for (const sym of allSymbols) {
    const map = new Map<string, number>();
    const ser = stockSeriesBySymbol[sym] || [];
    for (const bar of ser) {
      if (bar.close !== null && Number.isFinite(bar.close) && bar.close > 0) {
        map.set(bar.date, bar.close);
        if (bar.date >= firstTxDate) {
          dateSet.add(bar.date);
        }
      }
    }
    priceMaps.set(sym, map);
  }

  if (hasAnyLive && todayIst >= firstTxDate) {
    dateSet.add(todayIst);
  }

  const sortedDates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  if (sortedDates.length === 0) return [];

  const lastDate = sortedDates[sortedDates.length - 1];

  // Running state per symbol
  const state = new Map<
    string,
    {
      buyShares: number;
      sellShares: number;
      totalBought: number;
      realizedAmt: number;
      lastPrice: number;
    }
  >();

  let txCursor = 0;
  const points: PortfolioEquityPoint[] = [];

  for (const d of sortedDates) {
    // Apply all transactions on or before date d
    while (txCursor < txs.length && txs[txCursor].date <= d) {
      const tx = txs[txCursor];
      txCursor += 1;
      const sym = tx.symbol.trim().toUpperCase();
      const qty = Math.max(0, Number(tx.shares) || 0);
      const px = Math.max(0, Number(tx.price) || 0);
      if (qty <= 0 || px <= 0) continue;

      let st = state.get(sym);
      if (!st) {
        st = { buyShares: 0, sellShares: 0, totalBought: 0, realizedAmt: 0, lastPrice: px };
        state.set(sym, st);
      }
      st.lastPrice = px;
      if (tx.action === "Buy") {
        st.buyShares += qty;
        st.totalBought += qty * px;
      } else {
        st.sellShares += qty;
        st.realizedAmt += qty * px;
      }
    }

    const isFinalPoint = d === lastDate;
    let portfolioValue = 0;
    let openCostBasis = 0;
    let totalBoughtAll = 0;
    let realizedPLAll = 0;
    let unrealizedPLAll = 0;
    let pointIsLive = false;

    for (const [sym, st] of state.entries()) {
      const eodPx = priceMaps.get(sym)?.get(d);
      if (eodPx !== undefined && eodPx > 0) {
        st.lastPrice = eodPx;
      }

      let markPrice = st.lastPrice;
      if (isFinalPoint) {
        const liveQ = liveQuotes[sym];
        if (liveQ?.close && liveQ.close > 0) {
          markPrice = liveQ.close;
          if (liveQ.is_live) pointIsLive = true;
        } else if (data.manualPrices?.[sym] && data.manualPrices[sym] > 0) {
          markPrice = data.manualPrices[sym];
        }
      }

      const sharesHeld = Math.max(0, st.buyShares - st.sellShares);
      const avgBuy = st.buyShares > 0 ? st.totalBought / st.buyShares : 0;
      const curVal = sharesHeld * markPrice;
      const costOpen = sharesHeld * avgBuy;
      const rPL = st.buyShares > 0 ? st.realizedAmt - st.sellShares * avgBuy : 0;
      const uPL = st.buyShares > 0 ? curVal - costOpen : 0;

      portfolioValue += curVal;
      openCostBasis += costOpen;
      totalBoughtAll += st.totalBought;
      realizedPLAll += rPL;
      unrealizedPLAll += uPL;
    }

    const netPL = realizedPLAll + unrealizedPLAll;
    const returnPct = totalBoughtAll > 0 ? (netPL / totalBoughtAll) * 100 : 0;

    points.push({
      date: d,
      portfolioValue: Number(portfolioValue.toFixed(2)),
      openCostBasis: Number(openCostBasis.toFixed(2)),
      totalBought: Number(totalBoughtAll.toFixed(2)),
      realizedPL: Number(realizedPLAll.toFixed(2)),
      unrealizedPL: Number(unrealizedPLAll.toFixed(2)),
      netPL: Number(netPL.toFixed(2)),
      returnPct: Number(returnPct.toFixed(2)),
      isLivePoint: pointIsLive,
    });
  }

  return points;
}

/**
 * Computes a real-time 1D intraday portfolio curve by aggregating 5-minute Groww candles
 * across all open holdings, plus appending the latest live LTP tick.
 */
export function computeIntradayPortfolioSeries(
  openHoldings: HoldingSummary[],
  intradayBySymbol: Record<string, IntradayCandleLite[]>,
  liveQuotes: Record<string, LiveStockQuote>
): { points: IntradayPortfolioPoint[]; prevCloseTotal: number; sessionDate: string | null } {
  const active = openHoldings.filter((h) => h.sharesHeld > 0);
  if (active.length === 0) {
    return { points: [], prevCloseTotal: 0, sessionDate: null };
  }

  // Determine the latest session date across available intraday series
  let latestSessionDate: string | null = null;
  for (const h of active) {
    const candles = intradayBySymbol[h.symbol] || [];
    if (candles.length > 0) {
      const d = candles[candles.length - 1].date;
      if (!latestSessionDate || d > latestSessionDate) {
        latestSessionDate = d;
      }
    }
  }

  const timeMap = new Map<string, string>(); // timestamp -> timeLabel
  const candleLookup = new Map<string, Map<string, number>>(); // sym -> timestamp -> close

  for (const h of active) {
    const map = new Map<string, number>();
    const candles = (intradayBySymbol[h.symbol] || []).filter(
      (c) => !latestSessionDate || c.date === latestSessionDate
    );
    for (const c of candles) {
      map.set(c.timestamp, c.close);
      timeMap.set(c.timestamp, c.timeLabel);
    }
    candleLookup.set(h.symbol, map);
  }

  const sortedTimestamps = Array.from(timeMap.keys()).sort((a, b) => a.localeCompare(b));
  if (sortedTimestamps.length === 0) {
    return { points: [], prevCloseTotal: 0, sessionDate: latestSessionDate };
  }

  let openCostBasis = 0;
  let prevCloseTotal = 0;
  const lastKnown = new Map<string, number>();

  for (const h of active) {
    const q = liveQuotes[h.symbol];
    const prevPx =
      q?.prev_close && q.prev_close > 0
        ? q.prev_close
        : h.dayChange !== null && h.currentPrice - h.dayChange > 0
          ? h.currentPrice - h.dayChange
          : h.currentPrice;
    prevCloseTotal += prevPx * h.sharesHeld;
    openCostBasis += h.avgBuyPrice * h.sharesHeld;
    lastKnown.set(h.symbol, prevPx);
  }

  const points: IntradayPortfolioPoint[] = [];

  for (const ts of sortedTimestamps) {
    let portVal = 0;
    for (const h of active) {
      const px = candleLookup.get(h.symbol)?.get(ts);
      if (px !== undefined && px > 0) {
        lastKnown.set(h.symbol, px);
      }
      portVal += (lastKnown.get(h.symbol) ?? h.currentPrice) * h.sharesHeld;
    }

    const dayPL = portVal - prevCloseTotal;
    const dayPLPct = prevCloseTotal > 0 ? (dayPL / prevCloseTotal) * 100 : 0;
    const unrealizedPL = portVal - openCostBasis;

    points.push({
      timestamp: ts,
      timeLabel: timeMap.get(ts) || ts.slice(11, 16),
      portfolioValue: Number(portVal.toFixed(2)),
      openCostBasis: Number(openCostBasis.toFixed(2)),
      dayPL: Number(dayPL.toFixed(2)),
      dayPLPct: Number(dayPLPct.toFixed(2)),
      unrealizedPL: Number(unrealizedPL.toFixed(2)),
    });
  }

  // Append a live tick if Groww live quotes give an updated portfolio value
  const hasLive = active.some((h) => liveQuotes[h.symbol]?.is_live);
  if (hasLive) {
    const liveVal = active.reduce((s, h) => s + h.currentPrice * h.sharesHeld, 0);
    const lastPt = points[points.length - 1];
    if (!lastPt || Math.abs(liveVal - lastPt.portfolioValue) >= 0.05) {
      const dayPL = liveVal - prevCloseTotal;
      const dayPLPct = prevCloseTotal > 0 ? (dayPL / prevCloseTotal) * 100 : 0;
      points.push({
        timestamp: `${latestSessionDate || getTodayIstDateClient()}T99:99:99`,
        timeLabel: "Live",
        portfolioValue: Number(liveVal.toFixed(2)),
        openCostBasis: Number(openCostBasis.toFixed(2)),
        dayPL: Number(dayPL.toFixed(2)),
        dayPLPct: Number(dayPLPct.toFixed(2)),
        unrealizedPL: Number((liveVal - openCostBasis).toFixed(2)),
        isLivePoint: true,
      });
    }
  }

  return {
    points,
    prevCloseTotal: Number(prevCloseTotal.toFixed(2)),
    sessionDate: latestSessionDate,
  };
}


