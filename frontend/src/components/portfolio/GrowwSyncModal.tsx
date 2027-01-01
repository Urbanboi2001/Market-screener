"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Link2Off,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { formatInr } from "@/lib/format";
import { parseGrowwTradeFile } from "@/lib/growwCsv";
import type { LiveStockQuote, PortfolioData, PortfolioTransaction } from "@/lib/portfolio";

type GrowwAuthMode = "totp" | "access_token" | "approval";

interface GrowwStatusResponse {
  storage: string;
  configured: boolean;
  source: "env" | "saved" | "none";
  authMode: GrowwAuthMode | null;
  maskedKey: string | null;
  lastSyncedAt: string | null;
  lastSummary: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  liveQuotes: Record<string, LiveStockQuote>;
  onPortfolioUpdated: (next: PortfolioData) => void;
  onGrowwConnected?: () => void;
}

export function GrowwSyncModal({
  open,
  onClose,
  liveQuotes,
  onPortfolioUpdated,
  onGrowwConnected,
}: Props) {
  const [activeTab, setActiveTab] = useState<"api" | "csv">("api");

  // Groww API connection state
  const [status, setStatus] = useState<GrowwStatusResponse | null>(null);
  const [authMode, setAuthMode] = useState<GrowwAuthMode>("totp");
  const [apiKey, setApiKey] = useState("");
  const [totpSecret, setTotpSecret] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [saveCredentials, setSaveCredentials] = useState(true);
  const [syncOrders, setSyncOrders] = useState(true);
  const [reconcileHoldings, setReconcileHoldings] = useState(true);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [syncedHoldingsPreview, setSyncedHoldingsPreview] = useState<
    Array<{ symbol: string; totalQuantity: number; averagePrice: number }>
  >([]);

  // CSV / Excel Import state
  const [csvPreview, setCsvPreview] = useState<PortfolioTransaction[]>([]);
  const [csvWarnings, setCsvWarnings] = useState<string[]>([]);
  const [csvSkipped, setCsvSkipped] = useState(0);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [replaceLedgerOnFileImport, setReplaceLedgerOnFileImport] = useState(true);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/groww/sync", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as GrowwStatusResponse;
        setStatus(json);
        if (json.authMode) setAuthMode(json.authMode);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setSuccessMsg(null);
      loadStatus();
    }
  }, [open, loadStatus]);

  if (!open) return null;

  const handleGrowwSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setSyncedHoldingsPreview([]);

    try {
      const hasNewCreds =
        (authMode === "access_token" && accessToken.trim().length > 0) ||
        (authMode === "totp" && apiKey.trim().length > 0 && totpSecret.trim().length > 0) ||
        (authMode === "approval" && apiKey.trim().length > 0 && apiSecret.trim().length > 0);

      if (!hasNewCreds && !status?.configured) {
        setErrorMsg("Enter your Groww API credentials below to connect and sync.");
        setBusy(false);
        return;
      }

      const res = await fetch("/api/groww/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          ...(hasNewCreds
            ? {
                authMode,
                apiKey: apiKey.trim() || undefined,
                totpSecret: totpSecret.trim() || undefined,
                apiSecret: apiSecret.trim() || undefined,
                accessToken: accessToken.trim() || undefined,
              }
            : {}),
          saveCredentials,
          syncOrders,
          reconcileHoldings,
          replaceWithGrowwHoldings: false,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error || `Groww sync failed (${res.status})`);
        return;
      }

      setSuccessMsg(json.summary || "Synced successfully from Groww!");
      if (Array.isArray(json.growwHoldings)) {
        setSyncedHoldingsPreview(json.growwHoldings);
      }
      if (json.portfolio) {
        onPortfolioUpdated(json.portfolio);
      }
      setApiKey("");
      setTotpSecret("");
      setApiSecret("");
      setAccessToken("");
      await loadStatus();
      onGrowwConnected?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error while syncing with Groww.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfigOnly = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const hasNewCreds =
        (authMode === "access_token" && accessToken.trim().length > 0) ||
        (authMode === "totp" && apiKey.trim().length > 0 && totpSecret.trim().length > 0) ||
        (authMode === "approval" && apiKey.trim().length > 0 && apiSecret.trim().length > 0);

      if (!hasNewCreds && !status?.configured) {
        setErrorMsg("Enter your Groww API credentials above to save and enable live prices.");
        setBusy(false);
        return;
      }

      const res = await fetch("/api/groww/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_config",
          ...(hasNewCreds
            ? {
                authMode,
                apiKey: apiKey.trim() || undefined,
                totpSecret: totpSecret.trim() || undefined,
                apiSecret: apiSecret.trim() || undefined,
                accessToken: accessToken.trim() || undefined,
              }
            : {}),
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error || `Failed to verify Groww credentials (${res.status})`);
        return;
      }

      setSuccessMsg(
        json.saved
          ? "Groww API key verified & saved! Live portfolio prices and 1D intraday graphs are now active."
          : "Groww API key verified! (Note: configure Upstash Redis or Vercel env vars to persist across cold starts.)"
      );
      setApiKey("");
      setTotpSecret("");
      setApiSecret("");
      setAccessToken("");
      await loadStatus();
      onGrowwConnected?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error while saving Groww credentials.");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await fetch("/api/groww/sync", { method: "DELETE" });
      await loadStatus();
      onGrowwConnected?.();
      setSuccessMsg("Disconnected saved Groww credentials.");
    } finally {
      setBusy(false);
    }
  };

  const handleCsvFileChange = async (file: File | null) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setCsvWarnings([]);
    if (!file) return;
    setCsvFileName(file.name);
    try {
      const parsed = await parseGrowwTradeFile(file, liveQuotes);
      setCsvPreview(parsed.transactions);
      setCsvSkipped(parsed.skippedRows);
      setCsvWarnings(parsed.warnings);
    } catch (err) {
      setCsvPreview([]);
      setErrorMsg(
        err instanceof Error ? `Could not read file: ${err.message}` : "Could not read file."
      );
    }
  };

  const handleImportCsv = async () => {
    if (csvPreview.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "import_transactions",
          transactions: csvPreview,
          replaceExisting: replaceLedgerOnFileImport,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.portfolio) {
        setErrorMsg(json.error || "Failed to import transactions.");
        return;
      }
      onPortfolioUpdated(json.portfolio);
      setSuccessMsg(
        replaceLedgerOnFileImport
          ? `Replaced ledger cleanly with ${json.added} Groww Buy/Sell transaction${json.added === 1 ? "" : "s"}.`
          : `Imported ${json.added} Groww Buy/Sell transaction${json.added === 1 ? "" : "s"} (${json.skipped} duplicate${json.skipped === 1 ? "" : "s"} skipped).`
      );
      setCsvPreview([]);
      setCsvFileName(null);
    } catch {
      setErrorMsg("Failed to import CSV transactions.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-xs font-extrabold text-white">
              G
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Sync Portfolio from Groww
              </h2>
              <p className="text-[11px] text-slate-500">
                Pull Buy/Sell trades &amp; Demat holdings via Groww API or Order History (.xlsx / .csv)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            aria-label="Close Groww sync modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50/70 px-5 pt-2 dark:border-slate-800 dark:bg-slate-950/40">
          <button
            type="button"
            onClick={() => {
              setActiveTab("api");
              setErrorMsg(null);
              setSuccessMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
              activeTab === "api"
                ? "border-emerald-600 text-emerald-700 dark:text-emerald-400"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Groww Live API Sync
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("csv");
              setErrorMsg(null);
              setSuccessMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
              activeTab === "csv"
                ? "border-emerald-600 text-emerald-700 dark:text-emerald-400"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Order History (.xlsx / .csv)
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {activeTab === "api" ? (
            <form onSubmit={handleGrowwSync} className="space-y-4">
              {/* Connection status banner */}
              {status?.configured ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
                  <div>
                    <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Groww Connected ({status.authMode === "totp" ? "Auto TOTP" : status.authMode === "approval" ? "API Secret" : "Access Token"})
                    </div>
                    <div className="mt-0.5 text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
                      Key: <span className="font-mono">{status.maskedKey || "Configured"}</span>
                      {status.source === "env" ? " · via Vercel Env" : " · Cloud Saved"}
                      {status.lastSyncedAt &&
                        ` · Last sync ${new Date(status.lastSyncedAt).toLocaleString("en-IN")}`}
                    </div>
                  </div>
                  {status.source === "saved" && (
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={busy}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-400"
                    >
                      <Link2Off className="h-3 w-3" />
                      Disconnect
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
                  Get your keys from <strong>Groww → Profile → Settings → Trading APIs</strong>.
                  Use <strong>API Key + TOTP Secret</strong> so daily tokens refresh automatically without manual pasting.
                </div>
              )}

              {/* Auth Mode Picker */}
              <div className="space-y-2">
                <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <KeyRound className="h-3.5 w-3.5" />
                  Authentication Method {status?.configured ? "(leave blank to use saved key)" : ""}
                </label>
                <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  {(
                    [
                      { id: "totp", label: "API Key + TOTP" },
                      { id: "access_token", label: "Access Token" },
                      { id: "approval", label: "Key + Secret" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAuthMode(m.id)}
                      className={`rounded-md py-1.5 text-[11px] font-bold transition ${
                        authMode === m.id
                          ? "bg-white text-emerald-700 shadow-sm dark:bg-slate-900 dark:text-emerald-400"
                          : "text-slate-600 hover:text-slate-900 dark:text-slate-400"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Credential Inputs */}
              {authMode === "access_token" ? (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Groww Daily Access Token
                  </label>
                  <input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder={status?.configured ? "•••••••• (leave blank to reuse saved)" : "Paste Groww Bearer Access Token"}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Groww API Key
                    </label>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={status?.configured ? "Saved (optional update)" : "Enter Groww API Key"}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {authMode === "totp" ? "TOTP Secret (Base32)" : "Groww API Secret"}
                    </label>
                    <input
                      type="password"
                      value={authMode === "totp" ? totpSecret : apiSecret}
                      onChange={(e) =>
                        authMode === "totp"
                          ? setTotpSecret(e.target.value)
                          : setApiSecret(e.target.value)
                      }
                      placeholder={
                        authMode === "totp"
                          ? "e.g. JBSWY3DPEHPK3PXP"
                          : "Enter Groww API Secret"
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
              )}

              {/* Sync Scope Options */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/40">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Sync Options
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={syncOrders}
                    onChange={(e) => setSyncOrders(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>
                    Import <strong>Executed Buy &amp; Sell Orders</strong> from Groww (deduplicated automatically)
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={reconcileHoldings}
                    onChange={(e) => setReconcileHoldings(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>
                    Import missing <strong>Groww Demat Holdings</strong> (always preserves exited trades &amp; past sells)
                  </span>
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Need to restore exited trades (e.g. JSLL, SYNCOMF) &amp; full past Buy/Sell history? Use the{" "}
                  <button
                    type="button"
                    onClick={() => setActiveTab("csv")}
                    className="font-semibold text-emerald-700 underline hover:no-underline dark:text-emerald-400"
                  >
                    Order History (.xlsx / .csv)
                  </button>{" "}
                  tab instead.
                </p>
                <label className="flex cursor-pointer items-center gap-2 border-t border-slate-200 pt-2 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={saveCredentials}
                    onChange={(e) => setSaveCredentials(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Save credentials securely in cloud store for 1-click daily sync</span>
                </label>
              </div>

              {syncedHoldingsPreview.length > 0 && (
                <div className="rounded-xl border border-slate-200 overflow-hidden dark:border-slate-800">
                  <div className="bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    Fetched Groww Demat Holdings ({syncedHoldingsPreview.length})
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 text-xs dark:divide-slate-800">
                    {syncedHoldingsPreview.map((h) => (
                      <div key={h.symbol} className="flex items-center justify-between px-3 py-1.5">
                        <span className="font-bold text-slate-800 dark:text-slate-100">{h.symbol}</span>
                        <span className="tabular-nums text-slate-600 dark:text-slate-300">
                          {h.totalQuantity} sh @ {formatInr(h.averagePrice)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleSaveConfigOnly}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Save Key (Live Prices)
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                  {busy ? "Syncing with Groww..." : "Sync Buy/Sell & Holdings Now"}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  Import Groww Order History Excel (.xlsx) or CSV Directly
                </p>
                <p className="mt-1 text-[11px] leading-relaxed">
                  Upload the exact <strong>.xlsx</strong> (or .csv) file downloaded from{" "}
                  <strong>Groww → Reports → Stocks → Order History</strong>. All executed Buy &amp;
                  Sell orders (Symbol, Quantity, Value ÷ Qty price, and exact Execution Date) are
                  parsed automatically, and existing trades are skipped with zero duplicates.
                </p>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/50 px-4 py-6 text-center transition hover:border-emerald-500 hover:bg-emerald-50/30 dark:border-slate-700 dark:bg-slate-950/30">
                <Upload className="h-6 w-6 text-emerald-600" />
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {csvFileName ? `Selected: ${csvFileName}` : "Click to upload Groww Order History (.xlsx / .csv)"}
                </div>
                <div className="text-[11px] text-slate-400">
                  Supports native Groww Excel (.xlsx / .xls) and CSV exports · Auto-deduplicates
                </div>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.tsv,.txt"
                  onChange={(e) => handleCsvFileChange(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>

              {csvWarnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  {csvWarnings.join(" ")}
                </div>
              )}

              {csvPreview.length > 0 && (
                <div className="space-y-2.5">
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                    <input
                      type="checkbox"
                      checked={replaceLedgerOnFileImport}
                      onChange={(e) => setReplaceLedgerOnFileImport(e.target.checked)}
                      className="mt-0.5 rounded border-emerald-400 text-emerald-600"
                    />
                    <span>
                      <strong>Replace existing ledger with this Groww file (Recommended)</strong> — clears any older manual entries or duplicates so your portfolio matches Groww to the rupee.
                    </span>
                  </label>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-100">
                      Ready to import {csvPreview.length} executed transaction{csvPreview.length === 1 ? "" : "s"}
                    </span>
                    {csvSkipped > 0 && (
                      <span className="text-[11px] text-slate-500">
                        {csvSkipped} non-executed/invalid row{csvSkipped === 1 ? "" : "s"} ignored
                      </span>
                    )}
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs dark:border-slate-800 dark:divide-slate-800">
                    {csvPreview.slice(0, 40).map((tx) => (
                      <div key={tx.id} className="flex items-center justify-between px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              tx.action === "Buy"
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                            }`}
                          >
                            {tx.action}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">{tx.symbol}</span>
                          <span className="font-mono text-[10px] text-slate-400">{tx.date}</span>
                        </div>
                        <span className="tabular-nums font-medium text-slate-700 dark:text-slate-300">
                          {tx.shares} sh @ {formatInr(tx.price)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleImportCsv}
                  disabled={busy || csvPreview.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {busy ? "Importing..." : `Import ${csvPreview.length} Trade${csvPreview.length === 1 ? "" : "s"}`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

