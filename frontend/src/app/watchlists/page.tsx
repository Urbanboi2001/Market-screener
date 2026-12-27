"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { formatCrores, formatInr, formatPct, getRsBadgeClass } from "@/lib/format";
import type { Watchlist } from "@/lib/types";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";

export default function WatchlistsPage() {
  const { openStock } = useStockDrawer();
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [newListName, setNewListName] = useState("");
  const [addSymbol, setAddSymbol] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api.getWatchlists();
    setWatchlists(res.watchlists);
    if (res.watchlists.length > 0 && (selectedId === null || !res.watchlists.some((w) => w.id === selectedId))) {
      setSelectedId(res.watchlists[0].id);
    }
  }, [selectedId]);

  useEffect(() => {
    load();
  }, [load]);

  const activeList = watchlists.find((w) => w.id === selectedId) || null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) return;
    setError(null);
    try {
      const created = await api.createWatchlist(newListName.trim());
      setNewListName("");
      setSelectedId(created.id);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to create watchlist");
    }
  };

  const handleAddSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeList || !addSymbol.trim()) return;
    setError(null);
    try {
      await api.addToWatchlist(activeList.id, addSymbol.trim().toUpperCase());
      setAddSymbol("");
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Symbol not found in NSE database");
    }
  };

  const handleRemoveSymbol = async (symbol: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeList) return;
    await api.removeFromWatchlist(activeList.id, symbol);
    await load();
  };

  const handleDeleteList = async (id: number) => {
    await api.deleteWatchlist(id);
    setSelectedId(null);
    await load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Watchlists</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track your focus NSE setups with live RS Rating, Mansfield RS, 200 DMA &amp; Turnover
          </p>
        </div>

        <form onSubmit={handleCreate} className="flex items-center gap-2">
          <input
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
            placeholder="New watchlist name..."
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af]"
          >
            <Plus className="h-3.5 w-3.5" />
            Create
          </button>
        </form>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Watchlist Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {watchlists.map((wl) => (
          <button
            key={wl.id}
            onClick={() => setSelectedId(wl.id)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              wl.id === selectedId
                ? "border-[#1e3a8a] bg-[#eef2ff] text-[#1e3a8a] dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {wl.name}
            <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] tabular-nums dark:bg-slate-800">
              {wl.items.length}
            </span>
          </button>
        ))}
      </div>

      {activeList && (
        <div className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <form onSubmit={handleAddSymbol} className="flex w-full items-center gap-2 sm:w-auto">
              <input
                value={addSymbol}
                onChange={(e) => setAddSymbol(e.target.value)}
                placeholder="Add NSE symbol (e.g. RELIANCE)..."
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs uppercase outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 sm:w-64 sm:flex-initial"
              />
              <button
                type="submit"
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Add Stock
              </button>
            </form>

            {watchlists.length > 1 && (
              <button
                onClick={() => handleDeleteList(activeList.id)}
                className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:underline"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Watchlist
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <th className="px-4 py-2.5">Stock</th>
                  <th className="px-3 py-2.5 text-right">Price</th>
                  <th className="px-3 py-2.5 text-right">1D %</th>
                  <th className="px-3 py-2.5 text-right">IBD RS</th>
                  <th className="px-3 py-2.5 text-right">Mansfield RS</th>
                  <th className="px-3 py-2.5 text-right">Market Cap</th>
                  <th className="px-3 py-2.5 text-right">200 DMA</th>
                  <th className="px-3 py-2.5 text-right">vs 200 DMA</th>
                  <th className="px-3 py-2.5 text-right">20D Avg Turn.</th>
                  <th className="px-3 py-2.5 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {activeList.items.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-400">
                      This watchlist is empty. Star stocks in the Screener or add an NSE symbol above.
                    </td>
                  </tr>
                ) : (
                  activeList.items.map((it) => (
                    <tr
                      key={it.symbol}
                      onClick={() =>
                        openStock(it.symbol, {
                          symbols: activeList.items.map((item) => item.symbol),
                        })
                      }
                      className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{it.symbol}</span>
                          <a
                            href={api.getGrowwChartUrl(it.symbol)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Open ${it.symbol} chart on Groww`}
                            className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                          >
                            Groww
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                          <a
                            href={api.getScreenerInUrl(it.symbol)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Open ${it.symbol} fundamentals on Screener.in`}
                            className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
                          >
                            Screener
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </div>
                        <div className="text-[11px] text-slate-500">{it.company_name}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatInr(it.close)}</td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold tabular-nums ${
                          (it.pct_change_1d ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                        }`}
                      >
                        {formatPct(it.pct_change_1d)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(it.rs_rating)}`}>
                          {it.rs_rating ?? "—"}
                        </span>
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold tabular-nums ${
                          (it.mansfield_rs ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                        }`}
                      >
                        {it.mansfield_rs !== null
                          ? `${it.mansfield_rs > 0 ? "+" : ""}${it.mansfield_rs.toFixed(1)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatCrores(it.market_cap_cr, 0)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatInr(it.dma_200)}</td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold tabular-nums ${
                          (it.dist_dma_200_pct ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                        }`}
                      >
                        {formatPct(it.dist_dma_200_pct, 1)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatCrores(it.avg_turnover_20_cr, 1)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          onClick={(e) => handleRemoveSymbol(it.symbol, e)}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

