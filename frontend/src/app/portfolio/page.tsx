"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Briefcase,
  Calculator,
  Cloud,
  CloudOff,
  History,
  LineChart,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatInr, formatPct, getRsBadgeClass } from "@/lib/format";
import {
  computeIntradayPortfolioSeries,
  computePortfolioEquitySeries,
  computePortfolioSummary,
  computeTrailingStopMetrics,
  estimateGrowwDeliveryCommission,
  estimateSlippage,
  getTransactionGrossAmount,
  getTransactionNetAmount,
  hasManualCost,
  INITIAL_PORTFOLIO_DATA,
  LS_PORTFOLIO_KEY,
  notifyPortfolioUpdated,
  resolveCostSettings,
  resolveTransactionCosts,
  type IntradayCandleLite,
  type LiveStockQuote,
  type PortfolioCostSettings,
  type PortfolioData,
  type PortfolioRiskSettings,
  type PortfolioTransaction,
  type TrailingStopResult,
  type TransactionAction,
} from "@/lib/portfolio";
import { GrowwSyncModal } from "@/components/portfolio/GrowwSyncModal";
import {
  PortfolioPerformanceChart,
  type PortfolioChartRange,
} from "@/components/portfolio/PortfolioPerformanceChart";
import { PositionSizeCalculator } from "@/components/portfolio/PositionSizeCalculator";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";

type ActiveTab = "summary" | "transactions" | "sizing";

interface GrowwLiveQuotePayload {
  symbol: string;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
  volume: number | null;
  lastTradeTime: string | null;
}

function formatSignedInr(val: number): string {
  if (Math.abs(val) < 0.005) return "—";
  if (val < 0) return `(${formatInr(Math.abs(val))})`;
  return formatInr(val);
}

