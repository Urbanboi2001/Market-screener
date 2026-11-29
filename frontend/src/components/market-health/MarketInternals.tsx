"use client";

import React, { useMemo, useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatShortDate, getRegimeTextClass } from "@/lib/format";
import type { MarketHealthPoint, MarketHealthResponse } from "@/lib/types";

interface Props {
  data: MarketHealthResponse;
  universe: string;
  range: string;
  onUniverseChange: (u: string) => void;
  onRangeChange: (r: string) => void;
}

type ParticipationMode = "20D" | "50D" | "100D" | "200D";
type HlMode = "1M" | "3M" | "1Y";
type AdMode = "20D" | "40D" | "AD_LINE";

function getParticipationStatus(v: number | null): string {
  if (v === null) return "No data";
  if (v > 80) return "Stretched";
  if (v >= 50) return "Healthy";
  if (v >= 20) return "Weakening";
  return "Washed out";
}

function getAdStatus(v: number | null): string {
  if (v === null) return "No data";
  if (v > 1.25) return "Strong";
  if (v >= 0.75) return "Neutral";
  return "Weak";
}

export function MarketInternals({ data, universe, range, onUniverseChange, onRangeChange }: Props) {
  const [partMode, setPartMode] = useState<ParticipationMode>("50D");
  const [hlMode, setHlMode] = useState<HlMode>("1M");
  const [adMode, setAdMode] = useState<AdMode>("20D");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const series = data.series;
  const activePoint: MarketHealthPoint | null = useMemo(() => {
    if (!series.length) return null;
    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < series.length) {
      return series[hoveredIdx];
    }
    return series[series.length - 1];
  }, [series, hoveredIdx]);

  const isHovering = hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < series.length;
  const activeDateLabel = activePoint
    ? `${isHovering ? "Day" : "Latest"} · ${formatShortDate(activePoint.date)}`
    : "—";

  // Dynamic data keys based on selected toggles
  const partKey =
    partMode === "20D"
      ? "pct_above_20d"
      : partMode === "50D"
      ? "pct_above_50d"
      : partMode === "100D"
      ? "pct_above_100d"
      : "pct_above_200d";

  const hlNetKey = hlMode === "1M" ? "net_hl_1m" : hlMode === "3M" ? "net_hl_3m" : "net_hl_1y";
  const hlSmaKey = hlMode === "1M" ? "net_hl_sma9_1m" : hlMode === "3M" ? "net_hl_sma9_3m" : "net_hl_sma9_1y";
  const hlNhKey = hlMode === "1M" ? "nh_1m" : hlMode === "3M" ? "nh_3m" : "nh_1y";
  const hlNlKey = hlMode === "1M" ? "nl_1m" : hlMode === "3M" ? "nl_3m" : "nl_1y";

  const adKey = adMode === "20D" ? "ad_ratio_20d" : adMode === "40D" ? "ad_ratio_40d" : "ad_line_cum";

  // Symmetric Y domain for New Highs - Lows
  const hlAbsMax = useMemo(() => {
    let maxVal = 20;
    for (const pt of series) {
      const n = Math.abs((pt[hlNetKey] as number | null) ?? 0);
      const s = Math.abs((pt[hlSmaKey] as number | null) ?? 0);
      if (n > maxVal) maxVal = n;
      if (s > maxVal) maxVal = s;
    }
    return Math.ceil(maxVal * 1.12);
  }, [series, hlNetKey, hlSmaKey]);

  // Domain for A/D Ratio
  const adDomain = useMemo<[number, number]>(() => {
    if (adMode === "AD_LINE") {
      let minV = Infinity;
      let maxV = -Infinity;
      for (const pt of series) {
        const v = pt.ad_line_cum;
        if (v !== null) {
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
      if (!Number.isFinite(minV)) return [-100, 100];
      const pad = Math.max(20, (maxV - minV) * 0.1);
      return [Math.floor(minV - pad), Math.ceil(maxV + pad)];
    }
    let minV = 0.55;
    let maxV = 1.65;
    for (const pt of series) {
      const v = pt[adKey] as number | null;
      if (v !== null) {
        if (v < minV) minV = Math.max(0.2, v - 0.1);
        if (v > maxV) maxV = Math.min(4.0, v + 0.15);
      }
    }
    return [Number(minV.toFixed(2)), Number(maxV.toFixed(2))];
  }, [series, adKey, adMode]);

  // Benchmark domain for faint overlay
  const benchDomain = useMemo<[number, number]>(() => {
    let minV = Infinity;
    let maxV = -Infinity;
    for (const pt of series) {
      if (pt.benchmark_close !== null) {
        if (pt.benchmark_close < minV) minV = pt.benchmark_close;
        if (pt.benchmark_close > maxV) maxV = pt.benchmark_close;
      }
    }
    if (!Number.isFinite(minV)) return [0, 100];
    const pad = (maxV - minV) * 0.08 || 100;
    return [minV - pad, maxV + pad];
  }, [series]);

  const partVal = activePoint ? (activePoint[partKey] as number | null) : null;
  const partStatus = getParticipationStatus(partVal);

  const hlNetVal = activePoint ? (activePoint[hlNetKey] as number | null) : null;
  const hlNhVal = activePoint ? (activePoint[hlNhKey] as number | null) : null;
  const hlNlVal = activePoint ? (activePoint[hlNlKey] as number | null) : null;
  const hlStatus =
    hlNetVal === null ? "No data" : hlNetVal >= 0 ? "More highs than lows" : "More lows than highs";

  const adVal = activePoint ? (activePoint[adKey] as number | null) : null;
  const adStatus =
    adMode === "AD_LINE"
      ? (activePoint?.advances ?? 0) >= (activePoint?.declines ?? 0)
        ? "Advancing"
        : "Declining"
      : getAdStatus(adVal);

  // Sync hover handler across all 3 charts
  const handleMouseMove = (state: { activeTooltipIndex?: number }) => {
    if (typeof state?.activeTooltipIndex === "number") {
      setHoveredIdx(state.activeTooltipIndex);
    }
  };

  const handleMouseLeave = () => {
    setHoveredIdx(null);
  };

  // Pick 3 clean X-axis tick dates (start, mid, end) matching screenshot style
  const xTicks = useMemo(() => {
    if (series.length < 3) return series.map((s) => s.date);
    return [series[0].date, series[Math.floor(series.length / 2)].date, series[series.length - 1].date];
  }, [series]);

  return (
    <section className="space-y-3">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Market internals</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            How broad the move is underneath the index · faint line: {data.universe_label} · hover any chart to read that day on all three
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={universe}
            onChange={(e) => onUniverseChange(e.target.value)}
            aria-label="Select NSE universe"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {data.available_universes.map((u) => (
              <option key={u.code} value={u.code}>
                {u.label}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
            {["3M", "6M", "1Y"].map((r) => (
              <button
                key={r}
                onClick={() => onRangeChange(r)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  range === r
                    ? "bg-[#25489c] text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3 Synchronized Breadth Cards */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* CARD 1: PARTICIPATION */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Participation
              </span>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                {(["20D", "50D", "100D", "200D"] as ParticipationMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setPartMode(m)}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      partMode === m
                        ? "bg-[#25489c] text-white"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                  {partVal !== null ? `${Math.round(partVal)}%` : "—"}
                </span>
                <span className={`text-xs font-semibold ${getRegimeTextClass(partStatus)}`}>{partStatus}</span>
              </div>
              <span className="text-[11px] tabular-nums text-slate-400">{activeDateLabel}</span>
            </div>

            <div className="mt-3 h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={series}
                  syncId="market-internals"
                  onMouseMove={handleMouseMove}
                  onMouseLeave={handleMouseLeave}
                  margin={{ top: 6, right: 6, left: -16, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="partArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#25489c" stopOpacity={0.14} />
                      <stop offset="95%" stopColor="#25489c" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="date"
                    ticks={xTicks}
                    tickFormatter={formatShortDate}
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    domain={[0, 100]}
                    ticks={[0, 20, 50, 80, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis yAxisId="bench" orientation="right" domain={benchDomain} hide />
                  <ReferenceArea yAxisId="left" y1={80} y2={100} fill="#dcfce7" fillOpacity={0.5} />
                  <ReferenceArea yAxisId="left" y1={0} y2={20} fill="#fee2e2" fillOpacity={0.55} />
                  <ReferenceLine yAxisId="left" y={50} stroke="#e2e8f0" strokeDasharray="3 3" />
                  <Tooltip content={() => null} cursor={{ stroke: "#64748b", strokeDasharray: "3 3", strokeWidth: 1 }} />
                  <Line
                    yAxisId="bench"
                    type="monotone"
                    dataKey="benchmark_close"
                    stroke="#cbd5e1"
                    strokeWidth={1.25}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey={partKey}
                    stroke="#25489c"
                    strokeWidth={1.75}
                    fill="url(#partArea)"
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Share of {data.universe_label} stocks closing above their {partMode.replace("D", "-day")} average. Above 80% is stretched, below 20% washed out.
          </p>
        </div>

        {/* CARD 2: NEW HIGHS - LOWS */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                New Highs – Lows
              </span>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                {(["1M", "3M", "1Y"] as HlMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setHlMode(m)}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      hlMode === m
                        ? "bg-[#25489c] text-white"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                  {hlNetVal !== null ? (hlNetVal > 0 ? `+${hlNetVal}` : `${hlNetVal}`) : "—"}
                </span>
                <span className={`text-xs font-semibold ${getRegimeTextClass(hlStatus)}`}>{hlStatus}</span>
              </div>
              <span className="text-[11px] tabular-nums text-slate-400">
                {activeDateLabel} · {hlNhVal ?? 0} highs, {hlNlVal ?? 0} lows
              </span>
            </div>

            <div className="mt-3 h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={series}
                  syncId="market-internals"
                  onMouseMove={handleMouseMove}
                  onMouseLeave={handleMouseLeave}
                  margin={{ top: 6, right: 6, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="date"
                    ticks={xTicks}
                    tickFormatter={formatShortDate}
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    domain={[-hlAbsMax, hlAbsMax]}
                    ticks={[-hlAbsMax, 0, hlAbsMax]}
                    tickFormatter={(v) => (v > 0 ? `+${v}` : `${v}`)}
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis yAxisId="bench" orientation="right" domain={benchDomain} hide />
                  <ReferenceLine yAxisId="left" y={0} stroke="#cbd5e1" />
                  <Tooltip content={() => null} cursor={{ stroke: "#64748b", strokeDasharray: "3 3", strokeWidth: 1 }} />
                  <Line
                    yAxisId="bench"
                    type="monotone"
                    dataKey="benchmark_close"
                    stroke="#cbd5e1"
                    strokeWidth={1.25}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Bar yAxisId="left" dataKey={hlNetKey} barSize={3} isAnimationActive={false}>
                    {series.map((entry, idx) => {
                      const val = (entry[hlNetKey] as number | null) ?? 0;
                      return <Cell key={idx} fill={val >= 0 ? "#86efac" : "#fca5a5"} />;
                    })}
                  </Bar>
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey={hlSmaKey}
                    stroke="#25489c"
                    strokeWidth={1.75}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            New {hlMode === "1M" ? "1-month" : hlMode === "3M" ? "3-month" : "52-week"} highs minus lows: each day (bars) and averaged over 9 sessions (line).
          </p>
        </div>

        {/* CARD 3: ADVANCE / DECLINE */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Advance / Decline
              </span>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                {(
                  [
                    { key: "20D", label: "20D" },
                    { key: "40D", label: "40D" },
                    { key: "AD_LINE", label: "A-D line" },
                  ] as Array<{ key: AdMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.key}
                    onClick={() => setAdMode(m.key)}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      adMode === m.key
                        ? "bg-[#25489c] text-white"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                  {adVal !== null
                    ? adMode === "AD_LINE"
                      ? adVal.toLocaleString("en-IN")
                      : adVal.toFixed(2)
                    : "—"}
                </span>
                <span className={`text-xs font-semibold ${getRegimeTextClass(adStatus)}`}>{adStatus}</span>
              </div>
              <span className="text-[11px] tabular-nums text-slate-400">
                {activeDateLabel} · {activePoint?.advances ?? 0} up, {activePoint?.declines ?? 0} down
              </span>
            </div>

            <div className="mt-3 h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={series}
                  syncId="market-internals"
                  onMouseMove={handleMouseMove}
                  onMouseLeave={handleMouseLeave}
                  margin={{ top: 6, right: 6, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="date"
                    ticks={xTicks}
                    tickFormatter={formatShortDate}
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    domain={adDomain}
                    ticks={adMode === "AD_LINE" ? undefined : [0.75, 1.0, 1.25]}
                    tickFormatter={(v) => (adMode === "AD_LINE" ? String(v) : Number(v).toFixed(2))}
                    tick={{ fontSize: 10, fill: "#94a3b8" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis yAxisId="bench" orientation="right" domain={benchDomain} hide />
                  {adMode !== "AD_LINE" && (
                    <>
                      <ReferenceArea yAxisId="left" y1={1.25} y2={adDomain[1]} fill="#dcfce7" fillOpacity={0.5} />
                      <ReferenceArea yAxisId="left" y1={adDomain[0]} y2={0.75} fill="#fee2e2" fillOpacity={0.55} />
                      <ReferenceLine yAxisId="left" y={1.0} stroke="#94a3b8" strokeDasharray="3 3" />
                    </>
                  )}
                  <Tooltip content={() => null} cursor={{ stroke: "#64748b", strokeDasharray: "3 3", strokeWidth: 1 }} />
                  <Line
                    yAxisId="bench"
                    type="monotone"
                    dataKey="benchmark_close"
                    stroke="#cbd5e1"
                    strokeWidth={1.25}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey={adKey}
                    stroke="#25489c"
                    strokeWidth={1.75}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {adMode === "AD_LINE"
              ? `Cumulative net advances minus declines across ${data.universe_label} sessions.`
              : `Stocks that rose ÷ stocks that fell over the last ${adMode.replace("D", "")} sessions. Above 1, more rose than fell.`}
          </p>
        </div>
      </div>
    </section>
  );
}

