import { NextRequest, NextResponse } from "next/server";
import {
  fetchGrowwLatestSessionCandles,
  isNseMarketOpenIst,
  normalizeGrowwSymbol,
  type GrowwCandle,
} from "@/lib/groww";
import { clearGrowwMemTokenCache, resolveGrowwSession } from "@/lib/growwSession";

export const dynamic = "force-dynamic";

interface CachedIntradayEntry {
  sessionDate: string | null;
  candles: GrowwCandle[];
  fetchedAt: number;
}

const INTRADAY_CACHE = new Map<string, CachedIntradayEntry>();
const CACHE_TTL_MS = 45_000; // 45s cache for 5-min intraday candles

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
    return NextResponse.json({
      ok: true,
      configured: true,
      marketOpen,
      intervalMinutes,
      sessionDate: null,
      fetchedAt: new Date().toISOString(),
      series: {},
    });
  }

  const session = await resolveGrowwSession();
  if (!session.configured) {
    return NextResponse.json({
      ok: false,
      configured: false,
      marketOpen,
      intervalMinutes,
      sessionDate: null,
      fetchedAt: new Date().toISOString(),
      series: {},
      error: "Groww API key not connected.",
    });
  }

  if (!session.token) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        marketOpen,
        intervalMinutes,
        sessionDate: null,
        fetchedAt: new Date().toISOString(),
        series: {},
        error: session.error || "Groww authentication failed.",
      },
      { status: 502 }
    );
  }

  const now = Date.now();
  const series: Record<string, GrowwCandle[]> = {};
  let latestSessionDate: string | null = null;
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cacheKey = `${sym}:${intervalMinutes}`;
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

  // Fetch in small parallel batches of 4 to stay inside Groww rate limits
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
        INTRADAY_CACHE.set(`${sym}:${intervalMinutes}`, {
          sessionDate,
          candles,
          fetchedAt: fetchedAtMs,
        });
        series[sym] = candles;
        if (sessionDate && (!latestSessionDate || sessionDate > latestSessionDate)) {
          latestSessionDate = sessionDate;
        }
      } else if (
        r.reason instanceof Error &&
        (r.reason.message.includes("(401)") || r.reason.message.includes("(403)"))
      ) {
        clearGrowwMemTokenCache();
      }
    }
  }

  return NextResponse.json({
    ok: true,
    configured: true,
    marketOpen,
    intervalMinutes,
    sessionDate: latestSessionDate,
    fetchedAt: new Date().toISOString(),
    series,
  });
}
