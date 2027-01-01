import { NextRequest, NextResponse } from "next/server";
import {
  fetchGrowwLatestSessionCandles,
  isNseMarketOpenIst,
  normalizeGrowwSymbol,
  type GrowwCandle,
} from "@/lib/groww";
import {
  clearGrowwMemTokenCache,
  isGrowwLiveDataInCooldown,
  markGrowwLiveDataForbidden,
  resolveGrowwSession,
} from "@/lib/growwSession";
import { fetchYahooLatestSessionCandles } from "@/lib/yahooLive";

export const dynamic = "force-dynamic";

interface CachedIntradayEntry {
  sessionDate: string | null;
  candles: GrowwCandle[];
  source: "groww" | "yahoo";
  fetchedAt: number;
}

const INTRADAY_CACHE = new Map<string, CachedIntradayEntry>();
const CACHE_TTL_MS = 30_000;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

async function serveYahooIntraday(
  symbols: string[],
  intervalMinutes: number,
  forceRefresh: boolean,
  marketOpen: boolean,
  configured: boolean
) {
  const now = Date.now();
  const series: Record<string, GrowwCandle[]> = {};
  let latestSessionDate: string | null = null;
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cacheKey = `yahoo:${sym}:${intervalMinutes}`;
    const cached = INTRADAY_CACHE.get(cacheKey);
    if (!forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      series[sym] = cached.candles;
      if (cached.sessionDate && (!latestSessionDate || cached.sessionDate > latestSessionDate)) {
        latestSessionDate = cached.sessionDate;
      }
    } else {
      toFetch.push(sym);
    }
  }

  for (let i = 0; i < toFetch.length; i += 6) {
    const batch = toFetch.slice(i, i + 6);
    const settled = await Promise.allSettled(
      batch.map(async (sym) => {
        const res = await fetchYahooLatestSessionCandles(sym, intervalMinutes);
        return { sym, ...res };
      })
    );
    const fetchedAtMs = Date.now();
    for (const r of settled) {
      if (r.status === "fulfilled") {
        const { sym, sessionDate, candles } = r.value;
        INTRADAY_CACHE.set(`yahoo:${sym}:${intervalMinutes}`, {
          sessionDate,
          candles,
          source: "yahoo",
          fetchedAt: fetchedAtMs,
        });
        series[sym] = candles;
        if (sessionDate && (!latestSessionDate || sessionDate > latestSessionDate)) {
          latestSessionDate = sessionDate;
        }
      }
    }
  }

  return NextResponse.json(
    {
      ok: true,
      configured,
      source: "yahoo",
      marketOpen,
      intervalMinutes,
      sessionDate: latestSessionDate,
      fetchedAt: new Date().toISOString(),
      series,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const rawSymbols = searchParams.get("symbols") || "";
  const forceRefresh = searchParams.get("refresh") === "1";
  const intervalRaw = Number(searchParams.get("interval") || "5");
  const allowedIntervals = [1, 5, 10, 15, 30];
  const intervalMinutes = allowedIntervals.includes(intervalRaw) ? intervalRaw : 5;

  const symbols = Array.from(
    new Set(
      rawSymbols
        .split(",")
        .map((s) => normalizeGrowwSymbol(s))
        .filter(Boolean)
    )
  ).slice(0, 20);

  const marketOpen = isNseMarketOpenIst();

  if (symbols.length === 0) {
    return NextResponse.json(
      {
        ok: true,
        configured: true,
        source: "groww",
        marketOpen,
        intervalMinutes,
        sessionDate: null,
        fetchedAt: new Date().toISOString(),
        series: {},
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const session = await resolveGrowwSession();
  if (!session.configured) {
    return serveYahooIntraday(symbols, intervalMinutes, forceRefresh, marketOpen, false);
  }

  if (!forceRefresh && isGrowwLiveDataInCooldown()) {
    return serveYahooIntraday(symbols, intervalMinutes, false, marketOpen, true);
  }

  if (!session.token) {
    return serveYahooIntraday(symbols, intervalMinutes, forceRefresh, marketOpen, true);
  }

  const now = Date.now();
  const series: Record<string, GrowwCandle[]> = {};
  let latestSessionDate: string | null = null;
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cacheKey = `groww:${sym}:${intervalMinutes}`;
    const cached = INTRADAY_CACHE.get(cacheKey);
    if (!forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      series[sym] = cached.candles;
      if (cached.sessionDate && (!latestSessionDate || cached.sessionDate > latestSessionDate)) {
        latestSessionDate = cached.sessionDate;
      }
    } else {
      toFetch.push(sym);
    }
  }

  let sawForbidden = false;
  for (let i = 0; i < toFetch.length; i += 4) {
    const batch = toFetch.slice(i, i + 4);
    const results = await Promise.allSettled(
      batch.map(async (sym) => {
        const res = await fetchGrowwLatestSessionCandles(sym, session.token!, intervalMinutes, 5);
        return { sym, ...res };
      })
    );

    const fetchedAtMs = Date.now();
    for (const r of results) {
      if (r.status === "fulfilled") {
        const { sym, sessionDate, candles } = r.value;
        if (candles.length > 0) {
          INTRADAY_CACHE.set(`groww:${sym}:${intervalMinutes}`, {
            sessionDate,
            candles,
            source: "groww",
            fetchedAt: fetchedAtMs,
          });
          series[sym] = candles;
          if (sessionDate && (!latestSessionDate || sessionDate > latestSessionDate)) {
            latestSessionDate = sessionDate;
          }
        }
      } else if (r.reason instanceof Error) {
        if (r.reason.message.includes("(403)")) sawForbidden = true;
        if (r.reason.message.includes("(401)")) clearGrowwMemTokenCache();
      }
    }
  }

  const totalCandles = Object.values(series).reduce((acc, arr) => acc + arr.length, 0);
  if (sawForbidden || totalCandles === 0) {
    if (sawForbidden) markGrowwLiveDataForbidden();
    return serveYahooIntraday(symbols, intervalMinutes, forceRefresh, marketOpen, true);
  }

  return NextResponse.json(
    {
      ok: true,
      configured: true,
      source: "groww",
      marketOpen,
      intervalMinutes,
      sessionDate: latestSessionDate,
      fetchedAt: new Date().toISOString(),
      series,
    },
    { headers: NO_STORE_HEADERS }
  );
}
