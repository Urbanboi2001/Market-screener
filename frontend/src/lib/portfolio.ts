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
  priceSource: "nse" | "manual" | "cost";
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
  rs_rating?: number | null;
  mansfield_rs?: number | null;
  pe_ratio?: number | null;
  industry?: string | null;
}

/**
 * Computes Portfolio Summary, Realized/Unrealized P/L, 2% Risk Stop-Loss,
 * Portfolio Impact %, and Portfolio Edge matching the attached Excel workbook formulas.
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
    let priceSource: "nse" | "manual" | "cost" = "cost";
    if (quote?.close && quote.close > 0) {
      currentPrice = quote.close;
      priceSource = "nse";
    } else if (data.manualPrices?.[sym] && data.manualPrices[sym] > 0) {
      currentPrice = data.manualPrices[sym];
      priceSource = "manual";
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

