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

function fmtYoY(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val > 0 ? "+" : ""}${val.toFixed(1)}%`;
}

interface CustomTooltipPayload {
  dataKey?: string;
  value?: number | null;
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
  metric: "rev" | "pat";
}) {
  if (!active || !label || !payload || payload.length === 0) return null;
  const absItem = payload.find((p) => p.dataKey === metric);
  const pctItem = payload.find((p) => p.dataKey === `${metric}_yoy`);
  const absVal = absItem?.value ?? null;
  const pctVal = pctItem?.value ?? null;

  return (
    <div className="min-w-[155px] rounded-lg border border-slate-200 bg-white/95 p-2.5 text-xs shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
      <div className="mb-1 font-bold text-slate-800 dark:text-slate-100">{label}</div>
      <div className="space-y-0.5 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500">{metric === "rev" ? "Revenue" : "PAT"}</span>
          <span className="font-bold text-slate-900 dark:text-white">{fmtCr(absVal)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500">QoQ Growth</span>
          <span
            className={`font-bold ${
              pctVal === null
                ? "text-slate-400"
                : pctVal >= 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {fmtYoY(pctVal)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function QuarterlyFundamentalsChart({ symbol, initialQuarters }: Props) {
  const [quarters, setQuarters] = useState<QuarterlyMetric[]>(initialQuarters || []);
  const [loading, setLoading] = useState<boolean>(!initialQuarters || initialQuarters.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ViewMode>("both");

  useEffect(() => {
    if (initialQuarters && initialQuarters.length > 0) {
      setQuarters(initialQuarters);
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
          setError(json.error || "Unable to load quarterly financials");
          setQuarters([]);
          return;
        }
        setQuarters(Array.isArray(json.quarters) ? json.quarters : []);
      })
      .catch(() => {
        if (active) setError("Could not fetch quarterly financials.");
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

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40 space-y-4">
      {/* Header + Mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#1e3a8a] dark:text-blue-400" />
          <div>
            <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Quarterly Revenue &amp; PAT Growth (Last 8 Quarters)
            </h3>
            <p className="text-[10px] text-slate-400">
              Consolidated financials in ₹ Crores + QoQ Growth % (via Screener.in)
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
          {(
            [
              { id: "both", label: "₹ Cr + %" },
              { id: "abs", label: "Absolute ₹" },
              { id: "pct", label: "QoQ %" },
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

      {loading ? (
        <div className="flex h-36 items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#1e3a8a]" />
          Loading last 8 quarters of Revenue &amp; PAT...
        </div>
      ) : error ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {error}
        </div>
      ) : last8.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900/40">
          Quarterly Revenue &amp; PAT data not available for {symbol}.
        </div>
      ) : (
        <>
          {/* Quick Last-2Q Summary Pills */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
            {q1 && (
              <span className="rounded-md bg-blue-50 px-2 py-1 font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                Latest Rev ({q1.q}): {fmtCr(q1.rev)}{" "}
                <span className="opacity-80">({fmtYoY(q1.rev_yoy)} QoQ)</span>
              </span>
            )}
            {q1 && (
              <span
                className={`rounded-md px-2 py-1 font-semibold ${
                  (q1.pat_yoy ?? -1) >= 0
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                }`}
              >
                PAT Q1 ({q1.q}): {fmtCr(q1.pat)} ({fmtYoY(q1.pat_yoy)} QoQ)
              </span>
            )}
            {q2 && (
              <span
                className={`rounded-md px-2 py-1 font-semibold ${
                  (q2.pat_yoy ?? -1) >= 0
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                }`}
              >
                PAT Q2 ({q2.q}): {fmtCr(q2.pat)} ({fmtYoY(q2.pat_yoy)} QoQ)
              </span>
            )}
          </div>

          {/* Chart 1: Revenue (₹ Cr Bars + YoY % Line) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                Revenue (Sales) — Absolute ₹ Cr &amp; QoQ Growth %
              </span>
              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                {mode !== "pct" && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-blue-600" /> Revenue (₹ Cr)
                  </span>
                )}
                {mode !== "abs" && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-emerald-600" /> QoQ %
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
                  {mode !== "abs" && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="rev_yoy"
                      name="Rev QoQ %"
                      stroke="#059669"
                      strokeWidth={2}
                      dot={{ r: 3.5, fill: "#059669", stroke: "#ffffff", strokeWidth: 1.5 }}
                      connectNulls
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: PAT / Net Profit (₹ Cr Bars + YoY % Line) */}
          <div className="space-y-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                PAT (Net Profit) — Absolute ₹ Cr &amp; QoQ Growth %
              </span>
              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                {mode !== "pct" && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-emerald-600" /> PAT (₹ Cr)
                  </span>
                )}
                {mode !== "abs" && (
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-violet-600" /> QoQ %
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
                  {mode !== "abs" && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="pat_yoy"
                      name="PAT QoQ %"
                      stroke="#7c3aed"
                      strokeWidth={2}
                      dot={{ r: 3.5, fill: "#7c3aed", stroke: "#ffffff", strokeWidth: 1.5 }}
                      connectNulls
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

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
                    <td key={`rev-${q.q}`} className="whitespace-nowrap px-1.5 py-1 font-medium text-slate-800 dark:text-slate-100">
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
                      key={`ry-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-semibold ${
                        q.rev_yoy === null
                          ? "text-slate-400"
                          : q.rev_yoy >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {fmtYoY(q.rev_yoy)}
                    </td>
                  ))}
                </tr>
                <tr>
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
                      key={`py-${q.q}`}
                      className={`whitespace-nowrap px-1.5 py-1 font-bold ${
                        q.pat_yoy === null
                          ? "text-slate-400"
                          : q.pat_yoy >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {fmtYoY(q.pat_yoy)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

