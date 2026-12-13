"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Briefcase,
  Calculator,
  Cloud,
  CloudOff,
  ExternalLink,
  History,
  LineChart,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatInr, formatPct, getRsBadgeClass } from "@/lib/format";
import {
  computePortfolioSummary,
  computeTrailingStopMetrics,
  INITIAL_PORTFOLIO_DATA,
  LS_PORTFOLIO_KEY,
  notifyPortfolioUpdated,
  type LiveStockQuote,
  type PortfolioData,
  type PortfolioRiskSettings,
  type TrailingStopResult,
  type TransactionAction,
} from "@/lib/portfolio";
import { GrowwSyncModal } from "@/components/portfolio/GrowwSyncModal";
import { PositionSizeCalculator } from "@/components/portfolio/PositionSizeCalculator";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";

type ActiveTab = "summary" | "transactions" | "sizing";

function formatSignedInr(val: number): string {
  if (Math.abs(val) < 0.005) return "—";
  if (val < 0) return `(${formatInr(Math.abs(val))})`;
  return formatInr(val);
}

export default function PortfolioPage() {
  const { openStock } = useStockDrawer();

  const [tab, setTab] = useState<ActiveTab>("summary");
  const [portfolio, setPortfolio] = useState<PortfolioData>(INITIAL_PORTFOLIO_DATA);
  const [liveQuotes, setLiveQuotes] = useState<Record<string, LiveStockQuote>>({});
  const [stockSeriesBySymbol, setStockSeriesBySymbol] = useState<
    Record<string, Array<{ date: string; close: number | null }>>
  >({});
  const [storageMode, setStorageMode] = useState<"cloud" | "local" | "none" | null>(null);
  const [loading, setLoading] = useState(true);

  // Transaction Modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [growwModalOpen, setGrowwModalOpen] = useState(false);
  const [txSymbol, setTxSymbol] = useState("");
  const [txName, setTxName] = useState("");
  const [txAction, setTxAction] = useState<TransactionAction>("Buy");
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txShares, setTxShares] = useState("");
  const [txPrice, setTxPrice] = useState("");
  const [txNotes, setTxNotes] = useState("");
  const [txError, setTxError] = useState<string | null>(null);
  const [txSaving, setTxSaving] = useState(false);
  const [showTxSuggest, setShowTxSuggest] = useState(false);

  // Transaction Ledger Filters
  const [ledgerSymbolFilter, setLedgerSymbolFilter] = useState("ALL");
  const [ledgerActionFilter, setLedgerActionFilter] = useState<"ALL" | "Buy" | "Sell">("ALL");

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

      setLiveQuotes(quotesMap);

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

  const summary = useMemo(
    () => computePortfolioSummary(portfolio, liveQuotes),
    [portfolio, liveQuotes]
  );

  // Fetch 1Y daily price history once per portfolio symbol so we can compute exact Peak & 5% Trailing SL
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

  const trailingStopBySymbol = useMemo(() => {
    const out: Record<string, TrailingStopResult | null> = {};
    for (const h of summary.holdings) {
      const txs = (portfolio.transactions || []).filter(
        (t) => t.symbol.trim().toUpperCase() === h.symbol
      );
      const ser = stockSeriesBySymbol[h.symbol] || [];
      out[h.symbol] = computeTrailingStopMetrics(ser, txs, 5, h.currentPrice);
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
    setTxError(null);
    setTxSymbol(prefill?.symbol || "");
    setTxName(prefill?.name || "");
    setTxAction(prefill?.action || "Buy");
    setTxDate(new Date().toISOString().slice(0, 10));
    setTxShares(prefill?.shares ? String(prefill.shares) : "");
    setTxPrice(prefill?.price ? String(prefill.price) : "");
    setTxNotes("");
    setTxModalOpen(true);
  };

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

    // Warn/guard if trying to sell more shares than currently held
    if (txAction === "Sell") {
      const existing = summary.holdings.find((h) => h.symbol === sym);
      const held = existing?.sharesHeld ?? 0;
      if (shares > held) {
        setTxError(`You only hold ${held} shares of ${sym}. Cannot sell ${shares}.`);
        return;
      }
    }

    setTxSaving(true);
    setTxError(null);
    const displayName = txName.trim() || liveQuotes[sym]?.company_name || sym;

    try {
      const res = await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_transaction",
          symbol: sym,
          name: displayName,
          txAction,
          date: txDate,
          shares,
          price,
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
          return;
        }
      }
      // Browser-only fallback
      const next: PortfolioData = {
        ...portfolio,
        transactions: [
          ...portfolio.transactions,
          {
            id: `tx_${Date.now()}`,
            symbol: sym,
            name: displayName,
            date: txDate,
            action: txAction,
            shares,
            price,
            ...(txNotes.trim() ? { notes: txNotes.trim() } : {}),
          },
        ],
        manualPrices: { ...portfolio.manualPrices, [sym]: portfolio.manualPrices[sym] || price },
      };
      setPortfolio(next);
      saveLocalBackup(next);
      setTxModalOpen(false);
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

  const filteredTransactions = useMemo(() => {
    return [...portfolio.transactions]
      .filter((t) => {
        if (ledgerSymbolFilter !== "ALL" && t.symbol !== ledgerSymbolFilter) return false;
        if (ledgerActionFilter !== "ALL" && t.action !== ledgerActionFilter) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [portfolio.transactions, ledgerSymbolFilter, ledgerActionFilter]);

  const txAmountPreview = (Number(txShares) || 0) * (Number(txPrice) || 0);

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
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Consolidated multi-asset performance, realized &amp; unrealized P/L, transaction monitor &amp; position sizing calculator
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGrowwModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 shadow-sm transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync Groww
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
          {/* Top 6 KPI Cards (exact match to Excel Portfolio Summary rows 3-5) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Total Portfolio Value
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(summary.totals.totalPortfolioValue)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Current Market Value</div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Total Invested
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(summary.totals.totalInvested)}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">Total Invested Capital</div>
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
              <div className="mt-1 text-[11px] text-slate-400">Booked Gains / Losses</div>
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
              <div className="mt-1 text-[11px] text-slate-400">Open Position Gains</div>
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
              <div className="mt-1 text-[11px] text-slate-400">Total Portfolio ROI</div>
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
          </div>

          {/* Holdings Summary Table (exact columns from Excel Portfolio Summary) */}
          <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-[#1e3a8a] text-[10px] font-bold uppercase tracking-wider text-white">
                    <th className="px-3.5 py-3">Investment</th>
                    <th className="px-2.5 py-3 text-right">Current Price</th>
                    <th className="px-2.5 py-3 text-right">{portfolio.riskSettings.maxRiskPerTradePct}% Stop Loss</th>
                    <th
                      className="px-2.5 py-3 text-right"
                      title="5% Trailing Stop-Loss ratcheting up from peak closing price since entry"
                    >
                      5% Trail SL
                    </th>
                    <th className="px-2.5 py-3 text-right">Shares</th>
                    <th className="px-2.5 py-3 text-right">Current Value</th>
                    <th className="px-2.5 py-3 text-right">Total Invested</th>
                    <th className="px-2.5 py-3 text-right">Realized Amt</th>
                    <th className="px-2.5 py-3 text-right">Realized P/L</th>
                    <th className="px-2.5 py-3 text-right">Unrealized P/L</th>
                    <th className="px-2.5 py-3 text-right">Net Total P/L</th>
                    <th className="px-2.5 py-3 text-right">Return %</th>
                    <th className="px-2.5 py-3 text-right">% Value</th>
                    <th className="px-2.5 py-3 text-right">Impact %</th>
                    <th className="px-3 py-3 text-right">Trade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loading && summary.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-10 text-center text-slate-400">
                        Loading portfolio &amp; live NSE prices...
                      </td>
                    </tr>
                  ) : summary.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-10 text-center text-slate-400">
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
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-slate-900 dark:text-white">{h.name}</span>
                            {isExited && (
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                                Exited
                              </span>
                            )}
                            {h.rsRating !== null && h.rsRating !== undefined && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${getRsBadgeClass(
                                  h.rsRating
                                )}`}
                              >
                                RS {h.rsRating}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px]">
                            <span className="font-mono font-semibold text-[#1e3a8a] dark:text-blue-400">
                              NSE:{h.symbol}
                            </span>
                            <a
                              href={api.getGrowwChartUrl(h.symbol)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                            >
                              G
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                            <a
                              href={api.getScreenerInUrl(h.symbol)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
                            >
                              S
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatInr(h.currentPrice)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {h.stopLoss2Pct !== null ? formatInr(h.stopLoss2Pct) : "—"}
                        </td>
                        <td
                          className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums"
                          title={
                            trailingStopBySymbol[h.symbol]
                              ? `Peak since entry: ${formatInr(trailingStopBySymbol[h.symbol]!.peakSinceEntry)} · 5% below peak`
                              : "5% Trailing Stop-Loss"
                          }
                        >
                          {(() => {
                            const tsl = trailingStopBySymbol[h.symbol];
                            if (!tsl || h.sharesHeld <= 0) {
                              return <span className="text-slate-400">—</span>;
                            }
                            return (
                              <div className="flex flex-col items-end leading-tight">
                                <span
                                  className={`font-semibold ${
                                    tsl.breached
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-violet-700 dark:text-violet-300"
                                  }`}
                                >
                                  {formatInr(tsl.currentTrailingSL)}
                                </span>
                                <span
                                  className={`mt-0.5 rounded px-1 py-0.5 text-[9px] font-bold ${
                                    tsl.breached
                                      ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                      : tsl.profitLocked
                                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                  }`}
                                >
                                  {tsl.breached
                                    ? "SL Hit"
                                    : tsl.profitLocked
                                      ? `+${tsl.profitLockedPct.toFixed(1)}% locked`
                                      : `+${tsl.bufferPct.toFixed(1)}% buf`}
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums">
                          {h.sharesHeld.toLocaleString("en-IN")}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatInr(h.currentValue)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatInr(h.totalInvested)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatInr(h.realizedAmount)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums ${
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
                          className={`whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums ${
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
                          className={`whitespace-nowrap px-2.5 py-2.5 text-right font-bold tabular-nums ${
                            h.netTotalPL >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatSignedInr(h.netTotalPL)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-2.5 py-2.5 text-right font-bold tabular-nums ${
                            h.totalReturnPct >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatPct(h.totalReturnPct)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                          {h.pctOfTotalValue.toFixed(2)}%
                        </td>
                        <td
                          className={`whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums ${
                            h.portfolioImpactPct >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {formatPct(h.portfolioImpactPct)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => openStock(h.symbol, { range: "3M" })}
                              title={`Open ${h.symbol} chart with Buy/Sell entry & exit markers`}
                              className="inline-flex items-center gap-1 rounded bg-blue-50 px-1.5 py-1 text-[10px] font-bold text-[#1e3a8a] hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300"
                            >
                              <LineChart className="h-3 w-3" />
                              Chart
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
                              className="rounded bg-emerald-50 px-1.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                            >
                              +Buy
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
                                className="rounded bg-rose-50 px-1.5 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300"
                              >
                                -Sell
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
                    <tr className="bg-[#1e3a8a] text-xs font-bold text-white">
                      <td className="px-3.5 py-3">
                        Total Portfolio{" "}
                        <span className="ml-1.5 font-normal opacity-80">
                          ({summary.holdings.filter((h) => h.sharesHeld > 0).length} Open ·{" "}
                          {summary.holdings.filter((h) => h.sharesHeld <= 0).length} Exited)
                        </span>
                      </td>
                      <td className="px-2.5 py-3" />
                      <td className="px-2.5 py-3" />
                      <td className="px-2.5 py-3" />
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {summary.totals.totalShares.toLocaleString("en-IN")}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatInr(summary.totals.totalPortfolioValue)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatInr(summary.totals.totalInvested)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatInr(summary.totals.totalRealizedAmount)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatSignedInr(summary.totals.netRealizedPL)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatSignedInr(summary.totals.netUnrealizedPL)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatSignedInr(summary.totals.netTotalPL)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatPct(summary.totals.overallReturnPct)}
                      </td>
                      <td className="px-2.5 py-3 text-right tabular-nums">100.00%</td>
                      <td className="px-2.5 py-3 text-right tabular-nums">
                        {formatPct(summary.totals.overallReturnPct)}
                      </td>
                      <td className="px-3 py-3" />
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

            <button
              type="button"
              onClick={() => openTransactionModal({ action: "Buy" })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af]"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Buy / Sell
            </button>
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
                    <th className="px-3 py-3 text-right">Total Amount (₹)</th>
                    <th className="px-3 py-3">Notes</th>
                    <th className="px-4 py-3 text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        No transactions match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredTransactions.map((tx) => (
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
                        <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatInr(tx.shares * tx.price)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{tx.notes || "—"}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteTransaction(tx.id)}
                            title="Delete transaction"
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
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

      {/* ADD / BUY / SELL TRANSACTION MODAL */}
      {txModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
          onClick={() => setTxModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Record Portfolio Transaction
              </h2>
              <button
                onClick={() => setTxModalOpen(false)}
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
                    min="1"
                    step="1"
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

              <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60">
                <span className="text-slate-500">Transaction Value</span>
                <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {formatInr(txAmountPreview)}
                </span>
              </div>

              {txError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">
                  {txError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTxModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={txSaving}
                  className="rounded-lg bg-[#1e3a8a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                >
                  {txSaving ? "Saving..." : `Save ${txAction}`}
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
      />
    </div>
  );
}