function formatIstClock(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

export default function PortfolioPage() {
  const { openStock } = useStockDrawer();

  const [tab, setTab] = useState<ActiveTab>("summary");
  const [portfolio, setPortfolio] = useState<PortfolioData>(INITIAL_PORTFOLIO_DATA);
  const [eodQuotes, setEodQuotes] = useState<Record<string, LiveStockQuote>>({});
  const [growwLiveQuotes, setGrowwLiveQuotes] = useState<Record<string, GrowwLiveQuotePayload>>({});
  const [growwConfigured, setGrowwConfigured] = useState<boolean | null>(null);
  const [liveSource, setLiveSource] = useState<"groww" | "yahoo" | null>(null);
  const [growwNotice, setGrowwNotice] = useState<string | null>(null);
  const [growwMarketOpen, setGrowwMarketOpen] = useState(false);
  const [growwLastUpdated, setGrowwLastUpdated] = useState<string | null>(null);
  const [growwLiveLoading, setGrowwLiveLoading] = useState(false);
  const [growwLiveError, setGrowwLiveError] = useState<string | null>(null);
  const [pollSpeed, setPollSpeed] = useState<"1s" | "3s" | "paused">("1s");
  const [priceFlashBySymbol, setPriceFlashBySymbol] = useState<Record<string, "up" | "down">>({});
  const [portfolioValueFlash, setPortfolioValueFlash] = useState<"up" | "down" | null>(null);

  const [chartRange, setChartRange] = useState<PortfolioChartRange>("ALL");
  const [intradayBySymbol, setIntradayBySymbol] = useState<Record<string, IntradayCandleLite[]>>({});
  const [intradaySessionDate, setIntradaySessionDate] = useState<string | null>(null);
  const [intradayLoading, setIntradayLoading] = useState(false);
  const [intradayError, setIntradayError] = useState<string | null>(null);
  const [liveTickPoints, setLiveTickPoints] = useState<
    Array<{
      timestamp: string;
      timeLabel: string;
      portfolioValue: number;
      openCostBasis: number;
      dayPL: number;
      dayPLPct: number;
      unrealizedPL: number;
      isLivePoint?: boolean;
    }>
  >([]);

  const [stockSeriesBySymbol, setStockSeriesBySymbol] = useState<
    Record<string, Array<{ date: string; close: number | null }>>
  >({});
  const [storageMode, setStorageMode] = useState<"cloud" | "local" | "none" | null>(null);
  const [loading, setLoading] = useState(true);

  // Transaction Modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [growwModalOpen, setGrowwModalOpen] = useState(false);
  const [txSymbol, setTxSymbol] = useState("");
  const [txName, setTxName] = useState("");
  const [txAction, setTxAction] = useState<TransactionAction>("Buy");
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txShares, setTxShares] = useState("");
  const [txPrice, setTxPrice] = useState("");
  const [txCommission, setTxCommission] = useState("");
  const [txCommissionMode, setTxCommissionMode] = useState<"inr" | "pct">("inr");
  const [txSlippage, setTxSlippage] = useState("");
  const [txSlippageMode, setTxSlippageMode] = useState<"inr" | "pct">("inr");
  const [txNotes, setTxNotes] = useState("");
  const [txError, setTxError] = useState<string | null>(null);
  const [txSaving, setTxSaving] = useState(false);
  const [showTxSuggest, setShowTxSuggest] = useState(false);

  // Transaction Ledger Filters
  const [ledgerSymbolFilter, setLedgerSymbolFilter] = useState("ALL");
  const [ledgerActionFilter, setLedgerActionFilter] = useState<"ALL" | "Buy" | "Sell">("ALL");
  const [costConfigOpen, setCostConfigOpen] = useState(false);

  const saveLocalBackup = (next: PortfolioData) => {
    notifyPortfolioUpdated(next);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    let localFallback: PortfolioData | null = null;
    try {
      const raw = window.localStorage.getItem(LS_PORTFOLIO_KEY);
      if (raw) localFallback = JSON.parse(raw) as PortfolioData;
    } catch {
      // ignore
    }

    try {
      const [portRes, quotesMap] = await Promise.all([
        fetch("/api/portfolio", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        api.getLiveQuotesMap().catch(() => ({})),
      ]);

      setEodQuotes(quotesMap);

      if (portRes && portRes.portfolio) {
        const mode = (portRes.storage || "none") as "cloud" | "local" | "none";
        setStorageMode(mode);
        if (mode === "none" && localFallback) {
          setPortfolio(localFallback);
        } else {
          setPortfolio(portRes.portfolio);
          saveLocalBackup(portRes.portfolio);
        }
      } else {
        setStorageMode("none");
        if (localFallback) setPortfolio(localFallback);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // All unique portfolio symbols (open positions listed first so quote enrichment prioritizes them)
  const { allPortfolioSymbols, openPortfolioSymbols } = useMemo(() => {
    const netQty = new Map<string, number>();
    for (const tx of portfolio.transactions || []) {
      const sym = tx.symbol.trim().toUpperCase();
      if (!sym) continue;
      const prev = netQty.get(sym) || 0;
      netQty.set(sym, tx.action === "Buy" ? prev + (Number(tx.shares) || 0) : prev - (Number(tx.shares) || 0));
    }
    const open: string[] = [];
    const closed: string[] = [];
    for (const [sym, qty] of netQty.entries()) {
      if (qty > 0) open.push(sym);
      else closed.push(sym);
    }
    return {
      openPortfolioSymbols: open,
      allPortfolioSymbols: [...open, ...closed],
    };
  }, [portfolio.transactions]);

  const allSymbolsKey = allPortfolioSymbols.join(",");
  const openSymbolsKey = openPortfolioSymbols.join(",");

  const liveFetchInFlightRef = useRef(false);
  const lastFullFetchAtRef = useRef(0);
  const prevTickPriceBySymRef = useRef<Record<string, number>>({});
  const prevPortfolioValueRef = useRef<number | null>(null);
  const flashClearTimerRef = useRef<number | null>(null);
  const portfolioFlashTimerRef = useRef<number | null>(null);

  const fetchGrowwLivePrices = useCallback(
    async (opts?: { forceRefresh?: boolean; mode?: "ltp" | "full"; silent?: boolean }) => {
      if (!allSymbolsKey || liveFetchInFlightRef.current) return;
      liveFetchInFlightRef.current = true;
      const mode = opts?.mode || "full";
      if (!opts?.silent) setGrowwLiveLoading(true);
      try {
        const qs = new URLSearchParams({
          symbols: allSymbolsKey,
          mode,
          enrich: String(Math.min(12, Math.max(openPortfolioSymbols.length, 4))),
        });
        if (opts?.forceRefresh) qs.set("refresh", "1");

        const res = await fetch(`/api/groww/live-quotes?${qs.toString()}`, { cache: "no-store" });
        const json = await res.json();

        setGrowwConfigured(Boolean(json.configured));
        setGrowwMarketOpen(Boolean(json.marketOpen));
        if (json.source === "groww" || json.source === "yahoo") {
          setLiveSource(json.source);
        }
        setGrowwNotice(typeof json.growwNotice === "string" ? json.growwNotice : null);

        if (json.ok && json.quotes) {
          const incoming = json.quotes as Record<string, GrowwLiveQuotePayload>;
          const matchedCount = Object.keys(incoming).length;

          if (mode === "full") {
            lastFullFetchAtRef.current = Date.now();
          }

          if (matchedCount === 0 && allPortfolioSymbols.length > 0) {
            setGrowwLiveError(
              "Groww connected, but returned 0 live prices for your portfolio symbols. Verify your Groww Live Data subscription is active."
            );
          } else {
            // Detect per-symbol tick direction for visual flash feedback
            const newFlashes: Record<string, "up" | "down"> = {};
            for (const [sym, q] of Object.entries(incoming)) {
              const prevPx = prevTickPriceBySymRef.current[sym];
              if (typeof prevPx === "number" && prevPx > 0 && q.ltp !== prevPx) {
                newFlashes[sym] = q.ltp > prevPx ? "up" : "down";
              }
              prevTickPriceBySymRef.current[sym] = q.ltp;
            }
            if (Object.keys(newFlashes).length > 0) {
              setPriceFlashBySymbol(newFlashes);
              if (flashClearTimerRef.current) window.clearTimeout(flashClearTimerRef.current);
              flashClearTimerRef.current = window.setTimeout(() => {
                setPriceFlashBySymbol({});
              }, 650);
            }

            // Merge incoming LTP ticks onto existing client state so prevClose/OHLC survive Vercel cold starts
            setGrowwLiveQuotes((prev) => {
              const next: Record<string, GrowwLiveQuotePayload> = { ...prev };
              for (const [sym, q] of Object.entries(incoming)) {
                const existing = prev[sym];
                const prevClose = q.prevClose ?? existing?.prevClose ?? null;
                const dayChange =
                  q.dayChange !== null
                    ? q.dayChange
                    : prevClose !== null && prevClose > 0
                      ? Number((q.ltp - prevClose).toFixed(2))
                      : existing?.dayChange ?? null;
                const dayChangePct =
                  q.dayChangePct !== null
                    ? q.dayChangePct
                    : prevClose !== null && prevClose > 0 && dayChange !== null
                      ? Number(((dayChange / prevClose) * 100).toFixed(2))
                      : existing?.dayChangePct ?? null;

                next[sym] = {
                  symbol: sym,
                  ltp: q.ltp,
                  open: q.open ?? existing?.open ?? null,
                  high:
                    q.high !== null
                      ? q.high
                      : existing?.high !== null && existing?.high !== undefined
                        ? Math.max(existing.high, q.ltp)
                        : null,
                  low:
                    q.low !== null
                      ? q.low
                      : existing?.low !== null && existing?.low !== undefined
                        ? Math.min(existing.low, q.ltp)
                        : null,
                  prevClose,
                  dayChange,
                  dayChangePct,
                  volume: q.volume ?? existing?.volume ?? null,
                  lastTradeTime: q.lastTradeTime || json.fetchedAt || new Date().toISOString(),
                };
              }
              return next;
            });

            setGrowwLastUpdated(json.fetchedAt || new Date().toISOString());
            setGrowwLiveError(null);
          }
        } else if (json.configured) {
          if (json.quotes && Object.keys(json.quotes).length > 0) {
            setGrowwLiveQuotes((prev) => ({
              ...prev,
              ...(json.quotes as Record<string, GrowwLiveQuotePayload>),
            }));
          }
          setGrowwLiveError(json.error || "Unable to fetch live Groww prices.");
        } else {
          setGrowwLiveQuotes({});
          setGrowwLiveError(null);
        }
      } catch (err) {
        setGrowwLiveError(err instanceof Error ? err.message : "Network error fetching Groww live prices.");
      } finally {
        liveFetchInFlightRef.current = false;
        if (!opts?.silent) setGrowwLiveLoading(false);
      }
    },
    [allSymbolsKey, allPortfolioSymbols.length, openPortfolioSymbols.length]
  );

  // Initial full quote fetch once portfolio symbols are loaded
  useEffect(() => {
    if (!allSymbolsKey) return;
    fetchGrowwLivePrices({ mode: "full", forceRefresh: false });
  }, [allSymbolsKey, fetchGrowwLivePrices]);

  // Real-time sequential tick loop (1s for paid Groww LTP, 5s for free NSE Yahoo fallback)
  useEffect(() => {
    if (pollSpeed === "paused" || !allSymbolsKey) return;

    let cancelled = false;
    let timerId: number | null = null;
    const baseDelayMs =
      liveSource === "yahoo"
        ? 5000
        : pollSpeed === "1s"
          ? 1000
          : 3000;
    const effectiveDelayMs = growwMarketOpen ? baseDelayMs : Math.max(baseDelayMs, 10_000);

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(runTick, effectiveDelayMs);
    };

    const runTick = async () => {
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        const needsFullRefresh =
          liveSource === "groww" && Date.now() - lastFullFetchAtRef.current > 60_000;
        await fetchGrowwLivePrices({
          mode: needsFullRefresh ? "full" : "ltp",
          silent: true,
        });
      }
      scheduleNext();
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible" && !cancelled) {
        if (timerId !== null) window.clearTimeout(timerId);
        runTick();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pollSpeed, liveSource, growwMarketOpen, allSymbolsKey, fetchGrowwLivePrices]);

  // Cleanup flash timers on unmount
  useEffect(() => {
    return () => {
      if (flashClearTimerRef.current) window.clearTimeout(flashClearTimerRef.current);
      if (portfolioFlashTimerRef.current) window.clearTimeout(portfolioFlashTimerRef.current);
    };
  }, []);

  // Fetch 5-minute intraday candles when user selects the 1D graph
  const fetchIntradayCandles = useCallback(
    async (forceRefresh = false) => {
      if (!openSymbolsKey) return;
      setIntradayLoading(true);
      setIntradayError(null);
      try {
        const qs = new URLSearchParams({ symbols: openSymbolsKey, interval: "5" });
        if (forceRefresh) qs.set("refresh", "1");
        const res = await fetch(`/api/groww/intraday?${qs.toString()}`, { cache: "no-store" });
        const json = await res.json();
        setGrowwConfigured(Boolean(json.configured));
        if (json.ok && json.series) {
          setIntradayBySymbol(json.series as Record<string, IntradayCandleLite[]>);
          setIntradaySessionDate(json.sessionDate || null);
        } else {
          setIntradayError(json.error || "Unable to fetch intraday candles right now.");
        }
      } catch (err) {
        setIntradayError(err instanceof Error ? err.message : "Failed to load intraday candles.");
      } finally {
        setIntradayLoading(false);
      }
    },
    [openSymbolsKey]
  );

  useEffect(() => {
    if (chartRange !== "1D" || !openSymbolsKey) return;
    fetchIntradayCandles(false);
    if (pollSpeed === "paused" || !growwMarketOpen) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchIntradayCandles(false);
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [chartRange, openSymbolsKey, pollSpeed, growwMarketOpen, fetchIntradayCandles]);

  // Merge static EOD quotes (RS rating, industry, PE, company name) with Groww Live LTP overlay
  const liveQuotes = useMemo<Record<string, LiveStockQuote>>(() => {
    const merged: Record<string, LiveStockQuote> = { ...eodQuotes };
    for (const [sym, gq] of Object.entries(growwLiveQuotes)) {
      const base = merged[sym];
      const prevClose = gq.prevClose ?? base?.close ?? null;
      const dayChange =
        gq.dayChange !== null
          ? gq.dayChange
          : prevClose !== null && prevClose > 0
            ? Number((gq.ltp - prevClose).toFixed(2))
            : null;
      const dayChangePct =
        gq.dayChangePct !== null
          ? gq.dayChangePct
          : prevClose !== null && prevClose > 0 && dayChange !== null
            ? Number(((dayChange / prevClose) * 100).toFixed(2))
            : null;

      merged[sym] = {
        ...(base || { symbol: sym }),
        symbol: sym,
        close: gq.ltp,
        open: gq.open,
        high: gq.high,
        low: gq.low,
        prev_close: prevClose,
        day_change: dayChange,
        day_change_pct: dayChangePct,
        is_live: true,
        updated_at: gq.lastTradeTime || growwLastUpdated,
      };
    }
    return merged;
  }, [eodQuotes, growwLiveQuotes, growwLastUpdated]);

  const summary = useMemo(
    () => computePortfolioSummary(portfolio, liveQuotes),
    [portfolio, liveQuotes]
  );

  // Flash Total Portfolio Value & append real-time 1s tick point for the 1D graph
  useEffect(() => {
    if (!summary.totals.hasLiveQuotes || !growwLastUpdated) return;
    const curVal = Number(summary.totals.totalPortfolioValue.toFixed(2));
    const prevVal = prevPortfolioValueRef.current;
    if (prevVal !== null && Math.abs(curVal - prevVal) >= 0.01) {
      setPortfolioValueFlash(curVal > prevVal ? "up" : "down");
      if (portfolioFlashTimerRef.current) window.clearTimeout(portfolioFlashTimerRef.current);
      portfolioFlashTimerRef.current = window.setTimeout(() => {
        setPortfolioValueFlash(null);
      }, 650);
    }
    prevPortfolioValueRef.current = curVal;

    const openCost = summary.holdings.reduce(
      (s, h) => s + (h.sharesHeld > 0 ? h.sharesHeld * h.avgBuyPrice : 0),
      0
    );
    const istClock = formatIstClock(growwLastUpdated) || "Live";
    setLiveTickPoints((prev) => {
      const pt = {
        timestamp: growwLastUpdated,
        timeLabel: istClock,
        portfolioValue: curVal,
        openCostBasis: Number(openCost.toFixed(2)),
        dayPL: Number(summary.totals.todayPL.toFixed(2)),
        dayPLPct: Number((summary.totals.todayPLPct ?? 0).toFixed(2)),
        unrealizedPL: Number(summary.totals.netUnrealizedPL.toFixed(2)),
        isLivePoint: true,
      };
      const last = prev[prev.length - 1];
      if (last && last.timeLabel === pt.timeLabel) {
        return [...prev.slice(0, -1), pt];
      }
      return [...prev.slice(-299), pt];
    });
  }, [
    summary.totals.hasLiveQuotes,
    summary.totals.totalPortfolioValue,
    summary.totals.todayPL,
    summary.totals.todayPLPct,
    summary.totals.netUnrealizedPL,
    summary.holdings,
    growwLastUpdated,
  ]);

  // Fetch 1Y daily price history once per portfolio symbol so we can compute Peak, 5% Trailing SL & Equity Curve
  useEffect(() => {
    const symbols = Array.from(
      new Set((portfolio.transactions || []).map((t) => t.symbol.trim().toUpperCase()).filter(Boolean))
    );
    const missing = symbols.filter((sym) => !stockSeriesBySymbol[sym]);
    if (missing.length === 0) return;

    let cancelled = false;
    Promise.all(
      missing.map(async (sym): Promise<[string, Array<{ date: string; close: number | null }>]> => {
        try {
          const detail = await api.getStockDetail(sym, "1Y");
          return [sym, detail.series.map((b) => ({ date: b.date, close: b.close }))];
        } catch {
          return [sym, []];
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      setStockSeriesBySymbol((prev) => {
        const next = { ...prev };
        for (const [sym, ser] of entries) {
          next[sym] = ser;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [portfolio.transactions, stockSeriesBySymbol]);

  const equitySeries = useMemo(
    () => computePortfolioEquitySeries(portfolio, stockSeriesBySymbol, liveQuotes),
    [portfolio, stockSeriesBySymbol, liveQuotes]
  );

  const intradayCurve = useMemo(() => {
    const base = computeIntradayPortfolioSeries(summary.holdings, intradayBySymbol, liveQuotes);
    if (base.points.length > 0) return base;
    // Fallback to live second-by-second ticks when 5m historical candles aren't available yet
    if (liveTickPoints.length > 0) {
      const prevCloseTotal = summary.totals.totalPortfolioValue - summary.totals.todayPL;
      return {
        points: liveTickPoints,
        prevCloseTotal: Number(prevCloseTotal.toFixed(2)),
        sessionDate: new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10),
      };
    }
    return base;
  }, [
    summary.holdings,
    summary.totals.totalPortfolioValue,
    summary.totals.todayPL,
    intradayBySymbol,
    liveQuotes,
    liveTickPoints,
  ]);

  const trailingStopBySymbol = useMemo(() => {
    const out: Record<string, TrailingStopResult | null> = {};
    for (const h of summary.holdings) {
      const txs = (portfolio.transactions || []).filter(
        (t) => t.symbol.trim().toUpperCase() === h.symbol
      );
      const ser = stockSeriesBySymbol[h.symbol] || [];
      out[h.symbol] = computeTrailingStopMetrics(ser, txs, 8, h.currentPrice);
    }
    return out;
  }, [summary.holdings, portfolio.transactions, stockSeriesBySymbol]);

  const allQuoteList = useMemo(() => Object.values(liveQuotes), [liveQuotes]);

  const txSuggestions = useMemo(() => {
    const q = txSymbol.trim().toUpperCase();
    if (!q) return [];
    return allQuoteList
      .filter(
        (s) =>
          s.symbol.toUpperCase().includes(q) ||
          (s.company_name || "").toUpperCase().includes(q)
      )
      .sort((a, b) => {
        const ap = a.symbol.startsWith(q) ? 0 : 1;
        const bp = b.symbol.startsWith(q) ? 0 : 1;
        return ap - bp;
      })
      .slice(0, 8);
  }, [txSymbol, allQuoteList]);

  const openTransactionModal = (prefill?: {
    symbol?: string;
    name?: string;
    action?: TransactionAction;
    shares?: number;
    price?: number;
  }) => {
    setEditingTxId(null);
    setTxError(null);
    setTxSymbol(prefill?.symbol || "");
    setTxName(prefill?.name || "");
    setTxAction(prefill?.action || "Buy");
    setTxDate(new Date().toISOString().slice(0, 10));
    setTxShares(prefill?.shares ? String(prefill.shares) : "");
    setTxPrice(prefill?.price ? String(prefill.price) : "");
    setTxCommission("");
    setTxCommissionMode("inr");
    setTxSlippage("");
    setTxSlippageMode("inr");
    setTxNotes("");
    setTxModalOpen(true);
  };

  const costSettings = useMemo(
    () => resolveCostSettings(portfolio.costSettings),
    [portfolio.costSettings]
  );

  const openEditTransactionModal = (tx: PortfolioTransaction) => {
    setEditingTxId(tx.id);
    setTxError(null);
    setTxSymbol(tx.symbol);
    setTxName(tx.name || "");
    setTxAction(tx.action);
    setTxDate(tx.date);
    setTxShares(String(tx.shares));
    setTxPrice(String(tx.price));
    setTxCommission(hasManualCost(tx.commission) ? String(tx.commission) : "");
    setTxCommissionMode("inr");
    setTxSlippage(hasManualCost(tx.slippage) ? String(tx.slippage) : "");
    setTxSlippageMode("inr");
    setTxNotes(tx.notes || "");
    setTxModalOpen(true);
  };

  const txAmountPreview = Math.max(0, (Number(txShares) || 0) * (Number(txPrice) || 0));

  const switchCostInputMode = (
    field: "commission" | "slippage",
    nextMode: "inr" | "pct"
  ) => {
    const curMode = field === "commission" ? txCommissionMode : txSlippageMode;
    const curValStr = field === "commission" ? txCommission : txSlippage;
    const setMode = field === "commission" ? setTxCommissionMode : setTxSlippageMode;
    const setVal = field === "commission" ? setTxCommission : setTxSlippage;
    if (curMode === nextMode) return;
    setMode(nextMode);
    const parsed = Number(curValStr);
    if (curValStr.trim() === "" || !Number.isFinite(parsed) || parsed <= 0 || txAmountPreview <= 0) {
      return;
    }
    if (nextMode === "pct") {
      const pct = (parsed / txAmountPreview) * 100;
      setVal(Number(pct.toFixed(4)).toString());
    } else {
      const inr = (parsed / 100) * txAmountPreview;
      setVal(inr.toFixed(2));
    }
  };

  const resolveManualCostInr = (
    rawStr: string,
    mode: "inr" | "pct",
    gross: number
  ): number | undefined => {
    if (rawStr.trim() === "") return undefined;
    const parsed = Number(rawStr);
    if (!Number.isFinite(parsed) || parsed < 0) return undefined;
    const rawInr = mode === "pct" ? (parsed / 100) * gross : parsed;
    return Number(rawInr.toFixed(2));
  };

  const autoCommissionPreview = useMemo(
    () =>
      estimateGrowwDeliveryCommission(
        txAction,
        txAmountPreview,
        costSettings.includeDpChargesOnSell
      ),
    [txAction, txAmountPreview, costSettings.includeDpChargesOnSell]
  );
  const autoSlippagePreview = useMemo(
    () => estimateSlippage(txAmountPreview, costSettings.defaultSlippagePct),
    [txAmountPreview, costSettings.defaultSlippagePct]
  );

  const txCommissionManualPreview = resolveManualCostInr(
    txCommission,
    txCommissionMode,
    txAmountPreview
  );
  const txSlippageManualPreview = resolveManualCostInr(
    txSlippage,
    txSlippageMode,
    txAmountPreview
  );
  const txCommissionIsAutoPreview =
    txCommissionManualPreview === undefined && costSettings.autoCalculateCommission && txAmountPreview > 0;
  const txSlippageIsAutoPreview =
    txSlippageManualPreview === undefined && costSettings.autoCalculateSlippage && txAmountPreview > 0;

  const txCommissionInrPreview =
    txCommissionManualPreview !== undefined
      ? txCommissionManualPreview
      : costSettings.autoCalculateCommission
        ? autoCommissionPreview.total
        : 0;
  const txSlippageInrPreview =
    txSlippageManualPreview !== undefined
      ? txSlippageManualPreview
      : costSettings.autoCalculateSlippage
        ? autoSlippagePreview
        : 0;
  const txTotalCostPreview = Number((txCommissionInrPreview + txSlippageInrPreview).toFixed(2));
  const txTotalCostPctPreview =
    txAmountPreview > 0 ? (txTotalCostPreview / txAmountPreview) * 100 : 0;
  const txNetAmountPreview =
    txAction === "Buy"
      ? txAmountPreview + txTotalCostPreview
      : Math.max(0, txAmountPreview - txTotalCostPreview);

  const handleSubmitTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = txSymbol.trim().toUpperCase();
    const shares = Number(txShares);
    const price = Number(txPrice);
    if (!sym) {
      setTxError("Please enter an NSE ticker symbol.");
      return;
    }
    if (!Number.isFinite(shares) || shares <= 0) {
      setTxError("Shares must be greater than 0.");
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setTxError("Price must be greater than 0.");
      return;
    }
    if (txCommission.trim() !== "") {
      const parsedComm = Number(txCommission);
      if (!Number.isFinite(parsedComm) || parsedComm < 0) {
        setTxError("Commission must be 0 or greater.");
        return;
      }
    }
    if (txSlippage.trim() !== "") {
      const parsedSlip = Number(txSlippage);
      if (!Number.isFinite(parsedSlip) || parsedSlip < 0) {
        setTxError("Slippage must be 0 or greater.");
        return;
      }
    }

    const gross = shares * price;
    const commission = resolveManualCostInr(txCommission, txCommissionMode, gross);
    const slippage = resolveManualCostInr(txSlippage, txSlippageMode, gross);

    // Warn/guard if trying to sell more shares than currently held
    if (txAction === "Sell") {
      const existing = summary.holdings.find((h) => h.symbol === sym);
      let availableHeld = existing?.sharesHeld ?? 0;
      if (editingTxId) {
        const orig = portfolio.transactions.find((t) => t.id === editingTxId);
        if (orig && orig.symbol.trim().toUpperCase() === sym) {
          availableHeld += orig.action === "Sell" ? orig.shares : -orig.shares;
        }
      }
      if (shares > availableHeld + 1e-6) {
        setTxError(`You only hold ${Math.max(0, availableHeld)} shares of ${sym}. Cannot sell ${shares}.`);
        return;
      }
    }

    setTxSaving(true);
    setTxError(null);
    const displayName = txName.trim() || liveQuotes[sym]?.company_name || sym;
    const isEdit = Boolean(editingTxId);

    try {
      const res = await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isEdit ? "update_transaction" : "add_transaction",
          ...(isEdit ? { id: editingTxId } : {}),
          symbol: sym,
          name: displayName,
          txAction,
          date: txDate,
          shares,
          price,
          commission: commission !== undefined ? commission : null,
          slippage: slippage !== undefined ? slippage : null,
          notes: txNotes.trim() || undefined,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        setStorageMode((json.storage || "none") as "cloud" | "local" | "none");
        if (json.ok && json.portfolio) {
          setPortfolio(json.portfolio);
          saveLocalBackup(json.portfolio);
          setTxModalOpen(false);
          setEditingTxId(null);
          return;
        }
      }
      // Browser-only fallback
      const savedTx: PortfolioTransaction = {
        id: editingTxId || `tx_${Date.now()}`,
        symbol: sym,
        name: displayName,
        date: txDate,
        action: txAction,
        shares,
        price,
        ...(commission !== undefined ? { commission } : {}),
        ...(slippage !== undefined ? { slippage } : {}),
        ...(txNotes.trim() ? { notes: txNotes.trim() } : {}),
      };
      const next: PortfolioData = {
        ...portfolio,
        transactions: isEdit
          ? portfolio.transactions.map((t) => (t.id === editingTxId ? savedTx : t))
          : [...portfolio.transactions, savedTx],
        manualPrices: { ...portfolio.manualPrices, [sym]: portfolio.manualPrices[sym] || price },
      };
      setPortfolio(next);
      saveLocalBackup(next);
      setTxModalOpen(false);
      setEditingTxId(null);
    } catch {
      setTxError("Failed to save transaction.");
    } finally {
      setTxSaving(false);
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    const next: PortfolioData = {
      ...portfolio,
      transactions: portfolio.transactions.filter((t) => t.id !== id),
    };
    setPortfolio(next);
    saveLocalBackup(next);
    try {
      const res = await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_transaction", id }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.portfolio) {
          setPortfolio(json.portfolio);
          saveLocalBackup(json.portfolio);
        }
      }
    } catch {
      // keep optimistic update
    }
  };

  const handleUpdateRiskSettings = async (patch: Partial<PortfolioRiskSettings>) => {
    const nextSettings = { ...portfolio.riskSettings, ...patch };
    const next: PortfolioData = { ...portfolio, riskSettings: nextSettings };
    setPortfolio(next);
    saveLocalBackup(next);
    try {
      await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_risk_settings", riskSettings: nextSettings }),
      });
    } catch {
      // ignore
    }
  };

  const handleUpdateCostSettings = async (patch: Partial<PortfolioCostSettings>) => {
    const nextCostSettings = resolveCostSettings({ ...costSettings, ...patch });
    const next: PortfolioData = { ...portfolio, costSettings: nextCostSettings };
    setPortfolio(next);
    saveLocalBackup(next);
    try {
      await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_cost_settings", costSettings: nextCostSettings }),
      });
    } catch {
      // ignore
    }
  };

  const filteredTransactions = useMemo(() => {
    return [...portfolio.transactions]
      .filter((t) => {
        if (ledgerSymbolFilter !== "ALL" && t.symbol !== ledgerSymbolFilter) return false;
        if (ledgerActionFilter !== "ALL" && t.action !== ledgerActionFilter) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [portfolio.transactions, ledgerSymbolFilter, ledgerActionFilter]);

  const filteredLedgerCosts = useMemo(() => {
    let commission = 0;
    let slippage = 0;
    let grossValue = 0;
    for (const tx of filteredTransactions) {
      const resolved = resolveTransactionCosts(tx, costSettings);
      commission += resolved.commission;
      slippage += resolved.slippage;
      grossValue += getTransactionGrossAmount(tx);
    }
    const total = commission + slippage;
    const pctOfPortfolio =
      summary.totals.totalPortfolioValue > 0
        ? (total / summary.totals.totalPortfolioValue) * 100
        : total === 0
          ? 0
          : null;
    return { commission, slippage, total, grossValue, pctOfPortfolio };
  }, [filteredTransactions, costSettings, summary.totals.totalPortfolioValue]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Central Investment Portfolio Dashboard
            </h1>
            {storageMode === "cloud" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300">
                <Cloud className="h-3 w-3" />
                Cloud synced
              </span>
            )}
            {storageMode === "none" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300">
                <CloudOff className="h-3 w-3" />
                Browser only
              </span>
            )}
            {summary.totals.hasLiveQuotes && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800"
                title={
                  liveSource === "yahoo"
                    ? growwNotice ||
                      "Live NSE prices via free real-time fallback (updates every 5s during market hours)"
                    : growwMarketOpen
                      ? `Real-time Groww LTP · Updating every ${pollSpeed === "1s" ? "1 second" : pollSpeed === "3s" ? "3 seconds" : "manual"}`
                      : "Last traded price via Groww API (NSE regular market closed)"
                }
              >
                <span className="relative flex h-2 w-2">
                  {pollSpeed !== "paused" && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span className="tabular-nums">
                  {liveSource === "groww" ? "Groww Live" : "NSE Live"}
                  {growwLastUpdated ? ` · ${formatIstClock(growwLastUpdated)} IST` : ""}
                </span>
              </span>
            )}
            {!summary.totals.hasLiveQuotes && growwConfigured === false && (
              <button
                type="button"
                onClick={() => setGrowwModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#1e3a8a] ring-1 ring-blue-200 transition hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800"
              >
                <Radio className="h-3 w-3" />
                Connect Groww API
              </button>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Consolidated multi-asset performance, real-time NSE LTP visibility, realized &amp; unrealized P/L &amp; position sizing
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setPollSpeed((prev) =>
                liveSource === "yahoo"
                  ? prev === "paused"
                    ? "1s"
                    : "paused"
                  : prev === "1s"
                    ? "3s"
                    : prev === "3s"
                      ? "paused"
                      : "1s"
              )
            }
            title={
              liveSource === "yahoo"
                ? "Toggle free live NSE auto-refresh (5s)"
                : "Cycle live update speed: Live 1s → Live 3s → Paused"
            }
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
              pollSpeed !== "paused"
                ? "border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            {pollSpeed === "paused"
              ? "Paused"
              : liveSource === "yahoo"
                ? "Live 5s"
                : pollSpeed === "1s"
                  ? "Live 1s"
                  : "Live 3s"}
          </button>
          <button
            type="button"
            onClick={() => {
              fetchGrowwLivePrices({ mode: "full", forceRefresh: true });
              if (chartRange === "1D") fetchIntradayCandles(true);
            }}
            disabled={growwLiveLoading}
            title="Refresh live NSE prices now"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${growwLiveLoading ? "animate-spin" : ""}`} />
            Refresh Live
          </button>
          <button
            type="button"
            onClick={() => setGrowwModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 shadow-sm transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {growwConfigured ? "Groww API" : "Connect Groww"}
          </button>
          <button
            type="button"
            onClick={() => openTransactionModal({ action: "Buy" })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1e40af]"
          >
            <Plus className="h-4 w-4" />
            Add Stock / Transaction
          </button>
        </div>
      </div>

      {growwLiveError && (
        <div className="flex flex-wrap items-center justify-between gap-2 overflow-hidden rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="min-w-0 flex-1 break-words">
            <strong>Live Feed:</strong> {growwLiveError} (showing latest EOD prices)
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => fetchGrowwLivePrices({ mode: "full", forceRefresh: true })}
              className="rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100 dark:bg-slate-900 dark:text-amber-300 dark:ring-amber-800"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setGrowwModalOpen(true)}
              className="rounded-md bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
            >
              Groww Key
            </button>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        {(
          [
            { id: "summary", label: "Portfolio Summary", icon: Briefcase },
            { id: "transactions", label: `Transactions (${portfolio.transactions.length})`, icon: History },
            { id: "sizing", label: "Position Sizing & Risk", icon: Calculator },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === id
                ? "bg-[#1e3a8a] text-white shadow-sm"
                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: PORTFOLIO SUMMARY */}
      {tab === "summary" && (
        <div className="space-y-6">
          {/* Top KPI Cards + Dedicated Commission & Slippage KPI */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div
              className={`rounded-xl border p-4 shadow-sm transition-colors duration-300 ${
                portfolioValueFlash === "up"
                  ? "border-emerald-300 bg-emerald-50/70 dark:border-emerald-700 dark:bg-emerald-950/30"
                  : portfolioValueFlash === "down"
                    ? "border-rose-300 bg-rose-50/70 dark:border-rose-700 dark:bg-rose-950/30"
                    : "border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900"
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <span>Total Portfolio Value</span>
                {summary.totals.hasLiveQuotes && (
                  <span className="rounded bg-emerald-100 px-1 py-0.5 text-[8.5px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    LIVE
                  </span>
                )}
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(summary.totals.totalPortfolioValue)}
              </div>
              {summary.totals.hasLiveQuotes && summary.totals.todayPLPct !== null ? (
                <div
                  className={`mt-1 text-[11px] font-semibold tabular-nums ${
                    summary.totals.todayPL >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  1D: {summary.totals.todayPL >= 0 ? "+" : "-"}
                  {formatInr(Math.abs(summary.totals.todayPL))} (
                  {formatPct(summary.totals.todayPLPct)})
                </div>
              ) : (
                <div className="mt-1 text-[11px] text-slate-400">Current Market Value</div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Total Invested
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(summary.totals.totalInvested)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {summary.totals.totalTradingCosts > 0
                  ? "Total Capital (incl. Buy Costs)"
                  : "Total Invested Capital"}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Net Realized P/L
              </div>
              <div
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  summary.totals.netRealizedPL >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {summary.totals.netRealizedPL === 0
                  ? "₹0.00"
                  : formatSignedInr(summary.totals.netRealizedPL)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Booked Gains / Losses (Net)</div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Net Unrealized P/L
              </div>
              <div
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  summary.totals.netUnrealizedPL >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {summary.totals.netUnrealizedPL === 0
                  ? "₹0.00"
                  : formatSignedInr(summary.totals.netUnrealizedPL)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Open Position Gains (Net)</div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Overall Return
              </div>
              <div
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  summary.totals.overallReturnPct >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatPct(summary.totals.overallReturnPct)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Net After-Cost Portfolio ROI</div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Portfolio Edge
              </div>
              <div
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  summary.edge.portfolioEdge >= 1
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-amber-600 dark:text-amber-400"
                }`}
              >
                {summary.edge.portfolioEdge.toFixed(2)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Risk-Adjusted Edge</div>
            </div>

            {/* Dedicated Commission & Slippage KPI (% of Total Portfolio Value) */}
            <div
              className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:col-span-2"
              title="Total Commission + Slippage across all transactions as a percentage of Total Portfolio Value (deducted from Net P/L & Return %)"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Commission &amp; Slippage
                  </span>
                  {(costSettings.autoCalculateCommission || costSettings.autoCalculateSlippage) && (
                    <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[8.5px] font-bold uppercase text-[#1e3a8a] ring-1 ring-blue-200/70 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800/60">
                      Auto
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[9.5px] font-semibold text-amber-700 ring-1 ring-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-800/70">
                    % of Portfolio Value
                  </span>
                  <button
                    type="button"
                    onClick={() => setCostConfigOpen((v) => !v)}
                    title="Configure auto-calculated Groww fees & default slippage %"
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      costConfigOpen
                        ? "border-[#1e3a8a] bg-[#1e3a8a] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    Settings
                  </button>
                </div>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-xl font-bold tabular-nums ${
                        summary.totals.totalTradingCosts > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-slate-900 dark:text-white"
                      }`}
                    >
                      {summary.totals.totalCostsPctOfPortfolio !== null
                        ? `${summary.totals.totalCostsPctOfPortfolio.toFixed(2)}%`
                        : "—"}
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                      ({formatInr(summary.totals.totalTradingCosts)})
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {costSettings.autoCalculateCommission
                      ? "Groww NSE Delivery fees"
                      : "Manual commission"}
                    {" · "}
                    {costSettings.autoCalculateSlippage
                      ? `${costSettings.defaultSlippagePct}% auto slippage`
                      : "Manual slippage"}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-500">
                      Commission
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {summary.totals.commissionPctOfPortfolio !== null
                          ? `${summary.totals.commissionPctOfPortfolio.toFixed(2)}%`
                          : "—"}
                      </span>
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                        {formatInr(summary.totals.totalCommission)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-500">
                      Slippage
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {summary.totals.slippagePctOfPortfolio !== null
                          ? `${summary.totals.slippagePctOfPortfolio.toFixed(2)}%`
                          : "—"}
                      </span>
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                        {formatInr(summary.totals.totalSlippage)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {costConfigOpen && (
                <div className="mt-3 space-y-2.5 rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 text-[11px] dark:border-slate-700/80 dark:bg-slate-800/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={costSettings.autoCalculateCommission}
                        onChange={(e) =>
                          handleUpdateCostSettings({ autoCalculateCommission: e.target.checked })
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1e3a8a]"
                      />
                      Auto Groww Delivery Fees
                    </label>
                    {costSettings.autoCalculateCommission && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={costSettings.includeDpChargesOnSell}
                          onChange={(e) =>
                            handleUpdateCostSettings({ includeDpChargesOnSell: e.target.checked })
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1e3a8a]"
                        />
                        Sell DP Charge (₹20 + GST)
                      </label>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2 dark:border-slate-700/70">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={costSettings.autoCalculateSlippage}
                        onChange={(e) =>
                          handleUpdateCostSettings({ autoCalculateSlippage: e.target.checked })
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1e3a8a]"
                      />
                      Auto Slippage
                    </label>
                    {costSettings.autoCalculateSlippage && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            max="5"
                            step="0.01"
                            value={costSettings.defaultSlippagePct}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v >= 0 && v <= 5) {
                                handleUpdateCostSettings({ defaultSlippagePct: v });
                              }
                            }}
                            className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right text-[11px] font-bold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-600 dark:bg-slate-900"
                          />
                          <span className="font-semibold text-slate-500">%</span>
                        </div>
                        {[0.05, 0.1, 0.2].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => handleUpdateCostSettings({ defaultSlippagePct: preset })}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                              Math.abs(costSettings.defaultSlippagePct - preset) < 1e-6
                                ? "bg-[#1e3a8a] text-white"
                                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                            }`}
                          >
                            {preset.toFixed(2)}%
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Applies to all transactions without a manual override. Edit any trade in the Transactions tab to enter exact ₹ or % values.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Portfolio Equity Curve & Live 1D Intraday Graph */}
          {summary.holdings.length > 0 && (
            <PortfolioPerformanceChart
              equitySeries={equitySeries}
              intradaySeries={intradayCurve.points}
              intradayPrevClose={intradayCurve.prevCloseTotal}
              intradaySessionDate={intradaySessionDate || intradayCurve.sessionDate}
              intradayLoading={intradayLoading}
              intradayError={intradayError}
              growwConfigured={growwConfigured}
              liveSource={liveSource}
              hasLiveQuotes={summary.totals.hasLiveQuotes}
              marketOpen={growwMarketOpen}
              activeRange={chartRange}
              onRangeChange={setChartRange}
              onRefreshIntraday={() => fetchIntradayCandles(true)}
              onOpenGrowwModal={() => setGrowwModalOpen(true)}
            />
          )}

          {/* Holdings Summary Table (compact single-line view fitting on screen) */}
          <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="bg-[#1e3a8a] text-[9.5px] font-bold uppercase tracking-wide text-white">
                    <th className="whitespace-nowrap px-2.5 py-2">Stock</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Price</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Ret %</th>
                    <th
                      className="whitespace-nowrap px-1.5 py-2 text-right"
                      title="8% Trailing Stop-Loss ratcheting up from peak closing price since entry"
                    >
                      8% Trail SL
                    </th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Qty</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Cur Val</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Invested</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Realized</th>
                    <th
                      className="whitespace-nowrap px-1.5 py-2 text-right"
                      title="Total Commission + Slippage across this holding's transactions"
                    >
                      Costs
                    </th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Real P/L</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Unreal P/L</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Net P/L</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Wt %</th>
                    <th className="whitespace-nowrap px-1.5 py-2 text-right">Impact</th>
                    <th className="whitespace-nowrap px-2 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loading && summary.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-8 text-center text-slate-400">
                        Loading portfolio &amp; live NSE prices...
                      </td>
                    </tr>
                  ) : summary.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-8 text-center text-slate-400">
                        No holdings yet. Click &quot;Add Stock / Transaction&quot; above to record your first Buy!
                      </td>
                    </tr>
                  ) : (
                    [...summary.holdings]
                      .sort((a, b) => {
                        const aOpen = a.sharesHeld > 0 ? 0 : 1;
                        const bOpen = b.sharesHeld > 0 ? 0 : 1;
                        if (aOpen !== bOpen) return aOpen - bOpen;
                        return b.currentValue - a.currentValue || b.totalInvested - a.totalInvested;
                      })
                      .map((h) => {
                        const isExited = h.sharesHeld <= 0;
                        return (
                      <tr
                        key={h.symbol}
                        onClick={() => openStock(h.symbol, { range: "3M" })}
                        className={`cursor-pointer transition hover:bg-slate-50/90 dark:hover:bg-slate-800/60 ${
                          isExited ? "bg-slate-50/50 dark:bg-slate-900/40" : ""
                        }`}
                      >
                        <td className="whitespace-nowrap px-2.5 py-1.5" title={`${h.name} (NSE:${h.symbol})`}>
                          <div className="flex items-center gap-1">
                            <span className="font-bold text-slate-900 dark:text-white">{h.symbol}</span>
                            {isExited && (
                              <span className="rounded bg-slate-200 px-1 py-0.5 text-[8.5px] font-bold uppercase text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                                Exited
                              </span>
                            )}
                            {h.rsRating !== null && h.rsRating !== undefined && (
                              <span
                                className={`rounded px-1 py-0.5 text-[8.5px] font-bold ${getRsBadgeClass(
                                  h.rsRating
                                )}`}
                              >
                                {h.rsRating}
                              </span>
                            )}
                            <a
                              href={api.getGrowwChartUrl(h.symbol)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={`Open ${h.symbol} on Groww`}
                              className="rounded bg-emerald-50 px-1 py-0.5 text-[8.5px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                            >
                              G
                            </a>
                            <a
                              href={api.getScreenerInUrl(h.symbol)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={`Open ${h.symbol} on Screener.in`}
                              className="rounded bg-indigo-50 px-1 py-0.5 text-[8.5px] font-bold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
                            >
                              S
                            </a>
                          </div>
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right tabular-nums transition-colors duration-300 ${
                            priceFlashBySymbol[h.symbol] === "up"
                              ? "bg-emerald-50/90 dark:bg-emerald-950/50"
                              : priceFlashBySymbol[h.symbol] === "down"
                                ? "bg-rose-50/90 dark:bg-rose-950/50"
                                : ""
                          }`}
                          title={
                            h.priceSource === "groww_live"
                              ? `Live LTP via Groww API${
                                  h.dayChange !== null
                                    ? ` · Today ${h.dayChange >= 0 ? "+" : ""}${h.dayChange.toFixed(2)}`
                                    : ""
                                }`
                              : h.priceSource === "nse"
                                ? "Latest NSE EOD close"
                                : "Manual / cost price"
                          }
                        >
                          <div
                            className={`inline-flex items-center justify-end gap-1 font-semibold transition-colors duration-300 ${
                              priceFlashBySymbol[h.symbol] === "up"
                                ? "text-emerald-700 dark:text-emerald-300"
                                : priceFlashBySymbol[h.symbol] === "down"
                                  ? "text-rose-700 dark:text-rose-300"
                                  : "text-slate-900 dark:text-white"
                            }`}
                          >
                            {h.priceSource === "groww_live" && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            )}
                            <span>{formatInr(h.currentPrice)}</span>
                          </div>
                          {h.dayChangePct !== null && (
                            <div
                              className={`text-[9.5px] font-semibold ${
                                h.dayChangePct >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {formatPct(h.dayChangePct, 2)}
                            </div>
                          )}
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right font-bold tabular-nums ${
                            h.totalReturnPct >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatPct(h.totalReturnPct, 1)}
                        </td>
                        <td
                          className="whitespace-nowrap px-1.5 py-1.5 text-right tabular-nums"
                          title={
                            trailingStopBySymbol[h.symbol]
                              ? `Peak: ${formatInr(trailingStopBySymbol[h.symbol]!.peakSinceEntry)} · ${
                                  trailingStopBySymbol[h.symbol]!.breached
                                    ? "SL Hit!"
                                    : trailingStopBySymbol[h.symbol]!.profitLocked
                                      ? `+${trailingStopBySymbol[h.symbol]!.profitLockedPct.toFixed(1)}% profit locked`
                                      : `+${trailingStopBySymbol[h.symbol]!.bufferPct.toFixed(1)}% buffer`
                                }`
                              : "8% Trailing Stop-Loss"
                          }
                        >
                          {(() => {
                            const tsl = trailingStopBySymbol[h.symbol];
                            if (!tsl || h.sharesHeld <= 0) {
                              return <span className="text-slate-400">—</span>;
                            }
                            return (
                              <span className="inline-flex items-center gap-1">
                                <span
                                  className={`font-semibold ${
                                    tsl.breached
                                      ? "text-rose-600 dark:text-rose-400"
                                      : tsl.profitLocked
                                        ? "text-emerald-700 dark:text-emerald-400"
                                        : "text-violet-700 dark:text-violet-300"
                                  }`}
                                >
                                  {formatInr(tsl.currentTrailingSL)}
                                </span>
                                {tsl.breached && (
                                  <span className="rounded bg-rose-100 px-1 text-[8.5px] font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                    Hit
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="whitespace-nowrap px-1.5 py-1.5 text-right font-semibold tabular-nums">
                          {h.sharesHeld.toLocaleString("en-IN")}
                        </td>
                        <td className="whitespace-nowrap px-1.5 py-1.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatInr(h.currentValue)}
                        </td>
                        <td className="whitespace-nowrap px-1.5 py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatInr(h.totalInvested)}
                        </td>
                        <td className="whitespace-nowrap px-1.5 py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatInr(h.realizedAmount)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right tabular-nums ${
                            h.totalTradingCosts > 0
                              ? "font-semibold text-amber-600 dark:text-amber-400"
                              : "text-slate-400"
                          }`}
                          title={
                            h.totalTradingCosts > 0
                              ? `Commission: ${formatInr(h.totalCommission)} · Slippage: ${formatInr(h.totalSlippage)} (${h.tradingCostsPctOfPortfolio.toFixed(2)}% of portfolio)`
                              : "No commission or slippage logged"
                          }
                        >
                          {h.totalTradingCosts > 0 ? formatInr(h.totalTradingCosts) : "—"}
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right font-semibold tabular-nums ${
                            h.realizedPL > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : h.realizedPL < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-400"
                          }`}
                        >
                          {formatSignedInr(h.realizedPL)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right font-semibold tabular-nums ${
                            h.unrealizedPL > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : h.unrealizedPL < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-400"
                          }`}
                        >
                          {formatSignedInr(h.unrealizedPL)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right font-bold tabular-nums ${
                            h.netTotalPL >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatSignedInr(h.netTotalPL)}
                        </td>
                        <td className="whitespace-nowrap px-1.5 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                          {h.pctOfTotalValue.toFixed(1)}%
                        </td>
                        <td
                          className={`whitespace-nowrap px-1.5 py-1.5 text-right font-semibold tabular-nums ${
                            h.portfolioImpactPct >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatPct(h.portfolioImpactPct, 1)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right">
                          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => openStock(h.symbol, { range: "3M" })}
                              title={`Open ${h.symbol} chart with entry & exit markers`}
                              className="inline-flex items-center rounded bg-blue-50 p-1 text-[#1e3a8a] hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300"
                            >
                              <LineChart className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openTransactionModal({
                                  symbol: h.symbol,
                                  name: h.name,
                                  action: "Buy",
                                  price: h.currentPrice,
                                })
                              }
                              title={`Buy ${h.symbol}`}
                              className="rounded bg-emerald-50 px-1 py-0.5 text-[9.5px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                            >
                              +B
                            </button>
                            {h.sharesHeld > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  openTransactionModal({
                                    symbol: h.symbol,
                                    name: h.name,
                                    action: "Sell",
                                    price: h.currentPrice,
                                  })
                                }
                                title={`Sell ${h.symbol}`}
                                className="rounded bg-rose-50 px-1 py-0.5 text-[9.5px] font-bold text-rose-700 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300"
                              >
                                -S
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                        );
                      })
                  )}
                </tbody>
                {summary.holdings.length > 0 && (
                  <tfoot>
                    <tr className="bg-[#1e3a8a] text-[11px] font-bold text-white">
                      <td className="whitespace-nowrap px-2.5 py-2">
                        Total{" "}
                        <span className="font-normal opacity-80">
                          ({summary.holdings.filter((h) => h.sharesHeld > 0).length}O ·{" "}
                          {summary.holdings.filter((h) => h.sharesHeld <= 0).length}E)
                        </span>
                      </td>
                      <td className="px-1.5 py-2" />
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatPct(summary.totals.overallReturnPct, 1)}
                      </td>
                      <td className="px-1.5 py-2" />
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {summary.totals.totalShares.toLocaleString("en-IN")}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatInr(summary.totals.totalPortfolioValue)}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatInr(summary.totals.totalInvested)}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatInr(summary.totals.totalRealizedAmount)}
                      </td>
                      <td
                        className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums text-amber-200"
                        title={`Commission: ${formatInr(summary.totals.totalCommission)} · Slippage: ${formatInr(summary.totals.totalSlippage)}`}
                      >
                        {summary.totals.totalTradingCosts > 0
                          ? formatInr(summary.totals.totalTradingCosts)
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatSignedInr(summary.totals.netRealizedPL)}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatSignedInr(summary.totals.netUnrealizedPL)}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatSignedInr(summary.totals.netTotalPL)}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">100%</td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums">
                        {formatPct(summary.totals.overallReturnPct, 1)}
                      </td>
                      <td className="px-2 py-2" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* Bottom Row: Portfolio Edge Metrics + Weight Allocation */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Portfolio Edge Card (exact match to Excel Rows 30-38) */}
            <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Portfolio Edge Metrics</h2>
                  <p className="text-[11px] text-slate-500">
                    Edge = (Win % ÷ Loss %) × (Avg Win ÷ Avg Loss)
                  </p>
                </div>
                <span
                  className={`rounded-lg px-2.5 py-1 text-sm font-extrabold tabular-nums ${
                    summary.edge.portfolioEdge >= 1
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                  }`}
                >
                  Edge {summary.edge.portfolioEdge.toFixed(2)}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                {[
                  { label: "Winning Holdings", value: String(summary.edge.winningHoldings) },
                  { label: "Losing Holdings", value: String(summary.edge.losingHoldings) },
                  { label: "Win %", value: `${(summary.edge.winPct * 100).toFixed(1)}%` },
                  { label: "Loss %", value: `${(summary.edge.lossPct * 100).toFixed(1)}%` },
                  { label: "Average Win", value: formatInr(summary.edge.avgWin) },
                  { label: "Average Loss", value: formatInr(summary.edge.avgLoss) },
                  { label: "Win/Loss Ratio", value: summary.edge.winLossRatio.toFixed(2) },
                  { label: "Portfolio Edge", value: summary.edge.portfolioEdge.toFixed(2) },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="text-[10px] font-medium text-slate-500">{m.label}</div>
                    <div className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {m.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Allocation Breakdown Card */}
            <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Allocation by Holding</h2>
                  <p className="text-[11px] text-slate-500">
                    Share of current market value ({formatInr(summary.totals.totalPortfolioValue)})
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                {[...summary.holdings]
                  .sort((a, b) => b.pctOfTotalValue - a.pctOfTotalValue)
                  .map((h) => (
                    <div key={h.symbol} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">{h.name}</span>
                          <span className="font-mono text-[10px] text-slate-400">{h.symbol}</span>
                        </div>
                        <div className="flex items-center gap-3 tabular-nums">
                          <span
                            className={`text-[11px] font-semibold ${
                              h.totalReturnPct >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {formatPct(h.totalReturnPct)}
                          </span>
                          <span className="w-12 text-right font-bold text-slate-900 dark:text-white">
                            {h.pctOfTotalValue.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${
                            h.pctOfTotalValue > portfolio.riskSettings.maxPositionAllocPct
                              ? "bg-amber-500"
                              : "bg-[#25489c]"
                          }`}
                          style={{ width: `${Math.min(100, h.pctOfTotalValue)}%` }}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TRANSACTIONS LEDGER */}
      {tab === "transactions" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={ledgerSymbolFilter}
                onChange={(e) => setLedgerSymbolFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold outline-none dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="ALL">All Holdings</option>
                {summary.holdings.map((h) => (
                  <option key={h.symbol} value={h.symbol}>
                    {h.name} ({h.symbol})
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                {(["ALL", "Buy", "Sell"] as const).map((a) => (
                  <button
                    key={a}
                    onClick={() => setLedgerActionFilter(a)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                      ledgerActionFilter === a
                        ? "bg-[#1e3a8a] text-white"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/60">
                <span className="text-slate-500">Comm:</span>
                <span className="font-bold tabular-nums text-slate-800 dark:text-slate-100">
                  {formatInr(filteredLedgerCosts.commission)}
                </span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="text-slate-500">Slip:</span>
                <span className="font-bold tabular-nums text-slate-800 dark:text-slate-100">
                  {formatInr(filteredLedgerCosts.slippage)}
                </span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="text-slate-500">Total:</span>
                <span className="font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  {formatInr(filteredLedgerCosts.total)}
                  {filteredLedgerCosts.pctOfPortfolio !== null
                    ? ` (${filteredLedgerCosts.pctOfPortfolio.toFixed(2)}% of port.)`
                    : ""}
                </span>
              </div>

              <button
                type="button"
                onClick={() => openTransactionModal({ action: "Buy" })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af]"
              >
                <Plus className="h-3.5 w-3.5" />
                Log Buy / Sell
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-3 py-3">Stock</th>
                    <th className="px-3 py-3">Action</th>
                    <th className="px-3 py-3 text-right">Shares</th>
                    <th className="px-3 py-3 text-right">Price (₹)</th>
                    <th className="px-3 py-3 text-right">Commission</th>
                    <th className="px-3 py-3 text-right">Slippage</th>
                    <th className="px-3 py-3 text-right">Net Amount (₹)</th>
                    <th className="px-3 py-3">Notes</th>
                    <th className="px-4 py-3 text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-400">
                        No transactions match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredTransactions.map((tx) => {
                      const gross = getTransactionGrossAmount(tx);
                      const resolved = resolveTransactionCosts(tx, costSettings);
                      const comm = resolved.commission;
                      const slip = resolved.slippage;
                      const totalCost = resolved.totalCost;
                      const netAmt = getTransactionNetAmount(tx, costSettings);
                      const commPct = gross > 0 ? (comm / gross) * 100 : 0;
                      const slipPct = gross > 0 ? (slip / gross) * 100 : 0;
                      const commTooltip = resolved.breakdown
                        ? `Auto Groww NSE Delivery · Brokerage ${formatInr(resolved.breakdown.brokerage)} · STT ${formatInr(resolved.breakdown.stt)} · Exch/SEBI/IPFT ${formatInr(resolved.breakdown.exchangeTxn + resolved.breakdown.sebi + resolved.breakdown.ipft)}${resolved.breakdown.stampDuty > 0 ? ` · Stamp ${formatInr(resolved.breakdown.stampDuty)}` : ""}${resolved.breakdown.dpCharges > 0 ? ` · DP ${formatInr(resolved.breakdown.dpCharges)}` : ""} · GST ${formatInr(resolved.breakdown.gst)}`
                        : hasManualCost(tx.commission)
                          ? "Manual commission override"
                          : "No commission";
                      const slipTooltip = resolved.slippageIsAuto
                        ? `Auto slippage (${costSettings.defaultSlippagePct}% of gross trade value)`
                        : hasManualCost(tx.slippage)
                          ? "Manual slippage override"
                          : "No slippage";

                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {tx.date}
                          </td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => openStock(tx.symbol, { range: "3M" })}
                              title={`View ${tx.symbol} chart with entry & exit markers`}
                              className="inline-flex items-center gap-1.5 text-left hover:underline"
                            >
                              <LineChart className="h-3.5 w-3.5 text-[#1e3a8a] dark:text-blue-400" />
                              <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{tx.symbol}</span>
                              <span className="text-slate-500">{tx.name}</span>
                            </button>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                tx.action === "Buy"
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                              }`}
                            >
                              {tx.action === "Buy" ? (
                                <ArrowDownLeft className="h-3 w-3" />
                              ) : (
                                <ArrowUpRight className="h-3 w-3" />
                              )}
                              {tx.action}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                            {tx.shares.toLocaleString("en-IN")}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatInr(tx.price)}</td>
                          <td
                            className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                            title={commTooltip}
                          >
                            {comm > 0 ? (
                              <div>
                                <div className="inline-flex items-center justify-end gap-1 font-semibold text-amber-700 dark:text-amber-300">
                                  {resolved.commissionIsAuto && (
                                    <span className="rounded bg-blue-50 px-1 py-0.2 text-[8.5px] font-bold uppercase text-[#1e3a8a] dark:bg-blue-950/70 dark:text-blue-300">
                                      Auto
                                    </span>
                                  )}
                                  <span>{formatInr(comm)}</span>
                                </div>
                                <div className="text-[10px] text-slate-400">{commPct.toFixed(2)}%</div>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td
                            className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                            title={slipTooltip}
                          >
                            {slip > 0 ? (
                              <div>
                                <div className="inline-flex items-center justify-end gap-1 font-semibold text-amber-700 dark:text-amber-300">
                                  {resolved.slippageIsAuto && (
                                    <span className="rounded bg-blue-50 px-1 py-0.2 text-[8.5px] font-bold uppercase text-[#1e3a8a] dark:bg-blue-950/70 dark:text-blue-300">
                                      Auto
                                    </span>
                                  )}
                                  <span>{formatInr(slip)}</span>
                                </div>
                                <div className="text-[10px] text-slate-400">{slipPct.toFixed(2)}%</div>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            <div className="font-bold text-slate-900 dark:text-white">
                              {formatInr(netAmt)}
                            </div>
                            {totalCost > 0 && (
                              <div className="text-[10px] text-slate-400">
                                Gross {formatInr(gross)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-500">{tx.notes || "—"}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditTransactionModal(tx)}
                                title="Edit transaction (override commission, slippage, price, shares)"
                                className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-[#1e3a8a] dark:hover:bg-blue-950 dark:hover:text-blue-300"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTransaction(tx.id)}
                                title="Delete transaction"
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: POSITION SIZING & RISK */}
      {tab === "sizing" && (
        <PositionSizeCalculator
          summary={summary}
          riskSettings={portfolio.riskSettings}
          liveQuotes={liveQuotes}
          onUpdateRiskSettings={handleUpdateRiskSettings}
          onLogPlannedBuy={(prefill) =>
            openTransactionModal({
              symbol: prefill.symbol,
              name: prefill.name,
              action: "Buy",
              shares: prefill.shares,
              price: prefill.price,
            })
          }
        />
      )}

      {/* ADD / EDIT TRANSACTION MODAL */}
      {txModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
          onClick={() => {
            setTxModalOpen(false);
            setEditingTxId(null);
          }}
        >
          <div
            className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editingTxId ? "Edit Portfolio Transaction" : "Record Portfolio Transaction"}
              </h2>
              <button
                onClick={() => {
                  setTxModalOpen(false);
                  setEditingTxId(null);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitTransaction} className="mt-4 space-y-4">
              {/* Buy / Sell toggle */}
              <div className="grid grid-cols-2 gap-2">
                {(["Buy", "Sell"] as const).map((act) => (
                  <button
                    key={act}
                    type="button"
                    onClick={() => setTxAction(act)}
                    className={`rounded-lg py-2 text-xs font-bold transition ${
                      txAction === act
                        ? act === "Buy"
                          ? "bg-emerald-600 text-white shadow-sm"
                          : "bg-rose-600 text-white shadow-sm"
                        : "border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {act} Stock
                  </button>
                ))}
              </div>

              {/* NSE Symbol Autocomplete */}
              <div className="relative">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  NSE Ticker Symbol
                </label>
                <input
                  type="text"
                  required
                  value={txSymbol}
                  onChange={(e) => {
                    setTxSymbol(e.target.value.toUpperCase());
                    setShowTxSuggest(true);
                  }}
                  onFocus={() => setShowTxSuggest(true)}
                  onBlur={() => setTimeout(() => setShowTxSuggest(false), 180)}
                  placeholder="e.g. SHADOWFAX, RELIANCE, CUPID"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold uppercase outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                />
                {showTxSuggest && txSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    {txSuggestions.map((q) => (
                      <button
                        key={q.symbol}
                        type="button"
                        onMouseDown={() => {
                          setTxSymbol(q.symbol);
                          setTxName(q.company_name || q.symbol);
                          if (q.close && q.close > 0) setTxPrice(q.close.toFixed(2));
                          setShowTxSuggest(false);
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <div className="min-w-0 pr-2">
                          <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{q.symbol}</span>
                          <span className="ml-1.5 truncate text-[11px] text-slate-500">
                            {q.company_name}
                          </span>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums">{formatInr(q.close)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={txName}
                    onChange={(e) => setTxName(e.target.value)}
                    placeholder="e.g. Shadowfax"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Transaction Date
                  </label>
                  <input
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    No. of Shares
                  </label>
                  <input
                    type="number"
                    required
                    min="0.001"
                    step="any"
                    value={txShares}
                    onChange={(e) => setTxShares(e.target.value)}
                    placeholder="e.g. 25"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Price per Share (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={txPrice}
                    onChange={(e) => setTxPrice(e.target.value)}
                    placeholder="e.g. 315.50"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Commission & Slippage inputs with per-field ₹ / % toggles + Auto fallback */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Commission
                      </label>
                      {txCommission.trim() !== "" && costSettings.autoCalculateCommission && (
                        <button
                          type="button"
                          onClick={() => setTxCommission("")}
                          className="text-[9.5px] font-semibold text-[#1e3a8a] hover:underline dark:text-blue-400"
                        >
                          Use Auto
                        </button>
                      )}
                    </div>
                    <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800">
                      {(["inr", "pct"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => switchCostInputMode("commission", m)}
                          className={`rounded px-1.5 py-0.5 transition ${
                            txCommissionMode === m
                              ? "bg-[#1e3a8a] text-white"
                              : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
                          }`}
                        >
                          {m === "inr" ? "₹" : "%"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={txCommission}
                    onChange={(e) => setTxCommission(e.target.value)}
                    placeholder={
                      costSettings.autoCalculateCommission
                        ? txAmountPreview > 0
                          ? `Auto: ${
                              txCommissionMode === "inr"
                                ? autoCommissionPreview.total.toFixed(2)
                                : ((autoCommissionPreview.total / txAmountPreview) * 100).toFixed(2)
                            }`
                          : "Auto (Groww fees)"
                        : txCommissionMode === "inr"
                          ? "e.g. 45.00"
                          : "e.g. 0.15"
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <div className="mt-1 text-[10px] tabular-nums text-slate-400">
                    {txCommissionIsAutoPreview
                      ? `Auto Groww: ${formatInr(txCommissionInrPreview)} (${((txCommissionInrPreview / txAmountPreview) * 100).toFixed(2)}%)`
                      : txCommission.trim() !== "" && txCommissionMode === "pct"
                        ? `= ${formatInr(txCommissionInrPreview)}`
                        : txCommission.trim() !== "" && txAmountPreview > 0
                          ? `= ${((txCommissionInrPreview / txAmountPreview) * 100).toFixed(2)}% of trade`
                          : "Leave blank for Auto Groww fees"}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Slippage
                      </label>
                      {txSlippage.trim() !== "" && costSettings.autoCalculateSlippage && (
                        <button
                          type="button"
                          onClick={() => setTxSlippage("")}
                          className="text-[9.5px] font-semibold text-[#1e3a8a] hover:underline dark:text-blue-400"
                        >
                          Use Auto
                        </button>
                      )}
                    </div>
                    <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800">
                      {(["inr", "pct"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => switchCostInputMode("slippage", m)}
                          className={`rounded px-1.5 py-0.5 transition ${
                            txSlippageMode === m
                              ? "bg-[#1e3a8a] text-white"
                              : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
                          }`}
                        >
                          {m === "inr" ? "₹" : "%"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={txSlippage}
                    onChange={(e) => setTxSlippage(e.target.value)}
                    placeholder={
                      costSettings.autoCalculateSlippage
                        ? txAmountPreview > 0
                          ? `Auto: ${
                              txSlippageMode === "inr"
                                ? autoSlippagePreview.toFixed(2)
                                : costSettings.defaultSlippagePct.toFixed(2)
                            }`
                          : `Auto (${costSettings.defaultSlippagePct}%)`
                        : txSlippageMode === "inr"
                          ? "e.g. 30.00"
                          : "e.g. 0.10"
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <div className="mt-1 text-[10px] tabular-nums text-slate-400">
                    {txSlippageIsAutoPreview
                      ? `Auto ${costSettings.defaultSlippagePct}%: ${formatInr(txSlippageInrPreview)}`
                      : txSlippage.trim() !== "" && txSlippageMode === "pct"
                        ? `= ${formatInr(txSlippageInrPreview)}`
                        : txSlippage.trim() !== "" && txAmountPreview > 0
                          ? `= ${((txSlippageInrPreview / txAmountPreview) * 100).toFixed(2)}% of trade`
                          : `Leave blank for Auto (${costSettings.defaultSlippagePct}%)`}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={txNotes}
                  onChange={(e) => setTxNotes(e.target.value)}
                  placeholder="e.g. Breakout add-on / Partial profit booking"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="space-y-1.5 rounded-lg bg-slate-50 px-3 py-2.5 text-xs dark:bg-slate-800/60">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Gross Trade Value</span>
                  <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    {formatInr(txAmountPreview)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Commission + Slippage</span>
                  <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    {txTotalCostPreview > 0
                      ? `${formatInr(txTotalCostPreview)} (${txTotalCostPctPreview.toFixed(2)}%)`
                      : "₹0.00"}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    {txAction === "Buy" ? "Net Buy Outflow" : "Net Sell Proceeds"}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatInr(txNetAmountPreview)}
                  </span>
                </div>
              </div>

              {txError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">
                  {txError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setTxModalOpen(false);
                    setEditingTxId(null);
                  }}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={txSaving}
                  className="rounded-lg bg-[#1e3a8a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                >
                  {txSaving
                    ? "Saving..."
                    : editingTxId
                      ? "Update Transaction"
                      : `Save ${txAction}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* GROWW LIVE API & HISTORICAL CSV SYNC MODAL */}
      <GrowwSyncModal
        open={growwModalOpen}
        onClose={() => setGrowwModalOpen(false)}
        liveQuotes={liveQuotes}
        onPortfolioUpdated={(next) => {
          setPortfolio(next);
          saveLocalBackup(next);
        }}
        onGrowwConnected={() => {
          fetchGrowwLivePrices({ mode: "full", forceRefresh: true });
          if (chartRange === "1D") fetchIntradayCandles(true);
        }}
      />
    </div>
  );
}

