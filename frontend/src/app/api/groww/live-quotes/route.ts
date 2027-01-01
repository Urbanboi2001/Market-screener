import { NextRequest, NextResponse } from "next/server";
import {
  fetchGrowwLiveQuotes,
  isNseMarketOpenIst,
  normalizeGrowwSymbol,
  type GrowwLiveQuote,
} from "@/lib/groww";
import { clearGrowwMemTokenCache, resolveGrowwSession } from "@/lib/growwSession";

export const dynamic = "force-dynamic";

interface CachedQuoteEntry {
  quote: GrowwLiveQuote;
  fetchedAt: number;
}

const QUOTE_CACHE = new Map<string, CachedQuoteEntry>();
const CACHE_TTL_MS = 12_000; // 12 seconds — fast live updates while staying well inside Groww rate limits

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const rawSymbols = searchParams.get("symbols") || "";
  const forceRefresh = searchParams.get("refresh") === "1";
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
    return NextResponse.json({
      ok: true,
      configured: true,
      source: "groww",
      marketOpen,
      fetchedAt: new Date().toISOString(),
      quotes: {},
    });
  }

  const session = await resolveGrowwSession();
  if (!session.configured) {
    return NextResponse.json({
      ok: false,
      configured: false,
      source: "none",
      marketOpen,
      fetchedAt: new Date().toISOString(),
      quotes: {},
      error: "Groww API key not connected. Click 'Sync Groww' to connect your API key for live prices.",
    });
  }

  if (!session.token) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        source: "groww",
        marketOpen,
        fetchedAt: new Date().toISOString(),
        quotes: {},
        error: session.error || "Groww authentication failed.",
      },
      { status: 502 }
    );
  }

  const now = Date.now();
  const resultQuotes: Record<string, GrowwLiveQuote> = {};
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cached = QUOTE_CACHE.get(sym);
    if (!forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      resultQuotes[sym] = cached.quote;
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length > 0) {
    try {
      const fresh = await fetchGrowwLiveQuotes(toFetch, session.token, {
        enrichQuotesLimit,
      });
      const fetchedAtMs = Date.now();
      for (const [sym, q] of Object.entries(fresh)) {
        QUOTE_CACHE.set(sym, { quote: q, fetchedAt: fetchedAtMs });
        resultQuotes[sym] = q;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch live quotes from Groww";
      // If token expired (401/403), clear in-memory token cache so next request re-authenticates
      if (msg.includes("(401)") || msg.includes("(403)")) {
        clearGrowwMemTokenCache();
      }
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          source: "groww",
          marketOpen,
          fetchedAt: new Date().toISOString(),
          quotes: resultQuotes,
          error: msg,
        },
        { status: 502 }
      );
    }
  }

  return NextResponse.json({
    ok: true,
    configured: true,
    source: "groww",
    marketOpen,
    fetchedAt: new Date().toISOString(),
    quotes: resultQuotes,
  });
}
