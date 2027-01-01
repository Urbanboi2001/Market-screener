"use client";

import React, { useMemo, useState } from "react";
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
import { Activity, KeyRound, RefreshCw } from "lucide-react";
import { formatFullDate, formatInr, formatPct, formatShortDate } from "@/lib/format";
import type { IntradayPortfolioPoint, PortfolioEquityPoint } from "@/lib/portfolio";

export type PortfolioChartRange = "1D" | "1M" | "3M" | "6M" | "1Y" | "ALL";
type ChartMetricMode = "value" | "pl" | "return";

interface Props {
  equitySeries: PortfolioEquityPoint[];
  intradaySeries: IntradayPortfolioPoint[];
  intradayPrevClose: number;
  intradaySessionDate: string | null;
  intradayLoading: boolean;
  intradayError: string | null;
  growwConfigured: boolean | null;
  hasLiveQuotes: boolean;
  marketOpen: boolean;
  activeRange: PortfolioChartRange;
  onRangeChange: (range: PortfolioChartRange) => void;
  onRefreshIntraday: () => void;
  onOpenGrowwModal: () => void;
}

const RANGE_DAYS: Record<Exclude<PortfolioChartRange, "1D" | "ALL">, number> = {
  "1M": 31,
  "3M": 92,
  "6M": 183,
  "1Y": 366,
};

