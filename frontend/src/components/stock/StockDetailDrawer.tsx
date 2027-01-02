"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  CandlestickChart as CandleIcon,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  LineChart as LineIcon,
  Loader2,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { AiReportModal } from "@/components/stock/AiReportModal";
import { CandlestickChart } from "@/components/stock/CandlestickChart";
import { MomentumIndicatorCharts } from "@/components/stock/MomentumIndicatorCharts";
import { QuarterlyFundamentalsChart } from "@/components/stock/QuarterlyFundamentalsChart";
import type {
  InstitutionalReport,
  ReportIndexEntry,
  StockContextPayload,
} from "@/lib/aiReport";
import {
  fetchCompanyReport,
  fetchReportIndex,
  getActiveAnalysisJob,
  getCachedReportIndex,
  getCachedReportLocal,
  runCompanyAnalysis,
  subscribeAiReportState,
  type ActiveAnalysisJob,
} from "@/lib/aiReportClient";
import { api, IS_STATIC_MODE } from "@/lib/api";
import { computeLivePointTechnicals } from "@/lib/indicators";
import {
  formatCrores,
  formatFullDate,
  formatInr,
  formatPct,
  formatShortDate,
  getRsBadgeClass,
} from "@/lib/format";
import {
  computeTrailingStopMetrics,
  fetchPortfolioData,
  getTransactionTotalCost,
  PORTFOLIO_UPDATED_EVENT,
  snapTradeDateToSeries,
  type PortfolioCostSettings,
  type PortfolioTransaction,
} from "@/lib/portfolio";
import type { StockDetailResponse } from "@/lib/types";
import type { StockChartRange, StockScanWindow } from "@/components/stock/StockDrawerContext";

interface Props {
  symbol: string;
  initialRange?: StockChartRange;
  symbols?: string[];
  scanWindow?: StockScanWindow | null;
  onSelectSymbol?: (symbol: string) => void;
  onClose: () => void;
}

interface PlottedTradeMarker {
  tx: PortfolioTransaction;
  chartDate: string;
  snapped: boolean;
  stackIndex: number;
}

function formatCompactPrice(val: number): string {
  if (val >= 1000) return `₹${Math.round(val).toLocaleString("en-IN")}`;
  return `₹${val.toFixed(1)}`;
}

interface CustomMarkerShapeProps {
  cx?: number;
  cy?: number;
}

function TradeMarkerSvg({
  cx,
  cy,
  marker,
}: CustomMarkerShapeProps & { marker: PlottedTradeMarker }) {
  if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) {
    return null;
  }
  const isBuy = marker.tx.action === "Buy";
  const color = isBuy ? "#059669" : "#e11d48";
  const badgeText = `${isBuy ? "IN" : "OUT"} ${formatCompactPrice(marker.tx.price)}`;
  const pillWidth = Math.max(58, badgeText.length * 6.3 + 12);
  const pillHeight = 17;
  const stackShift = marker.stackIndex * 22;

  // Place Buy (IN) pill ABOVE the entry dot so the 5% SL diamond below never collides with it;
  // place Sell (OUT) pill BELOW the exit dot.
  const arrowY = isBuy ? cy - 10 - stackShift : cy + 10 + stackShift;
  const pillY = isBuy ? cy - 16 - pillHeight - stackShift : cy + 16 + stackShift;

  return (
    <g className="pointer-events-none">
      {/* Outer halo */}
      <circle cx={cx} cy={cy} r={7.5} fill={color} fillOpacity={0.18} />
      {/* Exact execution point dot */}
      <circle cx={cx} cy={cy} r={4.2} fill={color} stroke="#ffffff" strokeWidth={1.8} />
      {/* Directional pointer triangle towards execution dot */}
      {isBuy ? (
        <polygon
          points={`${cx},${arrowY + 4} ${cx - 4.5},${arrowY - 3.5} ${cx + 4.5},${arrowY - 3.5}`}
          fill={color}
          stroke="#ffffff"
          strokeWidth={1}
        />
      ) : (
        <polygon
          points={`${cx},${arrowY - 4} ${cx - 4.5},${arrowY + 3.5} ${cx + 4.5},${arrowY + 3.5}`}
          fill={color}
          stroke="#ffffff"
          strokeWidth={1}
        />
      )}
      {/* Pill label */}
      <rect
        x={cx - pillWidth / 2}
        y={pillY}
        width={pillWidth}
        height={pillHeight}
        rx={4}
        fill={color}
        stroke="#ffffff"
        strokeWidth={1}
      />
      <text
        x={cx}
        y={pillY + 11.8}
        textAnchor="middle"
        fill="#ffffff"
        fontSize={9.5}
        fontWeight={700}
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        {badgeText}
      </text>
    </g>
  );
}

interface RefLineLabelProps {
  viewBox?: { x?: number; y?: number; width?: number; height?: number };
  text: string;
  color: string;
  bgColor: string;
  borderColor: string;
  placement: "above" | "below";
}

function RefLineTag({ viewBox, text, color, bgColor, borderColor, placement }: RefLineLabelProps) {
  const x = viewBox?.x;
  const y = viewBox?.y;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  const height = 16;
  const width = Math.max(78, text.length * 6.0 + 12);
  const tagX = x + 6;
  const tagY = placement === "above" ? y - height - 3 : y + 4;

  return (
    <g className="pointer-events-none">
      <rect
        x={tagX}
        y={tagY}
        width={width}
        height={height}
        rx={4}
        fill={bgColor}
        fillOpacity={0.94}
        stroke={borderColor}
        strokeWidth={1}
      />
      <text
        x={tagX + 6}
        y={tagY + 11.2}
        fill={color}
        fontSize={9.8}
        fontWeight={700}
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        {text}
      </text>
    </g>
  );
}

function StopLossMarkerSvg({ cx, cy }: CustomMarkerShapeProps) {
  if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) {
    return null;
  }
  return (
    <g className="pointer-events-none">
      {/* Outer halo */}
      <circle cx={cx} cy={cy} r={7} fill="#f97316" fillOpacity={0.18} />
      {/* Diamond stop-loss marker */}
      <polygon
        points={`${cx},${cy - 5} ${cx + 5},${cy} ${cx},${cy + 5} ${cx - 5},${cy}`}
        fill="#ea580c"
        stroke="#ffffff"
        strokeWidth={1.6}
      />
    </g>
  );
}

interface PriceTooltipPayloadItem {
  name?: string;
  value?: number | null;
  color?: string;
  dataKey?: string;
}

interface PriceTooltipProps {
  active?: boolean;
  label?: string;
  payload?: PriceTooltipPayloadItem[];
  tradesByDate: Map<string, PlottedTradeMarker[]>;
}

