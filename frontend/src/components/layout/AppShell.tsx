"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bookmark,
  BookOpen,
  Briefcase,
  Building2,
  Filter,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import { api, IS_STATIC_MODE } from "@/lib/api";
import { formatInr, formatPct, formatShortDate, getRsBadgeClass } from "@/lib/format";
import type { SyncStatusResponse } from "@/lib/types";
import { useStockDrawer } from "@/components/stock/StockDrawerContext";

const NAV_ITEMS = [
  { href: "/", label: "Home", mobileLabel: "Home", icon: Activity },
  { href: "/screener", label: "Screener", mobileLabel: "Screener", icon: Filter },
  { href: "/portfolio", label: "Portfolio", mobileLabel: "Portfolio", icon: Briefcase },
  { href: "/journal", label: "Trading Journal", mobileLabel: "Journal", icon: BookOpen },
  { href: "/watchlists", label: "Watchlists", mobileLabel: "Watchlist", icon: Bookmark },
  { href: "/industries", label: "Industries", mobileLabel: "Sectors", icon: Building2 },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { openStock } = useStockDrawer();

  const [dark, setDark] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [searchResults, setSearchResults] = useState<
    Array<{
      symbol: string;
      company_name: string;
      industry: string | null;
      close: number | null;
      pct_change_1d: number | null;
      rs_rating: number | null;
    }>
  >([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [authUser, setAuthUser] = useState<{ email: string; name: string; picture?: string } | null>(null);
  const isLoginPage = pathname === "/login";

  // Keyboard "/" shortcut to focus search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Theme toggle
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  // Poll sync status
  const refreshSyncStatus = async () => {
    try {
      const s = await api.getSyncStatus();
      setSyncStatus(s);
    } catch {
      // Backend might still be starting
    }
  };

  useEffect(() => {
    if (isLoginPage) return;
    api.preloadGrowwSlugs();
    refreshSyncStatus();
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (res?.authenticated && res?.user) {
          setAuthUser(res.user);
        } else {
          setAuthUser(null);
        }
      })
      .catch(() => {});
    if (IS_STATIC_MODE) return;
    const id = setInterval(refreshSyncStatus, 4000);
    return () => clearInterval(id);
  }, [isLoginPage]);

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    window.location.href = "/login";
  };

  // Debounced search
  useEffect(() => {
    if (!searchTerm.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .searchStocks(searchTerm.trim())
        .then((res) => {
          setSearchResults(res.items);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const handleTriggerSync = async () => {
    try {
      await api.triggerSync("auto");
      refreshSyncStatus();
    } catch {
      // ignore
    }
  };

  const isRunning = syncStatus?.live_state.running ?? false;

  if (isLoginPage) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen bg-[#f6f7f9] text-slate-900 dark:bg-[#0b1120] dark:text-slate-100">
      {/* Left Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col justify-between border-r border-slate-200/90 bg-white px-3 py-4 dark:border-slate-800 dark:bg-slate-900 lg:flex">
        <div>
          {/* Brand */}
          <Link href="/" className="mb-6 flex items-center gap-2 px-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1e3a8a] text-xs font-extrabold tracking-tight text-white">
              IQ
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Market<span className="text-[#1e3a8a] dark:text-blue-400">Pulse</span>
              </span>
              <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                NSE
              </span>
            </div>
          </Link>

          {/* Navigation */}
          <nav className="space-y-1">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-[#eef2ff] text-[#1e3a8a] dark:bg-blue-950/60 dark:text-blue-300"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom Sync & Disclaimer */}
        <div className="space-y-3 border-t border-slate-200/80 pt-3 dark:border-slate-800">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/80 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <span>NSE EOD Data</span>
              <span className="tabular-nums text-slate-500">
                {syncStatus?.database.latest_trade_date
                  ? formatShortDate(syncStatus.database.latest_trade_date)
                  : "Not synced"}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
              {syncStatus?.database.symbols_available
                ? `${syncStatus.database.symbols_available} stocks loaded`
                : "Click sync to load Nifty 500"}
            </div>
            {isRunning && (
              <div className="mt-2">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full bg-[#1e3a8a] transition-all duration-300"
                    style={{ width: `${syncStatus?.live_state.percent || 5}%` }}
                  />
                </div>
                <p className="mt-1 truncate text-[10px] text-slate-500">{syncStatus?.live_state.message}</p>
              </div>
            )}
            {IS_STATIC_MODE ? (
              <div className="mt-2 rounded-md bg-emerald-50 px-2 py-1 text-center text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                Auto-updated daily · 6:30 PM IST
              </div>
            ) : (
              <button
                onClick={handleTriggerSync}
                disabled={isRunning}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRunning ? "animate-spin" : ""}`} />
                {isRunning ? `Syncing (${syncStatus?.live_state.percent}%)` : "Sync EOD Data"}
              </button>
            )}
          </div>

          <p className="px-2 text-[11px] leading-relaxed text-slate-400">
            Research tool, not investment advice. Free NSE EOD data via NSE Indices &amp; Yahoo Finance.
          </p>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2.5 border-b border-slate-200/90 bg-white/90 px-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 sm:gap-4 sm:px-6">
          {/* Mobile compact brand mark */}
          <Link href="/" className="flex shrink-0 items-center gap-1.5 lg:hidden">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1e3a8a] text-xs font-extrabold tracking-tight text-white">
              IQ
            </div>
            <span className="hidden text-sm font-bold tracking-tight text-slate-900 dark:text-white sm:inline">
              Market<span className="text-[#1e3a8a] dark:text-blue-400">Pulse</span>
            </span>
          </Link>

          {/* Search box */}
          <div className="relative w-full max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
              placeholder="Search companies... /"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[#1e3a8a] focus:bg-white dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:border-blue-500"
            />
            {searchOpen && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                {searchResults.map((item) => (
                  <button
                    key={item.symbol}
                    type="button"
                    onMouseDown={() => {
                      openStock(item.symbol);
                      setSearchOpen(false);
                      setSearchTerm("");
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <div className="min-w-0 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">{item.symbol}</span>
                        {item.rs_rating !== null && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${getRsBadgeClass(item.rs_rating)}`}>
                            RS {item.rs_rating}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-slate-500">{item.company_name}</div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {formatInr(item.close)}
                      </div>
                      <div
                        className={`text-[11px] font-medium ${
                          (item.pct_change_1d ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                        }`}
                      >
                        {formatPct(item.pct_change_1d)}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-2">
            {authUser && (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/80 py-1 pl-2 pr-1.5 dark:border-slate-700 dark:bg-slate-800/70">
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#1e3a8a] text-[10px] font-bold uppercase text-white">
                  {(authUser.name || authUser.email).charAt(0)}
                </div>
                <span
                  className="hidden max-w-[160px] truncate text-xs font-medium text-slate-700 dark:text-slate-200 sm:inline"
                  title={authUser.email}
                >
                  {authUser.email}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign out"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Sign out</span>
                </button>
              </div>
            )}
            <button
              onClick={() => setDark((d) => !d)}
              className="rounded-lg border border-slate-200 p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Toggle color theme"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Page Container */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 pb-24 sm:px-6 lg:py-6 lg:pb-6">
          {children}
        </main>

        {/* Mobile Bottom Navigation Bar (includes Watchlist & Trading Journal) */}
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 border-t border-slate-200/90 bg-white/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 lg:hidden"
        >
          {NAV_ITEMS.map(({ href, mobileLabel, icon: Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-semibold transition ${
                  active
                    ? "text-[#1e3a8a] dark:text-blue-400"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                <span
                  className={`flex h-6 w-9 items-center justify-center rounded-full transition ${
                    active ? "bg-[#eef2ff] dark:bg-blue-950/70" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="truncate">{mobileLabel}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

