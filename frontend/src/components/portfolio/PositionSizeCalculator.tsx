"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, Calculator, CheckCircle2, Plus, ShieldAlert } from "lucide-react";
import { formatInr, formatPct } from "@/lib/format";
import type {
  LiveStockQuote,
  PortfolioRiskSettings,
  PortfolioSummaryResult,
} from "@/lib/portfolio";

interface Props {
  summary: PortfolioSummaryResult;
  riskSettings: PortfolioRiskSettings;
  liveQuotes: Record<string, LiveStockQuote>;
  onUpdateRiskSettings: (patch: Partial<PortfolioRiskSettings>) => void;
  onLogPlannedBuy: (prefill: { symbol: string; name: string; shares: number; price: number }) => void;
}

export function PositionSizeCalculator({
  summary,
  riskSettings,
  liveQuotes,
  onUpdateRiskSettings,
  onLogPlannedBuy,
}: Props) {
  const [tickerInput, setTickerInput] = useState("");
  const [selectedName, setSelectedName] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [entryPriceStr, setEntryPriceStr] = useState("500");
  const [stopLossPctStr, setStopLossPctStr] = useState("6");
  const [stopLossPriceStr, setStopLossPriceStr] = useState("470");
  const [targetPriceStr, setTargetPriceStr] = useState("600");
  const [customSharesStr, setCustomSharesStr] = useState("");
  const [capAtMaxAlloc, setCapAtMaxAlloc] = useState(false);

  const [capOverrideStr, setCapOverrideStr] = useState(
    riskSettings.capitalOverride ? String(riskSettings.capitalOverride) : ""
  );

  const allQuoteList = useMemo(() => Object.values(liveQuotes), [liveQuotes]);

  const suggestions = useMemo(() => {
    const q = tickerInput.trim().toUpperCase();
    if (!q) return [];
    return allQuoteList
      .filter(
        (s) =>
          s.symbol.toUpperCase().includes(q) ||
          (s.company_name || "").toUpperCase().includes(q)
      )
      .sort((a, b) => {
        const ap = a.symbol.startsWith(q) ? 0 : 1;
        const bp = b.symbol.startsWith(q) ? 0 : 1;
        return ap - bp;
      })
      .slice(0, 8);
  }, [tickerInput, allQuoteList]);

  const pickStock = (q: LiveStockQuote) => {
    setTickerInput(q.symbol);
    setSelectedName(q.company_name || q.symbol);
    setShowSuggestions(false);
    if (q.close && q.close > 0) {
      const ep = q.close;
      setEntryPriceStr(ep.toFixed(2));
      const slPct = Number(stopLossPctStr) || 6;
      setStopLossPriceStr((ep * (1 - slPct / 100)).toFixed(2));
      setTargetPriceStr((ep * (1 + (slPct * 2.5) / 100)).toFixed(2));
    }
  };

  const handleEntryChange = (val: string) => {
    setEntryPriceStr(val);
    const ep = Number(val);
    const slPct = Number(stopLossPctStr);
    if (ep > 0 && slPct > 0 && slPct < 100) {
      setStopLossPriceStr((ep * (1 - slPct / 100)).toFixed(2));
    }
  };

  const handleSlPctChange = (val: string) => {
    setStopLossPctStr(val);
    const ep = Number(entryPriceStr);
    const slPct = Number(val);
    if (ep > 0 && slPct > 0 && slPct < 100) {
      setStopLossPriceStr((ep * (1 - slPct / 100)).toFixed(2));
    }
  };

  const handleSlPriceChange = (val: string) => {
    setStopLossPriceStr(val);
    const ep = Number(entryPriceStr);
    const slPx = Number(val);
    if (ep > 0 && slPx > 0 && slPx < ep) {
      const pct = ((ep - slPx) / ep) * 100;
      setStopLossPctStr(pct.toFixed(2));
    }
  };

  const effectiveCapital = summary.totals.effectiveCapitalBase;

  // Core Position Sizing math using user's exact formula: Position Size (%) = 100 / Stop Loss %
  const calc = useMemo(() => {
    const entry = Number(entryPriceStr);
    const slPctInput = Number(stopLossPctStr);
    const slPriceInput = Number(stopLossPriceStr);
    const target = Number(targetPriceStr);

    if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(slPctInput) || slPctInput <= 0 || slPctInput >= 100) {
      return null;
    }

    const slPrice =
      Number.isFinite(slPriceInput) && slPriceInput > 0 && slPriceInput < entry
        ? slPriceInput
        : entry * (1 - slPctInput / 100);
    const riskPerShare = entry - slPrice;
    const actualSlPct = (riskPerShare / entry) * 100;

    // Formula requested: Position Size (%) = 100 / Stop Loss %
    const rawPositionSizePct = 100 / actualSlPct;
    const maxAllocPct = riskSettings.maxPositionAllocPct || 25;
    const effectivePosPct = capAtMaxAlloc
      ? Math.min(rawPositionSizePct, maxAllocPct, 100)
      : Math.min(rawPositionSizePct, 100);

    const targetPositionValue = effectiveCapital * (effectivePosPct / 100);
    const suggestedShares = entry > 0 ? Math.floor(targetPositionValue / entry) : 0;

    const customShares = Number(customSharesStr);
    const finalShares =
      customSharesStr.trim() !== "" && Number.isFinite(customShares) && customShares >= 0
        ? Math.floor(customShares)
        : suggestedShares;

    const actualPositionValue = finalShares * entry;
    const actualPositionPct = effectiveCapital > 0 ? (actualPositionValue / effectiveCapital) * 100 : 0;
    const totalRiskAmount = finalShares * riskPerShare;
    const portfolioRiskPct = effectiveCapital > 0 ? (totalRiskAmount / effectiveCapital) * 100 : 0;
    const rrRatio =
      Number.isFinite(target) && target > entry && riskPerShare > 0
        ? (target - entry) / riskPerShare
        : null;

    let status: { label: string; tone: "ok" | "warn" | "bad" } = {
      label: "Balanced Size",
      tone: "ok",
    };
    if (finalShares === 0) {
      status = { label: "0 Shares (Capital too small or price too high)", tone: "bad" };
    } else if (actualPositionValue > effectiveCapital) {
      status = { label: "Exceeds Total Portfolio Value", tone: "bad" };
    } else if (actualPositionPct > maxAllocPct) {
      status = { label: `High Concentration (> ${maxAllocPct}% cap)`, tone: "warn" };
    } else if (portfolioRiskPct > riskSettings.maxRiskPerTradePct) {
      status = { label: `Exceeds ${riskSettings.maxRiskPerTradePct}% Max Risk`, tone: "warn" };
    }

    return {
      entry,
      slPrice,
      riskPerShare,
      actualSlPct,
      rawPositionSizePct,
      effectivePosPct,
      suggestedShares,
      finalShares,
      actualPositionValue,
      actualPositionPct,
      totalRiskAmount,
      portfolioRiskPct,
      rrRatio,
      status,
    };
  }, [
    entryPriceStr,
    stopLossPctStr,
    stopLossPriceStr,
    targetPriceStr,
    customSharesStr,
    capAtMaxAlloc,
    effectiveCapital,
    riskSettings.maxPositionAllocPct,
    riskSettings.maxRiskPerTradePct,
  ]);

  return (
    <div className="space-y-6">
      {/* Global Risk Parameters Bar (matches Excel Position Sizing & Risk rows 4-9) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Effective Capital Base
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatInr(effectiveCapital)}
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <input
              type="number"
              placeholder="Override ₹ (optional)"
              value={capOverrideStr}
              onChange={(e) => {
                setCapOverrideStr(e.target.value);
                const n = Number(e.target.value);
                onUpdateRiskSettings({
                  capitalOverride: e.target.value.trim() && n > 0 ? n : null,
                });
              }}
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Stop-Loss Risk Rule
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[#1e3a8a] dark:text-blue-400">
            {formatInr(summary.totals.maxRiskPerTradeAmount)}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Audit Risk %</span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="10"
              value={riskSettings.maxRiskPerTradePct}
              onChange={(e) =>
                onUpdateRiskSettings({ maxRiskPerTradePct: Math.max(0.1, Number(e.target.value) || 2) })
              }
              className="w-16 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-right text-xs font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Open Portfolio Heat
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {summary.totals.totalPortfolioHeatPct.toFixed(2)}%
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
            <span>At Risk: {formatInr(summary.totals.totalCapitalAtRisk)}</span>
            <span>Max: {riskSettings.maxPortfolioHeatPct}%</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Remaining Heat Budget
          </div>
          <div
            className={`mt-1 text-2xl font-bold tabular-nums ${
              summary.totals.remainingPortfolioHeat >= 0
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {formatInr(summary.totals.remainingPortfolioHeat)}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Max Allocation Cap %</span>
            <input
              type="number"
              step="5"
              min="5"
              max="100"
              value={riskSettings.maxPositionAllocPct}
              onChange={(e) =>
                onUpdateRiskSettings({ maxPositionAllocPct: Math.max(5, Number(e.target.value) || 25) })
              }
              className="w-16 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-right text-xs font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>
      </div>

      {/* Interactive New Stock Position Size Calculator (Formula: 100 / Stop Loss %) */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-[#1e3a8a] dark:text-blue-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                New Trade Position Size &amp; Portfolio Risk Calculator
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Formula: <strong className="text-slate-700 dark:text-slate-200">Position Size (%) = 100 ÷ Stop Loss %</strong>{" "}
              · Automatically calculates shares, capital required, and exact % of total portfolio value at risk.
            </p>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <input
              type="checkbox"
              checked={capAtMaxAlloc}
              onChange={(e) => setCapAtMaxAlloc(e.target.checked)}
              className="rounded border-slate-300 text-[#1e3a8a]"
            />
            Cap Position at {riskSettings.maxPositionAllocPct}% Max Allocation
          </label>
        </div>

        {/* Inputs Grid */}
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {/* Stock Search */}
          <div className="relative lg:col-span-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              NSE Stock (Optional)
            </label>
            <input
              type="text"
              value={tickerInput}
              onChange={(e) => {
                setTickerInput(e.target.value.toUpperCase());
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
              placeholder="Search NSE symbol (e.g. TRENT, CUPID)..."
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold uppercase outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
            />
            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                {suggestions.map((q) => (
                  <button
                    key={q.symbol}
                    type="button"
                    onMouseDown={() => pickStock(q)}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <div className="min-w-0 pr-2">
                      <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{q.symbol}</span>
                      <span className="ml-1.5 truncate text-[11px] text-slate-500">
                        {q.company_name}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                      {formatInr(q.close)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Entry Price (₹)
            </label>
            <input
              type="number"
              step="0.05"
              min="0"
              value={entryPriceStr}
              onChange={(e) => handleEntryChange(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Stop Loss (%)
            </label>
            <input
              type="number"
              step="0.25"
              min="0.1"
              max="99"
              value={stopLossPctStr}
              onChange={(e) => handleSlPctChange(e.target.value)}
              className="mt-1 w-full rounded-lg border border-blue-300 bg-blue-50/40 px-3 py-2 text-xs font-bold tabular-nums text-[#1e3a8a] outline-none focus:border-[#1e3a8a] dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Stop-Loss Price (₹)
            </label>
            <input
              type="number"
              step="0.05"
              min="0"
              value={stopLossPriceStr}
              onChange={(e) => handleSlPriceChange(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Target Price (₹)
            </label>
            <input
              type="number"
              step="0.05"
              min="0"
              placeholder="Optional"
              value={targetPriceStr}
              onChange={(e) => setTargetPriceStr(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        {/* Live Calculation Outputs */}
        {calc ? (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Output 1: Position Size % (100 / SL%) */}
              <div className="rounded-xl border border-blue-200 bg-[#eef2ff]/70 p-4 dark:border-blue-900 dark:bg-blue-950/30">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#1e3a8a] dark:text-blue-300">
                  Position Size (100 / SL%)
                </div>
                <div className="mt-1 text-2xl font-extrabold tabular-nums text-[#1e3a8a] dark:text-blue-300">
                  {calc.rawPositionSizePct.toFixed(2)}%
                </div>
                <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  {capAtMaxAlloc && calc.rawPositionSizePct > calc.effectivePosPct
                    ? `Capped at ${calc.effectivePosPct.toFixed(2)}%`
                    : `Actual deployed: ${calc.actualPositionPct.toFixed(2)}% of portfolio`}
                </div>
              </div>

              {/* Output 2: Shares & Capital Required */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Position Value &amp; Shares
                  </span>
                  <span className="text-[10px] font-semibold text-slate-400">
                    Formula: {calc.suggestedShares} sh
                  </span>
                </div>
                <div className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                  {formatInr(calc.actualPositionValue)}
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    {calc.finalShares.toLocaleString("en-IN")} shares
                  </span>
                  <input
                    type="number"
                    min="0"
                    placeholder="Custom qty"
                    value={customSharesStr}
                    onChange={(e) => setCustomSharesStr(e.target.value)}
                    className="w-24 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>

              {/* Output 3: Exact Portfolio Risk (₹ and % of Total Portfolio Value) */}
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 dark:border-rose-900/70 dark:bg-rose-950/30">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Total Portfolio Value Risked
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-extrabold tabular-nums text-rose-700 dark:text-rose-300">
                    {calc.portfolioRiskPct.toFixed(2)}%
                  </span>
                  <span className="text-sm font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    ({formatInr(calc.totalRiskAmount)})
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-rose-700/80 dark:text-rose-300/80 tabular-nums">
                  Risk/share: {formatInr(calc.riskPerShare)} · SL: {formatInr(calc.slPrice)} ({calc.actualSlPct.toFixed(2)}%)
                </div>
              </div>

              {/* Output 4: Risk:Reward & Status */}
              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Risk : Reward &amp; Guardrail
                  </div>
                  <div className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                    {calc.rrRatio !== null ? `${calc.rrRatio.toFixed(2)}x` : "—"}
                  </div>
                </div>
                <div className="mt-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      calc.status.tone === "ok"
                        ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : calc.status.tone === "warn"
                        ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300"
                        : "bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300"
                    }`}
                  >
                    {calc.status.tone === "ok" ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <AlertTriangle className="h-3 w-3" />
                    )}
                    {calc.status.label}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick action to log this sized trade into Portfolio */}
            {calc.finalShares > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/60 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/30">
                <span className="text-slate-600 dark:text-slate-300">
                  Ready to take this trade? Log{" "}
                  <strong>
                    Buy {calc.finalShares} {tickerInput.trim() || "shares"} @ {formatInr(calc.entry)}
                  </strong>{" "}
                  directly into your portfolio ledger.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onLogPlannedBuy({
                      symbol: tickerInput.trim().toUpperCase(),
                      name: selectedName || tickerInput.trim().toUpperCase(),
                      shares: calc.finalShares,
                      price: calc.entry,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Log as Buy Transaction
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Enter a valid Entry Price (&gt; 0) and Stop Loss % (between 0.1% and 99%) to calculate position size and portfolio risk.
          </div>
        )}
      </div>

      {/* Existing Holdings Stop-Loss Audit Table (matches Excel Position Sizing & Risk rows 18-26) */}
      <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Existing Holdings {riskSettings.maxRiskPerTradePct}% Stop-Loss &amp; Portfolio Heat Audit
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Implied stop-loss price per holding to cap single-position risk at {riskSettings.maxRiskPerTradePct}% of effective capital ({formatInr(summary.totals.maxRiskPerTradeAmount)})
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-[#1e3a8a] text-[11px] font-bold uppercase tracking-wider text-white">
                <th className="px-4 py-2.5">Investment</th>
                <th className="px-3 py-2.5">Ticker</th>
                <th className="px-3 py-2.5 text-right">Current Price</th>
                <th className="px-3 py-2.5 text-right">Shares Held</th>
                <th className="px-3 py-2.5 text-right">Current Value</th>
                <th className="px-3 py-2.5 text-right">{riskSettings.maxRiskPerTradePct}% Risk Stop-Loss</th>
                <th className="px-3 py-2.5 text-right">Stop Distance %</th>
                <th className="px-3 py-2.5 text-right">Capital at Risk</th>
                <th className="px-4 py-2.5 text-right">Portfolio Heat %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {summary.holdings
                .filter((h) => h.sharesHeld > 0)
                .map((h) => (
                  <tr key={h.symbol} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{h.name}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-semibold text-[#1e3a8a] dark:text-blue-400">
                      NSE:{h.symbol}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatInr(h.currentPrice)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{h.sharesHeld.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatInr(h.currentValue)}</td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-rose-600 dark:text-rose-400">
                      {h.stopLoss2Pct !== null ? formatInr(h.stopLoss2Pct) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {h.stopLossDistancePct !== null ? formatPct(h.stopLossDistancePct, 2, false) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">
                      {formatInr(h.capitalAtRisk)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {h.portfolioHeatPct.toFixed(2)}%
                    </td>
                  </tr>
                ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-100/90 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                <td className="px-4 py-2.5">Total Portfolio</td>
                <td className="px-3 py-2.5 text-slate-500">
                  Open: {summary.holdings.filter((h) => h.sharesHeld > 0).length}
                </td>
                <td className="px-3 py-2.5" />
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {summary.totals.totalShares.toLocaleString("en-IN")}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {formatInr(summary.totals.totalPortfolioValue)}
                </td>
                <td className="px-3 py-2.5" />
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {summary.totals.totalPortfolioHeatPct.toFixed(2)}%
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">
                  {formatInr(summary.totals.totalCapitalAtRisk)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {summary.totals.totalPortfolioHeatPct.toFixed(2)}%
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}

