import type {
  IndustryRow,
  MarketHealthResponse,
  ScreenerResponse,
  ScreenerStock,
  StockDetailResponse,
  SyncStatusResponse,
  TodaysActionResponse,
  Watchlist,
} from "./types";
import type { LiveStockQuote } from "./portfolio";

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
export const IS_STATIC_MODE = process.env.NEXT_PUBLIC_DATA_MODE === "static";

// ---------- Static JSON in-memory caches ----------
interface StaticScreenerItem extends Omit<ScreenerStock, "in_watchlist"> {
  indices: string[];
  groww_slug?: string;
}
interface StaticScreenerFile {
  latest_date: string | null;
  industries: string[];
  items: StaticScreenerItem[];
}

const staticJsonCache = new Map<string, Promise<unknown>>();
let growwSlugMap: Record<string, string> = {};

function fetchStaticJson<T>(url: string): Promise<T> {
  const existing = staticJsonCache.get(url);
  if (existing) return existing as Promise<T>;
  const promise = fetch(url, { cache: "no-cache" }).then((res) => {
    if (!res.ok) throw new Error(`Static data ${res.status}: ${url}`);
    return res.json();
  });
  staticJsonCache.set(url, promise);
  return promise as Promise<T>;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json();
}

// ---------- Browser localStorage Watchlists (for Static Mode) ----------
const LS_WATCHLISTS_KEY = "marketpulse_nse_watchlists_v1";

interface StoredWatchlist {
  id: number;
  name: string;
  created_at: string;
  symbols: string[];
}

