import {
  getTransactionCommission,
  getTransactionSlippage,
  getTransactionTotalCost,
  type LiveStockQuote,
  type PortfolioCostSettings,
  type PortfolioTransaction,
} from "@/lib/portfolio";

export type TradeStatus = "Open" | "Partial" | "Closed";

export interface TradeCycle {
  tradeKey: string;
  symbol: string;
  name: string;
  cycleIndex: number;
  status: TradeStatus;
  entryDate: string;
  exitDate: string | null;
  holdingDays: number;
  boughtShares: number;
  soldShares: number;
  openShares: number;
  avgEntryPrice: number;
  avgExitPrice: number | null;
  currentPrice: number;
  investedAmount: number;
  realizedAmount: number;
  totalCommission: number;
  totalSlippage: number;
  totalTradingCosts: number;
  openValue: number;
  realizedPL: number;
  unrealizedPL: number;
  netPL: number;
  returnPct: number;
  defaultStopLoss5Pct: number;
  transactions: PortfolioTransaction[];
  rsRating?: number | null;
  industry?: string | null;
}

export type ScreenshotKind = "entry" | "exit" | "full" | "custom";

export interface JournalScreenshotMeta {
  id: string;
  kind: ScreenshotKind;
  label: string;
  capturedAt: string;
  source: "auto-chart" | "upload";
}

export interface TradeJournalEntry {
  tradeKey: string;
  symbol: string;
  setup?: string;
  exitReason?: string;
  plannedStopLoss?: number | null;
  targetPrice?: number | null;
  rating?: number | null; // 1-5 execution rating
  tags: string[];
  entryNotes: string;
  exitNotes: string;
  lessons: string;
  screenshots: JournalScreenshotMeta[];
  updatedAt: string;
}

export interface JournalStoreData {
  entries: Record<string, TradeJournalEntry>;
}

export const EMPTY_JOURNAL_DATA: JournalStoreData = {
  entries: {},
};

export const SETUP_PRESETS = [
  "Breakout",
  "VCP / Pullback",
  "RS Leader",
  "Earnings / PAT Surge",
  "50 DMA Bounce",
  "IPO Base",
  "Stage 2 Continuation",
  "Pivot Reclaim",
  "Other",
] as const;

export const EXIT_REASON_PRESETS = [
  "Still Holding",
  "8% Initial SL Hit",
  "8% Trailing SL Hit",
  "Target Reached",
  "Partial Profit Booked",
  "Weakness / Early Exit",
  "Market Breadth Deterioration",
  "Earnings Risk",
] as const;

export const EXECUTION_TAG_PRESETS = [
  "Followed Plan",
  "A+ Setup",
  "Good Patience",
  "Clean Risk Sizing",
  "Chased Extended",
  "Cut Early",
  "Moved Stop",
  "Sized Too Big",
  "FOMO Entry",
  "Weak Market",
] as const;

export const LS_JOURNAL_KEY = "marketpulse_nse_journal_v1";
export const LS_JOURNAL_IMG_PREFIX = "marketpulse_nse_journal_img_";

function diffCalendarDays(startDate: string, endDate: string): number {
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const e = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.max(0, Math.round((e - s) / 86_400_000));
}

/**
 * Groups chronological Buy/Sell portfolio transactions into round-trip Trade Cycles.
 * A cycle begins on the first Buy from flat (0 shares) and closes when running shares return to 0.
 * If the trader re-enters the same symbol later, a new cycle (#2) is created automatically.
 */
