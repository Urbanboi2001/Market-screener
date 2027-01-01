"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Camera,
  Cloud,
  Download,
  FileText,
  HardDrive,
  Loader2,
  Plus,
  Search,
  Star,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { TradeJournalDrawer } from "@/components/journal/TradeJournalDrawer";
import { api } from "@/lib/api";
import { formatInr, formatPct, formatShortDate, getRsBadgeClass } from "@/lib/format";
import {
  computeTradeRMultiple,
  EMPTY_JOURNAL_DATA,
  fetchJournalData,
  fetchScreenshotDataUrl,
  groupTransactionsIntoTrades,
  LS_JOURNAL_KEY,
  SETUP_PRESETS,
  type JournalStoreData,
  type TradeCycle,
  type TradeJournalEntry,
} from "@/lib/journal";
import {
  fetchPortfolioData,
  INITIAL_PORTFOLIO_DATA,
  notifyPortfolioUpdated,
  PORTFOLIO_UPDATED_EVENT,
  type LiveStockQuote,
  type PortfolioData,
} from "@/lib/portfolio";

type StatusFilter = "all" | "closed" | "open";
type OutcomeFilter = "all" | "winners" | "losers";
type SortMode = "latest" | "return_desc" | "return_asc" | "pl_desc" | "hold_desc";

