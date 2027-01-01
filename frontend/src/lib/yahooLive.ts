import {
  getIstParts,
  normalizeGrowwSymbol,
  type GrowwCandle,
  type GrowwLiveQuote,
} from "@/lib/groww";

const YAHOO_HOSTS = [
  "https://query1.finance.yahoo.com",
  "https://query2.finance.yahoo.com",
];

const YAHOO_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
  "Accept-Language": "en-US,en;q=0.9",
};

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketOpen?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: unknown;
  };
}

function toFinite(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function fetchYahooChartJson(
  yahooTicker: string,
  range: string,
  interval: string
): Promise<YahooChartResponse | null> {
  for (const host of YAHOO_HOSTS) {
    try {
      const url = `${host}/v8/finance/chart/${encodeURIComponent(
        yahooTicker
      )}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(
        interval
      )}&includePrePost=false`;

      const res = await fetch(url, {
        headers: YAHOO_HEADERS,
        cache: "no-store",
      });

      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        continue;
      }
      const json = (await res.json()) as YahooChartResponse;
      if (json?.chart?.result?.[0]) {
        return json;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function parseYahooCandles(
  result: NonNullable<NonNullable<YahooChartResponse["chart"]>["result"]>[number]
): GrowwCandle[] {
  const timestamps = result.timestamp || [];
  const q = result.indicators?.quote?.[0];
  if (!q || timestamps.length === 0) return [];

  const opens = q.open || [];
  const highs = q.high || [];
  const lows = q.low || [];
  const closes = q.close || [];
  const volumes = q.volume || [];

  const out: GrowwCandle[] = [];
  const pad = (n: number) => String(n).padStart(2, "0");

  for (let i = 0; i < timestamps.length; i++) {
    const tsSec = timestamps[i];
    const close = toFinite(closes[i]);
    if (!Number.isFinite(tsSec) || close === null || close <= 0) continue;

    const open = toFinite(opens[i]) ?? close;
    const high = toFinite(highs[i]) ?? Math.max(open, close);
    const low = toFinite(lows[i]) ?? Math.min(open, close);
    const volume = toFinite(volumes[i]);

    const p = getIstParts(new Date(tsSec * 1000));
    out.push({
      timestamp: `${p.dateStr}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`,
      date: p.dateStr,
      timeLabel: `${pad(p.hour)}:${pad(p.minute)}`,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume,
    });
  }

  return out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function parseYahooQuote(
  sym: string,
  result: NonNullable<NonNullable<YahooChartResponse["chart"]>["result"]>[number],
  candles: GrowwCandle[]
): GrowwLiveQuote | null {
  const meta = result.meta;
  if (!meta) return null;

  const lastCandleClose = candles.length > 0 ? candles[candles.length - 1].close : null;
  const ltp = toFinite(meta.regularMarketPrice) ?? lastCandleClose;
  if (ltp === null || ltp <= 0) return null;

  const prevClose = toFinite(meta.chartPreviousClose ?? meta.previousClose);
  const dayChange =
    prevClose !== null && prevClose > 0 ? Number((ltp - prevClose).toFixed(2)) : null;
  const dayChangePct =
    prevClose !== null && prevClose > 0 && dayChange !== null
      ? Number(((dayChange / prevClose) * 100).toFixed(2))
      : null;

  const firstCandle = candles[0];
  const open = toFinite(meta.regularMarketOpen) ?? firstCandle?.open ?? null;
  const high = toFinite(meta.regularMarketDayHigh) ?? null;
  const low = toFinite(meta.regularMarketDayLow) ?? null;
  const volume = toFinite(meta.regularMarketVolume);

  let lastTradeTime: string | null = null;
  const rawTime = toFinite(meta.regularMarketTime);
  if (rawTime !== null && rawTime > 0) {
    lastTradeTime = new Date(rawTime * 1000).toISOString();
  }

  return {
    symbol: sym,
    ltp: Number(ltp.toFixed(2)),
    open,
    high,
    low,
    prevClose: prevClose !== null ? Number(prevClose.toFixed(2)) : null,
    dayChange,
    dayChangePct,
    volume,
    lastTradeTime,
  };
}

/**
 * Fetches a single NSE stock's live quote (and optional intraday candles) from Yahoo Finance (.NS, with .BO fallback).
 */
export async function fetchYahooSingleQuoteAndCandles(
  symbol: string,
  options?: { range?: string; interval?: string }
): Promise<{ quote: GrowwLiveQuote | null; sessionDate: string | null; candles: GrowwCandle[] }> {
  const sym = normalizeGrowwSymbol(symbol);
  if (!sym) return { quote: null, sessionDate: null, candles: [] };

  const range = options?.range || "1d";
  const interval = options?.interval || "5m";

  let json = await fetchYahooChartJson(`${sym}.NS`, range, interval);
  if (!json) {
    json = await fetchYahooChartJson(`${sym}.BO`, range, interval);
  }
  const result = json?.chart?.result?.[0];
  if (!result) return { quote: null, sessionDate: null, candles: [] };

  const allCandles = parseYahooCandles(result);
  const latestDate = allCandles.length > 0 ? allCandles[allCandles.length - 1].date : null;
  const sessionCandles = latestDate
    ? allCandles.filter((c) => c.date === latestDate)
    : [];

  const quote = parseYahooQuote(sym, result, sessionCandles);
  return { quote, sessionDate: latestDate, candles: sessionCandles };
}

/**
 * Fetches live NSE quotes for up to 50 portfolio symbols via Yahoo Finance in bounded parallel batches.
 */
export async function fetchYahooLiveQuotes(
  symbols: string[]
): Promise<Record<string, GrowwLiveQuote>> {
  const clean = Array.from(
    new Set(symbols.map((s) => normalizeGrowwSymbol(s)).filter(Boolean))
  ).slice(0, 50);
  const out: Record<string, GrowwLiveQuote> = {};
  if (clean.length === 0) return out;

  const CONCURRENCY = 6;
  for (let i = 0; i < clean.length; i += CONCURRENCY) {
    const batch = clean.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map((sym) => fetchYahooSingleQuoteAndCandles(sym, { range: "1d", interval: "5m" }))
    );
    for (const r of settled) {
      if (r.status === "fulfilled" && r.value.quote) {
        out[r.value.quote.symbol] = r.value.quote;
      }
    }
  }
  return out;
}

/**
 * Fetches latest NSE trading session intraday candles for a symbol from Yahoo Finance (5d lookback).
 */
export async function fetchYahooLatestSessionCandles(
  symbol: string,
  intervalMinutes = 5
): Promise<{ sessionDate: string | null; candles: GrowwCandle[] }> {
  const allowed = [1, 2, 5, 15, 30];
  const iv = allowed.includes(intervalMinutes) ? intervalMinutes : 5;
  const { sessionDate, candles } = await fetchYahooSingleQuoteAndCandles(symbol, {
    range: "5d",
    interval: `${iv}m`,
  });
  return { sessionDate, candles };
}