function formatCompactInrAxis(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1_00_00_000) return `${sign}₹${(abs / 1_00_00_000).toFixed(2)}Cr`;
  if (abs >= 1_00_000) return `${sign}₹${(abs / 1_00_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(0)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function formatSignedInrPlain(val: number): string {
  const prefix = val > 0 ? "+" : val < 0 ? "-" : "";
  return `${prefix}${formatInr(Math.abs(val))}`;
}

export function PortfolioPerformanceChart({
  equitySeries,
  intradaySeries,
  intradayPrevClose,
  intradaySessionDate,
  intradayLoading,
  intradayError,
  growwConfigured,
  hasLiveQuotes,
  marketOpen,
  activeRange,
  onRangeChange,
  onRefreshIntraday,
  onOpenGrowwModal,
}: Props) {
  const [metric, setMetric] = useState<ChartMetricMode>("value");

  const filteredHistorical = useMemo(() => {
    if (activeRange === "1D") return [];
    if (activeRange === "ALL" || equitySeries.length === 0) return equitySeries;
    const days = RANGE_DAYS[activeRange];
    const lastDateStr = equitySeries[equitySeries.length - 1].date;
    const cutoff = new Date(`${lastDateStr}T00:00:00Z`);
    cutoff.setUTCDate(cutoff.getUTCDate() - days);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    const sliced = equitySeries.filter((p) => p.date >= cutoffStr);
    return sliced.length > 0 ? sliced : equitySeries;
  }, [equitySeries, activeRange]);

  const isIntraday = activeRange === "1D";

  const latestHist = filteredHistorical[filteredHistorical.length - 1] || null;
  const firstHist = filteredHistorical[0] || null;
  const latestIntraday = intradaySeries[intradaySeries.length - 1] || null;

  const isPositiveTrend = useMemo(() => {
    if (isIntraday) {
      return (latestIntraday?.dayPL ?? 0) >= 0;
    }
    if (!latestHist) return true;
    if (metric === "pl" || metric === "return") {
      return latestHist.netPL >= 0;
    }
    return latestHist.portfolioValue >= latestHist.openCostBasis;
  }, [isIntraday, latestIntraday, latestHist, metric]);

  const strokeColor = isPositiveTrend ? "#059669" : "#e11d48";
  const gradientId = isPositiveTrend ? "portGradGreen" : "portGradRed";

  const intradayDomain = useMemo<[number, number] | ["auto", "auto"]>(() => {
    if (!isIntraday || intradaySeries.length === 0) return ["auto", "auto"];
    const vals = intradaySeries.map((p) => (metric === "pl" ? p.dayPL : p.portfolioValue));
    if (metric === "value" && intradayPrevClose > 0) vals.push(intradayPrevClose);
    if (metric === "pl") vals.push(0);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = Math.max((max - min) * 0.12, metric === "pl" ? 50 : Math.max(max * 0.002, 50));
    return [Number((min - pad).toFixed(2)), Number((max + pad).toFixed(2))];
  }, [isIntraday, intradaySeries, intradayPrevClose, metric]);

  const histDomain = useMemo<[number, number] | ["auto", "auto"]>(() => {
    if (isIntraday || filteredHistorical.length === 0) return ["auto", "auto"];
    const vals: number[] = [];
    for (const p of filteredHistorical) {
      if (metric === "value") {
        vals.push(p.portfolioValue, p.openCostBasis);
      } else if (metric === "pl") {
        vals.push(p.netPL);
      } else {
        vals.push(p.returnPct);
      }
    }
    if (metric === "pl" || metric === "return") vals.push(0);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = Math.max((max - min) * 0.1, metric === "return" ? 0.5 : 100);
    return [Number((min - pad).toFixed(2)), Number((max + pad).toFixed(2))];
  }, [isIntraday, filteredHistorical, metric]);

  const periodDeltaText = useMemo(() => {
    if (isIntraday && latestIntraday) {
      return `${formatSignedInrPlain(latestIntraday.dayPL)} (${formatPct(latestIntraday.dayPLPct)})`;
    }
    if (latestHist && firstHist) {
      if (metric === "value") {
        const diff = latestHist.portfolioValue - latestHist.openCostBasis;
        return `Unrealized: ${formatSignedInrPlain(diff)}`;
      }
      return `Net P/L: ${formatSignedInrPlain(latestHist.netPL)} (${formatPct(latestHist.returnPct)})`;
    }
    return null;
  }, [isIntraday, latestIntraday, latestHist, firstHist, metric]);

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {isIntraday ? "Live Intraday Portfolio Curve" : "Portfolio Performance & Equity Curve"}
            </h2>
            {hasLiveQuotes && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
                <span className="relative flex h-1.5 w-1.5">
                  {marketOpen && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                </span>
                Groww Live
              </span>
            )}
            {periodDeltaText && (
              <span
                className={`text-xs font-bold tabular-nums ${
                  isPositiveTrend
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {periodDeltaText}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {isIntraday
              ? intradaySessionDate
                ? `5-minute live intraday value across open holdings · Session ${formatFullDate(intradaySessionDate)}`
                : "5-minute live intraday value via Groww API across your open holdings"
              : "Daily mark-to-market portfolio value replayed from your transactions + live Groww LTP"}
          </p>
        </div>

        {/* Controls: Metric toggle + Timeframe tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(
              [
                { id: "value", label: isIntraday ? "Value" : "Value vs Cost" },
                { id: "pl", label: isIntraday ? "Day P/L" : "Net P/L ₹" },
                ...(!isIntraday ? [{ id: "return" as const, label: "ROI %" }] : []),
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMetric(opt.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  metric === opt.id
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(["1D", "1M", "3M", "6M", "1Y", "ALL"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  if (r === "1D" && metric === "return") setMetric("value");
                  onRangeChange(r);
                }}
                className={`rounded-md px-2 py-1 text-[11px] font-bold transition ${
                  activeRange === r
                    ? "bg-[#1e3a8a] text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          {isIntraday && growwConfigured && (
            <button
              type="button"
              onClick={onRefreshIntraday}
              disabled={intradayLoading}
              title="Refresh 5-min intraday candles from Groww"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              <RefreshCw className={`h-3 w-3 ${intradayLoading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {/* Chart Body */}
      <div className="mt-4 h-[250px] w-full">
        {isIntraday ? (
          !growwConfigured ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center dark:border-slate-800 dark:bg-slate-950/40">
              <KeyRound className="h-6 w-6 text-emerald-600" />
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Connect your Groww API Key for Live 1D Intraday Graph
              </div>
              <p className="max-w-md text-[11px] text-slate-500 dark:text-slate-400">
                Read-only live prices &amp; 5-minute intraday candles work directly on Vercel without a static IP.
              </p>
              <button
                type="button"
                onClick={onOpenGrowwModal}
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
              >
                <Activity className="h-3.5 w-3.5" />
                Connect Groww API Key
              </button>
            </div>
          ) : intradayLoading && intradaySeries.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
              <RefreshCw className="h-4 w-4 animate-spin" />
              Loading live 5-minute candles from Groww...
            </div>
          ) : intradayError && intradaySeries.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-rose-600 dark:text-rose-400">
              <div>{intradayError}</div>
              <button
                type="button"
                onClick={onRefreshIntraday}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Retry
              </button>
            </div>
          ) : intradaySeries.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              No intraday candles available yet for your open holdings.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={intradaySeries} margin={{ top: 8, right: 12, left: 4, bottom: 2 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={strokeColor} stopOpacity={0.24} />
                    <stop offset="95%" stopColor={strokeColor} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-800" />
                <XAxis
                  dataKey="timeLabel"
                  tick={{ fontSize: 10, fill: "#64748b" }}
                  minTickGap={28}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={intradayDomain}
                  tickFormatter={(v) => formatCompactInrAxis(Number(v))}
                  tick={{ fontSize: 10, fill: "#64748b" }}
                  width={62}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0].payload as IntradayPortfolioPoint;
                    return (
                      <div className="min-w-[195px] rounded-lg border border-slate-200 bg-white/95 p-2.5 text-xs shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
                        <div className="mb-1.5 font-bold text-slate-800 dark:text-slate-100">
                          {pt.isLivePoint
                            ? "Live LTP (Now)"
                            : `${intradaySessionDate ? formatShortDate(intradaySessionDate) : "Today"} · ${pt.timeLabel} IST`}
                        </div>
                        <div className="space-y-1 tabular-nums">
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Portfolio Value</span>
                            <span className="font-bold text-slate-900 dark:text-white">
                              {formatInr(pt.portfolioValue)}
                            </span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Today&apos;s P/L</span>
                            <span
                              className={`font-bold ${
                                pt.dayPL >= 0 ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              {formatSignedInrPlain(pt.dayPL)} ({formatPct(pt.dayPLPct)})
                            </span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Unrealized P/L</span>
                            <span
                              className={`font-semibold ${
                                pt.unrealizedPL >= 0 ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              {formatSignedInrPlain(pt.unrealizedPL)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                />
                {metric === "value" && intradayPrevClose > 0 && (
                  <ReferenceLine
                    y={intradayPrevClose}
                    stroke="#64748b"
                    strokeDasharray="4 4"
                    strokeWidth={1.2}
                    label={{
                      value: `Prev Close ${formatCompactInrAxis(intradayPrevClose)}`,
                      position: "insideTopRight",
                      fill: "#64748b",
                      fontSize: 10,
                    }}
                  />
                )}
                {metric === "pl" && (
                  <ReferenceLine y={0} stroke="#64748b" strokeDasharray="4 4" strokeWidth={1.2} />
                )}
                <Area
                  type="monotone"
                  dataKey={metric === "pl" ? "dayPL" : "portfolioValue"}
                  name={metric === "pl" ? "Today's P/L" : "Portfolio Value"}
                  stroke={strokeColor}
                  strokeWidth={2}
                  fill={`url(#${gradientId})`}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff", fill: strokeColor }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )
        ) : filteredHistorical.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            Loading historical portfolio chart...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={filteredHistorical} margin={{ top: 8, right: 12, left: 4, bottom: 2 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={strokeColor} stopOpacity={0.22} />
                  <stop offset="95%" stopColor={strokeColor} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-800" />
              <XAxis
                dataKey="date"
                tickFormatter={(d) => formatShortDate(String(d))}
                tick={{ fontSize: 10, fill: "#64748b" }}
                minTickGap={28}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={histDomain}
                tickFormatter={(v) =>
                  metric === "return" ? `${Number(v).toFixed(1)}%` : formatCompactInrAxis(Number(v))
                }
                tick={{ fontSize: 10, fill: "#64748b" }}
                width={62}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0].payload as PortfolioEquityPoint;
                  return (
                    <div className="min-w-[205px] rounded-lg border border-slate-200 bg-white/95 p-2.5 text-xs shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
                      <div className="mb-1.5 flex items-center justify-between gap-2 font-bold text-slate-800 dark:text-slate-100">
                        <span>{formatFullDate(pt.date)}</span>
                        {pt.isLivePoint && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            LIVE
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 tabular-nums">
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Market Value</span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {formatInr(pt.portfolioValue)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Open Cost Basis</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {formatInr(pt.openCostBasis)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4 border-t border-slate-100 pt-1 dark:border-slate-800">
                          <span className="text-slate-500">Unrealized P/L</span>
                          <span
                            className={`font-semibold ${
                              pt.unrealizedPL >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {formatSignedInrPlain(pt.unrealizedPL)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Realized P/L</span>
                          <span
                            className={`font-semibold ${
                              pt.realizedPL >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {formatSignedInrPlain(pt.realizedPL)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Net Total P/L</span>
                          <span
                            className={`font-bold ${
                              pt.netPL >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {formatSignedInrPlain(pt.netPL)} ({formatPct(pt.returnPct)})
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />

              {metric === "value" ? (
                <>
                  <Area
                    type="monotone"
                    dataKey="portfolioValue"
                    name="Portfolio Market Value"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill={`url(#${gradientId})`}
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff", fill: strokeColor }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="stepAfter"
                    dataKey="openCostBasis"
                    name="Open Cost Basis"
                    stroke="#64748b"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                </>
              ) : metric === "pl" ? (
                <>
                  <ReferenceLine y={0} stroke="#64748b" strokeDasharray="4 4" strokeWidth={1.2} />
                  <Area
                    type="monotone"
                    dataKey="netPL"
                    name="Net Total P/L"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill={`url(#${gradientId})`}
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff", fill: strokeColor }}
                    isAnimationActive={false}
                  />
                </>
              ) : (
                <>
                  <ReferenceLine y={0} stroke="#64748b" strokeDasharray="4 4" strokeWidth={1.2} />
                  <Area
                    type="monotone"
                    dataKey="returnPct"
                    name="Portfolio ROI %"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill={`url(#${gradientId})`}
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff", fill: strokeColor }}
                    isAnimationActive={false}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
