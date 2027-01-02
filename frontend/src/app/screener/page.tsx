"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  ExternalLink,
  FileText,
  History,
  Layers,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ReportIndexMap } from "@/lib/aiReport";
import {
  fetchReportIndex,
  getCachedReportIndex,
  subscribeAiReportState,
} from "@/lib/aiReportClient";
import {
  formatCrores,
  formatFullDate,
  formatInr,
  formatPct,
  getRsBadgeClass,
} from "@/lib/format";
import type { HistoricalScanResponse, ScreenerResponse, ScreenerStock } from "@/lib/types";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";
import { HistoricalBacktestSection } from "@/components/screener/HistoricalBacktestSection";

interface ScreenerFilters {
  universe: string;
  search: string;
  industry: string;
  rs_min: string;
  rs_max: string;
  rs3m_min: string;
  rs3m_max: string;
  rs3m_crossed_75_10d: boolean;
  mrs_min: string;
  mrs_max: string;
  mcap_min: string;
  mcap_max: string;
  pe_min: string;
  pe_max: string;
  pat_growth_2q_min: string;
  pat_growth_yoy_min: string;
  dma200_pos: "any" | "above" | "below";
  dma200_dist_min: string;
  dma200_dist_max: string;
  dma200_rising: boolean;
  stage2_only: boolean;
  turnover_min: string;
  turnover_max: string;
  price_min: string;
  price_max: string;
  action: string;
}

const DEFAULT_FILTERS: ScreenerFilters = {
  universe: "ALL_NSE",
  search: "",
  industry: "ALL",
  rs_min: "",
  rs_max: "",
  rs3m_min: "",
  rs3m_max: "",
  rs3m_crossed_75_10d: false,
  mrs_min: "",
  mrs_max: "",
  mcap_min: "",
  mcap_max: "",
  pe_min: "",
  pe_max: "",
  pat_growth_2q_min: "",
  pat_growth_yoy_min: "",
  dma200_pos: "any",
  dma200_dist_min: "",
  dma200_dist_max: "",
  dma200_rising: false,
  stage2_only: false,
  turnover_min: "",
  turnover_max: "",
  price_min: "",
  price_max: "",
  action: "",
};

const PRESETS: Array<{ label: string; description: string; patch: Partial<ScreenerFilters>; sortBy?: string }> = [
  {
    label: "RS Leaders (12M)",
    description: "12M IBD RS 80+, Above 200 DMA, Avg Turnover ≥ ₹10 Cr",
    patch: { rs_min: "80", dma200_pos: "above", turnover_min: "10" },
    sortBy: "rs_rating",
  },
  {
    label: "3M RS Swing Leaders",
    description: "3-Month RS (63D) 85+, Above 200 DMA, Avg Turnover ≥ ₹10 Cr",
    patch: { rs3m_min: "85", dma200_pos: "above", turnover_min: "10" },
    sortBy: "rs_3m_rating",
  },
  {
    label: "3M RS > 75 (Past 10D Cross)",
    description: "3M RS crossed above 75 within the past 10 trading days (currently > 75, was ≤ 75 in prior 10D)",
    patch: { rs3m_crossed_75_10d: true },
    sortBy: "rs_3m_rating",
  },
  {
    label: "2Q Profit Growth (15%+ QoQ)",
    description: "PAT QoQ Growth ≥ 15% in BOTH of last 2 quarters + 3M RS 70+",
    patch: { pat_growth_2q_min: "15", rs3m_min: "70" },
    sortBy: "pat_qoq_2q_min",
  },
  {
    label: "YoY Profit Growth (15%+ YoY)",
    description: "PAT YoY Growth ≥ 15% (vs same quarter last year) + 3M RS 70+",
    patch: { pat_growth_yoy_min: "15", rs3m_min: "70" },
    sortBy: "pat_yoy_q1",
  },
  {
    label: "Stage-2 Momentum",
    description: "Close > 50 > 150 > 200 DMA, RS 75+, Mansfield RS > 0",
    patch: { stage2_only: true, rs_min: "75", mrs_min: "0", turnover_min: "10" },
    sortBy: "rs_rating",
  },
  {
    label: "Large & Mid Leaders",
    description: "MCap ≥ ₹5,000 Cr, RS 80+, Above 200 DMA",
    patch: { mcap_min: "5000", rs_min: "80", dma200_pos: "above" },
    sortBy: "rs_rating",
  },
  {
    label: "Tight to 200 DMA",
    description: "0% to +12% above 200 DMA, RS 70+, Turnover ≥ ₹5 Cr",
    patch: { dma200_pos: "above", dma200_dist_min: "0", dma200_dist_max: "12", rs_min: "70", turnover_min: "5" },
    sortBy: "rs_rating",
  },
];

const SAVED_SCREENS_KEY = "marketpulse_nse_saved_screens_v1";

interface SavedScreen {
  id: string;
  name: string;
  filters: ScreenerFilters;
  sortBy: string;
  sortDir: "asc" | "desc";
  groupByIndustry?: boolean;
  groupSortBy?: "avg_rs" | "count";
  scanMode?: "live" | "backtest";
  histStartDate?: string;
  histEndDate?: string;
  histSortBy?: string;
  histSortDir?: "asc" | "desc";
  savedAt: string;
}

interface IndustryGroup {
  industry: string;
  count: number;
  avgRs: number | null;
  avgMrs: number | null;
  topRs: number;
  items: ScreenerStock[];
}

function summarizeFilters(rawFilters?: Partial<ScreenerFilters>): string {
  const f: ScreenerFilters = { ...DEFAULT_FILTERS, ...(rawFilters || {}) };
  const parts: string[] = [f.universe];
  if (f.industry && f.industry !== "ALL") parts.push(f.industry);
  if (f.rs_min || f.rs_max) parts.push(`RS ${f.rs_min || "1"}–${f.rs_max || "99"}`);
  if (f.rs3m_min || f.rs3m_max) parts.push(`3M RS ${f.rs3m_min || "1"}–${f.rs3m_max || "99"}`);
  if (f.rs3m_crossed_75_10d) parts.push("3M RS > 75 (10D Cross)");
  if (f.mrs_min || f.mrs_max) parts.push(`MRS ${f.mrs_min || "-∞"}..${f.mrs_max || "+∞"}`);
  if (f.mcap_min || f.mcap_max) parts.push(`MCap ₹${f.mcap_min || "0"}–${f.mcap_max || "∞"}Cr`);
  if (f.pe_min || f.pe_max) parts.push(`P/E ${f.pe_min || "0"}–${f.pe_max || "∞"}`);
  if (f.pat_growth_2q_min) parts.push(`PAT 2Q QoQ ≥ ${f.pat_growth_2q_min}%`);
  if (f.pat_growth_yoy_min) parts.push(`PAT YoY ≥ ${f.pat_growth_yoy_min}%`);
  if (f.dma200_pos !== "any") parts.push(`${f.dma200_pos === "above" ? ">" : "<"}200 DMA`);
  if (f.dma200_dist_min || f.dma200_dist_max) {
    parts.push(`200D dist ${f.dma200_dist_min || "-∞"}%..${f.dma200_dist_max || "+∞"}%`);
  }
  if (f.dma200_rising) parts.push("200D Rising");
  if (f.stage2_only) parts.push("Stage-2");
  if (f.turnover_min || f.turnover_max) parts.push(`Turn ₹${f.turnover_min || "0"}–${f.turnover_max || "∞"}Cr`);
  if (f.price_min || f.price_max) parts.push(`Price ₹${f.price_min || "0"}–${f.price_max || "∞"}`);
  if (f.action) parts.push(f.action.replaceAll("_", " "));
  return parts.join(" · ");
}

