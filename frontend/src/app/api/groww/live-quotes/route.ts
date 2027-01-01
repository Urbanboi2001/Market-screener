import { NextRequest, NextResponse } from "next/server";
import {
  fetchGrowwLiveLtp,
  fetchGrowwLiveQuotes,
  isNseMarketOpenIst,
  normalizeGrowwSymbol,
  type GrowwLiveQuote,
} from "@/lib/groww";
import {
  clearGrowwMemTokenCache,
  isGrowwLiveDataInCooldown,
  markGrowwLiveDataForbidden,
  resolveGrowwSession,
} from "@/lib/growwSession";
import { fetchYahooLiveQuotes } from "@/lib/yahooLive";

export const dynamic = "force-dynamic";

interface CachedQuoteEntry {
  quote: GrowwLiveQuote;
  source: "groww" | "yahoo";
  ltpFetchedAt: number;
  fullFetchedAt: number;
}

const QUOTE_CACHE = new Map<string, CachedQuoteEntry>();
const GROWW_LTP_CACHE_TTL_MS = 750; // <1s for paid Groww 1-second ticks
const GROWW_FULL_CACHE_TTL_MS = 45_000;
const YAHOO_CACHE_TTL_MS = 4_000; // 4s cache for free Yahoo NSE fallback to avoid 429 rate limits

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

