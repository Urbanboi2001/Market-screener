"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Database, Filter, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { formatCrores, formatFullDate, formatPct } from "@/lib/format";
import type { MarketHealthResponse, TodaysActionResponse } from "@/lib/types";
import { MarketInternals } from "@/components/market-health/MarketInternals";
import { TodaysAction } from "@/components/market-health/TodaysAction";

export default function HomePage() {
  const [universe, setUniverse] = useState("NIFTY500");
  const [range, setRange] = useState("6M");
  const [health, setHealth] = useState<MarketHealthResponse | null>(null);
  const [action, setAction] = useState<TodaysActionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, a] = await Promise.all([
        api.getMarketHealth(universe, range),
        api.getTodaysAction(universe, 8),
      ]);
      setHealth(h);
      setAction(a);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not connect to backend API");
    } finally {
      setLoading(false);
    }
  }, [universe, range]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleFirstSync = async () => {
    setSyncing(true);
    try {
      await api.triggerSync("full");
      const poll = setInterval(async () => {
        try {
          const st = await api.getSyncStatus();
          if (!st.live_state.running) {
            clearInterval(poll);
            setSyncing(false);
            loadData();
          }
        } catch {
          clearInterval(poll);
          setSyncing(false);
        }
      }, 3000);
    } catch {
      setSyncing(false);
    }
  };

  if (loading && !health) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
        <div className="font-semibold">Backend API not reachable</div>
        <p className="mt-1 text-xs opacity-80">{error}</p>
        <button
          onClick={loadData}
          className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!health || !health.has_data || !health.kpis) {
    return (
      <div className="mx-auto mt-12 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef2ff] text-[#1e3a8a] dark:bg-blue-950 dark:text-blue-300">
          <Database className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">Load Live NSE Market Data</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Your DuckDB database is ready. Click below to fetch NSE Nifty 500 constituents, 2-year adjusted OHLCV history,
          market cap, and compute Market Health internals &amp; RS Ratings.
        </p>
        <button
          onClick={handleFirstSync}
          disabled={syncing}
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#1e3a8a] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#1e40af] disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing NSE Nifty 500..." : "Sync NSE Nifty 500 Now"}
        </button>
      </div>
    );
  }

  const kpis = health.kpis;
  const totalMoved = Math.max(1, kpis.advances + kpis.declines);
  const upPct = (kpis.advances / totalMoved) * 100;
  const pct200 = health.latest_internals?.participation["200D"]?.value;

  return (
    <div className="space-y-7">
      {/* Top KPI Strip (matches screenshot top cards) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Card 1: Benchmark Index */}
        <div className="rounded-xl border border-slate-200/90 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>{health.universe_label} Benchmark</span>
            <span className="tabular-nums">{formatFullDate(health.latest_date)}</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
              {kpis.benchmark_close !== null
                ? kpis.benchmark_close.toLocaleString("en-IN", { maximumFractionDigits: 2 })
                : "—"}
            </span>
            <span
              className={`text-sm font-semibold tabular-nums ${
                (kpis.benchmark_change_pct ?? 0) >= 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {formatPct(kpis.benchmark_change_pct)}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>{kpis.total_stocks} stocks tracked</span>
            <span>Above 200 DMA: {pct200 !== null && pct200 !== undefined ? `${Math.round(pct200)}%` : "—"}</span>
          </div>
        </div>

        {/* Card 2: Session Advances vs Declines Bar */}
        <div className="rounded-xl border border-slate-200/90 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Session Breadth ({health.universe_label})</span>
            <span className="tabular-nums">
              Median{" "}
              <strong
                className={
                  (kpis.median_return_pct ?? 0) >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }
              >
                {formatPct(kpis.median_return_pct)}
              </strong>
            </span>
          </div>
          <div className="mt-3.5 h-2.5 w-full overflow-hidden rounded-full bg-rose-500/85">
            <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${upPct}%` }} />
          </div>
          <div className="mt-2 flex items-center justify-between text-xs font-semibold tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400">{kpis.advances} up</span>
            <span className="text-slate-400 font-normal">{kpis.unchanged} unch</span>
            <span className="text-rose-700 dark:text-rose-400">{kpis.declines} down</span>
          </div>
        </div>

        {/* Card 3: Universe Turnover + Quick Screener CTA */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Session Turnover ({health.universe_label})</span>
            <Link
              href={`/screener?universe=${universe}`}
              className="inline-flex items-center gap-1 font-semibold text-[#1e3a8a] hover:underline dark:text-blue-400"
            >
              <Filter className="h-3 w-3" />
              Screener
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatCrores(kpis.total_turnover_cr, 0)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Aggregate NSE traded value across {health.universe_label} constituents
          </div>
        </div>
      </div>

      {/* Market Internals (3 Synchronized Breadth Charts) */}
      <MarketInternals
        data={health}
        universe={universe}
        range={range}
        onUniverseChange={setUniverse}
        onRangeChange={setRange}
      />

      {/* Today's Action (4 Action Cards) */}
      <TodaysAction data={action} universe={universe} />
    </div>
  );
}

