"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  type IChartApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { formatFullDate, formatInr } from "@/lib/format";
import { snapTradeDateToSeries, type PortfolioTransaction } from "@/lib/portfolio";

export interface CandleBarInput {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  dma_50: number | null;
  dma_200: number | null;
  trailing_sl_5?: number | null;
}

export interface CandlestickChartHandle {
  takeScreenshot: () => HTMLCanvasElement | null;
  isDark: () => boolean;
}

interface Props {
  series: CandleBarInput[];
  timeframe: "D" | "W";
  transactions: PortfolioTransaction[];
  showTrades: boolean;
  avgBuyPrice?: number | null;
  sharesHeld?: number;
  stopLoss5Pct?: number | null;
  height?: number;
  focusWindow?: { entryDate: string; exitDate?: string | null } | null;
}

interface AggregatedBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  dma_50: number | null;
  dma_200: number | null;
  trailing_sl_5: number | null;
}

function getMondayKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

function formatCompactPrice(val: number): string {
  if (val >= 1000) return `₹${Math.round(val).toLocaleString("en-IN")}`;
  return `₹${val.toFixed(1)}`;
}

function formatVol(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return "—";
  if (vol >= 1e7) return `${(vol / 1e7).toFixed(2)} Cr`;
  if (vol >= 1e5) return `${(vol / 1e5).toFixed(2)} L`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(1)} K`;
  return String(Math.round(vol));
}

export const CandlestickChart = forwardRef<CandlestickChartHandle, Props>(function CandlestickChart(
  {
    series,
    timeframe,
    transactions,
    showTrades,
    avgBuyPrice,
    sharesHeld = 0,
    stopLoss5Pct,
    height = 300,
    focusWindow = null,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const [isDark, setIsDark] = useState(false);
  const [hovered, setHovered] = useState<{
    bar: AggregatedBar;
    trades: PortfolioTransaction[];
  } | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      takeScreenshot: () => {
        try {
          return chartApiRef.current?.takeScreenshot() ?? null;
        } catch {
          return null;
        }
      },
      isDark: () => isDark,
    }),
    [isDark]
  );

  // Sync with html.dark class toggle
  useEffect(() => {
    const check = () => setIsDark(document.documentElement.classList.contains("dark"));
    check();
    const obs = new MutationObserver(check);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);

  // Aggregate Daily or Weekly OHLCV bars
  const { bars, tradesByTime } = useMemo(() => {
    const valid = series.filter((b) => b.close !== null && Number.isFinite(b.close));
    let agg: AggregatedBar[] = [];

    if (timeframe === "D") {
      agg = valid.map((b) => {
        const c = b.close as number;
        const o = b.open !== null && Number.isFinite(b.open) ? b.open : c;
        const h = b.high !== null && Number.isFinite(b.high) ? Math.max(b.high, o, c) : Math.max(o, c);
        const l = b.low !== null && Number.isFinite(b.low) ? Math.min(b.low, o, c) : Math.min(o, c);
        return {
          time: b.date,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: b.volume !== null && Number.isFinite(b.volume) ? b.volume : 0,
          dma_50: b.dma_50,
          dma_200: b.dma_200,
          trailing_sl_5: b.trailing_sl_5 ?? null,
        };
      });
    } else {
      const weekMap = new Map<string, AggregatedBar>();
      for (const b of valid) {
        const key = getMondayKey(b.date);
        const c = b.close as number;
        const o = b.open !== null && Number.isFinite(b.open) ? b.open : c;
        const h = b.high !== null && Number.isFinite(b.high) ? Math.max(b.high, o, c) : Math.max(o, c);
        const l = b.low !== null && Number.isFinite(b.low) ? Math.min(b.low, o, c) : Math.min(o, c);
        const v = b.volume !== null && Number.isFinite(b.volume) ? b.volume : 0;
        const prev = weekMap.get(key);
        if (!prev) {
          weekMap.set(key, {
            time: key,
            open: o,
            high: h,
            low: l,
            close: c,
            volume: v,
            dma_50: b.dma_50,
            dma_200: b.dma_200,
            trailing_sl_5: b.trailing_sl_5 ?? null,
          });
        } else {
          prev.high = Math.max(prev.high, h);
          prev.low = Math.min(prev.low, l);
          prev.close = c;
          prev.volume += v;
          prev.dma_50 = b.dma_50 ?? prev.dma_50;
          prev.dma_200 = b.dma_200 ?? prev.dma_200;
          if (b.trailing_sl_5 !== undefined && b.trailing_sl_5 !== null) {
            prev.trailing_sl_5 = b.trailing_sl_5;
          }
        }
      }
      agg = Array.from(weekMap.values()).sort((a, b) => a.time.localeCompare(b.time));
    }

    const dates = agg.map((b) => b.time);
    const tMap = new Map<string, PortfolioTransaction[]>();
    for (const tx of transactions) {
      const targetDate = timeframe === "W" ? getMondayKey(tx.date) : tx.date;
      const snapped = snapTradeDateToSeries(targetDate, dates);
      if (!snapped) continue;
      const list = tMap.get(snapped) || [];
      list.push(tx);
      tMap.set(snapped, list);
    }

    return { bars: agg, tradesByTime: tMap };
  }, [series, timeframe, transactions]);

  const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const activeReadout = hovered ?? (latestBar ? { bar: latestBar, trades: tradesByTime.get(latestBar.time) || [] } : null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: isDark ? "#0f172a" : "#ffffff" },
        textColor: isDark ? "#94a3b8" : "#64748b",
        fontSize: 11,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: isDark ? "rgba(51,65,85,0.45)" : "#e2e8f0", style: LineStyle.Dashed },
      },
      crosshair: {
        vertLine: { color: isDark ? "#475569" : "#94a3b8", style: LineStyle.Dashed },
        horzLine: { color: isDark ? "#475569" : "#94a3b8", style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.12, bottom: 0.22 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: false,
        rightOffset: 4,
      },
    });

    // 1. Candlestick Series
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#059669",
      downColor: "#e11d48",
      borderUpColor: "#059669",
      borderDownColor: "#e11d48",
      wickUpColor: "#059669",
      wickDownColor: "#e11d48",
    });
    candleSeries.setData(
      bars.map((b) => ({
        time: b.time as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );

    // 2. Volume Histogram (bottom 18%)
    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volSeries.setData(
      bars.map((b) => ({
        time: b.time as Time,
        value: b.volume,
        color:
          b.close >= b.open
            ? isDark
              ? "rgba(16, 185, 129, 0.28)"
              : "rgba(16, 185, 129, 0.25)"
            : isDark
              ? "rgba(244, 63, 94, 0.28)"
              : "rgba(244, 63, 94, 0.25)",
      }))
    );

    // 3. 50 DMA & 200 DMA
    const dma50Data = bars
      .filter((b) => b.dma_50 !== null && Number.isFinite(b.dma_50))
      .map((b) => ({ time: b.time as Time, value: b.dma_50 as number }));
    if (dma50Data.length > 0) {
      const s50 = chart.addSeries(LineSeries, {
        color: "#f59e0b",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      s50.setData(dma50Data);
    }

    const dma200Data = bars
      .filter((b) => b.dma_200 !== null && Number.isFinite(b.dma_200))
      .map((b) => ({ time: b.time as Time, value: b.dma_200 as number }));
    if (dma200Data.length > 0) {
      const s200 = chart.addSeries(LineSeries, {
        color: "#ef4444",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      s200.setData(dma200Data);
    }

    // 4. Portfolio Overlays (Buy/Sell Markers + Avg Buy + 5% SL + 5% Trailing SL)
    if (showTrades) {
      // 5% Trailing Stop-Loss step-up line
      const tslData = bars
        .filter((b) => b.trailing_sl_5 !== null && Number.isFinite(b.trailing_sl_5))
        .map((b) => ({ time: b.time as Time, value: b.trailing_sl_5 as number }));
      if (tslData.length > 0) {
        const sTsl = chart.addSeries(LineSeries, {
          color: "#7c3aed",
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          lineType: LineType.WithSteps,
          priceLineVisible: false,
          lastValueVisible: true,
          title: "5% Trail SL",
        });
        sTsl.setData(tslData);
      }

      // Horizontal Avg Buy Price Line
      if (sharesHeld > 0 && avgBuyPrice && avgBuyPrice > 0) {
        candleSeries.createPriceLine({
          price: avgBuyPrice,
          color: "#059669",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Avg Buy",
        });
      }

      // Horizontal 5% Initial Stop-Loss Line
      if (stopLoss5Pct && stopLoss5Pct > 0) {
        candleSeries.createPriceLine({
          price: stopLoss5Pct,
          color: "#ea580c",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "5% SL",
        });
      }

      // Buy (IN) / Sell (OUT) Markers on candles
      const markers: SeriesMarker<Time>[] = [];
      for (const [barTime, txs] of tradesByTime.entries()) {
        for (const tx of txs) {
          const isBuy = tx.action === "Buy";
          markers.push({
            time: barTime as Time,
            position: isBuy ? "belowBar" : "aboveBar",
            color: isBuy ? "#059669" : "#e11d48",
            shape: isBuy ? "arrowUp" : "arrowDown",
            text: `${isBuy ? "IN" : "OUT"} ${formatCompactPrice(tx.price)}`,
          });
        }
      }
      markers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
      if (markers.length > 0) {
        createSeriesMarkers(candleSeries, markers);
      }
    }

    chartApiRef.current = chart;

    if (focusWindow && bars.length > 10) {
      const entryIdx = bars.findIndex((b) => b.time >= focusWindow.entryDate);
      const exitTarget = focusWindow.exitDate || bars[bars.length - 1].time;
      const exitIdx = bars.findIndex((b) => b.time >= exitTarget);
      if (entryIdx !== -1) {
        const padBefore = timeframe === "W" ? 12 : 35;
        const padAfter = timeframe === "W" ? 6 : 20;
        const from = Math.max(0, entryIdx - padBefore);
        const to = Math.min(
          bars.length - 1,
          (exitIdx !== -1 ? exitIdx : bars.length - 1) + padAfter
        );
        chart.timeScale().setVisibleLogicalRange({ from, to: to + 3 });
      } else {
        chart.timeScale().fitContent();
      }
    } else {
      chart.timeScale().fitContent();
    }

    // Crosshair hover readout
    const barByTime = new Map(bars.map((b) => [b.time, b]));
    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setHovered(null);
        return;
      }
      const key = String(param.time);
      const bar = barByTime.get(key);
      if (!bar) {
        setHovered(null);
        return;
      }
      setHovered({ bar, trades: tradesByTime.get(key) || [] });
    });

    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) {
        chart.applyOptions({ width });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chartApiRef.current = null;
      chart.remove();
    };
  }, [bars, isDark, showTrades, avgBuyPrice, sharesHeld, stopLoss5Pct, tradesByTime, height, focusWindow, timeframe]);

  if (bars.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-xs text-slate-400"
        style={{ height }}
      >
        No OHLCV candle data available.
      </div>
    );
  }

  const bar = activeReadout?.bar;
  const isUp = bar ? bar.close >= bar.open : true;

  return (
    <div className="space-y-1.5">
      {/* Live OHLCV Crosshair Readout Bar */}
      {bar && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50/90 px-2.5 py-1 text-[11px] tabular-nums dark:bg-slate-900/70">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold text-slate-600 dark:text-slate-300">
              {formatFullDate(bar.time)}
            </span>
            <span>
              <span className="text-slate-400">O </span>
              <span className="font-semibold">{formatInr(bar.open)}</span>
            </span>
            <span>
              <span className="text-slate-400">H </span>
              <span className="font-semibold">{formatInr(bar.high)}</span>
            </span>
            <span>
              <span className="text-slate-400">L </span>
              <span className="font-semibold">{formatInr(bar.low)}</span>
            </span>
            <span>
              <span className="text-slate-400">C </span>
              <span
                className={`font-bold ${
                  isUp ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatInr(bar.close)}
              </span>
            </span>
            <span>
              <span className="text-slate-400">Vol </span>
              <span className="font-medium text-slate-600 dark:text-slate-300">
                {formatVol(bar.volume)}
              </span>
            </span>
            {showTrades && bar.trailing_sl_5 !== null && (
              <span className="font-semibold text-violet-600 dark:text-violet-400">
                Trail SL {formatInr(bar.trailing_sl_5)}
              </span>
            )}
          </div>
          {showTrades && activeReadout && activeReadout.trades.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeReadout.trades.map((tx) => (
                <span
                  key={tx.id}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    tx.action === "Buy"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                  }`}
                >
                  {tx.action === "Buy" ? "▲ IN" : "▼ OUT"} {tx.shares}sh @ {formatInr(tx.price)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Lightweight Charts Canvas */}
      <div ref={containerRef} className="w-full" style={{ height }} />
      <p className="text-right text-[10px] text-slate-400">
        Scroll to zoom · Drag to pan · Green/Red candles with Volume &amp; DMA overlays
      </p>
    </div>
  );
});