export default function TradingJournalPage() {
  const [portfolio, setPortfolio] = useState<PortfolioData>(INITIAL_PORTFOLIO_DATA);
  const [liveQuotes, setLiveQuotes] = useState<Record<string, LiveStockQuote>>({});
  const [journal, setJournal] = useState<JournalStoreData>(EMPTY_JOURNAL_DATA);
  const [storageMode, setStorageMode] = useState<string>("cloud");
  const [loading, setLoading] = useState(true);

  // Thumbnail cache for cards
  const [thumbMap, setThumbMap] = useState<Record<string, string>>({});

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>("all");
  const [setupFilter, setSetupFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("latest");

  // Active drawer trade
  const [selectedTradeKey, setSelectedTradeKey] = useState<string | null>(null);

  // Quick "Log New Trade" modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({
    symbol: "",
    name: "",
    txAction: "Buy" as "Buy" | "Sell",
    date: new Date().toISOString().slice(0, 10),
    shares: "",
    price: "",
    commission: "",
    commissionMode: "inr" as "inr" | "pct",
    slippage: "",
    slippageMode: "inr" as "inr" | "pct",
    notes: "",
  });
  const [addingTrade, setAddingTrade] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [pfData, jRes, screenerRes] = await Promise.all([
        fetchPortfolioData(),
        fetchJournalData(),
        api.getScreener({ page: 1, page_size: 3000, sort_by: "rs_rating", sort_dir: "desc" }).catch(() => null),
      ]);
      setPortfolio(pfData);
      setJournal(jRes.journal);
      setStorageMode(jRes.storage);

      if (screenerRes?.items) {
        const qMap: Record<string, LiveStockQuote> = {};
        for (const item of screenerRes.items) {
          qMap[item.symbol.toUpperCase()] = {
            symbol: item.symbol,
            company_name: item.company_name,
            close: item.close,
            rs_rating: item.rs_rating,
            mansfield_rs: item.mansfield_rs,
            pe_ratio: item.pe_ratio,
            industry: item.industry,
          };
        }
        setLiveQuotes(qMap);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const onPfUpdate = () => {
      fetchPortfolioData().then(setPortfolio).catch(() => {});
    };
    window.addEventListener(PORTFOLIO_UPDATED_EVENT, onPfUpdate);
    return () => window.removeEventListener(PORTFOLIO_UPDATED_EVENT, onPfUpdate);
  }, [loadAll]);

  const trades = useMemo(
    () =>
      groupTransactionsIntoTrades(
        portfolio.transactions,
        liveQuotes,
        portfolio.manualPrices,
        portfolio.costSettings
      ),
    [portfolio.transactions, liveQuotes, portfolio.manualPrices, portfolio.costSettings]
  );

  // Load first thumbnail for each trade that has screenshots
  useEffect(() => {
    let active = true;
    for (const trade of trades) {
      const entry = journal.entries[trade.tradeKey];
      const firstShot = entry?.screenshots?.[0];
      if (!firstShot || thumbMap[firstShot.id]) continue;
      fetchScreenshotDataUrl(firstShot.id).then((url) => {
        if (active && url) {
          setThumbMap((prev) => ({ ...prev, [firstShot.id]: url }));
        }
      });
    }
    return () => {
      active = false;
    };
  }, [trades, journal.entries, thumbMap]);

  // Analytics KPIs across all trades
  const stats = useMemo(() => {
    const totalTrades = trades.length;
    const closedTrades = trades.filter((t) => t.status === "Closed");
    const openTrades = trades.filter((t) => t.status !== "Closed");
    const winners = trades.filter((t) => t.netPL > 0);
    const losers = trades.filter((t) => t.netPL < 0);
    const decided = winners.length + losers.length;
    const winRate = decided > 0 ? (winners.length / decided) * 100 : 0;
    const grossWin = winners.reduce((s, t) => s + t.netPL, 0);
    const grossLoss = Math.abs(losers.reduce((s, t) => s + t.netPL, 0));
    const avgWin = winners.length > 0 ? grossWin / winners.length : 0;
    const avgLoss = losers.length > 0 ? grossLoss / losers.length : 0;
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;
    const netPL = trades.reduce((s, t) => s + t.netPL, 0);
    const avgHold =
      totalTrades > 0 ? trades.reduce((s, t) => s + t.holdingDays, 0) / totalTrades : 0;

    let withNotes = 0;
    let totalSnapshots = 0;
    for (const t of trades) {
      const e = journal.entries[t.tradeKey];
      if (e) {
        if (e.entryNotes?.trim() || e.exitNotes?.trim() || e.lessons?.trim() || e.setup) {
          withNotes++;
        }
        totalSnapshots += e.screenshots?.length || 0;
      }
    }

    return {
      totalTrades,
      closedCount: closedTrades.length,
      openCount: openTrades.length,
      winnersCount: winners.length,
      losersCount: losers.length,
      winRate,
      avgWin,
      avgLoss,
      profitFactor,
      netPL,
      avgHold,
      withNotes,
      totalSnapshots,
    };
  }, [trades, journal.entries]);

  // Filtered & sorted trades
  const filteredTrades = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = trades.filter((t) => {
      if (statusFilter === "closed" && t.status !== "Closed") return false;
      if (statusFilter === "open" && t.status === "Closed") return false;
      if (outcomeFilter === "winners" && t.netPL <= 0) return false;
      if (outcomeFilter === "losers" && t.netPL >= 0) return false;

      const e = journal.entries[t.tradeKey];
      if (setupFilter !== "all" && (e?.setup || "") !== setupFilter) return false;

      if (q) {
        const hay = [
          t.symbol,
          t.name,
          t.industry || "",
          e?.setup || "",
          e?.exitReason || "",
          e?.entryNotes || "",
          e?.exitNotes || "",
          e?.lessons || "",
          ...(e?.tags || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortMode === "return_desc") return b.returnPct - a.returnPct;
      if (sortMode === "return_asc") return a.returnPct - b.returnPct;
      if (sortMode === "pl_desc") return b.netPL - a.netPL;
      if (sortMode === "hold_desc") return b.holdingDays - a.holdingDays;
      const aKey = a.exitDate && a.status === "Closed" ? a.exitDate : a.entryDate;
      const bKey = b.exitDate && b.status === "Closed" ? b.exitDate : b.entryDate;
      return bKey.localeCompare(aKey) || b.entryDate.localeCompare(a.entryDate);
    });
  }, [trades, statusFilter, outcomeFilter, setupFilter, search, sortMode, journal.entries]);

  const selectedTrade: TradeCycle | null = useMemo(
    () => trades.find((t) => t.tradeKey === selectedTradeKey) || null,
    [trades, selectedTradeKey]
  );

  const handleEntryUpdated = useCallback((updated: TradeJournalEntry) => {
    setJournal((prev) => {
      const next: JournalStoreData = {
        entries: {
          ...prev.entries,
          [updated.tradeKey]: updated,
        },
      };
      try {
        window.localStorage.setItem(LS_JOURNAL_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleAddTradeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const sym = addForm.symbol.trim().toUpperCase();
    const shares = Number(addForm.shares);
    const price = Number(addForm.price);
    if (!sym || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(price) || price <= 0) {
      setAddError("Please enter a valid NSE symbol, quantity (>0), and price (>0).");
      return;
    }
    const gross = shares * price;
    let commission: number | null = null;
    let slippage: number | null = null;
    if (addForm.commission.trim() !== "") {
      const c = Number(addForm.commission);
      if (!Number.isFinite(c) || c < 0) {
        setAddError("Commission must be 0 or greater.");
        return;
      }
      commission = Number((addForm.commissionMode === "pct" ? (c / 100) * gross : c).toFixed(2));
    }
    if (addForm.slippage.trim() !== "") {
      const s = Number(addForm.slippage);
      if (!Number.isFinite(s) || s < 0) {
        setAddError("Slippage must be 0 or greater.");
        return;
      }
      slippage = Number((addForm.slippageMode === "pct" ? (s / 100) * gross : s).toFixed(2));
    }
    setAddingTrade(true);
    try {
      const res = await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_transaction",
          symbol: sym,
          name: addForm.name.trim() || liveQuotes[sym]?.company_name || sym,
          txAction: addForm.txAction,
          date: addForm.date,
          shares,
          price,
          commission,
          slippage,
          notes: addForm.notes.trim() || "Logged via Trading Journal",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to log trade");
      if (json.portfolio) {
        setPortfolio(json.portfolio);
        notifyPortfolioUpdated(json.portfolio);
      }
      setShowAddModal(false);
      setAddForm({
        symbol: "",
        name: "",
        txAction: "Buy",
        date: new Date().toISOString().slice(0, 10),
        shares: "",
        price: "",
        commission: "",
        commissionMode: "inr",
        slippage: "",
        slippageMode: "inr",
        notes: "",
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to save trade");
    } finally {
      setAddingTrade(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      "Symbol",
      "Company",
      "Status",
      "Entry Date",
      "Exit Date",
      "Hold Days",
      "Bought Qty",
      "Sold Qty",
      "Avg Entry",
      "Avg Exit / LTP",
      "Invested (INR)",
      "Commission (INR)",
      "Slippage (INR)",
      "Net P/L (INR)",
      "Return %",
      "R-Multiple",
      "Setup",
      "Exit Reason",
      "Execution Rating",
      "Tags",
      "Snapshots",
      "Entry Thesis",
      "Exit Notes",
      "Lessons",
    ];

    const esc = (v: unknown) => {
      const s = String(v ?? "").replace(/"/g, '""');
      return `"${s}"`;
    };

    const rows = filteredTrades.map((t) => {
      const e = journal.entries[t.tradeKey];
      const r = computeTradeRMultiple(t, e?.plannedStopLoss);
      return [
        t.symbol,
        t.name,
        t.status,
        t.entryDate,
        t.exitDate || "",
        t.holdingDays,
        t.boughtShares,
        t.soldShares,
        t.avgEntryPrice.toFixed(2),
        (t.avgExitPrice ?? t.currentPrice).toFixed(2),
        t.investedAmount.toFixed(2),
        t.totalCommission.toFixed(2),
        t.totalSlippage.toFixed(2),
        t.netPL.toFixed(2),
        t.returnPct.toFixed(2),
        r !== null ? r.toFixed(2) : "",
        e?.setup || "",
        e?.exitReason || "",
        e?.rating || "",
        (e?.tags || []).join("; "),
        e?.screenshots?.length || 0,
        e?.entryNotes || "",
        e?.exitNotes || "",
        e?.lessons || "",
      ]
        .map(esc)
        .join(",");
    });

    const csv = [headers.map(esc).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `MarketPulse_Trading_Journal_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              <BookOpen className="h-5 w-5 text-[#1e3a8a] dark:text-blue-400" />
              Trading Journal
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {storageMode === "cloud" ? (
                <>
                  <Cloud className="h-3 w-3 text-emerald-500" /> Cloud Synced
                </>
              ) : (
                <>
                  <HardDrive className="h-3 w-3 text-amber-500" /> Local Storage
                </>
              )}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Complete trade log synced with your portfolio — click any trade to inspect its Entry/Exit chart, save chart snapshots, and write structured notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#1e40af]"
          >
            <Plus className="h-3.5 w-3.5" />
            Log Trade
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Total Trades</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-slate-900 dark:text-white">
            {stats.totalTrades}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            {stats.closedCount} Closed · {stats.openCount} Open
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Win Rate</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-slate-900 dark:text-white">
            {stats.winRate.toFixed(1)}%
          </div>
          <div className="text-[11px] tabular-nums">
            <span className="font-semibold text-emerald-600">{stats.winnersCount}W</span>
            <span className="text-slate-400"> / </span>
            <span className="font-semibold text-rose-600">{stats.losersCount}L</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Net Trade P/L</div>
          <div
            className={`mt-1 text-lg font-extrabold tabular-nums ${
              stats.netPL >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {stats.netPL >= 0 ? "+" : ""}
            {formatInr(stats.netPL)}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            PF: {stats.profitFactor >= 99 ? "∞" : stats.profitFactor.toFixed(2)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Avg Win / Loss</div>
          <div className="mt-1 text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            +{formatInr(stats.avgWin)}
          </div>
          <div className="text-xs font-semibold tabular-nums text-rose-600 dark:text-rose-400">
            -{formatInr(stats.avgLoss)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Avg Hold Time</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-slate-900 dark:text-white">
            {Math.round(stats.avgHold)}d
          </div>
          <div className="text-[11px] text-slate-500">Calendar days</div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Journal Coverage</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums text-[#1e3a8a] dark:text-blue-400">
            {stats.withNotes}/{stats.totalTrades}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            {stats.totalSnapshots} chart snapshot{stats.totalSnapshots === 1 ? "" : "s"}
          </div>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          {/* Status tabs */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(
              [
                { id: "all", label: "All" },
                { id: "open", label: "Open" },
                { id: "closed", label: "Closed" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  statusFilter === tab.id
                    ? "bg-white text-[#1e3a8a] shadow-sm dark:bg-slate-700 dark:text-blue-300"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Outcome tabs */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(
              [
                { id: "all", label: "All P/L" },
                { id: "winners", label: "Winners" },
                { id: "losers", label: "Losers" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOutcomeFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  outcomeFilter === tab.id
                    ? "bg-white text-[#1e3a8a] shadow-sm dark:bg-slate-700 dark:text-blue-300"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={setupFilter}
            onChange={(e) => setSetupFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">All Setups</option>
            {SETUP_PRESETS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-56 sm:flex-initial">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search symbol, notes, tags..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="latest">Latest Activity</option>
            <option value="return_desc">Best Return %</option>
            <option value="return_asc">Worst Return %</option>
            <option value="pl_desc">Highest P/L ₹</option>
            <option value="hold_desc">Longest Hold</option>
          </select>
        </div>
      </div>

      {/* Trade Log Cards */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading your trading journal...
        </div>
      ) : filteredTrades.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-14 text-center dark:border-slate-700 dark:bg-slate-900">
          <BookOpen className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
          <p className="mt-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            No matching trades found
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Try clearing your filters or click &ldquo;Log Trade&rdquo; to record a new position.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {filteredTrades.map((trade) => {
            const entry = journal.entries[trade.tradeKey];
            const isPos = trade.netPL >= 0;
            const rMult = computeTradeRMultiple(trade, entry?.plannedStopLoss);
            const firstShot = entry?.screenshots?.[0];
            const thumbUrl = firstShot ? thumbMap[firstShot.id] : null;
            const notesPreview =
              entry?.entryNotes?.trim() || entry?.exitNotes?.trim() || entry?.lessons?.trim() || "";

            return (
              <div
                key={trade.tradeKey}
                onClick={() => setSelectedTradeKey(trade.tradeKey)}
                className="group cursor-pointer rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm transition hover:border-[#1e3a8a]/60 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500/60"
              >
                {/* Top row: Symbol + Status + P/L */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-base font-extrabold tracking-tight text-slate-900 group-hover:text-[#1e3a8a] dark:text-white dark:group-hover:text-blue-400">
                        {trade.symbol}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          trade.status === "Closed"
                            ? "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            : trade.status === "Partial"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                              : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        }`}
                      >
                        {trade.status}
                      </span>
                      {trade.cycleIndex > 1 && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800">
                          #{trade.cycleIndex}
                        </span>
                      )}
                      {trade.rsRating !== null && trade.rsRating !== undefined && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${getRsBadgeClass(
                            trade.rsRating
                          )}`}
                        >
                          RS {trade.rsRating}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                      {trade.name}
                    </p>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <div
                      className={`inline-flex items-center gap-1 text-sm font-extrabold ${
                        isPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {isPos ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
                      {isPos ? "+" : ""}
                      {formatInr(trade.netPL)}
                    </div>
                    <div className="flex items-center justify-end gap-1.5 text-[11px] font-semibold">
                      <span
                        className={
                          isPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                        }
                      >
                        {formatPct(trade.returnPct)}
                      </span>
                      {rMult !== null && (
                        <span className="rounded bg-slate-100 px-1 py-0.2 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {rMult >= 0 ? "+" : ""}
                          {rMult.toFixed(1)}R
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Entry -> Exit Strip */}
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50/90 p-2.5 text-[11px] tabular-nums dark:bg-slate-950/60">
                  <div>
                    <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      ▲ IN · {formatShortDate(trade.entryDate)}
                    </div>
                    <div className="mt-0.5 font-bold text-slate-800 dark:text-slate-100">
                      {formatInr(trade.avgEntryPrice)}
                    </div>
                    <div className="text-[10px] text-slate-500">{trade.boughtShares} sh</div>
                  </div>

                  <div>
                    <div className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                      {trade.avgExitPrice
                        ? `▼ OUT · ${formatShortDate(trade.exitDate || "")}`
                        : "● LTP (Open)"}
                    </div>
                    <div className="mt-0.5 font-bold text-slate-800 dark:text-slate-100">
                      {formatInr(trade.avgExitPrice ?? trade.currentPrice)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {trade.soldShares > 0 ? `${trade.soldShares} sold` : `${trade.openShares} held`}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-[10px] font-semibold text-slate-500">Invested · Hold</div>
                    <div className="mt-0.5 font-bold text-slate-800 dark:text-slate-100">
                      {formatInr(trade.investedAmount)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {trade.holdingDays}d · {trade.transactions.length} fill
                      {trade.transactions.length === 1 ? "" : "s"}
                    </div>
                  </div>
                </div>

                {/* Optional Saved Chart Thumbnail Preview */}
                {thumbUrl && (
                  <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={thumbUrl}
                      alt={`${trade.symbol} saved chart snapshot`}
                      className="max-h-40 w-full object-cover object-top"
                    />
                  </div>
                )}

                {/* Tags, Setup & Notes Preview */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {entry?.setup && (
                    <span className="rounded-md bg-[#eef2ff] px-2 py-0.5 text-[10px] font-bold text-[#1e3a8a] dark:bg-blue-950/70 dark:text-blue-300">
                      {entry.setup}
                    </span>
                  )}
                  {entry?.exitReason && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {entry.exitReason}
                    </span>
                  )}
                  {entry?.rating ? (
                    <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                      <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                      {entry.rating}/5
                    </span>
                  ) : null}
                  {(entry?.tags || []).slice(0, 3).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {notesPreview ? (
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {notesPreview}
                  </p>
                ) : (
                  <p className="mt-2 text-[11px] italic text-slate-400">
                    No notes yet — tap to view Entry/Exit chart, capture snapshot &amp; record lessons.
                  </p>
                )}

                {/* Card Footer */}
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] dark:border-slate-800">
                  <div className="flex items-center gap-3 text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Camera className="h-3.5 w-3.5" />
                      {entry?.screenshots?.length || 0} snapshot
                      {(entry?.screenshots?.length || 0) === 1 ? "" : "s"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <FileText className="h-3.5 w-3.5" />
                      {notesPreview ? "Reviewed" : "Add notes"}
                    </span>
                  </div>
                  <span className="font-semibold text-[#1e3a8a] group-hover:underline dark:text-blue-400">
                    Open Journal →
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Slide-Over Trade Journal Drawer */}
      {selectedTrade && (
        <TradeJournalDrawer
          trade={selectedTrade}
          entry={journal.entries[selectedTrade.tradeKey]}
          costSettings={portfolio.costSettings}
          onClose={() => setSelectedTradeKey(null)}
          onEntryUpdated={handleEntryUpdated}
        />
      )}

      {/* Quick Log New Trade Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Log Trade Execution</h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {addError && (
              <div className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                {addError}
              </div>
            )}
            <form onSubmit={handleAddTradeSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {(["Buy", "Sell"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => setAddForm((f) => ({ ...f, txAction: side }))}
                    className={`rounded-lg border py-2 text-xs font-bold transition ${
                      addForm.txAction === side
                        ? side === "Buy"
                          ? "border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "border-rose-600 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                        : "border-slate-200 text-slate-500 dark:border-slate-700"
                    }`}
                  >
                    {side === "Buy" ? "▲ BUY (Entry)" : "▼ SELL (Exit)"}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    NSE Symbol *
                  </label>
                  <input
                    required
                    value={addForm.symbol}
                    onChange={(e) => setAddForm((f) => ({ ...f, symbol: e.target.value.toUpperCase() }))}
                    placeholder="e.g. RELIANCE"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs uppercase outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Trade Date *
                  </label>
                  <input
                    required
                    type="date"
                    value={addForm.date}
                    onChange={(e) => setAddForm((f) => ({ ...f, date: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Quantity *
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    step="any"
                    value={addForm.shares}
                    onChange={(e) => setAddForm((f) => ({ ...f, shares: e.target.value }))}
                    placeholder="Shares"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Execution Price (₹) *
                  </label>
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.05"
                    value={addForm.price}
                    onChange={(e) => setAddForm((f) => ({ ...f, price: e.target.value }))}
                    placeholder="Price"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Commission
                    </label>
                    <div className="inline-flex rounded border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800">
                      {(["inr", "pct"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            setAddForm((f) => {
                              if (f.commissionMode === m) return f;
                              const gross = (Number(f.shares) || 0) * (Number(f.price) || 0);
                              const cur = Number(f.commission);
                              let nextVal = f.commission;
                              if (f.commission.trim() !== "" && Number.isFinite(cur) && cur > 0 && gross > 0) {
                                nextVal =
                                  m === "pct"
                                    ? Number(((cur / gross) * 100).toFixed(4)).toString()
                                    : ((cur / 100) * gross).toFixed(2);
                              }
                              return { ...f, commissionMode: m, commission: nextVal };
                            })
                          }
                          className={`rounded px-1.5 py-0.5 ${
                            addForm.commissionMode === m
                              ? "bg-[#1e3a8a] text-white"
                              : "text-slate-500 dark:text-slate-400"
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
                    value={addForm.commission}
                    onChange={(e) => setAddForm((f) => ({ ...f, commission: e.target.value }))}
                    placeholder={addForm.commissionMode === "inr" ? "e.g. 40" : "e.g. 0.15"}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Slippage
                    </label>
                    <div className="inline-flex rounded border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800">
                      {(["inr", "pct"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            setAddForm((f) => {
                              if (f.slippageMode === m) return f;
                              const gross = (Number(f.shares) || 0) * (Number(f.price) || 0);
                              const cur = Number(f.slippage);
                              let nextVal = f.slippage;
                              if (f.slippage.trim() !== "" && Number.isFinite(cur) && cur > 0 && gross > 0) {
                                nextVal =
                                  m === "pct"
                                    ? Number(((cur / gross) * 100).toFixed(4)).toString()
                                    : ((cur / 100) * gross).toFixed(2);
                              }
                              return { ...f, slippageMode: m, slippage: nextVal };
                            })
                          }
                          className={`rounded px-1.5 py-0.5 ${
                            addForm.slippageMode === m
                              ? "bg-[#1e3a8a] text-white"
                              : "text-slate-500 dark:text-slate-400"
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
                    value={addForm.slippage}
                    onChange={(e) => setAddForm((f) => ({ ...f, slippage: e.target.value }))}
                    placeholder={addForm.slippageMode === "inr" ? "e.g. 25" : "e.g. 0.10"}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Short Execution Note (optional)
                </label>
                <input
                  value={addForm.notes}
                  onChange={(e) => setAddForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="e.g. Breakout above ₹310 pivot"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <p className="text-[11px] text-slate-400">
                This saves to your Portfolio Ledger and appears immediately in your Trading Journal.
              </p>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingTrade}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                >
                  {addingTrade ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Save Trade
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
