"use client";

import React, { useMemo } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  History,
  Info,
  Star,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  formatCrores,
  formatFullDate,
  formatInr,
  formatPct,
  getRsBadgeClass,
} from "@/lib/format";
import type { HistoricalScanItem, HistoricalScanResponse } from "@/lib/types";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";

export interface HistoricalBacktestSectionProps {
  data: HistoricalScanResponse | null;
  loading: boolean;
  availableDates: string[];
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  onQuickWindow: (startDate: string, endDate: string) => void;
  sortBy: string;
  sortDir: "asc" | "desc";
  onSort: (col: string) => void;
  groupByIndustry: boolean;
  groupSortBy: "avg_rs" | "count";
  collapsedGroups: Record<string, boolean>;
  onToggleGroupCollapse: (industry: string) => void;
  page: number;
  onPageChange: (page: number) => void;
  onToggleWatchlist: (symbol: string, inWatchlist: boolean, e: React.MouseEvent) => void;
  hasFundamentalFilters: boolean;
  use3mForGroupAvg: boolean;
}

interface HistIndustryGroup {
  industry: string;
  count: number;
  avgReturn: number;
  winRate: number;
  avgRs: number | null;
  items: HistoricalScanItem[];
}

function getDateOffset(dates: string[], weeksFromEnd: number): string {
  if (!dates.length) return "";
  const idx = Math.max(0, dates.length - 1 - weeksFromEnd);
  return dates[idx];
}

