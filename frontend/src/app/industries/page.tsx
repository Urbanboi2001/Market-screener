"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { api } from "@/lib/api";
import { formatCrores, formatFullDate, formatPct, getRsBadgeClass } from "@/lib/format";
import type { IndustryRow } from "@/lib/types";

export default function IndustriesPage() {
  const [universe, setUniverse] = useState("NIFTY500");
  const [latestDate, setLatestDate] = useState<string | null>(null);
  const [items, setItems] = useState<IndustryRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getIndustries(universe)
      .then((res) => {
        setLatestDate(res.latest_date);
        setItems(res.items);
      })
      .finally(() => setLoading(false));
  }, [universe]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Industry Strength &amp; Breadth
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ranked by average IBD RS Rating across NSE industries
            {latestDate ? ` · EOD ${formatFullDate(latestDate)}` : ""}
          </p>
        </div>

        <select
          value={universe}
          onChange={(e) => setUniverse(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="NIFTY500">Nifty 500</option>
          <option value="ALL_NSE">All NSE</option>
          <option value="NIFTY50">Nifty 50</option>
          <option value="NIFTYMID150">Nifty Midcap 150</option>
          <option value="NIFTYSML250">Nifty Smallcap 250</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                <th className="px-4 py-3">Industry</th>
                <th className="px-3 py-3 text-right">Stocks</th>
                <th className="px-3 py-3 text-right">Avg IBD RS</th>
                <th className="px-3 py-3 text-right">Avg Mansfield RS</th>
                <th className="px-3 py-3 text-right">RS 80+ Leaders</th>
                <th className="px-3 py-3 text-right">&gt; 50 DMA</th>
                <th className="px-3 py-3 text-right">&gt; 200 DMA</th>
                <th className="px-3 py-3 text-right">Median 1D</th>
                <th className="px-3 py-3 text-right">Median 3M</th>
                <th className="px-4 py-3 text-right">Turnover</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    Loading industry strength...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    No industry data available yet. Sync NSE EOD data first.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.industry} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                      <Link
                        href={`/screener?universe=${universe}&industry=${encodeURIComponent(row.industry)}`}
                        className="inline-flex items-center gap-1 hover:text-[#1e3a8a] hover:underline dark:hover:text-blue-400"
                      >
                        {row.industry}
                        <ArrowUpRight className="h-3 w-3 opacity-50" />
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {row.stock_count}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
                          row.avg_rs ? Math.round(row.avg_rs) : null
                        )}`}
                      >
                        {row.avg_rs !== null ? row.avg_rs.toFixed(1) : "—"}
                      </span>
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-semibold tabular-nums ${
                        (row.avg_mrs ?? 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {row.avg_mrs !== null ? `${row.avg_mrs > 0 ? "+" : ""}${row.avg_mrs.toFixed(1)}` : "—"}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                      {row.leaders_count}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <div className="inline-flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <div
                            className="h-full bg-[#25489c]"
                            style={{ width: `${Math.min(100, row.pct_above_50d ?? 0)}%` }}
                          />
                        </div>
                        <span className="w-9 text-right">{row.pct_above_50d !== null ? `${Math.round(row.pct_above_50d)}%` : "—"}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <div className="inline-flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <div
                            className="h-full bg-emerald-500"
                            style={{ width: `${Math.min(100, row.pct_above_200d ?? 0)}%` }}
                          />
                        </div>
                        <span className="w-9 text-right">{row.pct_above_200d !== null ? `${Math.round(row.pct_above_200d)}%` : "—"}</span>
                      </div>
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-semibold tabular-nums ${
                        (row.median_1d ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                      }`}
                    >
                      {formatPct(row.median_1d, 2)}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-semibold tabular-nums ${
                        (row.median_3m ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                      }`}
                    >
                      {formatPct(row.median_3m, 1)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCrores(row.total_turnover_cr, 0)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

