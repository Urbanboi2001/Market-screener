"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Save,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  CandlestickChart,
  type CandlestickChartHandle,
} from "@/components/stock/CandlestickChart";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";
import { api } from "@/lib/api";
import { formatFullDate, formatInr, formatPct, formatShortDate, getRsBadgeClass } from "@/lib/format";
import {
  buildAnnotatedChartSnapshot,
  compressImageFileToDataUrl,
  computeTradeRMultiple,
  EXECUTION_TAG_PRESETS,
  EXIT_REASON_PRESETS,
  fetchScreenshotDataUrl,
  LS_JOURNAL_IMG_PREFIX,
  SETUP_PRESETS,
  type JournalScreenshotMeta,
  type ScreenshotKind,
  type TradeCycle,
  type TradeJournalEntry,
} from "@/lib/journal";
import {
  computeTrailingStopMetrics,
  getTransactionCommission,
  getTransactionNetAmount,
  getTransactionSlippage,
  type PortfolioCostSettings,
} from "@/lib/portfolio";
import type { StockDetailResponse } from "@/lib/types";

interface Props {
  trade: TradeCycle;
  entry?: TradeJournalEntry;
  costSettings?: Partial<PortfolioCostSettings> | null;
  onClose: () => void;
  onEntryUpdated: (updated: TradeJournalEntry) => void;
}

const KIND_LABELS: Record<ScreenshotKind, string> = {
  full: "Entry & Exit Chart",
  entry: "Entry Chart",
  exit: "Exit Chart",
  custom: "Uploaded Chart",
};

