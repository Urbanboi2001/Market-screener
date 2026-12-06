"use client";

import React, { useEffect, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ExternalLink, Star, TrendingDown, TrendingUp, X } from "lucide-react";
import { api, IS_STATIC_MODE } from "@/lib/api";
import { formatCrores, formatFullDate, formatInr, formatPct, formatShortDate, getRsBadgeClass } from "@/lib/format";
import type { StockDetailResponse } from "@/lib/types";

interface Props {
  symbol: string;
  onClose: () => void;
}

export function StockDetailDrawer({ symbol, onClose }: Props) {
  const [range, setRange] = useState<"3M" | "6M" | "1Y" | "2Y">("1Y");
  const [data, setData] = useState<StockDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inWatchlist, setInWatchlist] = useState(false);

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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

  const s = data?.summary;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-200 bg-white/95 px-6 py-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">{symbol}</h2>
              {s?.rs_rating !== undefined && s?.rs_rating !== null && (
                <span className={`rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${getRsBadgeClass(s.rs_rating)}`}>
                  RS {s.rs_rating}
                </span>
              )}
              {data?.indices?.map((idx) => (
                <span
                  key={idx}
                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                >
                  {idx}
                </span>
              ))}
            </div>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {data?.company_name || "Loading..."}
              {data?.industry ? ` · ${data.industry}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
                inWatchlist
                  ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${inWatchlist ? "fill-amber-400 text-amber-500" : ""}`} />
              {inWatchlist ? "Saved" : "Watchlist"}
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Close drawer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 p-6">
          {loading ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-500">
              Loading stock history & indicators...
            </div>
          ) : error || !data || !s ? (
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
                        (s.pct_change_1d ?? 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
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
                  <p className="mt-0.5 text-xs text-slate-400">Latest EOD · {formatFullDate(data.latest_date)}</p>
                </div>

                {/* Range switcher */}
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                  {(IS_STATIC_MODE ? (["3M", "6M", "1Y"] as const) : (["3M", "6M", "1Y", "2Y"] as const)).map((r) => (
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

              {/* Price + 20/50/200 DMA chart */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Price & Moving Averages</span>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#1e3a8a]" /> Close
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-amber-500" /> 50 DMA
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-rose-500" /> 200 DMA
                    </span>
                  </div>
                </div>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={data.series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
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
                        domain={["auto", "auto"]}
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        width={54}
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
                      />
                      <Area
                        type="monotone"
                        dataKey="close"
                        name="Close (₹)"
                        stroke="#1e3a8a"
                        strokeWidth={1.8}
                        fill="url(#priceFill)"
                        dot={false}
                      />
                      <Line type="monotone" dataKey="dma_50" name="50 DMA" stroke="#f59e0b" strokeWidth={1.3} dot={false} />
                      <Line type="monotone" dataKey="dma_200" name="200 DMA" stroke="#ef4444" strokeWidth={1.5} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Mansfield RS Sub-chart */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Mansfield Relative Strength vs Nifty 500
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      (s.mansfield_rs ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {s.mansfield_rs !== null ? `${s.mansfield_rs > 0 ? "+" : ""}${s.mansfield_rs.toFixed(2)}` : "—"}
                  </span>
                </div>
                <div className="h-32 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={data.series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatShortDate}
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        minTickGap={35}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis tick={{ fontSize: 10, fill: "#64748b" }} width={40} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }}
                        labelFormatter={(l) => formatFullDate(String(l))}
                      />
                      <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="3 3" />
                      <Line
                        type="monotone"
                        dataKey="mansfield_rs"
                        name="Mansfield RS"
                        stroke="#0f766e"
                        strokeWidth={1.8}
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Key quantitative metrics grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  { label: "IBD RS Rating", value: s.rs_rating !== null ? `${s.rs_rating} / 99` : "—" },
                  {
                    label: "Mansfield RS",
                    value: s.mansfield_rs !== null ? `${s.mansfield_rs > 0 ? "+" : ""}${s.mansfield_rs.toFixed(2)}` : "—",
                  },
                  { label: "Market Cap", value: formatCrores(s.market_cap_cr) },
                  { label: "P/E Ratio", value: s.pe_ratio !== null && s.pe_ratio !== undefined ? s.pe_ratio.toFixed(1) : "—" },
                  {
                    label: "200 DMA",
                    value: `${formatInr(s.dma_200)} (${formatPct(s.dist_dma_200_pct, 1)})`,
                  },
                  { label: "20D Avg Turnover", value: formatCrores(s.avg_turnover_20_cr, 2) },
                  { label: "Volume Surge (20D)", value: s.vol_ratio_20 !== null ? `${s.vol_ratio_20.toFixed(2)}×` : "—" },
                  { label: "50 DMA", value: formatInr(s.dma_50) },
                  { label: "52W High Dist.", value: formatPct(s.pct_from_52w_high, 1) },
                  { label: "200 DMA Trend", value: s.dma_200_rising ? "Rising ↑" : "Flat / Falling ↓" },
                  { label: "1M Return", value: formatPct(s.ret_1m, 1) },
                  { label: "3M Return", value: formatPct(s.ret_3m, 1) },
                  { label: "1Y Return", value: formatPct(s.ret_1y, 1) },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{item.label}</div>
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
    </div>
  );
}