export function groupTransactionsIntoTrades(
  transactions: PortfolioTransaction[],
  liveQuotes: Record<string, LiveStockQuote>,
  manualPrices: Record<string, number>,
  costSettings?: Partial<PortfolioCostSettings> | null
): TradeCycle[] {
  const bySymbol = new Map<string, PortfolioTransaction[]>();
  for (const tx of transactions || []) {
    const sym = tx.symbol.trim().toUpperCase();
    if (!sym) continue;
    const list = bySymbol.get(sym) || [];
    list.push({ ...tx, symbol: sym });
    bySymbol.set(sym, list);
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const cycles: TradeCycle[] = [];

  for (const [symbol, rawTxs] of bySymbol.entries()) {
    // Sort by date ascending; on the same date, process Buy before Sell
    const sorted = [...rawTxs].sort((a, b) => {
      const cmp = a.date.localeCompare(b.date);
      if (cmp !== 0) return cmp;
      if (a.action === b.action) return a.id.localeCompare(b.id);
      return a.action === "Buy" ? -1 : 1;
    });

    const rawCycles: PortfolioTransaction[][] = [];
    let currentBucket: PortfolioTransaction[] = [];
    let runningShares = 0;

    for (const tx of sorted) {
      if (tx.action === "Buy") {
        if (runningShares === 0 && currentBucket.length > 0) {
          rawCycles.push(currentBucket);
          currentBucket = [];
        }
        currentBucket.push(tx);
        runningShares += Math.max(0, Number(tx.shares) || 0);
      } else {
        currentBucket.push(tx);
        runningShares = Math.max(0, runningShares - Math.max(0, Number(tx.shares) || 0));
        if (runningShares === 0 && currentBucket.length > 0) {
          rawCycles.push(currentBucket);
          currentBucket = [];
        }
      }
    }
    if (currentBucket.length > 0) {
      rawCycles.push(currentBucket);
    }

    const quote = liveQuotes[symbol];

    rawCycles.forEach((bucket, idx) => {
      const cycleIndex = idx + 1;
      const buys = bucket.filter((t) => t.action === "Buy");
      const sells = bucket.filter((t) => t.action === "Sell");

      const boughtShares = buys.reduce((s, t) => s + Math.max(0, Number(t.shares) || 0), 0);
      const soldShares = sells.reduce((s, t) => s + Math.max(0, Number(t.shares) || 0), 0);
      const openShares = Math.max(0, boughtShares - soldShares);

      const totalCommission = bucket.reduce(
        (s, t) => s + getTransactionCommission(t, costSettings),
        0
      );
      const totalSlippage = bucket.reduce(
        (s, t) => s + getTransactionSlippage(t, costSettings),
        0
      );
      const totalTradingCosts = totalCommission + totalSlippage;

      const investedAmount = buys.reduce(
        (s, t) =>
          s +
          Math.max(0, Number(t.shares) || 0) * Math.max(0, Number(t.price) || 0) +
          getTransactionTotalCost(t, costSettings),
        0
      );
      const realizedAmount = sells.reduce(
        (s, t) =>
          s +
          Math.max(0, Number(t.shares) || 0) * Math.max(0, Number(t.price) || 0) -
          getTransactionTotalCost(t, costSettings),
        0
      );

      const avgEntryPrice = boughtShares > 0 ? investedAmount / boughtShares : bucket[0]?.price || 0;
      const avgExitPrice = soldShares > 0 ? realizedAmount / soldShares : null;

      let currentPrice = avgExitPrice ?? avgEntryPrice;
      if (quote?.close && quote.close > 0) {
        currentPrice = quote.close;
      } else if (manualPrices?.[symbol] && manualPrices[symbol] > 0) {
        currentPrice = manualPrices[symbol];
      }

      const openValue = openShares * currentPrice;
      const realizedPL = boughtShares > 0 ? realizedAmount - soldShares * avgEntryPrice : 0;
      const unrealizedPL = boughtShares > 0 ? openValue - openShares * avgEntryPrice : 0;
      const netPL = openValue + realizedAmount - investedAmount;
      const returnPct = investedAmount > 0 ? (netPL / investedAmount) * 100 : 0;

      const entryDate = buys[0]?.date || bucket[0].date;
      const exitDate = sells.length > 0 ? sells[sells.length - 1].date : null;
      const status: TradeStatus =
        openShares === 0 && soldShares > 0 ? "Closed" : soldShares > 0 ? "Partial" : "Open";

      const holdingDays = diffCalendarDays(entryDate, status === "Closed" && exitDate ? exitDate : todayIso);
      const name =
        bucket.find((t) => t.name?.trim())?.name || quote?.company_name || symbol;

      const tradeKey = `${symbol}::${entryDate}::${cycleIndex}`;

      cycles.push({
        tradeKey,
        symbol,
        name,
        cycleIndex,
        status,
        entryDate,
        exitDate,
        holdingDays,
        boughtShares,
        soldShares,
        openShares,
        avgEntryPrice,
        avgExitPrice,
        currentPrice,
        investedAmount,
        realizedAmount,
        totalCommission,
        totalSlippage,
        totalTradingCosts,
        openValue,
        realizedPL,
        unrealizedPL,
        netPL,
        returnPct,
        defaultStopLoss5Pct: Number((avgEntryPrice * 0.92).toFixed(2)),
        transactions: bucket,
        rsRating: quote?.rs_rating ?? null,
        industry: quote?.industry ?? null,
      });
    });
  }

  // Default order: newest activity first (exitDate or entryDate)
  return cycles.sort((a, b) => {
    const aKey = a.exitDate && a.status === "Closed" ? a.exitDate : a.entryDate;
    const bKey = b.exitDate && b.status === "Closed" ? b.exitDate : b.entryDate;
    const cmp = bKey.localeCompare(aKey);
    if (cmp !== 0) return cmp;
    return b.entryDate.localeCompare(a.entryDate);
  });
}

/**
 * Computes R-Multiple for a trade using planned stop-loss (or default 8% SL below entry).
 */
export function computeTradeRMultiple(
  trade: TradeCycle,
  plannedStopLoss?: number | null
): number | null {
  const sl =
    plannedStopLoss && Number.isFinite(plannedStopLoss) && plannedStopLoss > 0
      ? plannedStopLoss
      : trade.defaultStopLoss5Pct;
  const riskPerShare = trade.avgEntryPrice - sl;
  if (riskPerShare <= 0 || trade.boughtShares <= 0) return null;
  const initialRiskTotal = riskPerShare * trade.boughtShares;
  if (initialRiskTotal <= 0) return null;
  return trade.netPL / initialRiskTotal;
}

export async function fetchJournalData(): Promise<{
  storage: string;
  journal: JournalStoreData;
}> {
  let localFallback: JournalStoreData | null = null;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(LS_JOURNAL_KEY);
      if (raw) localFallback = JSON.parse(raw) as JournalStoreData;
    } catch {
      // ignore
    }
  }
  try {
    const res = await fetch("/api/journal", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as { storage?: string; journal?: JournalStoreData };
      if (json.journal) {
        if (json.storage === "none" && localFallback) {
          return { storage: "local-browser", journal: localFallback };
        }
        if (typeof window !== "undefined") {
          try {
            window.localStorage.setItem(LS_JOURNAL_KEY, JSON.stringify(json.journal));
          } catch {
            // ignore
          }
        }
        return { storage: json.storage || "cloud", journal: json.journal };
      }
    }
  } catch {
    // fallback
  }
  return {
    storage: localFallback ? "local-browser" : "none",
    journal: localFallback || EMPTY_JOURNAL_DATA,
  };
}