export function TradeJournalDrawer({ trade, entry, costSettings, onClose, onEntryUpdated }: Props) {
  const { openStock } = useStockDrawer();
  const chartRef = useRef<CandlestickChartHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Stock OHLCV for live annotated chart
  const [detail, setDetail] = useState<StockDetailResponse | null>(null);
  const [loadingChart, setLoadingChart] = useState(true);
  const [timeframe, setTimeframe] = useState<"D" | "W">("D");
  const [captureKind, setCaptureKind] = useState<ScreenshotKind>(
    trade.status === "Closed" ? "full" : "entry"
  );

  // Editable journal fields
  const [setup, setSetup] = useState(entry?.setup || "");
  const [exitReason, setExitReason] = useState(
    entry?.exitReason || (trade.status === "Open" ? "Still Holding" : "")
  );
  const [plannedStopLoss, setPlannedStopLoss] = useState<string>(
    entry?.plannedStopLoss ? String(entry.plannedStopLoss) : String(trade.defaultStopLoss5Pct)
  );
  const [targetPrice, setTargetPrice] = useState<string>(
    entry?.targetPrice ? String(entry.targetPrice) : ""
  );
  const [rating, setRating] = useState<number>(entry?.rating || 0);
  const [tags, setTags] = useState<string[]>(entry?.tags || []);
  const [entryNotes, setEntryNotes] = useState(entry?.entryNotes || "");
  const [exitNotes, setExitNotes] = useState(entry?.exitNotes || "");
  const [lessons, setLessons] = useState(entry?.lessons || "");
  const [screenshots, setScreenshots] = useState<JournalScreenshotMeta[]>(entry?.screenshots || []);

  // Image data URLs keyed by screenshot ID
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [lightboxShot, setLightboxShot] = useState<{
    meta: JournalScreenshotMeta;
    dataUrl: string;
  } | null>(null);

  // UI feedback
  const [savingNotes, setSavingNotes] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync form state when switching trades
  useEffect(() => {
    setSetup(entry?.setup || "");
    setExitReason(entry?.exitReason || (trade.status === "Open" ? "Still Holding" : ""));
    setPlannedStopLoss(
      entry?.plannedStopLoss ? String(entry.plannedStopLoss) : String(trade.defaultStopLoss5Pct)
    );
    setTargetPrice(entry?.targetPrice ? String(entry.targetPrice) : "");
    setRating(entry?.rating || 0);
    setTags(entry?.tags || []);
    setEntryNotes(entry?.entryNotes || "");
    setExitNotes(entry?.exitNotes || "");
    setLessons(entry?.lessons || "");
    setScreenshots(entry?.screenshots || []);
    setCaptureKind(trade.status === "Closed" ? "full" : "entry");
    setErrorMsg(null);
    setSavedNotice(null);
  }, [trade.tradeKey, trade.status, trade.defaultStopLoss5Pct, entry]);

  // Fetch OHLCV price history for the stock
  useEffect(() => {
    let active = true;
    setLoadingChart(true);
    api
      .getStockDetail(trade.symbol, "1Y")
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoadingChart(false);
      });
    return () => {
      active = false;
    };
  }, [trade.symbol]);

  // Lazily load saved screenshot images
  useEffect(() => {
    let active = true;
    for (const shot of screenshots) {
      if (imageMap[shot.id]) continue;
      fetchScreenshotDataUrl(shot.id).then((url) => {
        if (active && url) {
          setImageMap((prev) => ({ ...prev, [shot.id]: url }));
        }
      });
    }
    return () => {
      active = false;
    };
  }, [screenshots, imageMap]);

  // Compute trailing stop-loss series for chart overlay
  const { chartSeries, trailingStop } = useMemo(() => {
    const raw = detail?.series || [];
    const tsl = computeTrailingStopMetrics(raw, trade.transactions, 8, trade.currentPrice);
    const enriched = raw.map((bar) => ({
      ...bar,
      trailing_sl_5: tsl?.byDate.get(bar.date) ?? null,
    }));
    return { chartSeries: enriched, trailingStop: tsl };
  }, [detail, trade.transactions, trade.currentPrice]);

  const focusWindow = useMemo(
    () => ({
      entryDate: trade.entryDate,
      exitDate: trade.status === "Closed" ? trade.exitDate : null,
    }),
    [trade.entryDate, trade.exitDate, trade.status]
  );

  const parsedSl = useMemo(() => {
    const n = Number(plannedStopLoss);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [plannedStopLoss]);

  const rMultiple = useMemo(
    () => computeTradeRMultiple(trade, parsedSl),
    [trade, parsedSl]
  );

  const persistScreenshot = useCallback(
    async (dataUrl: string, kind: ScreenshotKind, source: "auto-chart" | "upload", label: string) => {
      setErrorMsg(null);
      const res = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_screenshot",
          tradeKey: trade.tradeKey,
          symbol: trade.symbol,
          kind,
          source,
          label,
          dataUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to save screenshot");
      }
      if (json.screenshot?.id) {
        setImageMap((prev) => ({ ...prev, [json.screenshot.id]: dataUrl }));
        try {
          window.localStorage.setItem(`${LS_JOURNAL_IMG_PREFIX}${json.screenshot.id}`, dataUrl);
        } catch {
          // ignore quota error
        }
      }
      if (json.entry) {
        setScreenshots(json.entry.screenshots || []);
        onEntryUpdated(json.entry);
      }
      setSavedNotice("Chart snapshot saved to journal");
      setTimeout(() => setSavedNotice(null), 2600);
    },
    [trade.tradeKey, trade.symbol, onEntryUpdated]
  );

  // Capture live TradingView chart with annotated banner
  const handleCaptureChart = async (downloadOnly = false) => {
    setErrorMsg(null);
    const canvas = chartRef.current?.takeScreenshot();
    if (!canvas) {
      setErrorMsg("Chart is still loading — wait a second and try capturing again.");
      return;
    }
    setCapturing(true);
    try {
      const dataUrl = buildAnnotatedChartSnapshot(canvas, {
        symbol: trade.symbol,
        name: trade.name,
        status: trade.status,
        entryDate: trade.entryDate,
        exitDate: trade.exitDate,
        avgEntryPrice: trade.avgEntryPrice,
        avgExitPrice: trade.avgExitPrice,
        currentPrice: trade.currentPrice,
        returnPct: trade.returnPct,
        netPL: trade.netPL,
        timeframe,
        isDark: chartRef.current?.isDark() ?? false,
      });

      if (downloadOnly) {
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${trade.symbol}_${trade.entryDate}_${timeframe}_journal.webp`;
        a.click();
        return;
      }

      const tfText = timeframe === "W" ? "Weekly" : "Daily";
      const label = `${KIND_LABELS[captureKind]} · ${tfText}`;
      await persistScreenshot(dataUrl, captureKind, "auto-chart", label);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not capture chart screenshot");
    } finally {
      setCapturing(false);
    }
  };

  // Upload custom screenshot from file picker or clipboard paste
  const handleUploadBlob = useCallback(
    async (file: Blob, customName?: string) => {
      setUploading(true);
      setErrorMsg(null);
      try {
        const dataUrl = await compressImageFileToDataUrl(file);
        const label =
          customName?.replace(/\.[^.]+$/, "").slice(0, 48) ||
          `${KIND_LABELS[captureKind]} (Uploaded)`;
        await persistScreenshot(dataUrl, captureKind, "upload", label);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to upload screenshot");
      } finally {
        setUploading(false);
      }
    },
    [captureKind, persistScreenshot]
  );

  // Allow Ctrl+V pasting screenshots directly into the drawer
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            handleUploadBlob(blob, `${KIND_LABELS[captureKind]} · Pasted`);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleUploadBlob, captureKind]);

  const handleDeleteScreenshot = async (shotId: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_screenshot",
          tradeKey: trade.tradeKey,
          screenshotId: shotId,
        }),
      });
      const json = await res.json();
      if (res.ok && json.entry) {
        setScreenshots(json.entry.screenshots || []);
        onEntryUpdated(json.entry);
        if (lightboxShot?.meta.id === shotId) setLightboxShot(null);
      }
    } catch {
      setErrorMsg("Failed to delete screenshot");
    }
  };

  const toggleTag = (tag: string) => {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const handleSaveNotes = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingNotes(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert_entry",
          tradeKey: trade.tradeKey,
          symbol: trade.symbol,
          setup,
          exitReason,
          plannedStopLoss: plannedStopLoss.trim() ? Number(plannedStopLoss) : null,
          targetPrice: targetPrice.trim() ? Number(targetPrice) : null,
          rating: rating > 0 ? rating : null,
          tags,
          entryNotes,
          exitNotes,
          lessons,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to save journal notes");
      }
      if (json.entry) {
        onEntryUpdated(json.entry);
      }
      setSavedNotice("Notes saved to cloud");
      setTimeout(() => setSavedNotice(null), 2600);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save notes");
    } finally {
      setSavingNotes(false);
    }
  };

  const isPositive = trade.netPL >= 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-950"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Sticky Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 dark:border-slate-800 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                {trade.symbol}
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  trade.status === "Closed"
                    ? "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    : trade.status === "Partial"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                      : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                }`}
              >
                {trade.status}
              </span>
              {trade.rsRating !== null && trade.rsRating !== undefined && (
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${getRsBadgeClass(trade.rsRating)}`}>
                  RS {trade.rsRating}
                </span>
              )}
              {rMultiple !== null && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    rMultiple >= 0
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                      : "bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300"
                  }`}
                >
                  {rMultiple >= 0 ? "+" : ""}
                  {rMultiple.toFixed(2)}R
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
              {trade.name} {trade.industry ? `· ${trade.industry}` : ""} · Trade #{trade.cycleIndex} · Held{" "}
              {trade.holdingDays}d
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="text-right tabular-nums">
              <div
                className={`text-sm font-extrabold sm:text-base ${
                  isPositive ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {isPositive ? "+" : ""}
                {formatInr(trade.netPL)}
              </div>
              <div
                className={`text-[11px] font-semibold ${
                  isPositive ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatPct(trade.returnPct)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => openStock(trade.symbol)}
              title="Open full stock chart & fundamentals"
              className="hidden items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 sm:inline-flex"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Stock
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Close journal entry"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6">
          {/* Status / Error banners */}
          {savedNotice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Check className="h-4 w-4" />
              {savedNotice}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* 1. Complete Trade Metrics Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                ▲ Entry ({formatShortDate(trade.entryDate)})
              </div>
              <div className="mt-1 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(trade.avgEntryPrice)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {trade.boughtShares} sh · {formatInr(trade.investedAmount)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                {trade.avgExitPrice
                  ? `▼ Exit (${formatShortDate(trade.exitDate || "")})`
                  : "● Current Price"}
              </div>
              <div className="mt-1 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(trade.avgExitPrice ?? trade.currentPrice)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {trade.soldShares > 0
                  ? `${trade.soldShares} sold · ${trade.openShares} open`
                  : `${trade.openShares} sh open`}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                8% Initial / Trail SL
              </div>
              <div className="mt-1 text-sm font-bold tabular-nums text-orange-600 dark:text-orange-400">
                {formatInr(trade.defaultStopLoss5Pct)}
              </div>
              <div className="text-[11px] text-violet-600 tabular-nums dark:text-violet-400">
                {trailingStop
                  ? `Trail: ${formatInr(trailingStop.currentTrailingSL)}`
                  : "Trail: —"}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Realized / Unrealized
              </div>
              <div className="mt-1 text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                Real:{" "}
                <span className={trade.realizedPL >= 0 ? "text-emerald-600" : "text-rose-600"}>
                  {formatInr(trade.realizedPL)}
                </span>
              </div>
              <div className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                Open:{" "}
                <span className={trade.unrealizedPL >= 0 ? "text-emerald-600" : "text-rose-600"}>
                  {formatInr(trade.unrealizedPL)}
                </span>
              </div>
            </div>
          </div>

          {/* 2. Annotated Entry & Exit Chart + One-Click Screenshot Capture */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                  Entry &amp; Exit Chart
                </h3>
                <p className="text-[11px] text-slate-500">
                  Auto-marked with ▲ IN (Buy), ▼ OUT (Sell), 8% SL &amp; 8% Trailing SL
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                  {(["D", "W"] as const).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTimeframe(tf)}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                        timeframe === tf
                          ? "bg-white text-[#1e3a8a] shadow-sm dark:bg-slate-700 dark:text-blue-300"
                          : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
                      }`}
                    >
                      {tf === "D" ? "Daily" : "Weekly"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {loadingChart ? (
              <div className="flex h-[280px] items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading {trade.symbol} candlestick chart...
              </div>
            ) : (
              <CandlestickChart
                ref={chartRef}
                symbol={trade.symbol}
                series={chartSeries}
                timeframe={timeframe}
                transactions={trade.transactions}
                showTrades={true}
                avgBuyPrice={trade.avgEntryPrice}
                sharesHeld={trade.boughtShares}
                stopLoss5Pct={parsedSl ?? trade.defaultStopLoss5Pct}
                height={280}
                focusWindow={focusWindow}
              />
            )}

            {/* Snapshot Capture & Upload Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500">Label as:</span>
                {(["full", "entry", "exit"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setCaptureKind(k)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                      captureKind === k
                        ? "bg-[#eef2ff] text-[#1e3a8a] dark:bg-blue-950 dark:text-blue-300"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {k === "full" ? "Entry & Exit" : k === "entry" ? "Entry Setup" : "Exit Chart"}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loadingChart || capturing}
                  onClick={() => handleCaptureChart(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1e40af] disabled:opacity-50"
                >
                  {capturing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                  Save Chart Snapshot
                </button>
                <button
                  type="button"
                  disabled={loadingChart || capturing}
                  onClick={() => handleCaptureChart(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  PNG
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  Upload
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadBlob(file, file.name);
                    e.target.value = "";
                  }}
                />
              </div>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">
              Tip: Zoom/pan the chart above and click &ldquo;Save Chart Snapshot&rdquo;, upload from phone gallery, or press Ctrl+V to paste any TradingView/Groww screenshot.
            </p>
          </div>

          {/* 3. Saved Chart Screenshots Gallery */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                <ImageIcon className="h-3.5 w-3.5 text-[#1e3a8a] dark:text-blue-400" />
                Saved Chart Screenshots ({screenshots.length})
              </h3>
            </div>
            {screenshots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
                No chart snapshots saved yet. Click <strong className="text-slate-600 dark:text-slate-300">Save Chart Snapshot</strong> above to freeze this trade&apos;s entry/exit chart into your permanent log.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {screenshots.map((shot) => {
                  const dataUrl = imageMap[shot.id];
                  return (
                    <div
                      key={shot.id}
                      className="group overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <div className="relative aspect-[16/9] w-full overflow-hidden bg-slate-100 dark:bg-slate-900">
                        {dataUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={dataUrl}
                            alt={shot.label}
                            onClick={() => setLightboxShot({ meta: shot, dataUrl })}
                            className="h-full w-full cursor-pointer object-cover transition group-hover:scale-[1.01]"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                            <Loader2 className="h-4 w-4 animate-spin" />
                          </div>
                        )}
                        {dataUrl && (
                          <button
                            type="button"
                            onClick={() => setLightboxShot({ meta: shot, dataUrl })}
                            className="absolute right-2 top-2 rounded-md bg-slate-900/70 p-1.5 text-white opacity-90 hover:bg-slate-900"
                            title="View full screen"
                          >
                            <Maximize2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {shot.label}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {formatFullDate(shot.capturedAt.slice(0, 10))} ·{" "}
                            {shot.source === "upload" ? "Uploaded" : "Auto-captured"}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {dataUrl && (
                            <a
                              href={dataUrl}
                              download={`${trade.symbol}_${shot.kind}_${shot.capturedAt.slice(0, 10)}.webp`}
                              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                              title="Download screenshot"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteScreenshot(shot.id)}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                            title="Delete screenshot"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Trade Journal Notes & Review Form */}
          <form
            onSubmit={handleSaveNotes}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/60"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                Trade Notes &amp; Post-Trade Review
              </h3>
              {/* Execution Star Rating */}
              <div className="flex items-center gap-1">
                <span className="mr-1 text-[11px] font-medium text-slate-500">Execution:</span>
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating((r) => (r === star ? 0 : star))}
                    className="p-0.5 transition hover:scale-110"
                    title={`Rate execution ${star}/5`}
                  >
                    <Star
                      className={`h-4 w-4 ${
                        star <= rating
                          ? "fill-amber-400 text-amber-400"
                          : "text-slate-300 dark:text-slate-600"
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Setup, Exit Reason, Planned SL & Target */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Setup / Pattern
                </label>
                <select
                  value={setup}
                  onChange={(e) => setSetup(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">Select setup...</option>
                  {SETUP_PRESETS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Exit Reason
                </label>
                <select
                  value={exitReason}
                  onChange={(e) => setExitReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">Select exit reason...</option>
                  {EXIT_REASON_PRESETS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Planned Stop-Loss (₹)
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={plannedStopLoss}
                  onChange={(e) => setPlannedStopLoss(e.target.value)}
                  placeholder={String(trade.defaultStopLoss5Pct)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs tabular-nums text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Target Price (₹)
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={targetPrice}
                  onChange={(e) => setTargetPrice(e.target.value)}
                  placeholder="Optional target"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs tabular-nums text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Execution / Mistake Tags */}
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Execution &amp; Behavior Tags
              </label>
              <div className="flex flex-wrap gap-1.5">
                {EXECUTION_TAG_PRESETS.map((tag) => {
                  const active = tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                        active
                          ? "border-[#1e3a8a] bg-[#eef2ff] text-[#1e3a8a] dark:border-blue-500 dark:bg-blue-950/70 dark:text-blue-300"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
                      }`}
                    >
                      {active ? "✓ " : "+ "}
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Structured Notes Textareas */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  Entry Thesis (Why did I enter?)
                </label>
                <textarea
                  rows={3}
                  value={entryNotes}
                  onChange={(e) => setEntryNotes(e.target.value)}
                  placeholder="e.g., High RS 94 breakout above 6-week tight base on 2.3x volume; 2Q QoQ PAT growth > 25%..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 text-xs leading-relaxed text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                  Exit Notes (Why did I get off / management plan?)
                </label>
                <textarea
                  rows={3}
                  value={exitNotes}
                  onChange={(e) => setExitNotes(e.target.value)}
                  placeholder="e.g., Breached 8% trailing stop on heavy selling volume; respected stop without hesitation..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 text-xs leading-relaxed text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Key Lessons &amp; General Notes
              </label>
              <textarea
                rows={3}
                value={lessons}
                onChange={(e) => setLessons(e.target.value)}
                placeholder="What went well? What would I repeat or fix next time?"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 text-xs leading-relaxed text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="submit"
                disabled={savingNotes}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1e40af] disabled:opacity-50"
              >
                {savingNotes ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Journal Notes
              </button>
            </div>
          </form>

          {/* 5. Underlying Buy & Sell Executions Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
              Trade Executions ({trade.transactions.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 dark:border-slate-800">
                    <th className="py-1.5 pr-3">Date</th>
                    <th className="py-1.5 pr-3">Side</th>
                    <th className="py-1.5 pr-3 text-right">Qty</th>
                    <th className="py-1.5 pr-3 text-right">Price</th>
                    <th className="py-1.5 pr-3 text-right">Comm</th>
                    <th className="py-1.5 pr-3 text-right">Slip</th>
                    <th className="py-1.5 pr-3 text-right">Net Value</th>
                    <th className="py-1.5">Broker / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800/70">
                  {trade.transactions.map((tx) => {
                    const comm = getTransactionCommission(tx, costSettings);
                    const slip = getTransactionSlippage(tx, costSettings);
                    return (
                      <tr key={tx.id}>
                        <td className="py-1.5 pr-3 text-slate-700 dark:text-slate-300">
                          {formatFullDate(tx.date)}
                        </td>
                        <td className="py-1.5 pr-3">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              tx.action === "Buy"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                            }`}
                          >
                            {tx.action === "Buy" ? "▲ BUY" : "▼ SELL"}
                          </span>
                        </td>
                        <td className="py-1.5 pr-3 text-right font-medium">{tx.shares}</td>
                        <td className="py-1.5 pr-3 text-right font-semibold">{formatInr(tx.price)}</td>
                        <td className="py-1.5 pr-3 text-right text-amber-600 dark:text-amber-400">
                          {comm > 0 ? formatInr(comm) : "—"}
                        </td>
                        <td className="py-1.5 pr-3 text-right text-amber-600 dark:text-amber-400">
                          {slip > 0 ? formatInr(slip) : "—"}
                        </td>
                        <td className="py-1.5 pr-3 text-right text-slate-600 dark:text-slate-300">
                          {formatInr(getTransactionNetAmount(tx, costSettings))}
                        </td>
                        <td className="py-1.5 text-[11px] text-slate-500">{tx.notes || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Full-Screen Screenshot Lightbox */}
      {lightboxShot && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-slate-950/90 p-4"
          onClick={() => setLightboxShot(null)}
        >
          <div
            className="flex w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5 text-white">
              <div>
                <div className="text-sm font-bold">
                  {trade.symbol} · {lightboxShot.meta.label}
                </div>
                <div className="text-[11px] text-slate-400">
                  Captured {formatFullDate(lightboxShot.meta.capturedAt.slice(0, 10))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={lightboxShot.dataUrl}
                  download={`${trade.symbol}_${lightboxShot.meta.kind}.webp`}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxShot(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="max-h-[82vh] overflow-auto bg-slate-950 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxShot.dataUrl}
                alt={lightboxShot.meta.label}
                className="mx-auto max-h-[78vh] w-auto rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