async function serveYahooFallback(
  symbols: string[],
  forceRefresh: boolean,
  marketOpen: boolean,
  mode: "ltp" | "full",
  configured: boolean,
  growwNotice: string | null
) {
  const now = Date.now();
  const resultQuotes: Record<string, GrowwLiveQuote> = {};
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cached = QUOTE_CACHE.get(sym);
    if (
      !forceRefresh &&
      cached &&
      cached.source === "yahoo" &&
      now - cached.ltpFetchedAt < YAHOO_CACHE_TTL_MS
    ) {
      resultQuotes[sym] = cached.quote;
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length > 0) {
    const fresh = await fetchYahooLiveQuotes(toFetch);
    const fetchedAtMs = Date.now();
    for (const sym of toFetch) {
      const q = fresh[sym];
      if (q) {
        QUOTE_CACHE.set(sym, {
          quote: q,
          source: "yahoo",
          ltpFetchedAt: fetchedAtMs,
          fullFetchedAt: fetchedAtMs,
        });
        resultQuotes[sym] = q;
      } else {
        const prev = QUOTE_CACHE.get(sym);
        if (prev) resultQuotes[sym] = prev.quote;
      }
    }
  }

  const matchedCount = Object.keys(resultQuotes).length;
  const unmatchedSymbols = symbols.filter((s) => !resultQuotes[s]);

  return NextResponse.json(
    {
      ok: matchedCount > 0,
      configured,
      source: "yahoo",
      mode,
      marketOpen,
      recommendedPollMs: 5000,
      fetchedAt: new Date().toISOString(),
      matchedCount,
      requestedCount: symbols.length,
      unmatchedSymbols,
      growwNotice,
      quotes: resultQuotes,
      ...(matchedCount === 0
        ? { error: "Could not fetch live NSE prices right now. Showing latest EOD prices." }
        : {}),
    },
    { headers: NO_STORE_HEADERS }
  );
}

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
        recommendedPollMs: 1000,
        fetchedAt: new Date().toISOString(),
        quotes: {},
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const session = await resolveGrowwSession();

  // If Groww isn't configured, or previously returned 403 (Free Tier) and not force-retrying, use Yahoo NSE live fallback
  if (!session.configured) {
    return serveYahooFallback(symbols, forceRefresh, marketOpen, mode, false, null);
  }

  if (!forceRefresh && isGrowwLiveDataInCooldown()) {
    return serveYahooFallback(
      symbols,
      false,
      marketOpen,
      mode,
      true,
      "Groww Free Tier doesn't include paid Live Data (403) — using free live NSE feed."
    );
  }

  if (!session.token) {
    return serveYahooFallback(
      symbols,
      forceRefresh,
      marketOpen,
      mode,
      true,
      session.error || "Groww authentication failed — using free live NSE feed."
    );
  }

  const now = Date.now();
  const resultQuotes: Record<string, GrowwLiveQuote> = {};

  try {
    if (mode === "ltp") {
      const toFetchLtp: string[] = [];
      for (const sym of symbols) {
        const cached = QUOTE_CACHE.get(sym);
        if (
          !forceRefresh &&
          cached &&
          cached.source === "groww" &&
          now - cached.ltpFetchedAt < GROWW_LTP_CACHE_TTL_MS
        ) {
          resultQuotes[sym] = cached.quote;
        } else {
          toFetchLtp.push(sym);
        }
      }

      if (toFetchLtp.length > 0) {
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
              high:
                base?.high !== null && base?.high !== undefined ? Math.max(base.high, ltp) : null,
              low:
                base?.low !== null && base?.low !== undefined ? Math.min(base.low, ltp) : null,
              prevClose,
              dayChange,
              dayChangePct,
              volume: base?.volume ?? null,
              lastTradeTime: isoNow,
            };

            QUOTE_CACHE.set(sym, {
              quote: updated,
              source: "groww",
              ltpFetchedAt: fetchedAtMs,
              fullFetchedAt: prev?.source === "groww" ? prev.fullFetchedAt : 0,
            });
            resultQuotes[sym] = updated;
          } else if (prev) {
            resultQuotes[sym] = prev.quote;
          }
        }
      }
    } else {
      const toFetchFull: string[] = [];
      for (const sym of symbols) {
        const cached = QUOTE_CACHE.get(sym);
        if (
          !forceRefresh &&
          cached &&
          cached.source === "groww" &&
          now - cached.fullFetchedAt < GROWW_FULL_CACHE_TTL_MS &&
          now - cached.ltpFetchedAt < GROWW_LTP_CACHE_TTL_MS
        ) {
          resultQuotes[sym] = cached.quote;
        } else {
          toFetchFull.push(sym);
        }
      }

      if (toFetchFull.length > 0) {
        const fresh = await fetchGrowwLiveQuotes(toFetchFull, session.token, {
          enrichQuotesLimit,
        });
        const fetchedAtMs = Date.now();
        for (const [sym, q] of Object.entries(fresh)) {
          QUOTE_CACHE.set(sym, {
            quote: q,
            source: "groww",
            ltpFetchedAt: fetchedAtMs,
            fullFetchedAt: fetchedAtMs,
          });
          resultQuotes[sym] = q;
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch live quotes from Groww";
    if (msg.includes("(403)")) {
      markGrowwLiveDataForbidden();
      return serveYahooFallback(
        symbols,
        forceRefresh,
        marketOpen,
        mode,
        true,
        "Groww Free Tier doesn't include paid Live Data (403) — using free live NSE feed."
      );
    }
    if (msg.includes("(401)")) {
      clearGrowwMemTokenCache();
    }
    return serveYahooFallback(
      symbols,
      forceRefresh,
      marketOpen,
      mode,
      true,
      "Groww Live API unavailable — using free live NSE feed."
    );
  }

  const matchedCount = Object.keys(resultQuotes).length;
  if (matchedCount === 0) {
    return serveYahooFallback(
      symbols,
      forceRefresh,
      marketOpen,
      mode,
      true,
      "Groww returned no quotes — using free live NSE feed."
    );
  }

  const unmatchedSymbols = symbols.filter((s) => !resultQuotes[s]);

  return NextResponse.json(
    {
      ok: true,
      configured: true,
      source: "groww",
      mode,
      marketOpen,
      recommendedPollMs: 1000,
      fetchedAt: new Date().toISOString(),
      matchedCount,
      requestedCount: symbols.length,
      unmatchedSymbols,
      growwNotice: null,
      quotes: resultQuotes,
    },
    { headers: NO_STORE_HEADERS }
  );
}
