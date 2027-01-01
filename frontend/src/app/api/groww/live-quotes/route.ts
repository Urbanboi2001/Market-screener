import { NextRequest, NextResponse } from "next/server";
import {
  fetchGrowwLiveLtp,
  fetchGrowwLiveQuotes,
  isNseMarketOpenIst,
  normalizeGrowwSymbol,
  type GrowwLiveQuote,
} from "@/lib/groww";
import { clearGrowwMemTokenCache, resolveGrowwSession } from "@/lib/growwSession";

export const dynamic = "force-dynamic";

interface CachedQuoteEntry {
  quote: GrowwLiveQuote;
  ltpFetchedAt: number;
  fullFetchedAt: number;
}

const QUOTE_CACHE = new Map<string, CachedQuoteEntry>();
const LTP_CACHE_TTL_MS = 750; // <1s so every 1-second poll gets a fresh live Groww tick
const FULL_CACHE_TTL_MS = 45_000; // Refresh OHLC / prevClose / volume metadata every 45s

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const rawSymbols = searchParams.get("symbols") || "";
  const forceRefresh = searchParams.get("refresh") === "1";
  const mode = searchParams.get("mode") === "ltp" ? "ltp" : "full";
  const enrichLimitParam = Number(searchParams.get("enrich") || "12");
  const enrichQuotesLimit = Number.isFinite(enrichLimitParam)
    ? Math.max(0, Math.min(20, enrichLimitParam))
    : 12;

  const symbols = Array.from(
    new Set(
      rawSymbols
        .split(",")
        .map((s) => normalizeGrowwSymbol(s))
        .filter(Boolean)
    )
  ).slice(0, 50);

  const marketOpen = isNseMarketOpenIst();

  if (symbols.length === 0) {
    return NextResponse.json(
      {
        ok: true,
        configured: true,
        source: "groww",
        mode,
        marketOpen,
        fetchedAt: new Date().toISOString(),
        quotes: {},
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const session = await resolveGrowwSession();
  if (!session.configured) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        source: "none",
        mode,
        marketOpen,
        fetchedAt: new Date().toISOString(),
        quotes: {},
        error:
          "Groww API key not connected. Click 'Connect Groww' to enter your API key for real-time prices.",
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  if (!session.token) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        source: "groww",
        mode,
        marketOpen,
        fetchedAt: new Date().toISOString(),
        quotes: {},
        error: session.error || "Groww authentication failed.",
      },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }

  const now = Date.now();
  const resultQuotes: Record<string, GrowwLiveQuote> = {};

  if (mode === "ltp") {
    // Fast 1-second real-time tick mode: 1 single batch /v1/live-data/ltp call for up to 50 symbols!
    const toFetchLtp: string[] = [];
    for (const sym of symbols) {
      const cached = QUOTE_CACHE.get(sym);
      if (!forceRefresh && cached && now - cached.ltpFetchedAt < LTP_CACHE_TTL_MS) {
        resultQuotes[sym] = cached.quote;
      } else {
        toFetchLtp.push(sym);
      }
    }

    if (toFetchLtp.length > 0) {
      try {
        const ltpMap = await fetchGrowwLiveLtp(toFetchLtp, session.token);
        const fetchedAtMs = Date.now();
        const isoNow = new Date(fetchedAtMs).toISOString();

        for (const sym of toFetchLtp) {
          const ltp = ltpMap[sym];
          const prev = QUOTE_CACHE.get(sym);
          if (typeof ltp === "number" && ltp > 0) {
            const base = prev?.quote;
            const prevClose = base?.prevClose ?? null;
            const dayChange =
              prevClose !== null && prevClose > 0
                ? Number((ltp - prevClose).toFixed(2))
                : base?.dayChange ?? null;
            const dayChangePct =
              prevClose !== null && prevClose > 0 && dayChange !== null
                ? Number(((dayChange / prevClose) * 100).toFixed(2))
                : base?.dayChangePct ?? null;

            const updated: GrowwLiveQuote = {
              symbol: sym,
              ltp,
              open: base?.open ?? null,
              high: base?.high !== null && base?.high !== undefined ? Math.max(base.high, ltp) : null,
              low: base?.low !== null && base?.low !== undefined ? Math.min(base.low, ltp) : null,
              prevClose,
              dayChange,
              dayChangePct,
              volume: base?.volume ?? null,
              lastTradeTime: isoNow,
            };

            QUOTE_CACHE.set(sym, {
              quote: updated,
              ltpFetchedAt: fetchedAtMs,
              fullFetchedAt: prev?.fullFetchedAt ?? 0,
            });
            resultQuotes[sym] = updated;
          } else if (prev) {
            resultQuotes[sym] = prev.quote;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to fetch live LTP from Groww";
        if (msg.includes("(401)") || msg.includes("(403)")) {
          clearGrowwMemTokenCache();
        }
        return NextResponse.json(
          {
            ok: false,
            configured: true,
            source: "groww",
            mode,
            marketOpen,
            fetchedAt: new Date().toISOString(),
            quotes: resultQuotes,
            error: msg,
          },
          { status: 502, headers: NO_STORE_HEADERS }
        );
      }
    }
  } else {
    // Full metadata refresh (batch LTP + OHLC + quote enrichment for exact prevClose & dayChange)
    const toFetchFull: string[] = [];
    for (const sym of symbols) {
      const cached = QUOTE_CACHE.get(sym);
      if (
        !forceRefresh &&
        cached &&
        now - cached.fullFetchedAt < FULL_CACHE_TTL_MS &&
        now - cached.ltpFetchedAt < LTP_CACHE_TTL_MS
      ) {
        resultQuotes[sym] = cached.quote;
      } else {
        toFetchFull.push(sym);
      }
    }

    if (toFetchFull.length > 0) {
      try {
        const fresh = await fetchGrowwLiveQuotes(toFetchFull, session.token, {
          enrichQuotesLimit,
        });
        const fetchedAtMs = Date.now();
        for (const [sym, q] of Object.entries(fresh)) {
          QUOTE_CACHE.set(sym, {
            quote: q,
            ltpFetchedAt: fetchedAtMs,
            fullFetchedAt: fetchedAtMs,
          });
          resultQuotes[sym] = q;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to fetch live quotes from Groww";
        if (msg.includes("(401)") || msg.includes("(403)")) {
          clearGrowwMemTokenCache();
        }
        return NextResponse.json(
          {
            ok: false,
            configured: true,
            source: "groww",
            mode,
            marketOpen,
            fetchedAt: new Date().toISOString(),
            quotes: resultQuotes,
            error: msg,
          },
          { status: 502, headers: NO_STORE_HEADERS }
        );
      }
    }
  }

  const matchedCount = Object.keys(resultQuotes).length;
  const unmatchedSymbols = symbols.filter((s) => !resultQuotes[s]);

  return NextResponse.json(
    {
      ok: true,
      configured: true,
      source: "groww",
      mode,
      marketOpen,
      fetchedAt: new Date().toISOString(),
      matchedCount,
      requestedCount: symbols.length,
      unmatchedSymbols,
      quotes: resultQuotes,
    },
    { headers: NO_STORE_HEADERS }
  );
}