function readLocalWatchlists(): StoredWatchlist[] {
  if (typeof window === "undefined") {
    return [{ id: 1, name: "Focus Leaders", created_at: new Date().toISOString(), symbols: [] }];
  }
  try {
    const raw = window.localStorage.getItem(LS_WATCHLISTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  const initial: StoredWatchlist[] = [
    { id: 1, name: "Focus Leaders", created_at: new Date().toISOString(), symbols: [] },
  ];
  writeLocalWatchlists(initial);
  return initial;
}

function writeLocalWatchlists(lists: StoredWatchlist[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LS_WATCHLISTS_KEY, JSON.stringify(lists));
  } catch {
    // ignore
  }
}

function getLocalWatchlistSymbolSet(): Set<string> {
  const set = new Set<string>();
  for (const wl of readLocalWatchlists()) {
    for (const s of wl.symbols) set.add(s);
  }
  return set;
}

async function fetchStoredWatchlistsCloudOrLocal(): Promise<StoredWatchlist[]> {
  try {
    const res = await fetch("/api/user-watchlists", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as { storage?: string; watchlists?: StoredWatchlist[] };
      if (json.storage !== "none" && Array.isArray(json.watchlists)) {
        writeLocalWatchlists(json.watchlists);
        return json.watchlists;
      }
    }
  } catch {
    // fallback to localStorage
  }
  return readLocalWatchlists();
}

async function mutateCloudWatchlists(payload: Record<string, unknown>): Promise<StoredWatchlist[] | null> {
  try {
    const res = await fetch("/api/user-watchlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const json = (await res.json()) as { storage?: string; ok?: boolean; watchlists?: StoredWatchlist[] };
      if (json.storage !== "none" && json.ok && Array.isArray(json.watchlists)) {
        writeLocalWatchlists(json.watchlists);
        return json.watchlists;
      }
    }
  } catch {
    // fallback to localStorage
  }
  return null;
}

// ---------- Client-side screener filtering (for Static Mode) ----------
type ScreenerParams = Record<string, string | number | boolean | undefined | null>;

function numOrNull(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function filterAndSortStaticScreener(
  raw: StaticScreenerFile,
  params: ScreenerParams
): { filtered: ScreenerStock[]; industries: string[]; latest_date: string | null } {
  const universe = String(params.universe || "ALL_NSE").toUpperCase();
  const search = String(params.search || "").trim().toUpperCase();
  const industry = String(params.industry || "").trim();
  const rsMin = numOrNull(params.rs_min);
  const rsMax = numOrNull(params.rs_max);
  const rs3mMin = numOrNull(params.rs3m_min);
  const rs3mMax = numOrNull(params.rs3m_max);
  const mrsMin = numOrNull(params.mrs_min);
  const mrsMax = numOrNull(params.mrs_max);
  const mcapMin = numOrNull(params.mcap_min);
  const mcapMax = numOrNull(params.mcap_max);
  const peMin = numOrNull(params.pe_min);
  const peMax = numOrNull(params.pe_max);
  const patGrowth2qMin = numOrNull(params.pat_growth_2q_min);
  const patGrowthYoyMin = numOrNull(params.pat_growth_yoy_min);
  const dma200Pos = String(params.dma200_pos || "any");
  const dma200DistMin = numOrNull(params.dma200_dist_min);
  const dma200DistMax = numOrNull(params.dma200_dist_max);
  const dma200Rising = params.dma200_rising === true || params.dma200_rising === "true";
  const stage2Only = params.stage2_only === true || params.stage2_only === "true";
  const turnoverMin = numOrNull(params.turnover_min);
  const turnoverMax = numOrNull(params.turnover_max);
  const priceMin = numOrNull(params.price_min);
  const priceMax = numOrNull(params.price_max);
  const action = String(params.action || "");

  const wlSet = getLocalWatchlistSymbolSet();

  const filtered: ScreenerStock[] = [];
  for (const it of raw.items) {
    if (it.groww_slug && !growwSlugMap[it.symbol]) {
      growwSlugMap[it.symbol] = it.groww_slug;
    }

    if (universe !== "ALL" && universe !== "ALL_NSE" && !it.indices.includes(universe)) continue;
    if (search) {
      const hay = `${it.symbol} ${it.company_name} ${it.industry || ""}`.toUpperCase();
      if (!hay.includes(search)) continue;
    }
    if (industry && industry.toUpperCase() !== "ALL" && it.industry !== industry) continue;
    if (rsMin !== null && (it.rs_rating === null || it.rs_rating < rsMin)) continue;
    if (rsMax !== null && (it.rs_rating === null || it.rs_rating > rsMax)) continue;
    if (rs3mMin !== null && (it.rs_3m_rating === null || it.rs_3m_rating === undefined || it.rs_3m_rating < rs3mMin)) continue;
    if (rs3mMax !== null && (it.rs_3m_rating === null || it.rs_3m_rating === undefined || it.rs_3m_rating > rs3mMax)) continue;
    if (mrsMin !== null && (it.mansfield_rs === null || it.mansfield_rs < mrsMin)) continue;
    if (mrsMax !== null && (it.mansfield_rs === null || it.mansfield_rs > mrsMax)) continue;
    if (mcapMin !== null && (it.market_cap_cr === null || it.market_cap_cr < mcapMin)) continue;
    if (mcapMax !== null && (it.market_cap_cr === null || it.market_cap_cr > mcapMax)) continue;
    if (peMin !== null && (it.pe_ratio === null || it.pe_ratio < peMin)) continue;
    if (peMax !== null && (it.pe_ratio === null || it.pe_ratio > peMax)) continue;
    if (
      patGrowth2qMin !== null &&
      (it.pat_qoq_2q_min === null || it.pat_qoq_2q_min === undefined || it.pat_qoq_2q_min < patGrowth2qMin)
    ) {
      continue;
    }
    if (patGrowthYoyMin !== null) {
      const patYoyEff = it.pat_yoy_2q_min ?? it.pat_yoy_q1 ?? null;
      if (patYoyEff === null || patYoyEff < patGrowthYoyMin) continue;
    }
    if (dma200Pos === "above" && (it.dma_200 === null || it.close === null || it.close <= it.dma_200)) continue;
    if (dma200Pos === "below" && (it.dma_200 === null || it.close === null || it.close >= it.dma_200)) continue;
    if (dma200DistMin !== null && (it.dist_dma_200_pct === null || it.dist_dma_200_pct < dma200DistMin)) continue;
    if (dma200DistMax !== null && (it.dist_dma_200_pct === null || it.dist_dma_200_pct > dma200DistMax)) continue;
    if (dma200Rising && !it.dma_200_rising) continue;
    if (stage2Only) {
      if (
        it.close === null ||
        it.dma_50 === null ||
        it.dma_150 === null ||
        it.dma_200 === null ||
        !(it.close > it.dma_50 && it.dma_50 > it.dma_150 && it.dma_150 > it.dma_200 && it.dma_200_rising)
      ) {
        continue;
      }
    }
    if (turnoverMin !== null && (it.avg_turnover_20_cr === null || it.avg_turnover_20_cr < turnoverMin)) continue;
    if (turnoverMax !== null && (it.avg_turnover_20_cr === null || it.avg_turnover_20_cr > turnoverMax)) continue;
    if (priceMin !== null && (it.close === null || it.close < priceMin)) continue;
    if (priceMax !== null && (it.close === null || it.close > priceMax)) continue;
    if (action === "up_4pct_vol" && !it.is_up_4pct_vol) continue;
    if (action === "breakouts" && !it.is_breakout) continue;
    if (action === "new_52w_highs" && !it.is_new_high_1y) continue;
    if (action === "leaders_slipping" && !it.is_leader_slipping) continue;

    filtered.push({ ...it, in_watchlist: wlSet.has(it.symbol) });
  }

  const sortBy = String(params.sort_by || "rs_rating") as keyof ScreenerStock;
  const sortDir = String(params.sort_dir || "desc").toLowerCase() === "asc" ? 1 : -1;

  filtered.sort((a, b) => {
    const va = sortBy === "pat_yoy_2q_min" ? (a.pat_yoy_2q_min ?? a.pat_yoy_q1) : a[sortBy];
    const vb = sortBy === "pat_yoy_2q_min" ? (b.pat_yoy_2q_min ?? b.pat_yoy_q1) : b[sortBy];
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    if (typeof va === "string" && typeof vb === "string") {
      return va.localeCompare(vb) * sortDir;
    }
    return (Number(va) - Number(vb)) * sortDir;
  });

  return { filtered, industries: raw.industries, latest_date: raw.latest_date };
}

const RANGE_SLICE_DAYS: Record<string, number> = {
  "1M": 24,
  "3M": 65,
  "6M": 130,
  "1Y": 255,
  "2Y": 520,
};

export const api = {
  preloadGrowwSlugs: async () => {
    if (!IS_STATIC_MODE) return;
    try {
      const slugs = await fetchStaticJson<Record<string, string>>("/data/groww-slugs.json");
      growwSlugMap = { ...growwSlugMap, ...slugs };
    } catch {
      // ignore
    }
  },

  getMarketHealth: async (universe: string, range: string): Promise<MarketHealthResponse> => {
    if (IS_STATIC_MODE) {
      const uni = universe.toUpperCase();
      const full = await fetchStaticJson<MarketHealthResponse>(`/data/market-health-${uni}.json`);
      const days = RANGE_SLICE_DAYS[range.toUpperCase()] || 130;
      return {
        ...full,
        range: range.toUpperCase(),
        series: full.series.slice(-days),
      };
    }
    return fetchJson<MarketHealthResponse>(
      `/api/market-health?universe=${encodeURIComponent(universe)}&range=${encodeURIComponent(range)}`
    );
  },

  getTodaysAction: async (universe: string, limit = 8): Promise<TodaysActionResponse> => {
    if (IS_STATIC_MODE) {
      const uni = universe.toUpperCase();
      return fetchStaticJson<TodaysActionResponse>(`/data/todays-action-${uni}.json`);
    }
    return fetchJson<TodaysActionResponse>(
      `/api/todays-action?universe=${encodeURIComponent(universe)}&limit=${limit}`
    );
  },

  getScreener: async (params: ScreenerParams): Promise<ScreenerResponse> => {
    if (IS_STATIC_MODE) {
      const raw = await fetchStaticJson<StaticScreenerFile>("/data/screener.json");
      const { filtered, industries, latest_date } = filterAndSortStaticScreener(raw, params);
      const page = Number(params.page || 1);
      const limit = Number(params.limit || 50);
      const start = (page - 1) * limit;
      return {
        latest_date,
        total: filtered.length,
        page,
        limit,
        industries,
        items: filtered.slice(start, start + limit),
      };
    }
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        qs.set(k, String(v));
      }
    });
    return fetchJson<ScreenerResponse>(`/api/screener?${qs.toString()}`);
  },

  exportScreenerCsv: async (params: ScreenerParams) => {
    if (!IS_STATIC_MODE) {
      const qs = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      });
      window.location.href = `${API_BASE}/api/screener/export?${qs.toString()}`;
      return;
    }

    const raw = await fetchStaticJson<StaticScreenerFile>("/data/screener.json");
    const { filtered, latest_date } = filterAndSortStaticScreener(raw, params);
    const headers = [
      "Symbol",
      "Company",
      "Industry",
      "Price (INR)",
      "1D %",
      "IBD RS Rating",
      "3M RS Rating",
      "Mansfield RS",
      "Market Cap (Cr)",
      "P/E Ratio",
      "PAT QoQ Q1 %",
      "PAT QoQ Q2 %",
      "PAT 2Q QoQ Min %",
      "PAT YoY Q1 %",
      "PAT YoY Q2 %",
      "PAT 2Q YoY Min %",
      "EPS Q1 (INR)",
      "EPS QoQ Q1 %",
      "EPS YoY Q1 %",
      "DMA 200",
      "% vs DMA 200",
      "20D Avg Turnover (Cr)",
      "Vol Ratio 20D",
      "3M Return %",
      "1Y Return %",
      "% from 52W High",
    ];
    const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const rows = [
      headers.join(","),
      ...filtered.map((r) =>
        [
          esc(r.symbol),
          esc(r.company_name),
          esc(r.industry ?? ""),
          r.close ?? "",
          r.pct_change_1d ?? "",
          r.rs_rating ?? "",
          r.rs_3m_rating ?? "",
          r.mansfield_rs ?? "",
          r.market_cap_cr ?? "",
          r.pe_ratio ?? "",
          r.pat_qoq_q1 ?? "",
          r.pat_qoq_q2 ?? "",
          r.pat_qoq_2q_min ?? "",
          r.pat_yoy_q1 ?? "",
          r.pat_yoy_q2 ?? "",
          r.pat_yoy_2q_min ?? "",
          r.eps_q1 ?? "",
          r.eps_qoq_q1 ?? "",
          r.eps_yoy_q1 ?? "",
          r.dma_200 ?? "",
          r.dist_dma_200_pct ?? "",
          r.avg_turnover_20_cr ?? "",
          r.vol_ratio_20 ?? "",
          r.ret_3m ?? "",
          r.ret_1y ?? "",
          r.pct_from_52w_high ?? "",
        ].join(",")
      ),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nse_screener_${String(params.universe || "nifty500").toLowerCase()}_${latest_date || "eod"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  searchStocks: async (q: string) => {
    if (IS_STATIC_MODE) {
      const term = q.trim().toUpperCase();
      const raw = await fetchStaticJson<StaticScreenerFile>("/data/screener.json");
      const matches = raw.items
        .filter(
          (it) =>
            it.symbol.toUpperCase().includes(term) || it.company_name.toUpperCase().includes(term)
        )
        .sort((a, b) => {
          const ap = a.symbol.toUpperCase().startsWith(term) ? 0 : 1;
          const bp = b.symbol.toUpperCase().startsWith(term) ? 0 : 1;
          if (ap !== bp) return ap - bp;
          return (b.market_cap_cr ?? 0) - (a.market_cap_cr ?? 0);
        })
        .slice(0, 12)
        .map((it) => ({
          symbol: it.symbol,
          company_name: it.company_name,
          industry: it.industry,
          close: it.close,
          pct_change_1d: it.pct_change_1d,
          rs_rating: it.rs_rating,
          market_cap_cr: it.market_cap_cr,
        }));
      return { items: matches };
    }
    return fetchJson<{
      items: Array<{
        symbol: string;
        company_name: string;
        industry: string | null;
        close: number | null;
        pct_change_1d: number | null;
        rs_rating: number | null;
        market_cap_cr: number | null;
      }>;
    }>(`/api/stocks/search?q=${encodeURIComponent(q)}`);
  },

  getLiveQuotesMap: async (): Promise<Record<string, LiveStockQuote>> => {
    const out: Record<string, LiveStockQuote> = {};
    if (IS_STATIC_MODE) {
      const raw = await fetchStaticJson<StaticScreenerFile>("/data/screener.json");
      for (const it of raw.items) {
        if (it.groww_slug && !growwSlugMap[it.symbol]) {
          growwSlugMap[it.symbol] = it.groww_slug;
        }
        out[it.symbol] = {
          symbol: it.symbol,
          company_name: it.company_name,
          close: it.close,
          rs_rating: it.rs_rating,
          mansfield_rs: it.mansfield_rs,
          pe_ratio: it.pe_ratio ?? null,
          industry: it.industry,
        };
      }
      return out;
    }
    const res = await fetchJson<ScreenerResponse>(`/api/screener?universe=ALL_NSE&limit=3000`);
    for (const it of res.items) {
      out[it.symbol] = {
        symbol: it.symbol,
        company_name: it.company_name,
        close: it.close,
        rs_rating: it.rs_rating,
        mansfield_rs: it.mansfield_rs,
        pe_ratio: it.pe_ratio ?? null,
        industry: it.industry,
      };
    }
    return out;
  },

  getStockDetail: async (symbol: string, range = "1Y"): Promise<StockDetailResponse> => {
    if (IS_STATIC_MODE) {
      const sym = symbol.toUpperCase();
      const detail = await fetchStaticJson<StockDetailResponse>(
        `/data/stocks/${encodeURIComponent(sym)}.json`
      );
      const days = RANGE_SLICE_DAYS[range.toUpperCase()] || 255;
      const inWl = getLocalWatchlistSymbolSet().has(sym);
      type CompactBar = StockDetailResponse["series"][number] & {
        o?: number | null;
        h?: number | null;
        l?: number | null;
        v?: number | null;
      };
      const normalizedSeries = (detail.series as CompactBar[]).slice(-days).map((b) => ({
        ...b,
        open: b.open ?? b.o ?? b.close,
        high: b.high ?? b.h ?? b.close,
        low: b.low ?? b.l ?? b.close,
        volume: b.volume ?? b.v ?? null,
      }));
      return {
        ...detail,
        in_watchlist: inWl,
        series: normalizedSeries,
      };
    }
    return fetchJson<StockDetailResponse>(
      `/api/stocks/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}`
    );
  },

  getGrowwChartUrl: (symbol: string) => {
    const sym = symbol.toUpperCase();
    if (IS_STATIC_MODE) {
      const slug = growwSlugMap[sym];
      if (slug) return `https://groww.in/charts/stocks/${slug}?exchange=NSE`;
      return `https://groww.in/search?q=${encodeURIComponent(sym)}`;
    }
    return `${API_BASE}/api/stocks/${encodeURIComponent(sym)}/groww-chart`;
  },

  getScreenerInUrl: (symbol: string) =>
    `https://www.screener.in/company/${encodeURIComponent(symbol.toUpperCase())}/`,

  getIndustries: async (universe: string) => {
    if (IS_STATIC_MODE) {
      return fetchStaticJson<{ latest_date: string | null; universe: string; items: IndustryRow[] }>(
        `/data/industries-${universe.toUpperCase()}.json`
      );
    }
    return fetchJson<{ latest_date: string | null; universe: string; items: IndustryRow[] }>(
      `/api/industries?universe=${encodeURIComponent(universe)}`
    );
  },

  getWatchlists: async (): Promise<{ latest_date: string | null; watchlists: Watchlist[] }> => {
    if (IS_STATIC_MODE) {
      const [raw, stored] = await Promise.all([
        fetchStaticJson<StaticScreenerFile>("/data/screener.json"),
        fetchStoredWatchlistsCloudOrLocal(),
      ]);
      const bySym = new Map(raw.items.map((it) => [it.symbol, it]));
      const watchlists: Watchlist[] = stored.map((wl) => ({
        id: wl.id,
        name: wl.name,
        created_at: wl.created_at,
        items: wl.symbols
          .map((sym) => bySym.get(sym))
          .filter((x): x is StaticScreenerItem => Boolean(x))
          .sort((a, b) => (b.rs_rating ?? 0) - (a.rs_rating ?? 0))
          .map((r) => ({
            symbol: r.symbol,
            company_name: r.company_name,
            industry: r.industry,
            close: r.close,
            pct_change_1d: r.pct_change_1d,
            rs_rating: r.rs_rating,
            mansfield_rs: r.mansfield_rs,
            market_cap_cr: r.market_cap_cr,
            pe_ratio: r.pe_ratio ?? null,
            dma_200: r.dma_200,
            dist_dma_200_pct: r.dist_dma_200_pct,
            avg_turnover_20_cr: r.avg_turnover_20_cr,
          })),
      }));
      return { latest_date: raw.latest_date, watchlists };
    }
    return fetchJson<{ latest_date: string | null; watchlists: Watchlist[] }>(`/api/watchlists`);
  },

  createWatchlist: async (name: string) => {
    if (IS_STATIC_MODE) {
      const cloudRes = await mutateCloudWatchlists({ action: "create_list", name: name.trim() });
      if (cloudRes) {
        const last = cloudRes[cloudRes.length - 1];
        return { id: last.id, name: last.name };
      }
      const lists = readLocalWatchlists();
      const nextId = lists.reduce((m, x) => Math.max(m, x.id), 0) + 1;
      lists.push({ id: nextId, name: name.trim(), created_at: new Date().toISOString(), symbols: [] });
      writeLocalWatchlists(lists);
      return { id: nextId, name: name.trim() };
    }
    return fetchJson<{ id: number; name: string }>(`/api/watchlists`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  deleteWatchlist: async (id: number) => {
    if (IS_STATIC_MODE) {
      const cloudRes = await mutateCloudWatchlists({ action: "delete_list", id });
      if (!cloudRes) {
        const lists = readLocalWatchlists().filter((w) => w.id !== id);
        writeLocalWatchlists(lists);
      }
      return { deleted: true };
    }
    return fetchJson<{ deleted: boolean }>(`/api/watchlists/${id}`, { method: "DELETE" });
  },

  addToWatchlist: async (watchlistId: number, symbol: string) => {
    const sym = symbol.trim().toUpperCase();
    if (IS_STATIC_MODE) {
      const raw = await fetchStaticJson<StaticScreenerFile>("/data/screener.json");
      if (!raw.items.some((it) => it.symbol === sym)) {
        throw new Error(`Symbol '${sym}' not found in NSE database`);
      }
      const cloudRes = await mutateCloudWatchlists({ action: "add_symbol", watchlistId, symbol: sym });
      if (!cloudRes) {
        const lists = readLocalWatchlists();
        const target = lists.find((w) => w.id === watchlistId) || lists[0];
        if (target && !target.symbols.includes(sym)) {
          target.symbols.push(sym);
          writeLocalWatchlists(lists);
        }
      }
      return { added: true, symbol: sym };
    }
    return fetchJson<{ added: boolean; symbol: string }>(`/api/watchlists/${watchlistId}/items`, {
      method: "POST",
      body: JSON.stringify({ symbol: sym }),
    });
  },

  removeFromWatchlist: async (watchlistId: number, symbol: string) => {
    const sym = symbol.trim().toUpperCase();
    if (IS_STATIC_MODE) {
      const cloudRes = await mutateCloudWatchlists({ action: "remove_symbol", watchlistId, symbol: sym });
      if (!cloudRes) {
        const lists = readLocalWatchlists();
        for (const wl of lists) {
          if (wl.id === watchlistId || watchlistId === 1) {
            wl.symbols = wl.symbols.filter((s) => s !== sym);
          }
        }
        writeLocalWatchlists(lists);
      }
      return { removed: true, symbol: sym };
    }
    return fetchJson<{ removed: boolean; symbol: string }>(
      `/api/watchlists/${watchlistId}/items/${encodeURIComponent(sym)}`,
      { method: "DELETE" }
    );
  },

  getSyncStatus: async (): Promise<SyncStatusResponse> => {
    if (IS_STATIC_MODE) {
      const meta = await fetchStaticJson<{
        latest_trade_date: string | null;
        symbols_available: number;
        generated_at: string;
      }>("/data/meta.json");
      return {
        live_state: {
          running: false,
          stage: "completed",
          percent: 100,
          message: "Auto-updated daily at 6:30 PM IST",
          last_error: null,
          started_at: null,
          finished_at: meta.generated_at,
        },
        database: {
          latest_trade_date: meta.latest_trade_date,
          symbols_available: meta.symbols_available,
        },
        last_run: null,
      };
    }
    return fetchJson<SyncStatusResponse>(`/api/sync/status`);
  },

  triggerSync: async (mode: "auto" | "full" | "recompute" = "auto") => {
    if (IS_STATIC_MODE) {
      return { started: false, reason: "Hosted in static EOD mode (auto-updates daily via GitHub Actions)" };
    }
    return fetchJson<{ started: boolean; reason?: string }>(`/api/sync/trigger`, {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
  },
};
