"use client";

import React, { useEffect, useState } from "react";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Loader2 } from "lucide-react";
import type { QuarterlyMetric } from "@/lib/types";

interface Props {
  symbol: string;
  initialQuarters?: QuarterlyMetric[];
}

type ViewMode = "both" | "abs" | "pct";
type GrowthBasis = "both" | "qoq" | "yoy";

function fmtCr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1000) return `${sign}₹${Math.round(abs).toLocaleString("en-IN")} Cr`;
  return `${sign}₹${abs.toFixed(1)} Cr`;
}

function fmtShortCr(val: number): string {
  if (!Number.isFinite(val)) return "";
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 100000) return `${sign}${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

function fmtEps(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sign = val < 0 ? "-" : "";
  return `${sign}₹${Math.abs(val).toFixed(2)}`;
}

function fmtShortEps(val: number): string {
  if (!Number.isFinite(val)) return "";
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}k`;
  if (abs >= 10) return `${sign}₹${Math.round(abs)}`;
  return `${sign}₹${abs.toFixed(1)}`;
}

function fmtGrowth(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val > 0 ? "+" : ""}${val.toFixed(1)}%`;
}

function growthColorClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-slate-400";
  return val >= 0
    ? "text-emerald-600 dark:text-emerald-400"
    : "text-rose-600 dark:text-rose-400";
}

interface CustomTooltipPayload {
  dataKey?: string;
  value?: number | null;
  payload?: QuarterlyMetric;
}

function QuarterTooltip({
  active,
  label,
  payload,
  metric,
}: {
  active?: boolean;
  label?: string;
  payload?: CustomTooltipPayload[];
  metric: "rev" | "pat" | "eps";
}) {
  if (!active || !label || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  const absVal = row ? (row[metric] ?? null) : null;
  const qoqVal = row ? (row[`${metric}_qoq` as keyof QuarterlyMetric] as number | null | undefined) ?? null : null;
  const yoyVal = row ? (row[`${metric}_yoy` as keyof QuarterlyMetric] as number | null | undefined) ?? null : null;

  const metricLabel = metric === "rev" ? "Revenue" : metric === "pat" ? "PAT" : "EPS";
  const formattedAbs = metric === "eps" ? fmtEps(absVal) : fmtCr(absVal);

  return (
    <div className="min-w-[168px] rounded-lg border border-slate-200 bg-white/95 p-2.5 text-xs shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
      <div className="mb-1 font-bold text-slate-800 dark:text-slate-100">{label}</div>
      <div className="space-y-0.5 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500">{metricLabel}</span>
          <span className="font-bold text-slate-900 dark:text-white">{formattedAbs}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500">QoQ Growth</span>
          <span className={`font-bold ${growthColorClass(qoqVal)}`}>{fmtGrowth(qoqVal)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500">YoY Growth</span>
          <span className={`font-bold ${growthColorClass(yoyVal)}`}>{fmtGrowth(yoyVal)}</span>
        </div>
      </div>
    </div>
  );
}

function hasEnrichedQuarters(list?: QuarterlyMetric[]): boolean {
  if (!Array.isArray(list) || list.length === 0) return false;
  return list.some(
    (q) =>
      (q.eps !== undefined && q.eps !== null) &&
      (q.pat_qoq !== undefined || q.rev_qoq !== undefined)
  );
}

export function QuarterlyFundamentalsChart({ symbol, initialQuarters }: Props) {
  const [quarters, setQuarters] = useState<QuarterlyMetric[]>(
    hasEnrichedQuarters(initialQuarters) ? initialQuarters! : []
  );
  const [loading, setLoading] = useState<boolean>(!hasEnrichedQuarters(initialQuarters));
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ViewMode>("both");
  const [growthBasis, setGrowthBasis] = useState<GrowthBasis>("both");

  useEffect(() => {
    if (hasEnrichedQuarters(initialQuarters)) {
      setQuarters(initialQuarters!);
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/fundamentals/${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!active) return;
        if (!res.ok) {
          if (initialQuarters && initialQuarters.length > 0) {
            setQuarters(initialQuarters);
            setError(null);
          } else {
            setError(json.error || "Unable to load quarterly financials");
            setQuarters([]);
          }
          return;
        }
        const fetched = Array.isArray(json.quarters) ? json.quarters : [];
        if (fetched.length > 0) {
          setQuarters(fetched);
        } else if (initialQuarters && initialQuarters.length > 0) {
          setQuarters(initialQuarters);
        } else {
          setQuarters([]);
        }
      })
      .catch(() => {
        if (!active) return;
        if (initialQuarters && initialQuarters.length > 0) {
          setQuarters(initialQuarters);
        } else {
          setError("Could not fetch quarterly financials.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [symbol, initialQuarters]);

  const last8 = quarters.slice(-8);
  const q1 = last8.length >= 1 ? last8[last8.length - 1] : null;
  const q2 = last8.length >= 2 ? last8[last8.length - 2] : null;
  const hasEpsData = last8.some((q) => q.eps !== null && q.eps !== undefined);

  const showQoQ = mode !== "abs" && (growthBasis === "both" || growthBasis === "qoq");
  const showYoY = mode !== "abs" && (growthBasis === "both" || growthBasis === "yoy");

  const basisLabel =
    growthBasis === "both" ? "QoQ & YoY %" : growthBasis === "qoq" ? "QoQ %" : "YoY %";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40 space-y-4">
      {/* Header + Mode & Basis switchers */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#1e3a8a] dark:text-blue-400" />
          <div>
            <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Quarterly Revenue, PAT &amp; EPS Growth (Last 8 Quarters)
            </h3>
            <p className="text-[10px] text-slate-400">
              Operating Sales, Total Net Profit (₹ Cr) &amp; Basic EPS (₹) · QoQ &amp; YoY % (via Screener.in)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Growth basis selector: QoQ + YoY | QoQ | YoY */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(
              [
                { id: "both", label: "QoQ + YoY" },
                { id: "qoq", label: "QoQ" },
                { id: "yoy", label: "YoY" },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setGrowthBasis(b.id)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                  growthBasis === b.id
                    ? "bg-violet-700 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>

          {/* Series mode selector: Value + % | Absolute | Growth % */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(
              [
                { id: "both", label: "Val + %" },
                { id: "abs", label: "Absolute" },
                { id: "pct", label: "Growth %" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                  mode === m.id
                    ? "bg-[#1e3a8a] text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex h-36 items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#1e3a8a]" />
          Loading last 8 quarters of Revenue, PAT &amp; EPS...
        </div>
      ) : error ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {error}
        </div>
      ) : last8.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900/40">
          Quarterly Revenue, PAT &amp; EPS data not available for {symbol}.
        </div>
      ) : (
        <>
          {/* Quick Latest-Quarter Summary Pills */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
            {q1 && (
              <span className="rounded-md bg-blue-50 px-2 py-1 font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                Rev ({q1.q}): {fmtCr(q1.rev)}{" "}
                <span className="opacity-80">
                  ({fmtGrowth(q1.rev_qoq)} QoQ · {fmtGrowth(q1.rev_yoy)} YoY)
                </span>
              </span>
            )}
            {q1 && (
              <span
                className={`rounded-md px-2 py-1 font-semibold ${
                  (q1.pat_yoy ?? q1.pat_qoq ?? -1) >= 0
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                }`}
              >
                PAT Q1 ({q1.q}): {fmtCr(q1.pat)}{" "}
                <span className="opacity-85">
                  ({fmtGrowth(q1.pat_qoq)} QoQ · {fmtGrowth(q1.pat_yoy)} YoY)
                </span>
              </span>
            )}
            {q1 && hasEpsData && (
              <span
                className={`rounded-md px-2 py-1 font-semibold ${
                  (q1.eps_yoy ?? q1.eps_qoq ?? -1) >= 0
                    ? "bg-indigo-50 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
                    : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                }`}
              >
                EPS ({q1.q}): {fmtEps(q1.eps)}{" "}
                <span className="opacity-85">
                  ({fmtGrowth(q1.eps_qoq)} QoQ · {fmtGrowth(q1.eps_yoy)} YoY)
                </span>
              </span>
            )}
            {q2 && (
              <span
                className={`rounded-md px-2 py-1 font-semibold ${
                  (q2.pat_yoy ?? q2.pat_qoq ?? -1) >= 0
                    ? "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                }`}
              >
                PAT Q2 ({q2.q}): {fmtCr(q2.pat)}{" "}
                <span className="opacity-85">
                  ({fmtGrowth(q2.pat_qoq)} QoQ · {fmtGrowth(q2.pat_yoy)} YoY)
                </span>
              </span>
            )}
          </div>

          {/* Chart 1: Revenue (₹ Cr Bars + QoQ & YoY % Lines) */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                Revenue (Sales) — ₹ Cr &amp; {basisLabel}
              </span>
              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                {mode !== "pct" && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-blue-600" /> Revenue (₹ Cr)
                  </span>
                )}
                {showQoQ && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-emerald-600" /> QoQ %
                  </span>
                )}
                {showYoY && (
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-amber-600" /> YoY %
                  </span>
                )}
              </div>
            </div>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={last8} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="q"
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  {mode !== "pct" && (
                    <YAxis
                      yAxisId="left"
                      tickFormatter={fmtShortCr}
                      tick={{ fontSize: 10, fill: "#64748b" }}
                      width={46}
                      axisLine={false}
                      tickLine={false}
                    />
                  )}
                  {mode !== "abs" && (
                    <YAxis
                      yAxisId="right"
                      orientation={mode === "pct" ? "left" : "right"}
                      tickFormatter={(v) => `${Math.round(Number(v))}%`}
                      tick={{ fontSize: 10, fill: "#059669" }}
                      width={44}
                      axisLine={false}
                      tickLine={false}
                    />
                  )}
                  <Tooltip
                    content={(props) => (
                      <QuarterTooltip
                        active={props.active}
                        label={props.label ? String(props.label) : undefined}
                        payload={props.payload as CustomTooltipPayload[]}
                        metric="rev"
                      />
                    )}
                  />
                  {mode !== "abs" && (
                    <ReferenceLine yAxisId="right" y={0} stroke="#94a3b8" strokeDasharray="3 3" />
                  )}
                  {mode !== "pct" && (
                    <Bar
                      yAxisId="left"
                      dataKey="rev"
                      name="Revenue (₹ Cr)"
                      fill="#2563eb"
                      fillOpacity={0.82}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                  )}
                  {showQoQ && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="rev_qoq"
                      name="Rev QoQ %"
                      stroke="#059669"
                      strokeWidth={2}
                      dot={{ r: 3.2, fill: "#059669", stroke: "#ffffff", strokeWidth: 1.5 }}
                      connectNulls
                    />
                  )}
                  {showYoY && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="rev_yoy"
                      name="Rev YoY %"
                      stroke="#d97706"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      dot={{ r: 3.2, fill: "#d97706", stroke: "#ffffff", strokeWidth: 1.5 }}
                      connectNulls
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: PAT / Net Profit (₹ Cr Bars + QoQ & YoY % Lines) */}
          <div className="space-y-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                PAT (Net Profit) — ₹ Cr &amp; {basisLabel}
              </span>
              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                {mode !== "pct" && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-emerald-600" /> PAT (₹ Cr)
                  </span>
                )}
                {showQoQ && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-violet-600" /> QoQ %
                  </span>
                )}
                {showYoY && (
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-sky-600" /> YoY %
                  </span>
                )}
              </div>
            </div>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={last8} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="q"
                    tick={{ fontSize: 10, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  {mode !== "pct" && (
                    <YAxis
                      yAxisId="left"
                      tickFormatter={fmtShortCr}
                      tick={{ fontSize: 10, fill: "#64748b" }}
                      width={46}
                      axisLine={false}
                      tickLine={false}
                    />
                  )}
                  {mode !== "abs" && (
                    <YAxis
                      yAxisId="right"
                      orientation={mode === "pct" ? "left" : "right"}
                      tickFormatter={(v) => `${Math.round(Number(v))}%`}
                      tick={{ fontSize: 10, fill: "#7c3aed" }}
                      width={44}
                      axisLine={false}
                      tickLine={false}
                    />
                  )}
                  <Tooltip
                    content={(props) => (
                      <QuarterTooltip
                        active={props.active}
                        label={props.label ? String(props.label) : undefined}
                        payload={props.payload as CustomTooltipPayload[]}
                        metric="pat"
                      />
                    )}
                  />
                  <ReferenceLine
                    yAxisId={mode === "pct" ? "right" : "left"}
                    y={0}
                    stroke="#94a3b8"
                    strokeDasharray="3 3"
                  />
                  {mode !== "pct" && (
                    <Bar
                      yAxisId="left"
                      dataKey="pat"
                      name="PAT (₹ Cr)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    >
                      {last8.map((entry, idx) => (
                        <Cell
                          key={`pat-cell-${idx}`}
                          fill={(entry.pat ?? 0) >= 0 ? "#10b981" : "#f43f5e"}
                          fillOpacity={0.85}
                        />
                      ))}
                    </Bar>
                  )}
                  {showQoQ && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="pat_qoq"
                      name="PAT QoQ %"
                      stroke="#7c3aed"
                      strokeWidth={2}
                      dot={{ r: 3.2, fill: "#7c3aed", stroke: "#ffffff", strokeWidth: 1.5 }}
                      connectNulls
                    />
                  )}
                  {showYoY && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="pat_yoy"
                      name="PAT YoY %"
                      stroke="#0284c7"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      dot={{ r: 3.2, fill: "#0284c7", stroke: "#ffffff", strokeWidth: 1.5 }}
                      connectNulls
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 3: EPS / Earnings Per Share (₹ Bars + QoQ & YoY % Lines) */}
          {hasEpsData && (
            <div className="space-y-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  EPS (Earnings Per Share) — ₹ &amp; {basisLabel}
                </span>
                <div className="flex items-center gap-3 text-[10px] text-slate-500">
                  {mode !== "pct" && (
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-indigo-600" /> EPS (₹)
                    </span>
                  )}
                  {showQoQ && (
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-teal-600" /> QoQ %
                    </span>
                  )}
                  {showYoY && (
                    <span className="flex items-center gap-1">
                      <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-amber-600" /> YoY %
                    </span>
                  )}
                </div>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={last8} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="q"
                      tick={{ fontSize: 10, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    {mode !== "pct" && (
                      <YAxis
                        yAxisId="left"
                        tickFormatter={fmtShortEps}
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        width={46}
                        axisLine={false}
                        tickLine={false}
                      />
                    )}
                    {mode !== "abs" && (
                      <YAxis
                        yAxisId="right"
                        orientation={mode === "pct" ? "left" : "right"}
                        tickFormatter={(v) => `${Math.round(Number(v))}%`}
                        tick={{ fontSize: 10, fill: "#0d9488" }}
                        width={44}
                        axisLine={false}
                        tickLine={false}
                      />
                    )}
                    <Tooltip
                      content={(props) => (
                        <QuarterTooltip
                          active={props.active}
                          label={props.label ? String(props.label) : undefined}
                          payload={props.payload as CustomTooltipPayload[]}
                          metric="eps"
                        />
                      )}
                    />
                    <ReferenceLine
                      yAxisId={mode === "pct" ? "right" : "left"}
                      y={0}
                      stroke="#94a3b8"
                      strokeDasharray="3 3"
                    />
                    {mode !== "pct" && (
                      <Bar
                        yAxisId="left"
                        dataKey="eps"
                        name="EPS (₹)"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={32}
                      >
                        {last8.map((entry, idx) => (
                          <Cell
                            key={`eps-cell-${idx}`}
                            fill={(entry.eps ?? 0) >= 0 ? "#4f46e5" : "#f43f5e"}
                            fillOpacity={0.85}
                          />
                        ))}
                      </Bar>
                    )}
                    {showQoQ && (
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="eps_qoq"
                        name="EPS QoQ %"
                        stroke="#0d9488"
                        strokeWidth={2}
                        dot={{ r: 3.2, fill: "#0d9488", stroke: "#ffffff", strokeWidth: 1.5 }}
                        connectNulls
                      />
                    )}
                    {showYoY && (
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="eps_yoy"
                        name="EPS YoY %"
                        stroke="#d97706"
                        strokeWidth={2}
                        strokeDasharray="4 3"
                        dot={{ r: 3.2, fill: "#d97706", stroke: "#ffffff", strokeWidth: 1.5 }}
                        connectNulls
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Compact 8-Quarter Numbers Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200/80 dark:border-slate-800">
            <table className="w-full border-collapse text-right text-[10.5px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-[9.5px] font-bold uppercase text-slate-500 dark:bg-slate-900">
                  <th className="px-2 py-1.5 text-left">Metric</th>
                  {last8.map((q) => (
                    <th key={q.q} className="whitespace-nowrap px-1.5 py-1.5">
                      {q.q}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-600 dark:text-slate-300">
                    Rev (₹ Cr)
                  </td>
                  {last8.map((q) => (
                    <td
                      key={`rev-${q.q}`}
                      className="whitespace-nowrap px-1.5 py-1 font-medium text-slate-800 dark:text-slate-100"
                    >
                      {q.rev !== null ? Math.round(q.rev).toLocaleString("en-IN") : "—"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-500">
                    Rev QoQ %
                  </td>
                  {last8.map((q) => (
                    <td
                      key={`rq-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-semibold ${growthColorClass(q.rev_qoq)}`}
                    >
                      {fmtGrowth(q.rev_qoq)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-500">
                    Rev YoY %
                  </td>
                  {last8.map((q) => (
                    <td
                      key={`ry-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-semibold ${growthColorClass(q.rev_yoy)}`}
                    >
                      {fmtGrowth(q.rev_yoy)}
                    </td>
                  ))}
                </tr>
                <tr className="border-t-2 border-slate-200/90 dark:border-slate-700/80">
                  <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-600 dark:text-slate-300">
                    PAT (₹ Cr)
                  </td>
                  {last8.map((q) => (
                    <td
                      key={`pat-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-semibold ${
                        q.pat === null
                          ? "text-slate-400"
                          : q.pat >= 0
                            ? "text-slate-900 dark:text-white"
                            : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {q.pat !== null ? Math.round(q.pat).toLocaleString("en-IN") : "—"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-500">
                    PAT QoQ %
                  </td>
                  {last8.map((q) => (
                    <td
                      key={`pq-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-bold ${growthColorClass(q.pat_qoq)}`}
                    >
                      {fmtGrowth(q.pat_qoq)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-500">
                    PAT YoY %
                  </td>
                  {last8.map((q) => (
                    <td
                      key={`py-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-bold ${growthColorClass(q.pat_yoy)}`}
                    >
                      {fmtGrowth(q.pat_yoy)}
                    </td>
                  ))}
                </tr>
                {hasEpsData && (
                  <>
                    <tr className="border-t-2 border-slate-200/90 dark:border-slate-700/80">
                      <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-600 dark:text-slate-300">
                        EPS (₹)
                      </td>
                      {last8.map((q) => (
                        <td
                          key={`eps-${q.q}`}
                          className={`whitespace-nowrap px-1.5 py-1 font-semibold ${
                            q.eps === null || q.eps === undefined
                              ? "text-slate-400"
                              : q.eps >= 0
                                ? "text-slate-900 dark:text-white"
                                : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {q.eps !== null && q.eps !== undefined ? q.eps.toFixed(2) : "—"}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-500">
                        EPS QoQ %
                      </td>
                      {last8.map((q) => (
                        <td
                          key={`eq-${q.q}`}
                          className={`whitespace-nowrap px-1.5 py-1 font-bold ${growthColorClass(q.eps_qoq)}`}
                        >
                          {fmtGrowth(q.eps_qoq)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-500">
                        EPS YoY %
                      </td>
                      {last8.map((q) => (
                        <td
                          key={`ey-${q.q}`}
                          className={`whitespace-nowrap px-1.5 py-1 font-bold ${growthColorClass(q.eps_yoy)}`}
                        >
                          {fmtGrowth(q.eps_yoy)}
                        </td>
                      ))}
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}


