import { NextRequest, NextResponse } from "next/server";
import type { QuarterlyMetric } from "@/lib/types";

export const dynamic = "force-dynamic";

interface CachedFundamentals {
  symbol: string;
  latest_quarter: string | null;
  rev_yoy_q1: number | null;
  pat_yoy_q1: number | null;
  pat_yoy_q2: number | null;
  pat_yoy_2q_min: number | null;
  quarters: QuarterlyMetric[];
  source: "screener" | "cache";
  fetchedAt: number;
}

const memCache = new Map<string, CachedFundamentals>();
const TTL_MS = 24 * 60 * 60 * 1000;

function parseNum(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s%]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === "--" || cleaned === "N/A") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function computeYoy(cur: number | null, prevYr: number | null): number | null {
  if (cur === null || prevYr === null) return null;
  if (prevYr > 0) {
    return Number((((cur - prevYr) / prevYr) * 100).toFixed(1));
  }
  if (prevYr < 0 && cur > 0) {
    return Number((((cur - prevYr) / Math.abs(prevYr)) * 100).toFixed(1));
  }
  return null;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

function parseScreenerQuartersHtml(symbol: string, html: string): CachedFundamentals | null {
  const secMatch = html.match(/<section id="quarters"[\s\S]*?<\/section>/i);
  if (!secMatch) return null;
  const section = secMatch[0];

  const thMatches = Array.from(section.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi));
  const quarterLabels = thMatches
    .map((m) => stripTags(m[1]))
    .filter((h) => /^[A-Za-z]{3}\s+\d{4}$/.test(h));

  if (quarterLabels.length < 2) return null;

  const rowMatches = Array.from(section.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi));
  let revVals: Array<number | null> | null = null;
  let patVals: Array<number | null> | null = null;

  for (const rm of rowMatches) {
    const tdMatches = Array.from(rm[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi));
    if (tdMatches.length < 2) continue;
    const tds = tdMatches.map((t) => stripTags(t[1]));
    const label = tds[0].replace(/\s+/g, " ").replace(/\+/g, "").trim().toLowerCase();
    const nums = tds.slice(1, 1 + quarterLabels.length).map(parseNum);

    if (
      revVals === null &&
      (label === "sales" || label === "revenue" || label.startsWith("sales") || label.startsWith("revenue")) &&
      !label.includes("growth") &&
      !label.includes("yoy")
    ) {
      revVals = nums;
    } else if (
      patVals === null &&
      (label === "net profit" || label.startsWith("net profit")) &&
      !label.includes("growth") &&
      !label.includes("yoy") &&
      !label.includes("margin")
    ) {
      patVals = nums;
    }
  }

  if (!revVals && !patVals) return null;
  const n = quarterLabels.length;
  const revArr = Array.from({ length: n }, (_, i) => (revVals ? (revVals[i] ?? null) : null));
  const patArr = Array.from({ length: n }, (_, i) => (patVals ? (patVals[i] ?? null) : null));

  const fullQuarters: QuarterlyMetric[] = quarterLabels.map((q, i) => {
    const rev = revArr[i];
    const pat = patArr[i];
    const revPrevYr = i >= 4 ? revArr[i - 4] : null;
    const patPrevYr = i >= 4 ? patArr[i - 4] : null;
    return {
      q,
      rev: rev !== null ? Number(rev.toFixed(2)) : null,
      rev_yoy: computeYoy(rev, revPrevYr),
      pat: pat !== null ? Number(pat.toFixed(2)) : null,
      pat_yoy: computeYoy(pat, patPrevYr),
    };
  });

  const last8 = fullQuarters.slice(-8);
  const latestQ = fullQuarters[fullQuarters.length - 1] ?? null;
  const prevQ = fullQuarters.length >= 2 ? fullQuarters[fullQuarters.length - 2] : null;

  const pat_yoy_q1 =
    latestQ && latestQ.pat !== null && latestQ.pat > 0 ? latestQ.pat_yoy : null;
  const pat_yoy_q2 =
    prevQ && prevQ.pat !== null && prevQ.pat > 0 ? prevQ.pat_yoy : null;
  const pat_yoy_2q_min =
    pat_yoy_q1 !== null && pat_yoy_q2 !== null
      ? Number(Math.min(pat_yoy_q1, pat_yoy_q2).toFixed(1))
      : null;

  return {
    symbol,
    latest_quarter: latestQ?.q ?? null,
    rev_yoy_q1: latestQ?.rev_yoy ?? null,
    pat_yoy_q1,
    pat_yoy_q2,
    pat_yoy_2q_min,
    quarters: last8,
    source: "screener",
    fetchedAt: Date.now(),
  };
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const { symbol: rawSym } = await context.params;
  const sym = decodeURIComponent(rawSym || "").trim().toUpperCase();
  if (!sym) {
    return NextResponse.json({ error: "Symbol is required" }, { status: 400 });
  }

  const cached = memCache.get(sym);
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) {
    return NextResponse.json({ ...cached, source: "cache" });
  }

  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };

  let best: CachedFundamentals | null = null;
  for (const suffix of ["/consolidated/", "/"]) {
    try {
      const res = await fetch(`https://www.screener.in/company/${encodeURIComponent(sym)}${suffix}`, {
        headers,
        redirect: "follow",
        cache: "no-store",
      });
      if (res.status === 429) {
        return NextResponse.json(
          { error: "Screener.in rate limit reached. Please retry in a few seconds.", quarters: [] },
          { status: 429 }
        );
      }
      if (!res.ok) continue;
      const html = await res.text();
      const parsed = parseScreenerQuartersHtml(sym, html);
      if (parsed) {
        if (!best || parsed.quarters.length > best.quarters.length) {
          best = parsed;
        }
        if (parsed.quarters.length >= 6 && parsed.pat_yoy_q1 !== null) {
          break;
        }
      }
    } catch {
      continue;
    }
  }

  if (!best) {
    return NextResponse.json({
      symbol: sym,
      latest_quarter: null,
      rev_yoy_q1: null,
      pat_yoy_q1: null,
      pat_yoy_q2: null,
      pat_yoy_2q_min: null,
      quarters: [],
      source: "screener",
    });
  }

  memCache.set(sym, best);
  return NextResponse.json(best);
}