export function HistoricalBacktestSection({
  data,
  loading,
  availableDates,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onQuickWindow,
  sortBy,
  sortDir,
  onSort,
  groupByIndustry,
  groupSortBy,
  collapsedGroups,
  onToggleGroupCollapse,
  page,
  onPageChange,
  onToggleWatchlist,
  hasFundamentalFilters,
  use3mForGroupAvg,
}: HistoricalBacktestSectionProps) {
  const { openStock, activeSymbol } = useStockDrawer();

  const minDate = availableDates[0] || "";
  const maxDate = availableDates[availableDates.length - 1] || "";

  const quickWindows = useMemo(() => {
    if (availableDates.length < 2) return [];
    const latest = availableDates[availableDates.length - 1];
    const earliest = availableDates[0];
    const w1m = getDateOffset(availableDates, 4);
    const w3m = getDateOffset(availableDates, 13);
    const w6m = getDateOffset(availableDates, 26);

    const list: Array<{ label: string; start: string; end: string }> = [];
    if (w1m < latest) list.push({ label: "1M Ago → Latest", start: w1m, end: latest });
    if (w3m < latest && w3m !== w1m) list.push({ label: "3M Ago → Latest", start: w3m, end: latest });
    if (w6m < latest && w6m !== w3m) list.push({ label: "6M Ago → Latest", start: w6m, end: latest });
    if (w6m < w3m) list.push({ label: "6M → 3M Ago (3M Hold)", start: w6m, end: w3m });
    if (earliest < latest && earliest !== w6m) {
      list.push({ label: "Full Range", start: earliest, end: latest });
    }
    return list;
  }, [availableDates]);

  const groupedIndustries = useMemo<HistIndustryGroup[]>(() => {
    if (!groupByIndustry || !data?.items?.length) return [];
    const map = new Map<string, HistoricalScanItem[]>();
    for (const item of data.items) {
      const key = item.industry && item.industry.trim() ? item.industry.trim() : "Other NSE";
      const arr = map.get(key);
      if (arr) arr.push(item);
      else map.set(key, [item]);
    }

    const groups: HistIndustryGroup[] = [];
    for (const [industry, items] of map.entries()) {
      const sortedItems = [...items].sort((a, b) => {
        const key = sortBy as keyof HistoricalScanItem;
        const va = a[key];
        const vb = b[key];
        const dir = sortDir === "asc" ? 1 : -1;
        if (va !== vb) {
          if (va === null || va === undefined) return 1;
          if (vb === null || vb === undefined) return -1;
          if (typeof va === "string" && typeof vb === "string") {
            return va.localeCompare(vb) * dir;
          }
          const diff = (Number(va) - Number(vb)) * dir;
          if (diff !== 0) return diff;
        }
        return b.fwd_return_pct - a.fwd_return_pct;
      });

      const avgReturn =
        sortedItems.reduce((acc, it) => acc + it.fwd_return_pct, 0) / sortedItems.length;
      const winRate =
        (sortedItems.filter((it) => it.fwd_return_pct > 0).length / sortedItems.length) * 100;
      const rsVals = sortedItems
        .map((x) => (use3mForGroupAvg ? (x.rs_3m_rating ?? x.rs_rating) : x.rs_rating))
        .filter((x): x is number => x !== null && x !== undefined);
      const avgRs = rsVals.length ? rsVals.reduce((s, v) => s + v, 0) / rsVals.length : null;

      groups.push({
        industry,
        count: sortedItems.length,
        avgReturn,
        winRate,
        avgRs,
        items: sortedItems,
      });
    }

    const isUnclassified = (name: string) => {
      const n = name.toLowerCase();
      return n === "other nse" || n === "other";
    };

    groups.sort((a, b) => {
      const au = isUnclassified(a.industry);
      const bu = isUnclassified(b.industry);
      if (au !== bu) return au ? 1 : -1;
      if (groupSortBy === "count") {
        if (b.count !== a.count) return b.count - a.count;
        return b.avgReturn - a.avgReturn;
      }
      return b.avgReturn - a.avgReturn;
    });

    return groups;
  }, [groupByIndustry, data?.items, sortBy, sortDir, groupSortBy, use3mForGroupAvg]);

  const navSymbols = useMemo<string[]>(() => {
    if (!data?.items?.length) return [];
    if (groupByIndustry) {
      return groupedIndustries.flatMap((grp) =>
        collapsedGroups[grp.industry] ? [] : grp.items.map((st) => st.symbol)
      );
    }
    return data.items.map((st) => st.symbol);
  }, [data?.items, groupByIndustry, groupedIndustries, collapsedGroups]);

  const openBacktestStock = (symbol: string) => {
    openStock(symbol, {
      symbols: navSymbols,
      range: "1Y",
      scanWindow: data
        ? { startDate: data.start_date, endDate: data.end_date }
        : undefined,
    });
  };

  const SortHeader = ({
    col,
    label,
    align = "right",
  }: {
    col: string;
    label: string;
    align?: "left" | "right";
  }) => {
    const active = sortBy === col;
    return (
      <th
        onClick={() => onSort(col)}
        className={`cursor-pointer select-none whitespace-nowrap px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white ${
          align === "right" ? "text-right" : "text-left"
        }`}
      >
        <span className={`inline-flex items-center gap-1 ${align === "right" ? "justify-end" : ""}`}>
          {label}
          {active ? (
            sortDir === "desc" ? (
              <ArrowDown className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
            ) : (
              <ArrowUp className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
            )
          ) : (
            <ArrowUpDown className="h-3 w-3 opacity-35" />
          )}
        </span>
      </th>
    );
  };

  const summary = data?.summary;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  const renderStockRow = (st: HistoricalScanItem, showIndustry: boolean) => {
    const isSelected = activeSymbol === st.symbol.toUpperCase();
    return (
      <tr
        key={st.symbol}
        onClick={() => openBacktestStock(st.symbol)}
        className={`cursor-pointer transition ${
          isSelected
            ? "bg-indigo-50/90 dark:bg-indigo-950/40"
            : "hover:bg-slate-50/90 dark:hover:bg-slate-800/60"
        }`}
      >
        <td className="px-2 py-2.5 text-center">
          <button
            type="button"
            onClick={(e) => onToggleWatchlist(st.symbol, st.in_watchlist, e)}
            className="rounded p-1 text-slate-300 hover:text-amber-500"
            title={st.in_watchlist ? "Remove from watchlist" : "Add to Focus Leaders watchlist"}
          >
            <Star
              className={`h-3.5 w-3.5 ${
                st.in_watchlist ? "fill-amber-400 text-amber-500" : ""
              }`}
            />
          </button>
        </td>
        <td className="max-w-[220px] px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{st.symbol}</span>
            <a
              href={api.getGrowwChartUrl(st.symbol)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              title={`Open ${st.symbol} chart on Groww`}
              className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
            >
              Groww
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
            <a
              href={api.getScreenerInUrl(st.symbol)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              title={`Open ${st.symbol} fundamentals on Screener.in`}
              className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
            >
              Screener
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
            {st.stage2 && (
              <span
                className="rounded bg-blue-50 px-1 py-0.5 text-[9px] font-bold text-[#1e3a8a] dark:bg-blue-950 dark:text-blue-300"
                title="Stage-2 Trend Template on Scan Date"
              >
                S2
              </span>
            )}
            {st.is_breakout && (
              <span className="rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                BO
              </span>
            )}
          </div>
          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            {st.company_name}
            {showIndustry && st.industry ? ` · ${st.industry}` : ""}
          </div>
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
          {formatInr(st.entry_price)}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
          {formatInr(st.end_price)}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
          <span
            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
              st.fwd_return_pct >= 0
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
            }`}
          >
            {formatPct(st.fwd_return_pct, 1)}
          </span>
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
          {st.max_gain_pct !== null ? `+${st.max_gain_pct.toFixed(1)}%` : "—"}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
          {st.max_drawdown_pct !== null ? `${st.max_drawdown_pct.toFixed(1)}%` : "—"}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
          <span
            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
              st.rs_rating
            )}`}
          >
            {st.rs_rating ?? "—"}
          </span>
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
          <span
            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
              st.rs_3m_rating
            )}`}
          >
            {st.rs_3m_rating ?? "—"}
          </span>
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
          <span
            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
              st.end_rs_3m_rating
            )}`}
            title="3M RS Rating on End Date"
          >
            {st.end_rs_3m_rating ?? "—"}
          </span>
        </td>
        <td
          className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
            (st.mansfield_rs ?? 0) >= 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
        >
          {st.mansfield_rs !== null
            ? `${st.mansfield_rs > 0 ? "+" : ""}${st.mansfield_rs.toFixed(1)}`
            : "—"}
        </td>
        <td
          className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
            (st.dist_dma_200_pct ?? 0) >= 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
        >
          {formatPct(st.dist_dma_200_pct, 1)}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
          {formatCrores(st.market_cap_cr, 0)}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-slate-800 dark:text-slate-200">
          {formatCrores(st.avg_turnover_20_cr, 1)}
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-4">
      {/* Historical Date Range Control Bar */}
      <div className="rounded-xl border border-indigo-200/90 bg-indigo-50/50 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-indigo-900/80 dark:bg-indigo-950/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <History className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Historical RS Scan Backtest
              </h2>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Filters run strictly as of the <strong>Scan Date</strong> (zero look-ahead bias) and measure actual forward returns through the <strong>End Date</strong>.
              </p>
            </div>
          </div>

          {data && (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold tabular-nums text-indigo-800 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300">
              <Calendar className="h-3.5 w-3.5" />
              <span>
                {formatFullDate(data.start_date)} → {formatFullDate(data.end_date)}
              </span>
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-900/70 dark:text-indigo-300">
              Scan Date (Entry)
            </label>
            <input
              type="date"
              min={minDate}
              max={maxDate}
              value={startDate}
              onChange={(e) => onStartDateChange(e.target.value)}
              aria-label="Scan Date (Entry)"
              className="mt-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-800 outline-none focus:border-indigo-600 dark:border-indigo-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-900/70 dark:text-indigo-300">
              End Date (Evaluate To)
            </label>
            <input
              type="date"
              min={minDate}
              max={maxDate}
              value={endDate}
              onChange={(e) => onEndDateChange(e.target.value)}
              aria-label="End Date (Evaluate To)"
              className="mt-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-800 outline-none focus:border-indigo-600 dark:border-indigo-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {quickWindows.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Quick test:
              </span>
              {quickWindows.map((w) => {
                const active = data?.start_date === w.start && data?.end_date === w.end;
                return (
                  <button
                    key={w.label}
                    type="button"
                    onClick={() => onQuickWindow(w.start, w.end)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                        : "border-indigo-200 bg-white text-indigo-800 hover:border-indigo-400 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300 dark:hover:border-indigo-600"
                    }`}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <Info className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
          <span>
            Weekly trading snapshots available from{" "}
            <strong className="text-slate-700 dark:text-slate-200">{minDate ? formatFullDate(minDate) : "—"}</strong> to{" "}
            <strong className="text-slate-700 dark:text-slate-200">{maxDate ? formatFullDate(maxDate) : "—"}</strong>{" "}
            ({availableDates.length} weekly points; dates snap to the nearest trading week on or before your selection).
          </span>
        </div>

        {hasFundamentalFilters && (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-[11px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            Note: P/E and PAT Growth filters use the latest available fundamentals; all RS, 3M RS, Mansfield RS, 200 DMA, Stage-2, Market Cap &amp; Turnover filters are evaluated strictly on the historical Scan Date.
          </div>
        )}
      </div>

      {/* Strategy Performance Scorecard */}
      {summary && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {/* Card 1: Equal-Weight Avg & Median Return */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>Equal-Wt Avg Return</span>
              <span className="shrink-0 tabular-nums text-slate-400">{summary.count} picks</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold tracking-tight tabular-nums ${
                  summary.avg_return_pct === null
                    ? "text-slate-400"
                    : summary.avg_return_pct >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {summary.avg_return_pct !== null ? formatPct(summary.avg_return_pct, 1) : "—"}
              </span>
              {summary.avg_return_pct !== null &&
                (summary.avg_return_pct >= 0 ? (
                  <TrendingUp className="h-4 w-4 text-emerald-500" />
                ) : (
                  <TrendingDown className="h-4 w-4 text-rose-500" />
                ))}
            </div>
            <div className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
              Median:{" "}
              <strong
                className={
                  (summary.median_return_pct ?? 0) >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }
              >
                {summary.median_return_pct !== null ? formatPct(summary.median_return_pct, 1) : "—"}
              </strong>
            </div>
          </div>

          {/* Card 2: Win Rate */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>Win Rate</span>
              <span className="shrink-0 tabular-nums text-slate-400">
                {summary.winners}W / {summary.losers}L
              </span>
            </div>
            <div className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
              {summary.win_rate_pct !== null ? `${summary.win_rate_pct.toFixed(1)}%` : "—"}
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-rose-500/80">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${summary.win_rate_pct ?? 0}%` }}
              />
            </div>
          </div>

          {/* Card 3: Benchmark & Alpha */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>vs Benchmark</span>
              <span className="text-[10px] font-semibold text-slate-400">
                {data?.universe === "NIFTY50" ? "Nifty 50" : "Nifty 500"}
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold tracking-tight tabular-nums ${
                  summary.alpha_pct === null
                    ? "text-slate-400"
                    : summary.alpha_pct >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {summary.alpha_pct !== null
                  ? `${summary.alpha_pct >= 0 ? "+" : ""}${summary.alpha_pct.toFixed(1)}%`
                  : "—"}
              </span>
              {summary.alpha_pct !== null && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    summary.alpha_pct >= 0
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                  }`}
                >
                  {summary.alpha_pct >= 0 ? "Alpha" : "Lag"}
                </span>
              )}
            </div>
            <div className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
              Index return:{" "}
              <strong
                className={
                  (summary.benchmark_return_pct ?? 0) >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }
              >
                {summary.benchmark_return_pct !== null
                  ? formatPct(summary.benchmark_return_pct, 1)
                  : "—"}
              </strong>
            </div>
          </div>

          {/* Card 4: Avg Peak / Drawdown & Best/Worst */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Avg Peak / Max DD
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 text-lg font-bold tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">
                {summary.avg_max_gain_pct !== null
                  ? `+${summary.avg_max_gain_pct.toFixed(1)}%`
                  : "—"}
              </span>
              <span className="text-slate-300 dark:text-slate-600">/</span>
              <span className="text-rose-600 dark:text-rose-400">
                {summary.avg_max_drawdown_pct !== null
                  ? `${summary.avg_max_drawdown_pct.toFixed(1)}%`
                  : "—"}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
              {summary.best && (
                <button
                  type="button"
                  onClick={() => openBacktestStock(summary.best!.symbol)}
                  className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  Best: {summary.best.symbol} {formatPct(summary.best.fwd_return_pct, 1)}
                </button>
              )}
              {summary.worst && (
                <button
                  type="button"
                  onClick={() => openBacktestStock(summary.worst!.symbol)}
                  className="rounded bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-700 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300"
                >
                  Worst: {summary.worst.symbol} {formatPct(summary.worst.fwd_return_pct, 1)}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Historical Scan Results Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-800/40">
                <th className="w-8 px-2 py-2.5" />
                <SortHeader col="symbol" label="Stock" align="left" />
                <SortHeader col="entry_price" label="Entry (₹)" />
                <SortHeader col="end_price" label="End (₹)" />
                <SortHeader col="fwd_return_pct" label="Fwd Return" />
                <SortHeader col="max_gain_pct" label="Max Gain" />
                <SortHeader col="max_drawdown_pct" label="Max DD" />
                <SortHeader col="rs_rating" label="Scan RS" />
                <SortHeader col="rs_3m_rating" label="Scan 3M RS" />
                <SortHeader col="end_rs_3m_rating" label="End 3M RS" />
                <SortHeader col="mansfield_rs" label="Scan MRS" />
                <SortHeader col="dist_dma_200_pct" label="vs 200D" />
                <SortHeader col="market_cap_cr" label="Scan MCap" />
                <SortHeader col="avg_turnover_20_cr" label="20D Turn." />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {loading && !data ? (
                <tr>
                  <td colSpan={14} className="py-12 text-center text-slate-400">
                    Running historical RS backtest...
                  </td>
                </tr>
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={14} className="py-12 text-center text-slate-400">
                    No stocks matched these filters on {data?.start_date ? formatFullDate(data.start_date) : "the selected scan date"}. Try relaxing RS, Market Cap, or Turnover thresholds.
                  </td>
                </tr>
              ) : groupByIndustry ? (
                groupedIndustries.map((grp, gIdx) => {
                  const collapsed = Boolean(collapsedGroups[grp.industry]);
                  return (
                    <React.Fragment key={grp.industry}>
                      <tr
                        onClick={() => onToggleGroupCollapse(grp.industry)}
                        className="cursor-pointer border-y border-slate-200/80 bg-slate-50/95 transition hover:bg-slate-100/90 dark:border-slate-700/80 dark:bg-slate-800/70 dark:hover:bg-slate-800"
                      >
                        <td colSpan={14} className="px-3 py-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {collapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                              )}
                              <span className="rounded bg-indigo-600/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
                                #{gIdx + 1}
                              </span>
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {grp.industry}
                              </span>
                              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                                {grp.count} {grp.count === 1 ? "stock" : "stocks"}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 text-[11px] tabular-nums">
                              <span className="text-slate-500 dark:text-slate-400">
                                Avg Return{" "}
                                <strong
                                  className={
                                    grp.avgReturn >= 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-rose-600 dark:text-rose-400"
                                  }
                                >
                                  {formatPct(grp.avgReturn, 1)}
                                </strong>
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                Win{" "}
                                <strong className="text-slate-800 dark:text-slate-200">
                                  {grp.winRate.toFixed(0)}%
                                </strong>
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                Scan RS{" "}
                                <span
                                  className={`ml-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${getRsBadgeClass(
                                    grp.avgRs !== null ? Math.round(grp.avgRs) : null
                                  )}`}
                                >
                                  {grp.avgRs !== null ? grp.avgRs.toFixed(1) : "—"}
                                </span>
                              </span>
                            </div>
                          </div>
                        </td>
                      </tr>
                      {!collapsed && grp.items.map((st) => renderStockRow(st, false))}
                    </React.Fragment>
                  );
                })
              ) : (
                data.items.map((st) => renderStockRow(st, true))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination (Flat view) */}
        {data && data.total > data.limit && !groupByIndustry && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-slate-800">
            <span className="tabular-nums">
              Showing {(page - 1) * data.limit + 1}–{Math.min(page * data.limit, data.total)} of {data.total}
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => onPageChange(Math.max(1, page - 1))}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700"
              >
                Prev
              </button>
              <span className="tabular-nums">
                Page {page} / {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => onPageChange(Math.min(totalPages, page + 1))}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