export async function fetchScreenshotDataUrl(id: string): Promise<string | null> {
  if (!id) return null;
  if (typeof window !== "undefined") {
    try {
      const cached = window.localStorage.getItem(`${LS_JOURNAL_IMG_PREFIX}${id}`);
      if (cached) return cached;
    } catch {
      // ignore
    }
  }
  try {
    const res = await fetch(`/api/journal/image?id=${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { dataUrl?: string | null };
    if (json.dataUrl) {
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(`${LS_JOURNAL_IMG_PREFIX}${id}`, json.dataUrl);
        } catch {
          // quota exceeded is fine; cloud still has it
        }
      }
      return json.dataUrl;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Compresses an uploaded image file or Blob to a lightweight WebP/JPEG data URL
 * suitable for cloud Redis storage (< ~120 KB) while staying crisp on mobile & desktop.
 */
export async function compressImageFileToDataUrl(
  file: Blob,
  maxWidth = 1120,
  quality = 0.8
): Promise<string> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = bitmapUrl;
    });

    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    let out = canvas.toDataURL("image/webp", quality);
    if (!out.startsWith("data:image/webp")) {
      out = canvas.toDataURL("image/jpeg", quality);
    }
    // If still large (> 260 KB base64), reduce quality slightly
    if (out.length > 260_000) {
      out = canvas.toDataURL("image/jpeg", 0.68);
    }
    return out;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/**
 * Composites a clean trade-summary header banner above a TradingView chart canvas screenshot
 * and returns a compressed WebP/JPEG data URL ready to store in the Trading Journal.
 */
export function buildAnnotatedChartSnapshot(
  chartCanvas: HTMLCanvasElement,
  meta: {
    symbol: string;
    name: string;
    status: TradeStatus;
    entryDate: string;
    exitDate: string | null;
    avgEntryPrice: number;
    avgExitPrice: number | null;
    currentPrice: number;
    returnPct: number;
    netPL: number;
    timeframe: "D" | "W";
    isDark: boolean;
  }
): string {
  const maxWidth = 1120;
  const scale = chartCanvas.width > maxWidth ? maxWidth / chartCanvas.width : 1;
  const chartW = Math.max(600, Math.round(chartCanvas.width * scale));
  const chartH = Math.max(260, Math.round(chartCanvas.height * scale));
  const headerH = 56;
  const footerH = 26;

  const out = document.createElement("canvas");
  out.width = chartW;
  out.height = headerH + chartH + footerH;
  const ctx = out.getContext("2d");
  if (!ctx) {
    return chartCanvas.toDataURL("image/jpeg", 0.82);
  }

  const bg = meta.isDark ? "#0f172a" : "#ffffff";
  const headerBg = meta.isDark ? "#1e293b" : "#f8fafc";
  const border = meta.isDark ? "#334155" : "#e2e8f0";
  const textPrimary = meta.isDark ? "#f8fafc" : "#0f172a";
  const textMuted = meta.isDark ? "#94a3b8" : "#64748b";
  const green = "#059669";
  const red = "#e11d48";

  // Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);

  // Header strip
  ctx.fillStyle = headerBg;
  ctx.fillRect(0, 0, out.width, headerH);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerH - 0.5);
  ctx.lineTo(out.width, headerH - 0.5);
  ctx.stroke();

  // Left: Symbol + Name + Timeframe
  ctx.fillStyle = textPrimary;
  ctx.font = "bold 17px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(meta.symbol, 16, 25);

  const symW = ctx.measureText(meta.symbol).width;
  ctx.fillStyle = textMuted;
  ctx.font = "500 12px system-ui, -apple-system, Segoe UI, sans-serif";
  const tfLabel = meta.timeframe === "W" ? "Weekly" : "Daily";
  ctx.fillText(`· ${meta.name.slice(0, 30)} · ${tfLabel} · ${meta.status.toUpperCase()}`, 16 + symW + 8, 24);

  // Entry / Exit line
  const entryText = `▲ IN ${meta.entryDate} @ ₹${meta.avgEntryPrice.toFixed(2)}`;
  const exitText = meta.avgExitPrice
    ? `   ▼ OUT ${meta.exitDate || ""} @ ₹${meta.avgExitPrice.toFixed(2)}`
    : `   ● LTP ₹${meta.currentPrice.toFixed(2)}`;
  ctx.fillStyle = green;
  ctx.font = "600 12px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(entryText, 16, 44);
  const entryW = ctx.measureText(entryText).width;
  ctx.fillStyle = meta.avgExitPrice ? red : textMuted;
  ctx.fillText(exitText, 16 + entryW, 44);

  // Right: Return % & Net P/L
  const isPos = meta.netPL >= 0;
  const plSign = isPos ? "+" : "";
  const pctStr = `${plSign}${meta.returnPct.toFixed(2)}%`;
  const plStr = `${isPos ? "+" : "-"}₹${Math.abs(Math.round(meta.netPL)).toLocaleString("en-IN")}`;
  ctx.textAlign = "right";
  ctx.fillStyle = isPos ? green : red;
  ctx.font = "bold 17px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(pctStr, out.width - 16, 26);
  ctx.font = "600 12px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(plStr, out.width - 16, 44);
  ctx.textAlign = "left";

  // Chart canvas
  ctx.drawImage(chartCanvas, 0, headerH, chartW, chartH);

  // Footer strip with legend
  ctx.fillStyle = headerBg;
  ctx.fillRect(0, headerH + chartH, out.width, footerH);
  ctx.strokeStyle = border;
  ctx.beginPath();
  ctx.moveTo(0, headerH + chartH + 0.5);
  ctx.lineTo(out.width, headerH + chartH + 0.5);
  ctx.stroke();

  ctx.fillStyle = textMuted;
  ctx.font = "500 11px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(
    "MarketPulse NSE Trading Journal · ▲ IN (Buy) · ▼ OUT (Sell) · — 50 DMA · — 200 DMA · ┅ 8% SL & Trailing SL",
    16,
    headerH + chartH + 17
  );

  let dataUrl = out.toDataURL("image/webp", 0.84);
  if (!dataUrl.startsWith("data:image/webp")) {
    dataUrl = out.toDataURL("image/jpeg", 0.84);
  }
  if (dataUrl.length > 260_000) {
    dataUrl = out.toDataURL("image/jpeg", 0.7);
  }
  return dataUrl;
}
