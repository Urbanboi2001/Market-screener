"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { api } from "@/lib/api";
import { formatPct, getRsBadgeClass } from "@/lib/format";
import type { ActionItem, TodaysActionResponse } from "@/lib/types";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";

interface Props {
  data: TodaysActionResponse | null;
  universe: string;
}

interface CardConfig {
  key: "up_4pct_vol" | "breakouts" | "new_52w_highs" | "leaders_slipping";
  title: string;
  description: string;
  rightMetric: "vol" | "rs";
}

const CARDS: CardConfig[] = [
  {
    key: "up_4pct_vol",
    title: "Up 4%+ on Volume",
    description: "Rose 4% or more on at least 2× the 20-day average volume.",
    rightMetric: "vol",
  },
  {
    key: "breakouts",
    title: "Breakouts Today",
    description: "Cleared their 20-day base pivot today, up 2%+ on 1.5× volume.",
    rightMetric: "vol",
  },
  {
    key: "new_52w_highs",
    title: "New 52-Week Highs",
    description: "Closed above their previous 52-week high today.",
    rightMetric: "rs",
  },
  {
    key: "leaders_slipping",
    title: "Leaders Slipping",
    description: "RS 80+ stocks that closed below their 50-day EMA today.",
    rightMetric: "rs",
  },
];

export function TodaysAction({ data, universe }: Props) {
  const { openStock } = useStockDrawer();

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Today&apos;s action</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Stocks that did something notable in the latest NSE session
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {CARDS.map((card) => {
          const bucket = data?.buckets?.[card.key];
          const count = bucket?.total_count ?? 0;
          const items: ActionItem[] = bucket?.items ?? [];

          return (
            <div
              key={card.key}
              className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    {card.title}
                  </span>
                  <span className="text-xs font-bold tabular-nums text-slate-500 dark:text-slate-400">{count}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                  {card.description}
                </p>

                <div className="mt-3 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                  {items.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">None today.</div>
                  ) : (
                    items.slice(0, 6).map((item, _idx, visibleItems) => {
                      const bucketSymbols = visibleItems.map((x) => x.symbol);
                      return (
                      <div
                        key={item.symbol}
                        onClick={() => openStock(item.symbol, { symbols: bucketSymbols })}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) =>
                          e.key === "Enter" && openStock(item.symbol, { symbols: bucketSymbols })
                        }
                        className="flex w-full cursor-pointer items-center justify-between gap-2 py-2 text-left transition hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="text-xs font-bold text-[#1e3a8a] dark:text-blue-400">{item.symbol}</span>
                          <span className="ml-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {item.company_name.length > 14
                              ? `${item.company_name.slice(0, 14)}…`
                              : item.company_name}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          <span
                            className={`text-xs font-semibold ${
                              (item.pct_change_1d ?? 0) >= 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {formatPct(item.pct_change_1d, 2)}
                          </span>
                          {card.rightMetric === "vol" ? (
                            <span className="w-12 text-right text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {item.vol_ratio_20 !== null ? `${item.vol_ratio_20.toFixed(1)}× vol` : "—"}
                            </span>
                          ) : (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${getRsBadgeClass(
                                item.rs_rating
                              )}`}
                            >
                              RS {item.rs_rating ?? "—"}
                            </span>
                          )}
                          <a
                            href={api.getGrowwChartUrl(item.symbol)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Open ${item.symbol} chart on Groww`}
                            className="rounded bg-emerald-50 px-1 py-0.5 text-[9px] font-bold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                          >
                            G
                          </a>
                          <a
                            href={api.getScreenerInUrl(item.symbol)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Open ${item.symbol} on Screener.in`}
                            className="rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-bold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
                          >
                            S
                          </a>
                        </div>
                      </div>
                      );
                    })
                  )}
                </div>
              </div>

              {count > 0 && (
                <Link
                  href={`/screener?universe=${universe}&action=${card.key}`}
                  className="mt-3 inline-flex items-center gap-1 border-t border-slate-100 pt-2.5 text-[11px] font-semibold text-[#1e3a8a] hover:underline dark:border-slate-800 dark:text-blue-400"
                >
                  Open all {count} in Screener
                  <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

