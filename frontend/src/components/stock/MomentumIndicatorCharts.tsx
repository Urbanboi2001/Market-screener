"use client";

import React, { useId, useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatFullDate, formatShortDate } from "@/lib/format";
import type { StockDetailResponse } from "@/lib/types";

export interface IndicatorTradeMarker {
  tx: {
    id: string;
    action: "Buy" | "Sell";
  };
  chartDate: string;
}

interface Props {
  series: StockDetailResponse["series"];
  latestRsi14?: number | null;
  latestRoc25?: number | null;
  scanWindowInfo?: { startDate: string; endDate: string } | null;
  showTrades: boolean;
  plottedMarkers: IndicatorTradeMarker[];
  syncId?: string;
}

function getRsiZone(val: number): { label: string; badgeClass: string; textClass: string } {
  if (val >= 70) {
    return {
      label: "Overbought",
      badgeClass: "bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800/80",
      textClass: "text-rose-600 dark:text-rose-400",
    };
  }
  if (val <= 30) {
    return {
      label: "Oversold",
      badgeClass: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800/80",
      textClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (val >= 50) {
    return {
      label: "Bullish",
      badgeClass: "bg-violet-50 text-violet-700 ring-1 ring-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:ring-violet-800/80",
      textClass: "text-violet-600 dark:text-violet-400",
    };
  }
  return {
    label: "Weak",
    badgeClass: "bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-800/80",
    textClass: "text-amber-600 dark:text-amber-400",
  };
}

function getRocBadgeClass(val: number | null): string {
  if (val === null || !Number.isFinite(val)) {
    return "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";
  }
  if (val > 0) {
    return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800/80";
  }
  if (val < 0) {
    return "bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800/80";
  }
  return "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";
}

function formatSigned(val: number, decimals = 1, suffix = ""): string {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(decimals)}${suffix}`;
}

interface CustomIndicatorTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{ value?: number | null }>;
  kind: "rsi" | "roc";
}

function IndicatorTooltip({ active, label, payload, kind }: CustomIndicatorTooltipProps) {
  if (!active || !label || !payload || payload.length === 0) return null;
  const raw = payload[0]?.value;
  const val = typeof raw === "number" && Number.isFinite(raw) ? raw : null;

  return (
    <div className="min-w-[165px] rounded-lg border border-slate-200 bg-white/95 px-2.5 py-2 text-xs shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
      <div className="mb-1 font-semibold text-slate-800 dark:text-slate-100">
        {formatFullDate(String(label))}
      </div>
      {kind === "rsi" ? (
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <span className="h-2 w-2 rounded-full bg-violet-600" />
            RSI (14)
          </span>
          {val !== null ? (
            <span className="flex items-center gap-1.5 font-semibold tabular-nums text-slate-900 dark:text-white">
              <span>{val.toFixed(2)}</span>
              <span className={`text-[10px] font-bold ${getRsiZone(val).textClass}`}>
                {getRsiZone(val).label}
              </span>
            </span>
          ) : (
            <span className="tabular-nums text-slate-400">—</span>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <span
              className={`h-2 w-2 rounded-full ${
                val === null ? "bg-slate-400" : val >= 0 ? "bg-emerald-500" : "bg-rose-500"
              }`}
            />
            ROC (25)
          </span>
          {val !== null ? (
            <span
              className={`font-semibold tabular-nums ${
                val > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : val < 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-slate-700 dark:text-slate-200"
              }`}
            >
              {formatSigned(val, 2, "%")}
            </span>
          ) : (
            <span className="tabular-nums text-slate-400">—</span>
          )}
        </div>
      )}
    </div>
  );
}

export function MomentumIndicatorCharts({
  series,
  latestRsi14,
  latestRoc25,
  scanWindowInfo,
  showTrades,
  plottedMarkers,
  syncId = "stock-detail-charts",
}: Props) {
  const uid = useId().replace(/:/g, "");
  const rsiFillId = `rsi14Fill-${uid}`;
  const rocFillId = `roc25Fill-${uid}`;
  const rocStrokeId = `roc25Stroke-${uid}`;

  const rsiStats = useMemo(() => {
    let first: number | null = null;
    let last: number | null = null;
    let validCount = 0;
    for (const b of series) {
      const v = b.rsi_14;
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
  }, [series]);

  const rocStats = useMemo(() => {
    let first: number | null = null;
    let last: number | null = null;
    let minVal = Infinity;
    let maxVal = -Infinity;
    let validCount = 0;
    for (const b of series) {
      const v = b.roc_25;
      if (typeof v === "number" && Number.isFinite(v)) {
        if (first === null) first = v;
        last = v;
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
        validCount += 1;
      }
    }

    if (validCount === 0) {
      return {
        first: null,
        last: null,
        delta: null,
        validCount: 0,
        domain: [-10, 10] as [number, number],
        zeroOffset: 0.5,
      };
    }

    const dataMax = Math.max(maxVal, 0);
    const dataMin = Math.min(minVal, 0);
    const span = Math.max(dataMax - dataMin, 4);
    const pad = span * 0.14;
    const domMin = Math.floor(dataMin - pad);
    const domMax = Math.ceil(dataMax + pad);

    let zeroOffset = 0.5;
    if (dataMax <= 0) {
      zeroOffset = 0;
    } else if (dataMin >= 0) {
      zeroOffset = 1;
    } else {
      zeroOffset = dataMax / (dataMax - dataMin);
    }

    return {
      first,
      last,
      delta: first !== null && last !== null ? last - first : null,
      validCount,
      domain: [domMin, domMax] as [number, number],
      zeroOffset,
    };
  }, [series]);

  const currentRsi =
    typeof latestRsi14 === "number" && Number.isFinite(latestRsi14)
      ? latestRsi14
      : rsiStats.last;
  const currentRoc =
    typeof latestRoc25 === "number" && Number.isFinite(latestRoc25)
      ? latestRoc25
      : rocStats.last;

  const rsiZone = currentRsi !== null ? getRsiZone(currentRsi) : null;

  return (
    <>
      {/* RSI (14) Sub-chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              RSI (14)
            </span>
            <span className="text-[10px] text-slate-400">
              14-day Wilder · 70 overbought · 30 oversold
            </span>
          </div>
          <div className="flex items-center gap-2 tabular-nums">
            {rsiStats.delta !== null && rsiStats.first !== null && rsiStats.last !== null && (
              <span
                className={`text-[11px] font-semibold ${
                  rsiStats.delta >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
                title="Change in RSI (14) over visible chart window"
              >
                {rsiStats.first.toFixed(1)} → {rsiStats.last.toFixed(1)} (
                {formatSigned(rsiStats.delta, 1)})
              </span>
            )}
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                rsiZone
                  ? rsiZone.badgeClass
                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              RSI {currentRsi !== null ? currentRsi.toFixed(1) : "—"}
              {rsiZone ? ` · ${rsiZone.label}` : ""}
            </span>
          </div>
        </div>

        {rsiStats.validCount === 0 ? (
          <div className="flex h-32 items-center justify-center text-xs text-slate-400">
            Not enough 14-day trading history yet to plot RSI (14).
          </div>
        ) : (
          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={series}
                syncId={syncId}
                margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id={rsiFillId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#7c3aed" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#7c3aed" stopOpacity={0.02} />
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
                  ticks={[0, 30, 50, 70, 100]}
                  tick={{ fontSize: 10, fill: "#64748b" }}
                  width={34}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={(props) => (
                    <IndicatorTooltip
                      active={props.active}
                      label={props.label ? String(props.label) : undefined}
                      payload={props.payload as Array<{ value?: number | null }>}
                      kind="rsi"
                    />
                  )}
                />
                <ReferenceArea y1={70} y2={100} fill="#f43f5e" fillOpacity={0.05} />
                <ReferenceArea y1={0} y2={30} fill="#10b981" fillOpacity={0.05} />
                <ReferenceLine
                  y={70}
                  stroke="#f43f5e"
                  strokeDasharray="4 3"
                  strokeOpacity={0.75}
                  label={{
                    value: "70",
                    position: "insideTopRight",
                    fill: "#e11d48",
                    fontSize: 9,
                    fontWeight: 700,
                  }}
                />
                <ReferenceLine
                  y={50}
                  stroke="#94a3b8"
                  strokeDasharray="3 3"
                  strokeOpacity={0.6}
                />
                <ReferenceLine
                  y={30}
                  stroke="#10b981"
                  strokeDasharray="4 3"
                  strokeOpacity={0.75}
                  label={{
                    value: "30",
                    position: "insideBottomRight",
                    fill: "#059669",
                    fontSize: 9,
                    fontWeight: 700,
                  }}
                />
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
                      key={`rsi-vline-${m.tx.id}`}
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
                  dataKey="rsi_14"
                  name="RSI (14)"
                  stroke="#7c3aed"
                  strokeWidth={2}
                  fill={`url(#${rsiFillId})`}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* ROC (25) Sub-chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              ROC (25)
            </span>
            <span className="text-[10px] text-slate-400">
              25-day Rate of Change (%) · 0% momentum line
            </span>
          </div>
          <div className="flex items-center gap-2 tabular-nums">
            {rocStats.delta !== null && rocStats.first !== null && rocStats.last !== null && (
              <span
                className={`text-[11px] font-semibold ${
                  rocStats.delta >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
                title="Change in ROC (25) over visible chart window"
              >
                {formatSigned(rocStats.first, 1, "%")} → {formatSigned(rocStats.last, 1, "%")}
              </span>
            )}
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${getRocBadgeClass(
                currentRoc
              )}`}
            >
              ROC {currentRoc !== null ? formatSigned(currentRoc, 1, "%") : "—"}
            </span>
          </div>
        </div>

        {rocStats.validCount === 0 ? (
          <div className="flex h-32 items-center justify-center text-xs text-slate-400">
            Not enough 25-day trading history yet to plot ROC (25).
          </div>
        ) : (
          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={series}
                syncId={syncId}
                margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id={rocFillId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset={rocStats.zeroOffset} stopColor="#10b981" stopOpacity={0.04} />
                    <stop offset={rocStats.zeroOffset} stopColor="#f43f5e" stopOpacity={0.04} />
                    <stop offset="100%" stopColor="#f43f5e" stopOpacity={0.28} />
                  </linearGradient>
                  <linearGradient id={rocStrokeId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#059669" />
                    <stop offset={rocStats.zeroOffset} stopColor="#059669" />
                    <stop offset={rocStats.zeroOffset} stopColor="#e11d48" />
                    <stop offset="100%" stopColor="#e11d48" />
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
                  domain={rocStats.domain}
                  tickFormatter={(v: number) => `${v > 0 ? "+" : ""}${Math.round(v)}%`}
                  tick={{ fontSize: 10, fill: "#64748b" }}
                  width={42}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={(props) => (
                    <IndicatorTooltip
                      active={props.active}
                      label={props.label ? String(props.label) : undefined}
                      payload={props.payload as Array<{ value?: number | null }>}
                      kind="roc"
                    />
                  )}
                />
                <ReferenceLine
                  y={0}
                  stroke="#64748b"
                  strokeDasharray="4 3"
                  strokeWidth={1.2}
                  strokeOpacity={0.8}
                  label={{
                    value: "0%",
                    position: "insideTopRight",
                    fill: "#64748b",
                    fontSize: 9,
                    fontWeight: 700,
                  }}
                />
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
                      key={`roc-vline-${m.tx.id}`}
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
                  dataKey="roc_25"
                  name="ROC (25)"
                  baseValue={0}
                  stroke={`url(#${rocStrokeId})`}
                  strokeWidth={2}
                  fill={`url(#${rocFillId})`}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </>
  );
}