function CustomPriceTooltip({ active, label, payload, tradesByDate }: PriceTooltipProps) {
  if (!active || !label || !payload || payload.length === 0) return null;
  const dateStr = String(label);
  const trades = tradesByDate.get(dateStr) || [];

  return (
    <div className="min-w-[190px] rounded-lg border border-slate-200 bg-white/95 p-2.5 text-xs shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
      <div className="mb-1.5 font-semibold text-slate-800 dark:text-slate-100">
        {formatFullDate(dateStr)}
      </div>
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          if (entry.value === null || entry.value === undefined) return null;
          return (
            <div key={idx} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color || "#1e3a8a" }}
                />
                {entry.name}
              </span>
              <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                {formatInr(Number(entry.value))}
              </span>
            </div>
          );
        })}
      </div>

      {trades.length > 0 && (
        <div className="mt-2 space-y-1.5 border-t border-slate-200 pt-2 dark:border-slate-700">
          {trades.map(({ tx, snapped }) => {
            const isBuy = tx.action === "Buy";
            return (
              <div
                key={tx.id}
                className={`rounded-md px-2 py-1.5 ${
                  isBuy
                    ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
                    : "bg-rose-50 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span>{isBuy ? "▲ GOT IN (BUY)" : "▼ GOT OUT (SELL)"}</span>
                  <span className="tabular-nums">{formatInr(tx.price)}</span>
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[11px] opacity-90">
                  <span>
                    {tx.shares} sh · {formatInr(tx.shares * tx.price)}
                  </span>
                  {snapped && <span>{formatShortDate(tx.date)}</span>}
                </div>
                {isBuy && (
                  <div className="mt-0.5 flex items-center justify-between text-[10px] font-semibold text-orange-700 dark:text-orange-300">
                    <span>◆ 8% Stop-Loss</span>
                    <span className="tabular-nums">{formatInr(tx.price * 0.92)}</span>
                  </div>
                )}
                {tx.notes && (
                  <div className="mt-0.5 truncate text-[10px] opacity-80">{tx.notes}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const LS_CHART_MODE_KEY = "marketpulse_chart_mode_v1";

export function StockDetailDrawer({
  symbol,
  initialRange,
  symbols,
  scanWindow,
  onSelectSymbol,
  onClose,
}: Props) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<StockChartRange>(initialRange || "1Y");
  const [chartMode, setChartMode] = useState<"candles" | "line">("candles");
  const [candleTimeframe, setCandleTimeframe] = useState<"D" | "W">("D");
  const [data, setData] = useState<StockDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inWatchlist, setInWatchlist] = useState(false);
  const [stockTransactions, setStockTransactions] = useState<PortfolioTransaction[]>([]);
  const [portfolioCostSettings, setPortfolioCostSettings] = useState<
    Partial<PortfolioCostSettings> | undefined
  >(undefined);
  const [showTrades, setShowTrades] = useState(true);
  const [liveGrowwQuote, setLiveGrowwQuote] = useState<{
    symbol: string;
    source: "groww" | "yahoo";
    ltp: number;
    open: number | null;
    high: number | null;
    low: number | null;
    prevClose: number | null;
    dayChangePct: number | null;
    volume: number | null;
    fetchedAt: string | null;
    marketOpen: boolean;
  } | null>(null);
  const [aiIndexEntry, setAiIndexEntry] = useState<ReportIndexEntry | null>(null);
  const [aiReport, setAiReport] = useState<InstitutionalReport | null>(null);
  const [aiJob, setAiJob] = useState<ActiveAnalysisJob | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  const currentIndex = useMemo(() => {
    if (!symbols || symbols.length <= 1) return -1;
    return symbols.indexOf(symbol.toUpperCase());
  }, [symbols, symbol]);

  const canNavigate =
    currentIndex >= 0 && Boolean(symbols && symbols.length > 1) && Boolean(onSelectSymbol);
  const hasPrev = canNavigate && currentIndex > 0;
  const hasNext = canNavigate && Boolean(symbols) && currentIndex < (symbols?.length ?? 0) - 1;
  const prevSymbol = hasPrev && symbols ? symbols[currentIndex - 1] : null;
  const nextSymbol = hasNext && symbols ? symbols[currentIndex + 1] : null;

  const goPrev = useCallback(() => {
    if (prevSymbol && onSelectSymbol) onSelectSymbol(prevSymbol);
  }, [prevSymbol, onSelectSymbol]);

  const goNext = useCallback(() => {
    if (nextSymbol && onSelectSymbol) onSelectSymbol(nextSymbol);
  }, [nextSymbol, onSelectSymbol]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LS_CHART_MODE_KEY);
      if (saved === "candles" || saved === "line") setChartMode(saved);
    } catch {
      // ignore
    }
  }, []);

  const switchChartMode = (mode: "candles" | "line") => {
    setChartMode(mode);
    try {
      window.localStorage.setItem(LS_CHART_MODE_KEY, mode);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (initialRange) {
      setRange(initialRange);
    }
  }, [initialRange]);

  useEffect(() => {
    drawerRef.current?.scrollTo({ top: 0 });
  }, [symbol]);

  const loadPortfolioTrades = useCallback(async () => {
    const port = await fetchPortfolioData();
    const sym = symbol.toUpperCase();
    const txs = (port.transactions || [])
      .filter((t) => t.symbol.trim().toUpperCase() === sym)
      .sort((a, b) => a.date.localeCompare(b.date));
    setStockTransactions(txs);
    setPortfolioCostSettings(port.costSettings);
  }, [symbol]);

  useEffect(() => {
    loadPortfolioTrades();
    const onUpdated = () => loadPortfolioTrades();
    window.addEventListener(PORTFOLIO_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(PORTFOLIO_UPDATED_EVENT, onUpdated);
  }, [loadPortfolioTrades]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getStockDetail(symbol, range)
      .then((res) => {
        if (!active) return;
        setData(res);
        setInWatchlist(res.in_watchlist);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [symbol, range]);

  // Overlay real-time NSE LTP + today's live candle (1s on Groww paid, 5s on free NSE fallback)
  useEffect(() => {
    let active = true;
    let timerId: number | null = null;
    const symUpper = symbol.toUpperCase();
    setLiveGrowwQuote(null);

    const fetchLive = async (mode: "full" | "ltp") => {
      try {
        const res = await fetch(
          `/api/groww/live-quotes?symbols=${encodeURIComponent(symUpper)}&mode=${mode}&enrich=1`,
          { cache: "no-store" }
        );
        if (!res.ok) return { marketOpen: false, recommendedPollMs: 5000 };
        const json = await res.json();
        if (!active || !json?.ok) return { marketOpen: false, recommendedPollMs: 5000 };
        const q = json?.quotes?.[symUpper];
        const source: "groww" | "yahoo" = json.source === "groww" ? "groww" : "yahoo";
        if (q && typeof q.ltp === "number" && q.ltp > 0) {
          setLiveGrowwQuote((prev) => {
            const prevClose = q.prevClose ?? (prev?.symbol === symUpper ? prev.prevClose : null);
            const dayChangePct =
              q.dayChangePct ??
              (prevClose && prevClose > 0
                ? Number((((q.ltp - prevClose) / prevClose) * 100).toFixed(2))
                : prev?.symbol === symUpper
                  ? prev.dayChangePct
                  : null);
            return {
              symbol: symUpper,
              source,
              ltp: q.ltp,
              open: q.open ?? (prev?.symbol === symUpper ? prev.open : null),
              high:
                q.high ??
                (prev?.symbol === symUpper && prev.high !== null
                  ? Math.max(prev.high, q.ltp)
                  : null),
              low:
                q.low ??
                (prev?.symbol === symUpper && prev.low !== null
                  ? Math.min(prev.low, q.ltp)
                  : null),
              prevClose,
              dayChangePct,
              volume: q.volume ?? (prev?.symbol === symUpper ? prev.volume : null),
              fetchedAt: json.fetchedAt ?? null,
              marketOpen: Boolean(json.marketOpen),
            };
          });
        }
        return {
          marketOpen: Boolean(json.marketOpen),
          recommendedPollMs: Number(json.recommendedPollMs) || (source === "groww" ? 1000 : 5000),
        };
      } catch {
        return { marketOpen: false, recommendedPollMs: 5000 };
      }
    };

    const startLoop = async () => {
      const info = await fetchLive("full");
      if (!active) return;
      const delayMs = info.marketOpen ? info.recommendedPollMs : 10_000;
      const tick = async () => {
        if (!active) return;
        if (document.visibilityState === "visible") {
          await fetchLive("ltp");
        }
        if (active) {
          timerId = window.setTimeout(tick, delayMs);
        }
      };
      timerId = window.setTimeout(tick, delayMs);
    };

    startLoop();

    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [symbol]);

  const effectiveData = useMemo<StockDetailResponse | null>(() => {
    if (!data || data.symbol?.toUpperCase() !== symbol.toUpperCase()) return null;
    if (!liveGrowwQuote || liveGrowwQuote.symbol !== symbol.toUpperCase()) return data;

    const todayIst = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
    const baseSeries = [...data.series];
    const lastBar = baseSeries[baseSeries.length - 1];
    const ltp = liveGrowwQuote.ltp;

    let liveRsi14 = data.summary.rsi_14 ?? null;
    let liveRoc25 = data.summary.roc_25 ?? null;

    if (lastBar) {
      if (lastBar.date === todayIst) {
        const liveTech = computeLivePointTechnicals(ltp, false, data.indicator_live_ctx);
        liveRsi14 = liveTech?.rsi_14 ?? lastBar.rsi_14 ?? liveRsi14;
        liveRoc25 = liveTech?.roc_25 ?? lastBar.roc_25 ?? liveRoc25;
        baseSeries[baseSeries.length - 1] = {
          ...lastBar,
          open: liveGrowwQuote.open ?? lastBar.open ?? ltp,
          high: Math.max(liveGrowwQuote.high ?? ltp, lastBar.high ?? ltp, ltp),
          low: Math.min(liveGrowwQuote.low ?? ltp, lastBar.low ?? ltp, ltp),
          close: ltp,
          volume: liveGrowwQuote.volume ?? lastBar.volume,
          rsi_14: liveRsi14,
          roc_25: liveRoc25,
        };
      } else if (todayIst > lastBar.date) {
        const liveTech = computeLivePointTechnicals(ltp, true, data.indicator_live_ctx);
        liveRsi14 = liveTech?.rsi_14 ?? lastBar.rsi_14 ?? liveRsi14;
        liveRoc25 = liveTech?.roc_25 ?? lastBar.roc_25 ?? liveRoc25;
        baseSeries.push({
          ...lastBar,
          date: todayIst,
          open: liveGrowwQuote.open ?? ltp,
          high: liveGrowwQuote.high ?? ltp,
          low: liveGrowwQuote.low ?? ltp,
          close: ltp,
          volume: liveGrowwQuote.volume ?? null,
          rsi_14: liveRsi14,
          roc_25: liveRoc25,
        });
      }
    }

    return {
      ...data,
      summary: {
        ...data.summary,
        close: ltp,
        pct_change_1d: liveGrowwQuote.dayChangePct ?? data.summary.pct_change_1d,
        rsi_14: liveRsi14,
        roc_25: liveRoc25,
      },
      series: baseSeries,
    };
  }, [data, liveGrowwQuote, symbol]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (reportModalOpen) return;
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (!canNavigate) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, canNavigate, hasPrev, hasNext, goPrev, goNext, reportModalOpen]);

  // Sync AI report status (cached index entry, in-memory report, and any running job) for current symbol
  useEffect(() => {
    const sym = symbol.trim().toUpperCase();
    let cancelled = false;

    const syncLocalState = () => {
      if (cancelled) return;
      const idx = getCachedReportIndex();
      setAiIndexEntry(idx[sym] || null);
      setAiReport(getCachedReportLocal(sym));
      setAiJob(getActiveAnalysisJob(sym));
    };

    syncLocalState();
    setAiError(null);
    setReportModalOpen(false);

    const unsubscribe = subscribeAiReportState(syncLocalState);
    fetchReportIndex().then(({ reports }) => {
      if (cancelled) return;
      setAiIndexEntry(reports[sym] || null);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [symbol]);

  const buildStockContext = useCallback((): StockContextPayload | undefined => {
    if (!effectiveData) return undefined;
    const sum = effectiveData.summary;
    const stage2 = Boolean(
      sum.dma_200_rising &&
        sum.dist_dma_200_pct !== null &&
        sum.dist_dma_200_pct > 0 &&
        sum.close !== null &&
        sum.dma_50 !== null &&
        sum.close > sum.dma_50 &&
        sum.dma_150 !== null &&
        sum.dma_50 > sum.dma_150
    );
    return {
      companyName: effectiveData.company_name,
      industry: effectiveData.industry,
      close: sum.close,
      pctChange1d: sum.pct_change_1d,
      marketCapCr: sum.market_cap_cr,
      peRatio: sum.pe_ratio,
      rsRating: sum.rs_rating,
      rs3mRating: sum.rs_3m_rating ?? null,
      mansfieldRs: sum.mansfield_rs,
      stage2,
      pctFrom200Dma: sum.dist_dma_200_pct,
      pctFrom52wHigh: sum.pct_from_52w_high,
      latestQuarter: sum.latest_quarter ?? null,
      revYoyQ1: sum.rev_yoy_q1 ?? null,
      patYoyQ1: sum.pat_yoy_q1 ?? null,
      patQoqQ1: sum.pat_qoq_q1 ?? null,
    };
  }, [effectiveData]);

  const handleRunAnalysis = useCallback(
    async (force: boolean) => {
      const sym = symbol.trim().toUpperCase();
      setAiError(null);
      setReportModalOpen(true);
      try {
        const result = await runCompanyAnalysis({
          symbol: sym,
          force,
          stockContext: buildStockContext(),
          onProgress: (job) => {
            setAiJob({ ...job });
          },
        });
        setAiReport(result);
        setAiJob(null);
      } catch (err) {
        setAiJob(null);
        setAiError(err instanceof Error ? err.message : "Failed to analyze company.");
      }
    },
    [symbol, buildStockContext]
  );

  const handleSmartAnalyzeClick = useCallback(async () => {
    const sym = symbol.trim().toUpperCase();
    // 1. If already running in background, reopen live progress modal
    if (getActiveAnalysisJob(sym)) {
      setReportModalOpen(true);
      return;
    }

    // 2. If report is already loaded in memory, open instantly
    if (aiReport && aiReport.symbol === sym) {
      setAiError(null);
      setReportModalOpen(true);
      return;
    }

    // 3. If index indicates a cached report exists in Redis/local store, load it instantly (₹0)
    if (aiIndexEntry) {
      setAiError(null);
      setReportModalOpen(true);
      try {
        const { report } = await fetchCompanyReport(sym);
        if (report) {
          setAiReport(report);
          return;
        }
      } catch {
        // Fall through to generate fresh report if cache read failed
      }
    }

    // 4. Otherwise start a new institutional analysis
    await handleRunAnalysis(false);
  }, [symbol, aiReport, aiIndexEntry, handleRunAnalysis]);

  const toggleWatchlist = async () => {
    try {
      if (inWatchlist) {
        await api.removeFromWatchlist(1, symbol);
        setInWatchlist(false);
      } else {
        await api.addToWatchlist(1, symbol);
        setInWatchlist(true);
      }
    } catch {
      // ignore
    }
  };

  // Compute holding summary (avg buy price, shares held, net P/L) for this symbol
  const positionInfo = useMemo(() => {
    if (stockTransactions.length === 0) return null;
    let totalBoughtShares = 0;
    let totalBoughtAmt = 0;
    let totalSoldShares = 0;
    let totalSoldAmt = 0;
    for (const tx of stockTransactions) {
      const txCost = getTransactionTotalCost(tx, portfolioCostSettings);
      if (tx.action === "Buy") {
        totalBoughtShares += tx.shares;
        totalBoughtAmt += tx.shares * tx.price + txCost;
      } else {
        totalSoldShares += tx.shares;
        totalSoldAmt += tx.shares * tx.price - txCost;
      }
    }
    const sharesHeld = Math.max(0, totalBoughtShares - totalSoldShares);
    const avgBuyPrice = totalBoughtShares > 0 ? totalBoughtAmt / totalBoughtShares : 0;
    const stopLoss5Pct = avgBuyPrice > 0 ? avgBuyPrice * 0.92 : 0;
    const currentPrice = effectiveData?.summary?.close ?? avgBuyPrice;
    const slBreached = stopLoss5Pct > 0 && currentPrice <= stopLoss5Pct;
    const slBufferPct = stopLoss5Pct > 0 ? ((currentPrice - stopLoss5Pct) / stopLoss5Pct) * 100 : 0;
    const realizedPL = totalSoldShares > 0 ? totalSoldAmt - totalSoldShares * avgBuyPrice : 0;
    const unrealizedPL = sharesHeld > 0 ? sharesHeld * (currentPrice - avgBuyPrice) : 0;
    const netPL = realizedPL + unrealizedPL;
    const returnPct = totalBoughtAmt > 0 ? (netPL / totalBoughtAmt) * 100 : 0;
    return {
      sharesHeld,
      avgBuyPrice,
      stopLoss5Pct,
      slBreached,
      slBufferPct,
      totalBoughtShares,
      totalSoldShares,
      realizedPL,
      unrealizedPL,
      netPL,
      returnPct,
    };
  }, [stockTransactions, portfolioCostSettings, effectiveData?.summary?.close]);

  // Map trades onto visible chart series dates
  const { plottedMarkers, hiddenTradesCount, tradesByDate } = useMemo(() => {
    const seriesDates = (effectiveData?.series || []).map((b) => b.date);
    const markers: PlottedTradeMarker[] = [];
    const byDate = new Map<string, PlottedTradeMarker[]>();
    let hidden = 0;

    for (const tx of stockTransactions) {
      const snappedDate = snapTradeDateToSeries(tx.date, seriesDates);
      if (!snappedDate) {
        hidden += 1;
        continue;
      }
      const existingOnDate = byDate.get(snappedDate) || [];
      const sameSideCount = existingOnDate.filter((m) => m.tx.action === tx.action).length;
      const m: PlottedTradeMarker = {
        tx,
        chartDate: snappedDate,
        snapped: snappedDate !== tx.date,
        stackIndex: sameSideCount,
      };
      markers.push(m);
      existingOnDate.push(m);
      byDate.set(snappedDate, existingOnDate);
    }

    return { plottedMarkers: markers, hiddenTradesCount: hidden, tradesByDate: byDate };
  }, [effectiveData?.series, stockTransactions]);

  // Compute 8% Trailing Stop-Loss step-up series from entry date onwards
  const trailingStop = useMemo(
    () =>
      computeTrailingStopMetrics(
        effectiveData?.series || [],
        stockTransactions,
        8,
        effectiveData?.summary?.close
      ),
    [effectiveData?.series, stockTransactions, effectiveData?.summary?.close]
  );

  // Enrich chart series with trailing_sl_5 values when trades overlay is enabled
  const chartSeries = useMemo(() => {
    const series = effectiveData?.series || [];
    if (!showTrades || !trailingStop) return series;
    return series.map((bar) => ({
      ...bar,
      trailing_sl_5: trailingStop.byDate.get(bar.date) ?? null,
    }));
  }, [effectiveData?.series, showTrades, trailingStop]);

  // Compute padded Y-axis domain so Buy/Sell markers & pill labels never get clipped
  const yDomain = useMemo<[number, number] | ["auto", "auto"]>(() => {
    const series = effectiveData?.series || [];
    if (series.length === 0) return ["auto", "auto"];

    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const b of series) {
      for (const v of [b.close, b.dma_50, b.dma_200]) {
        if (typeof v === "number" && Number.isFinite(v)) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }
    if (showTrades) {
      for (const m of plottedMarkers) {
        if (m.tx.price < minVal) minVal = m.tx.price;
        if (m.tx.price > maxVal) maxVal = m.tx.price;
        if (m.tx.action === "Buy") {
          const buySl = m.tx.price * 0.92;
          if (buySl < minVal) minVal = buySl;
        }
      }
      if (positionInfo && positionInfo.avgBuyPrice > 0) {
        if (positionInfo.sharesHeld > 0) {
          if (positionInfo.avgBuyPrice < minVal) minVal = positionInfo.avgBuyPrice;
          if (positionInfo.avgBuyPrice > maxVal) maxVal = positionInfo.avgBuyPrice;
        }
        if (positionInfo.stopLoss5Pct > 0 && positionInfo.stopLoss5Pct < minVal) {
          minVal = positionInfo.stopLoss5Pct;
        }
      }
      if (trailingStop && trailingStop.currentTrailingSL > 0) {
        if (trailingStop.currentTrailingSL < minVal) minVal = trailingStop.currentTrailingSL;
        if (trailingStop.currentTrailingSL > maxVal) maxVal = trailingStop.currentTrailingSL;
      }
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return ["auto", "auto"];

    const span = Math.max(maxVal - minVal, maxVal * 0.04, 1);
    const padRatio = showTrades && plottedMarkers.length > 0 ? 0.16 : 0.06;
    const lower = Math.max(0, minVal - span * padRatio);
    const upper = maxVal + span * padRatio;
    return [Number(lower.toFixed(2)), Number(upper.toFixed(2))];
  }, [effectiveData?.series, plottedMarkers, positionInfo, showTrades, trailingStop]);

  const currentData = effectiveData;
  const s = currentData?.summary;
  const isWatching = currentData ? inWatchlist : false;

  const scanWindowInfo = useMemo(() => {
    if (!scanWindow || !currentData?.series?.length) return null;
    const series = currentData.series;
    let startBar: (typeof series)[number] | null = null;
    let endBar: (typeof series)[number] | null = null;
    for (const b of series) {
      if (b.date <= scanWindow.startDate && b.close !== null) {
        startBar = b;
      }
      if (b.date <= scanWindow.endDate && b.close !== null) {
        endBar = b;
      }
    }
    if (!startBar || !endBar || !startBar.close || !endBar.close) return null;
    const retPct = ((endBar.close - startBar.close) / startBar.close) * 100;
    return {
      startDate: startBar.date,
      endDate: endBar.date,
      entryPrice: startBar.close,
      endPrice: endBar.close,
      retPct,
      entryRs3m: startBar.rs_3m_rating ?? null,
      endRs3m: endBar.rs_3m_rating ?? null,
    };
  }, [scanWindow, currentData?.series]);

  const rs3mStats = useMemo(() => {
    const series = currentData?.series || [];
    let first: number | null = null;
    let last: number | null = null;
    let validCount = 0;
    for (const b of series) {
      const v = b.rs_3m_rating;
      if (typeof v === "number" && Number.isFinite(v)) {
        if (first === null) first = v;
        last = v;
        validCount += 1;
      }
    }
    return {
      first,
      last,
      delta: first !== null && last !== null ? last - first : null,
      validCount,
    };
  }, [currentData?.series]);

  const rangeOptions: StockChartRange[] = IS_STATIC_MODE
    ? ["1M", "3M", "6M", "1Y"]
    : ["1M", "3M", "6M", "1Y", "2Y"];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header (+ Prev/Next Company Navigation Bar when opened from a scan/list) */}
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          {canNavigate && symbols && (
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/90 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/60 sm:px-6">
              <button
                type="button"
                onClick={goPrev}
                disabled={!hasPrev}
                aria-label={prevSymbol ? `Previous company: ${prevSymbol}` : "No previous company"}
                title={prevSymbol ? `Previous: ${prevSymbol} (Left Arrow)` : "First company in list"}
                className="inline-flex min-w-0 max-w-[40%] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-[#1e3a8a] hover:text-[#1e3a8a] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-300 dark:disabled:hover:border-slate-700 dark:disabled:hover:text-slate-200"
              >
                <ChevronLeft className="h-4 w-4 shrink-0" />
                <span className="truncate">{prevSymbol || "Prev"}</span>
              </button>

              <div className="flex shrink-0 items-center gap-2 text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                <span>
                  {currentIndex + 1} / {symbols.length}
                </span>
                <span className="hidden rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-400 dark:border-slate-700 dark:bg-slate-900 sm:inline">
                  ← / →
                </span>
              </div>

              <button
                type="button"
                onClick={goNext}
                disabled={!hasNext}
                aria-label={nextSymbol ? `Next company: ${nextSymbol}` : "No next company"}
                title={nextSymbol ? `Next: ${nextSymbol} (Right Arrow)` : "Last company in list"}
                className="inline-flex min-w-0 max-w-[40%] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-[#1e3a8a] hover:text-[#1e3a8a] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-300 dark:disabled:hover:border-slate-700 dark:disabled:hover:text-slate-200"
              >
                <span className="truncate">{nextSymbol || "Next"}</span>
                <ChevronRight className="h-4 w-4 shrink-0" />
              </button>
            </div>
          )}

          <div className="flex items-start justify-between px-6 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {symbol}
                </h2>
                {s?.rs_rating !== undefined && s?.rs_rating !== null && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${getRsBadgeClass(s.rs_rating)}`}
                  >
                    RS {s.rs_rating}
                  </span>
                )}
                {s?.rs_3m_rating !== undefined && s?.rs_3m_rating !== null && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${getRsBadgeClass(s.rs_3m_rating)}`}
                    title="3-Month (63-day) Relative Strength Rating"
                  >
                    3M RS {s.rs_3m_rating}
                  </span>
                )}
                {positionInfo && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <Briefcase className="h-3 w-3" />
                    {positionInfo.sharesHeld > 0
                      ? `In Portfolio · ${positionInfo.sharesHeld} sh`
                      : "Closed Trade"}
                  </span>
                )}
                {currentData?.indices?.map((idx) => (
                  <span
                    key={idx}
                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {idx}
                  </span>
                ))}
              </div>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                {currentData?.company_name || "Loading..."}
                {currentData?.industry ? ` · ${currentData.industry}` : ""}
              </p>
            </div>
            <button
              onClick={onClose}
              className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Close drawer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 px-6 pb-3.5">
            {/* Single Smart AI Button: Analyze Company -> Analyzing X/5 -> View Report */}
            <button
              type="button"
              onClick={handleSmartAnalyzeClick}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition ${
                aiJob
                  ? "border border-blue-200 bg-blue-50 text-[#1e3a8a] hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                  : aiReport || aiIndexEntry
                    ? "border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                    : "bg-[#1e3a8a] text-white hover:bg-[#172e6e] dark:bg-blue-600 dark:hover:bg-blue-500"
              }`}
              title={
                aiJob
                  ? `Analyzing ${symbol}: ${aiJob.label}`
                  : aiReport || aiIndexEntry
                    ? `Open cached institutional AI report for ${symbol} (instant, ₹0)`
                    : `Fetch concalls, investor PPT & annual report to build an institutional AI report for ${symbol}`
              }
            >
              {aiJob ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    Analyzing {aiJob.step}/{aiJob.total}...
                  </span>
                </>
              ) : aiReport || aiIndexEntry ? (
                <>
                  <FileText className="h-3.5 w-3.5" />
                  <span>
                    View Report
                    {(aiReport?.latestQuarter || aiIndexEntry?.latestQuarter)
                      ? ` · ${aiReport?.latestQuarter || aiIndexEntry?.latestQuarter}`
                      : ""}
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Analyze Company</span>
                </>
              )}
            </button>
            <a
              href={api.getGrowwChartUrl(symbol)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
              title={`Open ${symbol} live chart on Groww`}
            >
              Groww
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href={api.getScreenerInUrl(symbol)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/50"
              title={`Open ${symbol} fundamentals on Screener.in`}
            >
              Screener.in
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              onClick={toggleWatchlist}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                isWatching
                  ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${isWatching ? "fill-amber-400 text-amber-500" : ""}`}
              />
              {isWatching ? "Saved" : "Watchlist"}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 p-6">
          {loading ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-500">
              Loading stock history &amp; indicators...
            </div>
          ) : error || !currentData || !s ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">
              {error || "Unable to load stock detail."}
            </div>
          ) : (
            <>
              {/* Price & headline */}
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="flex items-baseline gap-3">
                    <span className="text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                      {formatInr(s.close)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-sm font-semibold tabular-nums ${
                        (s.pct_change_1d ?? 0) >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {(s.pct_change_1d ?? 0) >= 0 ? (
                        <TrendingUp className="h-4 w-4" />
                      ) : (
                        <TrendingDown className="h-4 w-4" />
                      )}
                      {formatPct(s.pct_change_1d)}
                    </span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
                    {liveGrowwQuote && liveGrowwQuote.symbol === symbol.toUpperCase() ? (
                      <>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          {liveGrowwQuote.source === "groww" ? "Groww Live" : "NSE Live"}
                        </span>
                        <span>EOD base {formatFullDate(currentData.latest_date)}</span>
                      </>
                    ) : (
                      <>Latest EOD · {formatFullDate(currentData.latest_date)}</>
                    )}
                  </p>
                </div>

                {/* Range switcher */}
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                  {rangeOptions.map((r) => (
                    <button
                      key={r}
                      onClick={() => setRange(r)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        range === r
                          ? "bg-[#1e3a8a] text-white shadow-sm"
                          : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              {/* Historical RS Scan Backtest Window banner (when opened from Historical Backtest mode) */}
              {scanWindowInfo && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs dark:border-indigo-900 dark:bg-indigo-950/40">
                  <div className="flex flex-wrap items-center gap-2 text-indigo-900 dark:text-indigo-200">
                    <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                      Backtest
                    </span>
                    <span className="tabular-nums">
                      Scan <strong>{formatFullDate(scanWindowInfo.startDate)}</strong> ({formatInr(scanWindowInfo.entryPrice)}
                      {scanWindowInfo.entryRs3m !== null ? ` · 3M RS ${scanWindowInfo.entryRs3m}` : ""})
                    </span>
                    <span className="text-indigo-400">→</span>
                    <span className="tabular-nums">
                      End <strong>{formatFullDate(scanWindowInfo.endDate)}</strong> ({formatInr(scanWindowInfo.endPrice)})
                    </span>
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                      scanWindowInfo.retPct >= 0
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                    }`}
                  >
                    {scanWindowInfo.retPct >= 0 ? "+" : ""}
                    {scanWindowInfo.retPct.toFixed(1)}%
                  </span>
                </div>
              )}

              {/* Price + 50/200 DMA + Portfolio Entry/Exit Markers chart */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Price &amp; Moving Averages
                    </span>
                    {/* Candles | Line chart type switcher */}
                    <div
                      className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                      role="tablist"
                      aria-label="Chart Type"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={chartMode === "candles"}
                        onClick={() => switchChartMode("candles")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                          chartMode === "candles"
                            ? "bg-[#1e3a8a] text-white shadow-sm"
                            : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                        }`}
                      >
                        <CandleIcon className="h-3 w-3" />
                        Candles
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={chartMode === "line"}
                        onClick={() => switchChartMode("line")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                          chartMode === "line"
                            ? "bg-[#1e3a8a] text-white shadow-sm"
                            : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                        }`}
                      >
                        <LineIcon className="h-3 w-3" />
                        Line
                      </button>
                    </div>
                    {chartMode === "candles" && (
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                        {(["D", "W"] as const).map((tf) => (
                          <button
                            key={tf}
                            type="button"
                            onClick={() => setCandleTimeframe(tf)}
                            title={tf === "D" ? "Daily Candles" : "Weekly Candles"}
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold transition ${
                              candleTimeframe === tf
                                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                                : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                            }`}
                          >
                            {tf === "D" ? "Daily" : "Weekly"}
                          </button>
                        ))}
                      </div>
                    )}
                    {stockTransactions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowTrades((v) => !v)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
                          showTrades
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : "border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                        title="Toggle Buy (IN) / Sell (OUT) markers on chart"
                      >
                        {showTrades ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                        My Trades ({stockTransactions.length})
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#1e3a8a]" /> Close
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-amber-500" /> 50 DMA
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-rose-500" /> 200 DMA
                    </span>
                    {showTrades && plottedMarkers.length > 0 && (
                      <>
                        <span className="flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                          ▲ IN (Buy)
                        </span>
                        <span className="flex items-center gap-1 font-medium text-orange-600 dark:text-orange-400">
                          ◆ 8% SL
                        </span>
                        {trailingStop && (
                          <span className="flex items-center gap-1 font-medium text-violet-600 dark:text-violet-400">
                            <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-violet-600 dark:border-violet-400" />
                            8% Trail SL
                          </span>
                        )}
                        <span className="flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400">
                          ▼ OUT (Sell)
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {showTrades && hiddenTradesCount > 0 && (
                  <div className="mb-2 flex items-center justify-between rounded-lg bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <span>
                      {hiddenTradesCount} trade{hiddenTradesCount > 1 ? "s" : ""} occurred outside
                      the {range} window.
                    </span>
                    <button
                      type="button"
                      onClick={() => setRange("1Y")}
                      className="font-semibold underline hover:no-underline"
                    >
                      Expand to 1Y
                    </button>
                  </div>
                )}

                {chartMode === "candles" ? (
                  <CandlestickChart
                    symbol={symbol}
                    series={chartSeries}
                    timeframe={candleTimeframe}
                    transactions={stockTransactions}
                    showTrades={showTrades}
                    avgBuyPrice={positionInfo?.avgBuyPrice}
                    sharesHeld={positionInfo?.sharesHeld}
                    stopLoss5Pct={positionInfo?.stopLoss5Pct}
                  />
                ) : (
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={chartSeries}
                        syncId="stock-detail-charts"
                        margin={{ top: 18, right: 16, left: 0, bottom: 12 }}
                      >
                      <defs>
                        <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563eb" stopOpacity={0.14} />
                          <stop offset="95%" stopColor="#2563eb" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatShortDate}
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        minTickGap={35}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={yDomain}
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        width={56}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        content={(props) => (
                          <CustomPriceTooltip
                            active={props.active}
                            label={props.label ? String(props.label) : undefined}
                            payload={props.payload as PriceTooltipPayloadItem[]}
                            tradesByDate={tradesByDate}
                          />
                        )}
                      />

                      {/* Average Buy Cost horizontal reference line */}
                      {showTrades &&
                        positionInfo &&
                        positionInfo.sharesHeld > 0 &&
                        positionInfo.avgBuyPrice > 0 && (
                          <ReferenceLine
                            y={positionInfo.avgBuyPrice}
                            stroke="#059669"
                            strokeDasharray="5 4"
                            strokeOpacity={0.7}
                            label={(props: { viewBox?: { x?: number; y?: number; width?: number; height?: number } }) => (
                              <RefLineTag
                                viewBox={props.viewBox}
                                text={`Avg Buy ${formatInr(positionInfo.avgBuyPrice)}`}
                                color="#047857"
                                bgColor="#ecfdf5"
                                borderColor="#a7f3d0"
                                placement="above"
                              />
                            )}
                          />
                        )}

                      {/* 8% Stop-Loss horizontal reference line from entry */}
                      {showTrades && positionInfo && positionInfo.stopLoss5Pct > 0 && (
                        <ReferenceLine
                          y={positionInfo.stopLoss5Pct}
                          stroke="#ea580c"
                          strokeWidth={1.5}
                          strokeDasharray="4 4"
                          strokeOpacity={positionInfo.sharesHeld > 0 ? 0.85 : 0.45}
                          label={(props: { viewBox?: { x?: number; y?: number; width?: number; height?: number } }) => (
                            <RefLineTag
                              viewBox={props.viewBox}
                              text={`8% SL ${formatInr(positionInfo.stopLoss5Pct)}`}
                              color="#c2410c"
                              bgColor="#fff7ed"
                              borderColor="#fed7aa"
                              placement="below"
                            />
                          )}
                        />
                      )}

                      {/* Vertical subtle guide lines on entry/exit dates */}
                      {showTrades &&
                        plottedMarkers.map((m) => (
                          <ReferenceLine
                            key={`vline-${m.tx.id}`}
                            x={m.chartDate}
                            stroke={m.tx.action === "Buy" ? "#10b981" : "#f43f5e"}
                            strokeDasharray="3 3"
                            strokeOpacity={0.5}
                          />
                        ))}

                      <Area
                        type="monotone"
                        dataKey="close"
                        name="Close (₹)"
                        stroke="#1e3a8a"
                        strokeWidth={1.8}
                        fill="url(#priceFill)"
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="dma_50"
                        name="50 DMA"
                        stroke="#f59e0b"
                        strokeWidth={1.3}
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="dma_200"
                        name="200 DMA"
                        stroke="#ef4444"
                        strokeWidth={1.5}
                        dot={false}
                      />

                      {/* 8% Trailing Stop-Loss step-up line from entry date onwards */}
                      {showTrades && trailingStop && (
                        <Line
                          type="stepAfter"
                          dataKey="trailing_sl_5"
                          name="8% Trail SL"
                          stroke="#7c3aed"
                          strokeWidth={2}
                          strokeDasharray="6 3"
                          dot={false}
                          activeDot={{ r: 4, fill: "#7c3aed", stroke: "#ffffff", strokeWidth: 1.5 }}
                          connectNulls={false}
                        />
                      )}

                      {/* Buy (IN) / Sell (OUT) execution markers */}
                      {showTrades &&
                        plottedMarkers.map((m) => (
                          <ReferenceDot
                            key={`dot-${m.tx.id}`}
                            x={m.chartDate}
                            y={m.tx.price}
                            r={5}
                            ifOverflow="extendDomain"
                            shape={(props: CustomMarkerShapeProps) => (
                              <TradeMarkerSvg cx={props.cx} cy={props.cy} marker={m} />
                            )}
                          />
                        ))}

                      {/* 8% Stop-Loss diamond markers plotted 8% below each Buy entry */}
                      {showTrades &&
                        plottedMarkers
                          .filter((m) => m.tx.action === "Buy")
                          .map((m) => (
                            <ReferenceDot
                              key={`sl5-${m.tx.id}`}
                              x={m.chartDate}
                              y={Number((m.tx.price * 0.92).toFixed(2))}
                              r={5}
                              ifOverflow="extendDomain"
                              shape={(props: CustomMarkerShapeProps) => (
                                <StopLossMarkerSvg cx={props.cx} cy={props.cy} />
                              )}
                            />
                          ))}
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* My Entries & Exits Summary Strip (only shown when stock has portfolio transactions) */}
              {positionInfo && stockTransactions.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/60">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4 text-[#1e3a8a] dark:text-blue-400" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Your Entries &amp; Exits in {symbol}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
                        Avg Entry:{" "}
                        <strong className="text-slate-900 dark:text-white">
                          {formatInr(positionInfo.avgBuyPrice)}
                        </strong>
                      </span>
                      {positionInfo.stopLoss5Pct > 0 && (
                        <span className="inline-flex items-center gap-1 text-orange-600 dark:text-orange-400">
                          <span>◆ 8% SL:</span>
                          <strong>{formatInr(positionInfo.stopLoss5Pct)}</strong>
                          {positionInfo.sharesHeld > 0 && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                positionInfo.slBreached
                                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                  : "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300"
                              }`}
                            >
                              {positionInfo.slBreached
                                ? "Below SL"
                                : `+${positionInfo.slBufferPct.toFixed(1)}% above`}
                            </span>
                          )}
                        </span>
                      )}
                      {trailingStop && (
                        <span
                          className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300"
                          title={`Peak since entry: ${formatInr(trailingStop.peakSinceEntry)} · Trailing stop ratchets up 8% below peak and never drops`}
                        >
                          <span>↗ 8% Trail SL:</span>
                          <strong>{formatInr(trailingStop.currentTrailingSL)}</strong>
                          {trailingStop.isOpen && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                trailingStop.breached
                                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                  : trailingStop.profitLocked
                                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                                    : "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300"
                              }`}
                            >
                              {trailingStop.breached
                                ? "SL Hit"
                                : trailingStop.profitLocked
                                  ? `+${trailingStop.profitLockedPct.toFixed(1)}% locked`
                                  : `+${trailingStop.bufferPct.toFixed(1)}% above`}
                            </span>
                          )}
                        </span>
                      )}
                      <span
                        className={`font-semibold ${
                          positionInfo.netPL >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        Net P/L: {positionInfo.netPL >= 0 ? "+" : ""}
                        {formatInr(positionInfo.netPL)} ({formatPct(positionInfo.returnPct, 1)})
                      </span>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200/80 rounded-lg border border-slate-200/80 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/50">
                    {stockTransactions.map((tx) => {
                      const isBuy = tx.action === "Buy";
                      const curClose = s.close ?? tx.price;
                      const diffPct =
                        tx.price > 0 ? ((curClose - tx.price) / tx.price) * 100 : 0;
                      return (
                        <div
                          key={tx.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                isBuy
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                  : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                              }`}
                            >
                              {isBuy ? (
                                <ArrowUpRight className="h-3 w-3" />
                              ) : (
                                <ArrowDownRight className="h-3 w-3" />
                              )}
                              {isBuy ? "IN · BUY" : "OUT · SELL"}
                            </span>
                            <span className="font-medium tabular-nums text-slate-700 dark:text-slate-200">
                              {formatFullDate(tx.date)}
                            </span>
                            {tx.notes && (
                              <span className="hidden max-w-[160px] truncate text-[11px] text-slate-400 sm:inline">
                                · {tx.notes}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 tabular-nums">
                            <span className="text-slate-600 dark:text-slate-300">
                              {tx.shares} sh @ <strong>{formatInr(tx.price)}</strong>
                            </span>
                            <span
                              className={`w-24 text-right text-[11px] font-semibold ${
                                isBuy
                                  ? diffPct >= 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                                  : diffPct <= 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-amber-600 dark:text-amber-400"
                              }`}
                              title={
                                isBuy
                                  ? "Price change since this buy entry"
                                  : "Current price vs your sell exit price"
                              }
                            >
                              {isBuy
                                ? `${diffPct >= 0 ? "+" : ""}${diffPct.toFixed(1)}% now`
                                : `${diffPct >= 0 ? "+" : ""}${diffPct.toFixed(1)}% after`}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3M Relative Strength Rating (63D) Sub-chart (with synced IN / OUT & Backtest markers) */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      3M Relative Strength Rating (63D)
                    </span>
                    <span className="text-[10px] text-slate-400">
                      1–99 NSE percentile · 80+ leader zone
                    </span>
                  </div>
                  <div className="flex items-center gap-2 tabular-nums">
                    {rs3mStats.delta !== null && rs3mStats.first !== null && rs3mStats.last !== null && (
                      <span
                        className={`text-[11px] font-semibold ${
                          rs3mStats.delta >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                        title="Change in 3M RS Rating over visible chart window"
                      >
                        {rs3mStats.first} → {rs3mStats.last} ({rs3mStats.delta >= 0 ? "+" : ""}
                        {rs3mStats.delta})
                      </span>
                    )}
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
                        s.rs_3m_rating ?? rs3mStats.last ?? null
                      )}`}
                    >
                      3M RS {s.rs_3m_rating ?? rs3mStats.last ?? "—"}
                    </span>
                  </div>
                </div>
                {rs3mStats.validCount === 0 ? (
                  <div className="flex h-32 items-center justify-center text-xs text-slate-400">
                    Not enough 63-day trading history yet to plot 3M RS Rating.
                  </div>
                ) : (
                  <div className="h-36 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={currentData.series}
                        syncId="stock-detail-charts"
                        margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="rs3mFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#1e3a8a" stopOpacity={0.22} />
                            <stop offset="95%" stopColor="#1e3a8a" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="date"
                          tickFormatter={formatShortDate}
                          tick={{ fontSize: 10, fill: "#64748b" }}
                          minTickGap={35}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          domain={[0, 100]}
                          ticks={[0, 25, 50, 80, 100]}
                          tick={{ fontSize: 10, fill: "#64748b" }}
                          width={34}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            borderRadius: 8,
                            border: "1px solid #e2e8f0",
                            fontSize: 12,
                          }}
                          labelFormatter={(l) => formatFullDate(String(l))}
                          formatter={(val: unknown) =>
                            val !== null && val !== undefined ? [`${val} / 99`, "3M RS Rating"] : ["—", "3M RS Rating"]
                          }
                        />
                        <ReferenceLine
                          y={80}
                          stroke="#10b981"
                          strokeDasharray="4 3"
                          strokeOpacity={0.75}
                          label={{
                            value: "80",
                            position: "insideTopRight",
                            fill: "#059669",
                            fontSize: 9,
                            fontWeight: 700,
                          }}
                        />
                        <ReferenceLine y={50} stroke="#94a3b8" strokeDasharray="3 3" strokeOpacity={0.6} />
                        {scanWindowInfo && (
                          <ReferenceLine
                            x={scanWindowInfo.startDate}
                            stroke="#4f46e5"
                            strokeWidth={1.5}
                            strokeDasharray="3 3"
                            label={{
                              value: "SCAN",
                              position: "insideBottomRight",
                              fill: "#4338ca",
                              fontSize: 9,
                              fontWeight: 700,
                            }}
                          />
                        )}
                        {scanWindowInfo && scanWindowInfo.endDate !== scanWindowInfo.startDate && (
                          <ReferenceLine
                            x={scanWindowInfo.endDate}
                            stroke="#7c3aed"
                            strokeWidth={1.5}
                            strokeDasharray="3 3"
                            label={{
                              value: "END",
                              position: "insideBottomLeft",
                              fill: "#6d28d9",
                              fontSize: 9,
                              fontWeight: 700,
                            }}
                          />
                        )}
                        {showTrades &&
                          plottedMarkers.map((m) => (
                            <ReferenceLine
                              key={`rs-vline-${m.tx.id}`}
                              x={m.chartDate}
                              stroke={m.tx.action === "Buy" ? "#10b981" : "#f43f5e"}
                              strokeDasharray="3 3"
                              strokeOpacity={0.65}
                              label={{
                                value: m.tx.action === "Buy" ? "IN" : "OUT",
                                position: "insideTopRight",
                                fill: m.tx.action === "Buy" ? "#059669" : "#e11d48",
                                fontSize: 9,
                                fontWeight: 700,
                              }}
                            />
                          ))}
                        <Area
                          type="monotone"
                          dataKey="rs_3m_rating"
                          name="3M RS Rating"
                          stroke="#1e3a8a"
                          strokeWidth={2}
                          fill="url(#rs3mFill)"
                          dot={false}
                          connectNulls={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* RSI (14) & ROC (25) Momentum Sub-charts */}
              <MomentumIndicatorCharts
                series={currentData.series}
                latestRsi14={s.rsi_14}
                latestRoc25={s.roc_25}
                scanWindowInfo={scanWindowInfo}
                showTrades={showTrades}
                plottedMarkers={plottedMarkers}
                syncId="stock-detail-charts"
              />

              {/* Quarterly Revenue, PAT & EPS Growth (Last 8 Quarters: Absolute + QoQ & YoY %) */}
              <QuarterlyFundamentalsChart symbol={symbol} initialQuarters={currentData.quarters} />

              {/* Key quantitative metrics grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  {
                    label: "IBD RS Rating (12M)",
                    value: s.rs_rating !== null ? `${s.rs_rating} / 99` : "—",
                  },
                  {
                    label: "3M RS Rating (63D)",
                    value:
                      s.rs_3m_rating !== null && s.rs_3m_rating !== undefined
                        ? `${s.rs_3m_rating} / 99`
                        : "—",
                  },
                  {
                    label: "Mansfield RS",
                    value:
                      s.mansfield_rs !== null
                        ? `${s.mansfield_rs > 0 ? "+" : ""}${s.mansfield_rs.toFixed(2)}`
                        : "—",
                  },
                  {
                    label: "RSI (14)",
                    value:
                      s.rsi_14 !== null && s.rsi_14 !== undefined
                        ? s.rsi_14.toFixed(1)
                        : "—",
                  },
                  {
                    label: "ROC (25)",
                    value: formatPct(s.roc_25 ?? null, 1),
                  },
                  { label: "Market Cap", value: formatCrores(s.market_cap_cr) },
                  {
                    label: "P/E Ratio",
                    value:
                      s.pe_ratio !== null && s.pe_ratio !== undefined
                        ? s.pe_ratio.toFixed(1)
                        : "—",
                  },
                  {
                    label: "200 DMA",
                    value: `${formatInr(s.dma_200)} (${formatPct(s.dist_dma_200_pct, 1)})`,
                  },
                  { label: "20D Avg Turnover", value: formatCrores(s.avg_turnover_20_cr, 2) },
                  {
                    label: "Volume Surge (20D)",
                    value: s.vol_ratio_20 !== null ? `${s.vol_ratio_20.toFixed(2)}×` : "—",
                  },
                  { label: "50 DMA", value: formatInr(s.dma_50) },
                  { label: "52W High Dist.", value: formatPct(s.pct_from_52w_high, 1) },
                  {
                    label: "200 DMA Trend",
                    value: s.dma_200_rising ? "Rising ↑" : "Flat / Falling ↓",
                  },
                  { label: "1M Return", value: formatPct(s.ret_1m, 1) },
                  { label: "3M Return", value: formatPct(s.ret_3m, 1) },
                  { label: "1Y Return", value: formatPct(s.ret_1y, 1) },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {item.label}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {reportModalOpen && (
        <AiReportModal
          symbol={symbol.trim().toUpperCase()}
          companyName={currentData?.company_name}
          industry={currentData?.industry}
          report={aiReport}
          job={aiJob}
          error={aiError}
          onReanalyze={() => handleRunAnalysis(true)}
          onClose={() => setReportModalOpen(false)}
        />
      )}
    </div>
  );
}