function ScreenerContent() {
  const searchParams = useSearchParams();
  const { openStock, activeSymbol } = useStockDrawer();

  const [filters, setFilters] = useState<ScreenerFilters>(() => ({
    ...DEFAULT_FILTERS,
    universe: searchParams.get("universe") || "ALL_NSE",
    industry: searchParams.get("industry") || "ALL",
    action: searchParams.get("action") || "",
  }));
  const [sortBy, setSortBy] = useState("rs_rating");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [groupByIndustry, setGroupByIndustry] = useState(true);
  const [groupSortBy, setGroupSortBy] = useState<"avg_rs" | "count">("avg_rs");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ScreenerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(true);

  const [scanMode, setScanMode] = useState<"live" | "backtest">("live");
  const [histDates, setHistDates] = useState<string[]>([]);
  const [histStartDate, setHistStartDate] = useState<string>("");
  const [histEndDate, setHistEndDate] = useState<string>("");
  const [histSortBy, setHistSortBy] = useState<string>("fwd_return_pct");
  const [histSortDir, setHistSortDir] = useState<"asc" | "desc">("desc");
  const [histData, setHistData] = useState<HistoricalScanResponse | null>(null);
  const [histLoading, setHistLoading] = useState<boolean>(false);

  const [savedScreens, setSavedScreens] = useState<SavedScreen[]>([]);
  const [storageMode, setStorageMode] = useState<"cloud" | "local" | "none" | null>(null);
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [savingScreen, setSavingScreen] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [aiReportIndex, setAiReportIndex] = useState<ReportIndexMap>(() => getCachedReportIndex());

  useEffect(() => {
    let active = true;
    const sync = () => {
      if (active) setAiReportIndex({ ...getCachedReportIndex() });
    };
    const unsubscribe = subscribeAiReportState(sync);
    fetchReportIndex().then(({ reports }) => {
      if (active) setAiReportIndex(reports);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const writeLocalBackup = (next: SavedScreen[], pendingSync?: boolean) => {
    try {
      window.localStorage.setItem(SAVED_SCREENS_KEY, JSON.stringify(next));
      if (pendingSync !== undefined) {
        if (pendingSync) {
          window.localStorage.setItem(`${SAVED_SCREENS_KEY}_pending`, "1");
        } else {
          window.localStorage.removeItem(`${SAVED_SCREENS_KEY}_pending`);
        }
      }
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    let active = true;
    let localFallback: SavedScreen[] = [];
    let hasPendingSync = false;
    try {
      const raw = window.localStorage.getItem(SAVED_SCREENS_KEY);
      hasPendingSync = window.localStorage.getItem(`${SAVED_SCREENS_KEY}_pending`) === "1";
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localFallback = parsed.filter(
            (s): s is SavedScreen =>
              Boolean(s && typeof s === "object" && typeof s.name === "string" && s.name.trim())
          );
        }
      }
    } catch {
      // ignore
    }

    if (localFallback.length > 0) {
      setSavedScreens(localFallback);
    }

    fetch("/api/saved-screens", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (res) => {
        if (!active || !res) {
          if (active && localFallback.length > 0) {
            setStorageMode("none");
            setSavedScreens(localFallback);
          }
          return;
        }
        const mode = (res.storage || "none") as "cloud" | "local" | "none";
        setStorageMode(mode);
        const remoteList = Array.isArray(res.screens)
          ? (res.screens as SavedScreen[]).filter(
              (s) => Boolean(s && typeof s === "object" && typeof s.name === "string" && s.name.trim())
            )
          : [];

        if (mode !== "none") {
          // Auto-migrate on first cloud setup OR merge unsynced local screens saved while cloud was down
          const shouldMergeLocal =
            (remoteList.length === 0 && localFallback.length > 0) ||
            (hasPendingSync && localFallback.length > 0);
          if (shouldMergeLocal) {
            const remoteNames = new Set(remoteList.map((s) => s.name.trim().toLowerCase()));
            const unsyncedLocal = localFallback.filter(
              (s) => !remoteNames.has(s.name.trim().toLowerCase())
            );
            if (unsyncedLocal.length > 0) {
              try {
                const mig = await fetch("/api/saved-screens", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  credentials: "same-origin",
                  body: JSON.stringify({ screens: localFallback }),
                });
                if (mig.ok) {
                  const migJson = await mig.json();
                  if (active && migJson.ok && Array.isArray(migJson.screens)) {
                    setSavedScreens(migJson.screens);
                    writeLocalBackup(migJson.screens, false);
                    return;
                  }
                }
              } catch {
                // keep merged locally below
              }
              const mergedFallback = [...unsyncedLocal, ...remoteList];
              if (active) {
                setSavedScreens(mergedFallback);
                writeLocalBackup(mergedFallback, true);
              }
              return;
            }
          }
          setSavedScreens(remoteList);
          writeLocalBackup(remoteList, false);
        } else {
          setSavedScreens(localFallback);
        }
      })
      .catch(() => {
        if (active) {
          setStorageMode("none");
          setSavedScreens(localFallback);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const handleSaveScreen = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = saveName.trim();
    if (!trimmed || savingScreen) return;
    setSavingScreen(true);
    setSaveNotice(null);

    const existingIdx = savedScreens.findIndex(
      (s) => typeof s.name === "string" && s.name.toLowerCase() === trimmed.toLowerCase()
    );
    const id = existingIdx >= 0 ? savedScreens[existingIdx].id : `scr_${Date.now()}`;
    const entry: SavedScreen = {
      id,
      name: trimmed,
      filters: { ...filters },
      sortBy,
      sortDir,
      groupByIndustry,
      groupSortBy,
      ...(scanMode === "backtest"
        ? {
            scanMode: "backtest" as const,
            histStartDate,
            histEndDate,
            histSortBy,
            histSortDir,
          }
        : {}),
      savedAt: new Date().toISOString(),
    };

    // Always persist optimistically to state + localStorage so a screen is never silently lost
    const optimisticNext =
      existingIdx >= 0
        ? savedScreens.map((s, i) => (i === existingIdx ? entry : s))
        : [entry, ...savedScreens];
    setSavedScreens(optimisticNext);
    writeLocalBackup(optimisticNext, true);
    setActiveSavedId(id);

    try {
      const res = await fetch("/api/saved-screens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(entry),
      });
      if (res.ok) {
        const json = await res.json();
        const nextMode = (json.storage || "none") as "cloud" | "local" | "none";
        setStorageMode(nextMode);
        if (Array.isArray(json.screens) && json.ok) {
          setSavedScreens(json.screens);
          writeLocalBackup(json.screens, false);
          setActiveSavedId(json.screen?.id || id);
        } else {
          setSaveNotice("Saved in this browser (cloud sync is not configured or unavailable).");
        }
      } else if (res.status === 401) {
        setStorageMode("none");
        setSaveNotice("Saved in this browser — sign in again to sync across devices.");
      } else {
        setStorageMode("none");
        let serverErr = "";
        try {
          const errJson = await res.json();
          if (errJson?.error) serverErr = `: ${errJson.error}`;
        } catch {
          // ignore
        }
        setSaveNotice(`Saved in this browser (cloud sync failed${serverErr}).`);
      }
    } catch {
      setStorageMode("none");
      setSaveNotice("Saved in this browser (cloud sync unreachable).");
    } finally {
      setSavingScreen(false);
      setSaveName("");
      setSaveOpen(false);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1800);
    }
  };

  const applySavedScreen = (screen: SavedScreen) => {
    setFilters({ ...DEFAULT_FILTERS, ...(screen.filters || {}) });
    setSortBy(screen.sortBy || "rs_rating");
    setSortDir(screen.sortDir || "desc");
    setGroupByIndustry(screen.groupByIndustry !== undefined ? screen.groupByIndustry : true);
    setGroupSortBy(screen.groupSortBy || "avg_rs");
    if (screen.scanMode === "backtest") {
      setScanMode("backtest");
      if (screen.histStartDate) setHistStartDate(screen.histStartDate);
      if (screen.histEndDate) setHistEndDate(screen.histEndDate);
      if (screen.histSortBy) setHistSortBy(screen.histSortBy);
      if (screen.histSortDir) setHistSortDir(screen.histSortDir);
    }
    setCollapsedGroups({});
    setActiveSavedId(screen.id);
    setPage(1);
  };

  const deleteSavedScreen = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = savedScreens.filter((s) => s.id !== id);
    setSavedScreens(next);
    writeLocalBackup(next);
    if (activeSavedId === id) setActiveSavedId(null);
    try {
      await fetch(`/api/saved-screens?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
    } catch {
      // ignore
    }
  };

  const queryParams = useMemo(
    () => ({
      universe: filters.universe,
      search: filters.search.trim() || undefined,
      industry: filters.industry !== "ALL" ? filters.industry : undefined,
      rs_min: filters.rs_min || undefined,
      rs_max: filters.rs_max || undefined,
      rs3m_min: filters.rs3m_min || undefined,
      rs3m_max: filters.rs3m_max || undefined,
      rs3m_crossed_75_10d: filters.rs3m_crossed_75_10d ? true : undefined,
      mrs_min: filters.mrs_min || undefined,
      mrs_max: filters.mrs_max || undefined,
      mcap_min: filters.mcap_min || undefined,
      mcap_max: filters.mcap_max || undefined,
      pe_min: filters.pe_min || undefined,
      pe_max: filters.pe_max || undefined,
      pat_growth_2q_min: filters.pat_growth_2q_min || undefined,
      pat_growth_yoy_min: filters.pat_growth_yoy_min || undefined,
      dma200_pos: filters.dma200_pos !== "any" ? filters.dma200_pos : undefined,
      dma200_dist_min: filters.dma200_dist_min || undefined,
      dma200_dist_max: filters.dma200_dist_max || undefined,
      dma200_rising: filters.dma200_rising ? true : undefined,
      stage2_only: filters.stage2_only ? true : undefined,
      turnover_min: filters.turnover_min || undefined,
      turnover_max: filters.turnover_max || undefined,
      price_min: filters.price_min || undefined,
      price_max: filters.price_max || undefined,
      action: filters.action || undefined,
      sort_by: sortBy,
      sort_dir: sortDir,
      page: groupByIndustry ? 1 : page,
      limit: groupByIndustry ? 500 : 50,
    }),
    [filters, sortBy, sortDir, page, groupByIndustry]
  );

  const loadScreener = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getScreener(queryParams);
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    const t = setTimeout(loadScreener, 180);
    return () => clearTimeout(t);
  }, [loadScreener]);

  // Load available weekly historical scan dates once when entering Historical Backtest mode
  useEffect(() => {
    if (scanMode !== "backtest" || histDates.length > 0) return;
    let active = true;
    api
      .getHistoricalScanDates()
      .then((dates) => {
        if (!active || !dates.length) return;
        setHistDates(dates);
        const latest = dates[dates.length - 1];
        const defaultStart = dates[Math.max(0, dates.length - 14)]; // ~3M back
        setHistStartDate((prev) => prev || defaultStart);
        setHistEndDate((prev) => prev || latest);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [scanMode, histDates.length]);

  const histQueryParams = useMemo(
    () => ({
      ...queryParams,
      start_date: histStartDate || undefined,
      end_date: histEndDate || undefined,
      sort_by: histSortBy,
      sort_dir: histSortDir,
    }),
    [queryParams, histStartDate, histEndDate, histSortBy, histSortDir]
  );

  useEffect(() => {
    if (scanMode !== "backtest") return;
    let active = true;
    const t = setTimeout(async () => {
      setHistLoading(true);
      try {
        const res = await api.getHistoricalScreener(histQueryParams);
        if (!active) return;
        setHistData(res);
        if (res.available_dates.length > 0 && histDates.length === 0) {
          setHistDates(res.available_dates);
        }
        if (!histStartDate && res.start_date) setHistStartDate(res.start_date);
        if (!histEndDate && res.end_date) setHistEndDate(res.end_date);
      } finally {
        if (active) setHistLoading(false);
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [scanMode, histQueryParams, histDates.length, histStartDate, histEndDate]);

  const updateFilter = <K extends keyof ScreenerFilters>(key: K, val: ScreenerFilters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: val }));
    setActiveSavedId(null);
    setPage(1);
  };

  const applyPreset = (patch: Partial<ScreenerFilters>, presetSort?: string) => {
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      universe: prev.universe,
      ...patch,
    }));
    if (presetSort) {
      setSortBy(presetSort);
      setSortDir("desc");
    }
    setActiveSavedId(null);
    setPage(1);
  };

  const resetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setActiveSavedId(null);
    setPage(1);
  };

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(col);
      setSortDir("desc");
    }
    setPage(1);
  };

  const handleHistSort = (col: string) => {
    if (histSortBy === col) {
      setHistSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setHistSortBy(col);
      setHistSortDir("desc");
    }
    setPage(1);
  };

  const toggleWatchlistBySymbol = async (
    symbol: string,
    currentlyInWatchlist: boolean,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    try {
      if (currentlyInWatchlist) {
        await api.removeFromWatchlist(1, symbol);
      } else {
        await api.addToWatchlist(1, symbol);
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.symbol === symbol ? { ...it, in_watchlist: !it.in_watchlist } : it
              ),
            }
          : prev
      );
      setHistData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.symbol === symbol ? { ...it, in_watchlist: !it.in_watchlist } : it
              ),
            }
          : prev
      );
    } catch {
      // ignore
    }
  };

  const toggleWatchlist = async (stock: ScreenerStock, e: React.MouseEvent) => {
    await toggleWatchlistBySymbol(stock.symbol, stock.in_watchlist, e);
  };

  const SortHeader = ({ col, label, align = "right" }: { col: string; label: string; align?: "left" | "right" }) => {
    const active = sortBy === col;
    return (
      <th
        onClick={() => handleSort(col)}
        className={`cursor-pointer select-none whitespace-nowrap px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white ${
          align === "right" ? "text-right" : "text-left"
        }`}
      >
        <span className={`inline-flex items-center gap-1 ${align === "right" ? "justify-end" : ""}`}>
          {label}
          {active ? (
            sortDir === "desc" ? (
              <ArrowDown className="h-3 w-3 text-[#1e3a8a] dark:text-blue-400" />
            ) : (
              <ArrowUp className="h-3 w-3 text-[#1e3a8a] dark:text-blue-400" />
            )
          ) : (
            <ArrowUpDown className="h-3 w-3 opacity-35" />
          )}
        </span>
      </th>
    );
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  const groupedIndustries = useMemo<IndustryGroup[]>(() => {
    if (!groupByIndustry || !data?.items?.length) return [];
    const map = new Map<string, ScreenerStock[]>();
    for (const item of data.items) {
      const key = item.industry && item.industry.trim() ? item.industry.trim() : "Other NSE";
      const arr = map.get(key);
      if (arr) arr.push(item);
      else map.set(key, [item]);
    }

    const groups: IndustryGroup[] = [];
    for (const [industry, items] of map.entries()) {
      // Ensure best stock in the group is at the top (secondary tie-break by RS & Mansfield RS)
      const sortedItems = [...items].sort((a, b) => {
        const key = sortBy as keyof ScreenerStock;
        const va = key === "pat_yoy_2q_min" ? (a.pat_yoy_2q_min ?? a.pat_yoy_q1) : a[key];
        const vb = key === "pat_yoy_2q_min" ? (b.pat_yoy_2q_min ?? b.pat_yoy_q1) : b[key];
        const dir = sortDir === "asc" ? 1 : -1;
        if (va !== vb) {
          if (va === null || va === undefined) return 1;
          if (vb === null || vb === undefined) return -1;
          if (typeof va === "string" && typeof vb === "string") {
            return va.localeCompare(vb) * dir;
          }
          const diff = (Number(va) - Number(vb)) * dir;
          if (diff !== 0) return diff;
        }
        const rsDiff = (b.rs_rating ?? -1) - (a.rs_rating ?? -1);
        if (rsDiff !== 0) return rsDiff;
        return (b.mansfield_rs ?? -999) - (a.mansfield_rs ?? -999);
      });

      const use3m =
        sortBy === "rs_3m_rating" ||
        Boolean(filters.rs3m_min || filters.rs3m_max || filters.rs3m_crossed_75_10d);
      const rsVals = sortedItems
        .map((x) => (use3m ? (x.rs_3m_rating ?? x.rs_rating) : x.rs_rating))
        .filter((x): x is number => x !== null && x !== undefined);
      const mrsVals = sortedItems.map((x) => x.mansfield_rs).filter((x): x is number => x !== null);
      const avgRs = rsVals.length ? rsVals.reduce((s, v) => s + v, 0) / rsVals.length : null;
      const avgMrs = mrsVals.length ? mrsVals.reduce((s, v) => s + v, 0) / mrsVals.length : null;
      const topRs = rsVals.length ? Math.max(...rsVals) : 0;

      groups.push({
        industry,
        count: sortedItems.length,
        avgRs,
        avgMrs,
        topRs,
        items: sortedItems,
      });
    }

    const isUnclassified = (name: string) => {
      const n = name.toLowerCase();
      return n === "other nse" || n === "other";
    };

    groups.sort((a, b) => {
      const au = isUnclassified(a.industry);
      const bu = isUnclassified(b.industry);
      if (au !== bu) return au ? 1 : -1;

      if (groupSortBy === "count") {
        if (b.count !== a.count) return b.count - a.count;
        return (b.avgRs ?? -1) - (a.avgRs ?? -1);
      }
      // Default: highest group strength (Avg RS) at the start, tie-broken by stock count & top RS
      const avgDiff = (b.avgRs ?? -1) - (a.avgRs ?? -1);
      if (Math.abs(avgDiff) > 0.05) return avgDiff;
      if (b.count !== a.count) return b.count - a.count;
      return b.topRs - a.topRs;
    });

    return groups;
  }, [
    groupByIndustry,
    data?.items,
    sortBy,
    sortDir,
    groupSortBy,
    filters.rs3m_min,
    filters.rs3m_max,
    filters.rs3m_crossed_75_10d,
  ]);

  const navSymbols = useMemo<string[]>(() => {
    if (!data?.items?.length) return [];
    if (groupByIndustry) {
      return groupedIndustries.flatMap((grp) =>
        collapsedGroups[grp.industry] ? [] : grp.items.map((st) => st.symbol)
      );
    }
    return data.items.map((st) => st.symbol);
  }, [data?.items, groupByIndustry, groupedIndustries, collapsedGroups]);

  const toggleGroupCollapse = (industry: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [industry]: !prev[industry] }));
  };

  return (
    <div className="space-y-5">
      {/* Page Title & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">NSE Stock Screener</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Screen NSE equities by IBD RS Rating, Mansfield RS, Market Cap, P/E, 200 DMA, 20D Avg Turnover &amp; Share Price
            {data?.latest_date ? ` · EOD ${formatFullDate(data.latest_date)}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Live Scan vs Historical Backtest mode switcher */}
          <div
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-slate-700 dark:bg-slate-800"
            role="tablist"
            aria-label="Screener Mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scanMode === "live"}
              onClick={() => {
                setScanMode("live");
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                scanMode === "live"
                  ? "bg-white text-[#1e3a8a] shadow-sm dark:bg-slate-900 dark:text-blue-300"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              Live Scan
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scanMode === "backtest"}
              onClick={() => {
                setScanMode("backtest");
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                scanMode === "backtest"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Historical Backtest
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const active = savedScreens.find((s) => s.id === activeSavedId);
              if (active && !saveName) setSaveName(active.name);
              setSaveOpen((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            {justSaved ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {justSaved ? "Saved!" : "Save Screen"}
          </button>

          <button
            onClick={() => setShowFilters((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {showFilters ? "Hide Filters" : "Show Filters"}
          </button>

          <button
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={() =>
              scanMode === "backtest"
                ? api.exportHistoricalScreenerCsv(histQueryParams)
                : api.exportScreenerCsv(queryParams)
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#1e40af]"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Inline Save Screen Form */}
      {saveOpen && (
        <form
          onSubmit={handleSaveScreen}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/30"
        >
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              Save current filters &amp; sort:
            </span>
            <input
              type="text"
              autoFocus
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setSaveOpen(false)}
              placeholder="e.g. High RS Liquid Midcaps"
              className="w-64 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#1e3a8a] dark:border-emerald-800 dark:bg-slate-900 dark:text-white"
            />
            <span className="hidden text-[11px] text-slate-500 xl:inline">
              {summarizeFilters(filters)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={!saveName.trim() || savingScreen}
              className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
            >
              {savingScreen ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              onClick={() => setSaveOpen(false)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {saveNotice && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span>{saveNotice}</span>
          <button
            type="button"
            onClick={() => setSaveNotice(null)}
            className="rounded p-0.5 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
            aria-label="Dismiss save notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Strategy Presets & Saved Screens Bars */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
            <Sparkles className="h-3.5 w-3.5 text-[#1e3a8a] dark:text-blue-400" />
            Presets:
          </span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              title={p.description}
              onClick={() => applyPreset(p.patch, p.sortBy)}
              className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 shadow-sm transition hover:border-[#1e3a8a] hover:text-[#1e3a8a] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-400 dark:hover:text-blue-300"
            >
              {p.label}
            </button>
          ))}
          {filters.action && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-[#1e3a8a] ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800">
              Action: {filters.action.replaceAll("_", " ")}
              <button onClick={() => updateFilter("action", "")} className="ml-1 font-bold hover:text-rose-600">
                ×
              </button>
            </span>
          )}
        </div>

        {savedScreens.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
              <Bookmark className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Saved:
            </span>
            {savedScreens.map((sc) => {
              const isActive = sc.id === activeSavedId;
              return (
                <div
                  key={sc.id}
                  onClick={() => applySavedScreen(sc)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && applySavedScreen(sc)}
                  title={summarizeFilters(sc.filters)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm transition ${
                    isActive
                      ? "border-[#1e3a8a] bg-[#eef2ff] text-[#1e3a8a] dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300"
                      : "border-emerald-200 bg-white text-slate-700 hover:border-emerald-400 hover:text-emerald-700 dark:border-emerald-900 dark:bg-slate-900 dark:text-slate-200"
                  }`}
                >
                  <span>{sc.name}</span>
                  <button
                    type="button"
                    onClick={(e) => deleteSavedScreen(sc.id, e)}
                    title={`Delete "${sc.name}"`}
                    className="rounded-full p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
            {storageMode === "cloud" && (
              <span
                title="Synced via Upstash Redis across all your devices"
                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
              >
                <Cloud className="h-3 w-3" />
                Cloud synced
              </span>
            )}
            {storageMode === "none" && (
              <span
                title="Connect Upstash Redis in Vercel Storage to sync saved screens across all devices"
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
              >
                <CloudOff className="h-3 w-3" />
                This browser only
              </span>
            )}
          </div>
        )}
      </div>

      {/* Filter Panel */}
      {showFilters && (
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Universe & Industry */}
            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  NSE Universe
                </label>
                <select
                  value={filters.universe}
                  onChange={(e) => updateFilter("universe", e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="ALL_NSE">All NSE Stocks</option>
                  <option value="NIFTY500">Nifty 500</option>
                  <option value="NIFTY50">Nifty 50</option>
                  <option value="NIFTYMID150">Nifty Midcap 150</option>
                  <option value="NIFTYSML250">Nifty Smallcap 250</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Industry</label>
                <select
                  value={filters.industry}
                  onChange={(e) => updateFilter("industry", e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="ALL">All Industries</option>
                  {(data?.industries ?? []).map((ind) => (
                    <option key={ind} value={ind}>
                      {ind}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    P/E Ratio
                  </label>
                  <div className="flex gap-1">
                    {["20", "35", "50"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          updateFilter("pe_min", "");
                          updateFilter("pe_max", v);
                        }}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-blue-50 hover:text-[#1e3a8a] dark:bg-slate-800 dark:text-slate-300"
                      >
                        ≤{v}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="1"
                    min={0}
                    placeholder="Min P/E"
                    value={filters.pe_min}
                    onChange={(e) => updateFilter("pe_min", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    step="1"
                    min={0}
                    placeholder="Max P/E"
                    value={filters.pe_max}
                    onChange={(e) => updateFilter("pe_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* Relative Strength (IBD RS + Mansfield RS) */}
            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    IBD RS Rating (1–99)
                  </label>
                  <div className="flex gap-1">
                    {["70", "80", "90"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => updateFilter("rs_min", v)}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-blue-50 hover:text-[#1e3a8a] dark:bg-slate-800 dark:text-slate-300"
                      >
                        {v}+
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={99}
                    placeholder="Min (e.g. 80)"
                    value={filters.rs_min}
                    onChange={(e) => updateFilter("rs_min", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    placeholder="Max (99)"
                    value={filters.rs_max}
                    onChange={(e) => updateFilter("rs_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    3M RS Rating (63D)
                  </label>
                  <div className="flex gap-1">
                    {["70", "80", "90"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          updateFilter("rs3m_min", v);
                          setSortBy("rs_3m_rating");
                          setSortDir("desc");
                        }}
                        className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#1e3a8a] hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300"
                      >
                        {v}+
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={99}
                    placeholder="Min 3M RS"
                    value={filters.rs3m_min}
                    onChange={(e) => updateFilter("rs3m_min", e.target.value)}
                    className="w-full rounded-lg border border-blue-200 bg-blue-50/30 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-blue-900 dark:bg-blue-950/30"
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    placeholder="Max (99)"
                    value={filters.rs3m_max}
                    onChange={(e) => updateFilter("rs3m_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Mansfield RS (vs N500)
                  </label>
                  <button
                    type="button"
                    onClick={() => updateFilter("mrs_min", "0")}
                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    &gt; 0
                  </button>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.5"
                    placeholder="Min (e.g. 0)"
                    value={filters.mrs_min}
                    onChange={(e) => updateFilter("mrs_min", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="Max"
                    value={filters.mrs_max}
                    onChange={(e) => updateFilter("mrs_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* Market Cap & Share Price */}
            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Market Cap (₹ Cr)
                  </label>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        updateFilter("mcap_min", "20000");
                        updateFilter("mcap_max", "");
                      }}
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-blue-50 hover:text-[#1e3a8a] dark:bg-slate-800 dark:text-slate-300"
                    >
                      Large
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateFilter("mcap_min", "5000");
                        updateFilter("mcap_max", "20000");
                      }}
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-blue-50 hover:text-[#1e3a8a] dark:bg-slate-800 dark:text-slate-300"
                    >
                      Mid
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateFilter("mcap_min", "500");
                        updateFilter("mcap_max", "5000");
                      }}
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-blue-50 hover:text-[#1e3a8a] dark:bg-slate-800 dark:text-slate-300"
                    >
                      Small
                    </button>
                  </div>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="Min ₹ Cr"
                    value={filters.mcap_min}
                    onChange={(e) => updateFilter("mcap_min", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    placeholder="Max ₹ Cr"
                    value={filters.mcap_max}
                    onChange={(e) => updateFilter("mcap_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Share Price (₹)
                </label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="Min ₹"
                    value={filters.price_min}
                    onChange={(e) => updateFilter("price_min", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    placeholder="Max ₹"
                    value={filters.price_max}
                    onChange={(e) => updateFilter("price_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400"
                    title="Filters stocks that were profitable AND grew PAT QoQ (quarter-over-quarter) by at least this % in BOTH of the last 2 quarters"
                  >
                    PAT Growth (Last 2Q QoQ) %
                  </label>
                  <div className="flex gap-1">
                    {["10", "15", "25"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => updateFilter("pat_growth_2q_min", v)}
                        className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                      >
                        ≥{v}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  step="5"
                  placeholder="Min QoQ % in BOTH last 2Q (e.g. 15)"
                  value={filters.pat_growth_2q_min}
                  onChange={(e) => updateFilter("pat_growth_2q_min", e.target.value)}
                  className="mt-1 w-full rounded-lg border border-emerald-200 bg-emerald-50/30 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-emerald-600 dark:border-emerald-900 dark:bg-emerald-950/30"
                />
              </div>
            </div>

            {/* DMA 200 & Average Turnover */}
            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  200 DMA &amp; Distance (%)
                </label>
                <div className="mt-1 grid grid-cols-3 gap-1.5">
                  <select
                    value={filters.dma200_pos}
                    onChange={(e) => updateFilter("dma200_pos", e.target.value as "any" | "above" | "below")}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5 text-xs font-medium outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="any">Any</option>
                    <option value="above">Above</option>
                    <option value="below">Below</option>
                  </select>
                  <input
                    type="number"
                    placeholder="Min %"
                    value={filters.dma200_dist_min}
                    onChange={(e) => updateFilter("dma200_dist_min", e.target.value)}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    placeholder="Max %"
                    value={filters.dma200_dist_max}
                    onChange={(e) => updateFilter("dma200_dist_max", e.target.value)}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    20D Avg Turnover (₹ Cr)
                  </label>
                  <div className="flex gap-1">
                    {["5", "20", "50"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => updateFilter("turnover_min", v)}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-blue-50 hover:text-[#1e3a8a] dark:bg-slate-800 dark:text-slate-300"
                      >
                        ≥{v}Cr
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="Min ₹ Cr"
                    value={filters.turnover_min}
                    onChange={(e) => updateFilter("turnover_min", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    placeholder="Max ₹ Cr"
                    value={filters.turnover_max}
                    onChange={(e) => updateFilter("turnover_max", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    className="text-[11px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-400"
                    title="Filters profitable stocks whose PAT grew YoY (vs same quarter last year) by at least this %. Checks BOTH of last 2 quarters when available, or latest quarter YoY otherwise."
                  >
                    PAT Growth (YoY) %
                  </label>
                  <div className="flex gap-1">
                    {["10", "15", "25"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => updateFilter("pat_growth_yoy_min", v)}
                        className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 hover:bg-violet-100 dark:bg-violet-950/60 dark:text-violet-300"
                      >
                        ≥{v}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  step="5"
                  placeholder="Min YoY % vs last year (e.g. 15)"
                  value={filters.pat_growth_yoy_min}
                  onChange={(e) => updateFilter("pat_growth_yoy_min", e.target.value)}
                  className="mt-1 w-full rounded-lg border border-violet-200 bg-violet-50/30 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-violet-600 dark:border-violet-900 dark:bg-violet-950/30"
                />
              </div>
            </div>
          </div>

          {/* Bottom Filter Row: Search + Trend Toggles */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-4">
              <input
                type="text"
                placeholder="Filter symbol or company name..."
                value={filters.search}
                onChange={(e) => updateFilter("search", e.target.value)}
                className="w-60 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={filters.dma200_rising}
                  onChange={(e) => updateFilter("dma200_rising", e.target.checked)}
                  className="rounded border-slate-300 text-[#1e3a8a] focus:ring-[#1e3a8a]"
                />
                200 DMA Rising (1M)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={filters.stage2_only}
                  onChange={(e) => updateFilter("stage2_only", e.target.checked)}
                  className="rounded border-slate-300 text-[#1e3a8a] focus:ring-[#1e3a8a]"
                />
                Stage-2 Trend Template (Close &gt; 50 &gt; 150 &gt; 200 DMA)
              </label>
              <label
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#1e3a8a] dark:text-blue-300"
                title="3M RS Rating is currently > 75 and crossed above 75 (from ≤ 75) within the past 10 trading days"
              >
                <input
                  type="checkbox"
                  checked={filters.rs3m_crossed_75_10d}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateFilter("rs3m_crossed_75_10d", checked);
                    if (checked) {
                      setSortBy("rs_3m_rating");
                      setSortDir("desc");
                    }
                  }}
                  className="rounded border-blue-300 text-[#1e3a8a] focus:ring-[#1e3a8a]"
                />
                3M RS &gt; 75 in Past 10D (Fresh Cross)
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setGroupByIndustry((g) => !g);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                  groupByIndustry
                    ? "border-[#1e3a8a] bg-[#eef2ff] text-[#1e3a8a] dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Group by Industry
              </button>

              {groupByIndustry && (
                <select
                  value={groupSortBy}
                  onChange={(e) => setGroupSortBy(e.target.value as "avg_rs" | "count")}
                  aria-label="Rank industry groups by"
                  className="rounded-lg border border-slate-200 bg-slate-50/80 px-2 py-1 text-xs font-medium text-slate-700 outline-none focus:border-[#1e3a8a] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="avg_rs">
                    {scanMode === "backtest"
                      ? "Top Group: Highest Avg Return"
                      : "Top Group: Highest Avg RS"}
                  </option>
                  <option value="count">Top Group: Most Matching Stocks</option>
                </select>
              )}

              <div className="text-xs font-semibold tabular-nums text-slate-500">
                {scanMode === "backtest"
                  ? histLoading
                    ? "Backtesting..."
                    : `${histData?.total ?? 0} historical matches`
                  : loading
                    ? "Filtering..."
                    : groupByIndustry
                      ? `${data?.total ?? 0} stocks · ${groupedIndustries.length} industries`
                      : `${data?.total ?? 0} matching stocks`}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Results Table: Historical Backtest vs Live RS Scan */}
      {scanMode === "backtest" ? (
        <HistoricalBacktestSection
          data={histData}
          loading={histLoading}
          availableDates={histDates}
          startDate={histStartDate}
          endDate={histEndDate}
          onStartDateChange={(d) => {
            setHistStartDate(d);
            setPage(1);
          }}
          onEndDateChange={(d) => {
            setHistEndDate(d);
            setPage(1);
          }}
          onQuickWindow={(sDate, eDate) => {
            setHistStartDate(sDate);
            setHistEndDate(eDate);
            setPage(1);
          }}
          sortBy={histSortBy}
          sortDir={histSortDir}
          onSort={handleHistSort}
          groupByIndustry={groupByIndustry}
          groupSortBy={groupSortBy}
          collapsedGroups={collapsedGroups}
          onToggleGroupCollapse={toggleGroupCollapse}
          page={page}
          onPageChange={setPage}
          onToggleWatchlist={toggleWatchlistBySymbol}
          hasFundamentalFilters={Boolean(
            filters.pe_min ||
              filters.pe_max ||
              filters.pat_growth_2q_min ||
              filters.pat_growth_yoy_min
          )}
          use3mForGroupAvg={
            sortBy === "rs_3m_rating" ||
            Boolean(filters.rs3m_min || filters.rs3m_max || filters.rs3m_crossed_75_10d)
          }
        />
      ) : (
      <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-800/40">
                <th className="w-8 px-2 py-2.5" />
                <SortHeader col="symbol" label="Stock" align="left" />
                <SortHeader col="close" label="Price (₹)" />
                <SortHeader col="pct_change_1d" label="1D %" />
                <SortHeader col="rs_rating" label="IBD RS" />
                <SortHeader col="rs_3m_rating" label="3M RS" />
                <SortHeader col="mansfield_rs" label="Mansfield RS" />
                <SortHeader col="pat_qoq_2q_min" label="PAT 2Q QoQ" />
                <SortHeader col="pat_yoy_q1" label="PAT YoY" />
                <SortHeader col="market_cap_cr" label="Market Cap" />
                <SortHeader col="pe_ratio" label="P/E" />
                <SortHeader col="dma_200" label="200 DMA" />
                <SortHeader col="dist_dma_200_pct" label="vs 200 DMA" />
                <SortHeader col="avg_turnover_20_cr" label="20D Avg Turn." />
                <SortHeader col="vol_ratio_20" label="Vol ×" />
                <SortHeader col="ret_3m" label="3M %" />
                <SortHeader col="pct_from_52w_high" label="vs 52W Hi" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {loading && !data ? (
                <tr>
                  <td colSpan={17} className="py-12 text-center text-slate-400">
                    Loading NSE screener...
                  </td>
                </tr>
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={17} className="py-12 text-center text-slate-400">
                    No stocks match the current filters. Try relaxing RS, PAT Growth, Market Cap, P/E, or Turnover thresholds.
                  </td>
                </tr>
              ) : groupByIndustry ? (
                groupedIndustries.map((grp, gIdx) => {
                  const collapsed = Boolean(collapsedGroups[grp.industry]);
                  return (
                    <React.Fragment key={grp.industry}>
                      <tr
                        onClick={() => toggleGroupCollapse(grp.industry)}
                        className="cursor-pointer border-y border-slate-200/80 bg-slate-50/95 transition hover:bg-slate-100/90 dark:border-slate-700/80 dark:bg-slate-800/70 dark:hover:bg-slate-800"
                      >
                        <td colSpan={17} className="px-3 py-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {collapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                              )}
                              <span className="rounded bg-[#1e3a8a]/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#1e3a8a] dark:bg-blue-900/50 dark:text-blue-300">
                                #{gIdx + 1}
                              </span>
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {grp.industry}
                              </span>
                              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                                {grp.count} {grp.count === 1 ? "stock" : "stocks"}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 text-[11px] tabular-nums">
                              <span className="text-slate-500 dark:text-slate-400">
                                Avg RS{" "}
                                <span
                                  className={`ml-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${getRsBadgeClass(
                                    grp.avgRs !== null ? Math.round(grp.avgRs) : null
                                  )}`}
                                >
                                  {grp.avgRs !== null ? grp.avgRs.toFixed(1) : "—"}
                                </span>
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                Avg MRS{" "}
                                <strong
                                  className={
                                    (grp.avgMrs ?? 0) >= 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-rose-600 dark:text-rose-400"
                                  }
                                >
                                  {grp.avgMrs !== null
                                    ? `${grp.avgMrs > 0 ? "+" : ""}${grp.avgMrs.toFixed(1)}`
                                    : "—"}
                                </strong>
                              </span>
                            </div>
                          </div>
                        </td>
                      </tr>
                      {!collapsed &&
                        grp.items.map((st) => {
                          const isSelected = activeSymbol === st.symbol.toUpperCase();
                          return (
                          <tr
                            key={st.symbol}
                            onClick={() => openStock(st.symbol, { symbols: navSymbols })}
                            className={`cursor-pointer transition ${
                              isSelected
                                ? "bg-blue-50/90 dark:bg-blue-950/40"
                                : "hover:bg-slate-50/90 dark:hover:bg-slate-800/60"
                            }`}
                          >
                            <td className="px-2 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={(e) => toggleWatchlist(st, e)}
                                className="rounded p-1 text-slate-300 hover:text-amber-500"
                                title={st.in_watchlist ? "Remove from watchlist" : "Add to Focus Leaders watchlist"}
                              >
                                <Star
                                  className={`h-3.5 w-3.5 ${
                                    st.in_watchlist ? "fill-amber-400 text-amber-500" : ""
                                  }`}
                                />
                              </button>
                            </td>
                            <td className="max-w-[220px] px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{st.symbol}</span>
                                <a
                                  href={api.getGrowwChartUrl(st.symbol)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  title={`Open ${st.symbol} chart on Groww`}
                                  className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                                >
                                  Groww
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                                <a
                                  href={api.getScreenerInUrl(st.symbol)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  title={`Open ${st.symbol} fundamentals on Screener.in`}
                                  className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
                                >
                                  Screener
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                                {aiReportIndex[st.symbol.toUpperCase()] && (
                                  <span
                                    title={`AI Institutional Report cached (${aiReportIndex[st.symbol.toUpperCase()].latestQuarter || "Latest"}) — click stock to view`}
                                    className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800"
                                  >
                                    <FileText className="h-2.5 w-2.5" />
                                    AI Report
                                  </span>
                                )}
                                {st.is_new_high_1y && (
                                  <span className="rounded bg-emerald-50 px-1 py-0.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                    52W HI
                                  </span>
                                )}
                                {st.is_breakout && (
                                  <span className="rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                                    BO
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {st.company_name}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                              {formatInr(st.close)}
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                                (st.pct_change_1d ?? 0) >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {formatPct(st.pct_change_1d)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                              <span
                                className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
                                  st.rs_rating
                                )}`}
                              >
                                {st.rs_rating ?? "—"}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                              <span
                                className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(
                                  st.rs_3m_rating ?? null
                                )}`}
                              >
                                {st.rs_3m_rating ?? "—"}
                              </span>
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                                (st.mansfield_rs ?? 0) >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {st.mansfield_rs !== null
                                ? `${st.mansfield_rs > 0 ? "+" : ""}${st.mansfield_rs.toFixed(1)}`
                                : "—"}
                            </td>
                            <td
                              className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                              title={
                                st.pat_qoq_q1 !== null && st.pat_qoq_q1 !== undefined
                                  ? `QoQ PAT · Latest (${st.latest_quarter || "Q1"}): ${st.pat_qoq_q1 > 0 ? "+" : ""}${st.pat_qoq_q1.toFixed(1)}% · Prior Q2: ${st.pat_qoq_q2 !== null && st.pat_qoq_q2 !== undefined ? `${st.pat_qoq_q2 > 0 ? "+" : ""}${st.pat_qoq_q2.toFixed(1)}%` : "—"}`
                                  : "Open stock chart to load live 8Q Revenue, PAT & EPS"
                              }
                            >
                              {st.pat_qoq_q1 !== null && st.pat_qoq_q1 !== undefined ? (
                                <span
                                  className={`font-semibold ${
                                    (st.pat_qoq_2q_min ?? -1) > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : (st.pat_qoq_q1 ?? 0) >= 0
                                        ? "text-slate-700 dark:text-slate-300"
                                        : "text-rose-600 dark:text-rose-400"
                                  }`}
                                >
                                  {st.pat_qoq_q1 > 0 ? "+" : ""}
                                  {st.pat_qoq_q1.toFixed(0)}%
                                  {st.pat_qoq_q2 !== null && st.pat_qoq_q2 !== undefined
                                    ? ` / ${st.pat_qoq_q2 > 0 ? "+" : ""}${st.pat_qoq_q2.toFixed(0)}%`
                                    : ""}
                                </span>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">—</span>
                              )}
                            </td>
                            <td
                              className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                              title={
                                st.pat_yoy_q1 !== null && st.pat_yoy_q1 !== undefined
                                  ? `YoY PAT · Latest (${st.latest_quarter || "Q1"}): ${st.pat_yoy_q1 > 0 ? "+" : ""}${st.pat_yoy_q1.toFixed(1)}% · Prior Q2: ${st.pat_yoy_q2 !== null && st.pat_yoy_q2 !== undefined ? `${st.pat_yoy_q2 > 0 ? "+" : ""}${st.pat_yoy_q2.toFixed(1)}%` : "—"}`
                                  : "Open stock chart to load live 8Q Revenue, PAT & EPS"
                              }
                            >
                              {st.pat_yoy_q1 !== null && st.pat_yoy_q1 !== undefined ? (
                                <span
                                  className={`font-semibold ${
                                    (st.pat_yoy_2q_min ?? st.pat_yoy_q1) > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : st.pat_yoy_q1 >= 0
                                        ? "text-slate-700 dark:text-slate-300"
                                        : "text-rose-600 dark:text-rose-400"
                                  }`}
                                >
                                  {st.pat_yoy_q1 > 0 ? "+" : ""}
                                  {st.pat_yoy_q1.toFixed(0)}%
                                  {st.pat_yoy_q2 !== null && st.pat_yoy_q2 !== undefined
                                    ? ` / ${st.pat_yoy_q2 > 0 ? "+" : ""}${st.pat_yoy_q2.toFixed(0)}%`
                                    : ""}
                                </span>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">—</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                              {formatCrores(st.market_cap_cr, 0)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {st.pe_ratio !== null && st.pe_ratio !== undefined ? st.pe_ratio.toFixed(1) : "—"}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {formatInr(st.dma_200)}
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                                (st.dist_dma_200_pct ?? 0) >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {formatPct(st.dist_dma_200_pct, 1)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-slate-800 dark:text-slate-200">
                              {formatCrores(st.avg_turnover_20_cr, 1)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {st.vol_ratio_20 !== null ? `${st.vol_ratio_20.toFixed(1)}×` : "—"}
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${
                                (st.ret_3m ?? 0) >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {formatPct(st.ret_3m, 1)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                              {formatPct(st.pct_from_52w_high, 1)}
                            </td>
                          </tr>
                          );
                        })}
                    </React.Fragment>
                  );
                })
              ) : (
                data.items.map((st) => {
                  const isSelected = activeSymbol === st.symbol.toUpperCase();
                  return (
                  <tr
                    key={st.symbol}
                    onClick={() => openStock(st.symbol, { symbols: navSymbols })}
                    className={`cursor-pointer transition ${
                      isSelected
                        ? "bg-blue-50/90 dark:bg-blue-950/40"
                        : "hover:bg-slate-50/90 dark:hover:bg-slate-800/60"
                    }`}
                  >
                    <td className="px-2 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={(e) => toggleWatchlist(st, e)}
                        className="rounded p-1 text-slate-300 hover:text-amber-500"
                        title={st.in_watchlist ? "Remove from watchlist" : "Add to Focus Leaders watchlist"}
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${
                            st.in_watchlist ? "fill-amber-400 text-amber-500" : ""
                          }`}
                        />
                      </button>
                    </td>
                    <td className="max-w-[220px] px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[#1e3a8a] dark:text-blue-400">{st.symbol}</span>
                        <a
                          href={api.getGrowwChartUrl(st.symbol)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={`Open ${st.symbol} chart on Groww`}
                          className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                        >
                          Groww
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                        <a
                          href={api.getScreenerInUrl(st.symbol)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={`Open ${st.symbol} fundamentals on Screener.in`}
                          className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
                        >
                          Screener
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                        {aiReportIndex[st.symbol.toUpperCase()] && (
                          <span
                            title={`AI Institutional Report cached (${aiReportIndex[st.symbol.toUpperCase()].latestQuarter || "Latest"}) — click stock to view`}
                            className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800"
                          >
                            <FileText className="h-2.5 w-2.5" />
                            AI Report
                          </span>
                        )}
                        {st.is_new_high_1y && (
                          <span className="rounded bg-emerald-50 px-1 py-0.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            52W HI
                          </span>
                        )}
                        {st.is_breakout && (
                          <span className="rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                            BO
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {st.company_name}
                        {st.industry ? ` · ${st.industry}` : ""}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                      {formatInr(st.close)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                        (st.pct_change_1d ?? 0) >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {formatPct(st.pct_change_1d)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(st.rs_rating)}`}>
                        {st.rs_rating ?? "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${getRsBadgeClass(st.rs_3m_rating ?? null)}`}>
                        {st.rs_3m_rating ?? "—"}
                      </span>
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                        (st.mansfield_rs ?? 0) >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {st.mansfield_rs !== null
                        ? `${st.mansfield_rs > 0 ? "+" : ""}${st.mansfield_rs.toFixed(1)}`
                        : "—"}
                    </td>
                    <td
                      className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                      title={
                        st.pat_qoq_q1 !== null && st.pat_qoq_q1 !== undefined
                          ? `QoQ PAT · Latest (${st.latest_quarter || "Q1"}): ${st.pat_qoq_q1 > 0 ? "+" : ""}${st.pat_qoq_q1.toFixed(1)}% · Prior Q2: ${st.pat_qoq_q2 !== null && st.pat_qoq_q2 !== undefined ? `${st.pat_qoq_q2 > 0 ? "+" : ""}${st.pat_qoq_q2.toFixed(1)}%` : "—"}`
                          : "Open stock chart to load live 8Q Revenue, PAT & EPS"
                      }
                    >
                      {st.pat_qoq_q1 !== null && st.pat_qoq_q1 !== undefined ? (
                        <span
                          className={`font-semibold ${
                            (st.pat_qoq_2q_min ?? -1) > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : (st.pat_qoq_q1 ?? 0) >= 0
                                ? "text-slate-700 dark:text-slate-300"
                                : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {st.pat_qoq_q1 > 0 ? "+" : ""}
                          {st.pat_qoq_q1.toFixed(0)}%
                          {st.pat_qoq_q2 !== null && st.pat_qoq_q2 !== undefined
                            ? ` / ${st.pat_qoq_q2 > 0 ? "+" : ""}${st.pat_qoq_q2.toFixed(0)}%`
                            : ""}
                        </span>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>
                    <td
                      className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums"
                      title={
                        st.pat_yoy_q1 !== null && st.pat_yoy_q1 !== undefined
                          ? `YoY PAT · Latest (${st.latest_quarter || "Q1"}): ${st.pat_yoy_q1 > 0 ? "+" : ""}${st.pat_yoy_q1.toFixed(1)}% · Prior Q2: ${st.pat_yoy_q2 !== null && st.pat_yoy_q2 !== undefined ? `${st.pat_yoy_q2 > 0 ? "+" : ""}${st.pat_yoy_q2.toFixed(1)}%` : "—"}`
                          : "Open stock chart to load live 8Q Revenue, PAT & EPS"
                      }
                    >
                      {st.pat_yoy_q1 !== null && st.pat_yoy_q1 !== undefined ? (
                        <span
                          className={`font-semibold ${
                            (st.pat_yoy_2q_min ?? st.pat_yoy_q1) > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : st.pat_yoy_q1 >= 0
                                ? "text-slate-700 dark:text-slate-300"
                                : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {st.pat_yoy_q1 > 0 ? "+" : ""}
                          {st.pat_yoy_q1.toFixed(0)}%
                          {st.pat_yoy_q2 !== null && st.pat_yoy_q2 !== undefined
                            ? ` / ${st.pat_yoy_q2 > 0 ? "+" : ""}${st.pat_yoy_q2.toFixed(0)}%`
                            : ""}
                        </span>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                      {formatCrores(st.market_cap_cr, 0)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {st.pe_ratio !== null && st.pe_ratio !== undefined ? st.pe_ratio.toFixed(1) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {formatInr(st.dma_200)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                        (st.dist_dma_200_pct ?? 0) >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {formatPct(st.dist_dma_200_pct, 1)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-slate-800 dark:text-slate-200">
                      {formatCrores(st.avg_turnover_20_cr, 1)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {st.vol_ratio_20 !== null ? `${st.vol_ratio_20.toFixed(1)}×` : "—"}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${
                        (st.ret_3m ?? 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {formatPct(st.ret_3m, 1)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                      {formatPct(st.pct_from_52w_high, 1)}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination (Flat view) or Top-500 note (Grouped view) */}
        {data && data.total > data.limit && !groupByIndustry && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-slate-800">
            <span className="tabular-nums">
              Showing {(page - 1) * data.limit + 1}–{Math.min(page * data.limit, data.total)} of {data.total}
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700"
              >
                Prev
              </button>
              <span className="tabular-nums">
                Page {page} / {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700"
              >
                Next
              </button>
            </div>
          </div>
        )}
        {data && data.total > data.limit && groupByIndustry && (
          <div className="border-t border-slate-100 px-4 py-2.5 text-center text-[11px] text-slate-500 dark:border-slate-800">
            Grouping top {data.limit} of {data.total} matching stocks by Industry. Tighten filters (e.g. RS, Market Cap, or Turnover) to see every match grouped, or switch off &quot;Group by Industry&quot; to paginate all {data.total}.
          </div>
        )}
      </div>
      )}
    </div>
  );
}

export default function ScreenerPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-400">Loading screener...</div>}>
      <ScreenerContent />
    </Suspense>
  );
}

