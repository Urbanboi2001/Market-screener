import { NextRequest, NextResponse } from "next/server";
import type { QuarterlyMetric } from "@/lib/types";

export const dynamic = "force-dynamic";

interface CachedFundamentals {
  symbol: string;
  latest_quarter: string | null;
  rev_qoq_q1: number | null;
  rev_yoy_q1: number | null;
  pat_qoq_q1: number | null;
  pat_qoq_q2: number | null;
  pat_qoq_2q_min: number | null;
  pat_yoy_q1: number | null;
  pat_yoy_q2: number | null;
  pat_yoy_2q_min: number | null;
  eps_q1: number | null;
  eps_qoq_q1: number | null;
  eps_yoy_q1: number | null;
  quarters: QuarterlyMetric[];
  source: "screener" | "cache";
  fetchedAt: number;
}

const memCache = new Map<string, CachedFundamentals>();
const TTL_MS = 24 * 60 * 60 * 1000;

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseQuarterMonthIdx(label: string): number | null {
  const m = label.trim().match(/^([A-Za-z]{3})\s+(\d{4})$/);
  if (!m) return null;
  const mon = MONTH_MAP[m[1].toLowerCase()];
  if (mon === undefined) return null;
  return Number(m[2]) * 12 + mon;
}

function parseNum(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s%]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === "--" || cleaned === "N/A") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function computeGrowthPct(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null) return null;
  if (prev > 0) {
    return Number((((cur - prev) / prev) * 100).toFixed(1));
  }
  if (prev < 0 && cur > 0) {
    return Number((((cur - prev) / Math.abs(prev)) * 100).toFixed(1));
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
  let epsVals: Array<number | null> | null = null;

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
      !label.includes("yoy") &&
      !label.includes("qoq")
    ) {
      revVals = nums;
    } else if (
      patVals === null &&
      (label === "net profit" || label.startsWith("net profit")) &&
      !label.includes("growth") &&
      !label.includes("yoy") &&
      !label.includes("qoq") &&
      !label.includes("margin")
    ) {
      patVals = nums;
    } else if (
      epsVals === null &&
      (label === "eps in rs" || label === "eps" || label.startsWith("eps")) &&
      !label.includes("growth") &&
      !label.includes("yoy") &&
      !label.includes("qoq") &&
      !label.includes("%")
    ) {
      epsVals = nums;
    }
  }

  if (!revVals && !patVals && !epsVals) return null;
  const rawPoints = quarterLabels.map((q, i) => ({
    q,
    mIdx: parseQuarterMonthIdx(q),
    rev: revVals && revVals[i] !== null && revVals[i] !== undefined ? Number(revVals[i]!.toFixed(2)) : null,
    pat: patVals && patVals[i] !== null && patVals[i] !== undefined ? Number(patVals[i]!.toFixed(2)) : null,
    eps: epsVals && epsVals[i] !== null && epsVals[i] !== undefined ? Number(epsVals[i]!.toFixed(2)) : null,
  }));

  const byMonth = new Map<number, (typeof rawPoints)[number]>();
  for (const pt of rawPoints) {
    if (pt.mIdx !== null) byMonth.set(pt.mIdx, pt);
  }

  const fullQuarters: QuarterlyMetric[] = rawPoints.map((pt, i) => {
    let prevQ: (typeof rawPoints)[number] | null = null;
    if (pt.mIdx !== null) {
      prevQ = byMonth.get(pt.mIdx - 3) ?? null;
      if (!prevQ && i >= 1) {
        const cand = rawPoints[i - 1];
        if (cand.mIdx !== null && pt.mIdx - cand.mIdx >= 2 && pt.mIdx - cand.mIdx <= 4) {
          prevQ = cand;
        }
      }
    } else if (i >= 1) {
      prevQ = rawPoints[i - 1];
    }

    let prevYr: (typeof rawPoints)[number] | null = null;
    if (pt.mIdx !== null) {
      prevYr = byMonth.get(pt.mIdx - 12) ?? null;
      if (!prevYr) {
        for (let j = i - 1; j >= 0; j--) {
          const cand = rawPoints[j];
          if (cand.mIdx !== null && pt.mIdx - cand.mIdx >= 11 && pt.mIdx - cand.mIdx <= 13) {
            prevYr = cand;
            break;
          }
        }
      }
    } else if (i >= 4) {
      prevYr = rawPoints[i - 4];
    }

    return {
      q: pt.q,
      rev: pt.rev,
      rev_qoq: computeGrowthPct(pt.rev, prevQ?.rev ?? null),
      rev_yoy: computeGrowthPct(pt.rev, prevYr?.rev ?? null),
      pat: pt.pat,
      pat_qoq: computeGrowthPct(pt.pat, prevQ?.pat ?? null),
      pat_yoy: computeGrowthPct(pt.pat, prevYr?.pat ?? null),
      eps: pt.eps,
      eps_qoq: computeGrowthPct(pt.eps, prevQ?.eps ?? null),
      eps_yoy: computeGrowthPct(pt.eps, prevYr?.eps ?? null),
    };
  });

  const last8 = fullQuarters.slice(-8);
  const latestQ = fullQuarters[fullQuarters.length - 1] ?? null;
  const prevQ = fullQuarters.length >= 2 ? fullQuarters[fullQuarters.length - 2] : null;

  const pat_qoq_q1 =
    latestQ && latestQ.pat !== null && latestQ.pat > 0 ? (latestQ.pat_qoq ?? null) : null;
  const pat_qoq_q2 =
    prevQ && prevQ.pat !== null && prevQ.pat > 0 ? (prevQ.pat_qoq ?? null) : null;
  const pat_qoq_2q_min =
    pat_qoq_q1 !== null && pat_qoq_q2 !== null
      ? Number(Math.min(pat_qoq_q1, pat_qoq_q2).toFixed(1))
      : null;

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
    rev_qoq_q1: latestQ?.rev_qoq ?? null,
    rev_yoy_q1: latestQ?.rev_yoy ?? null,
    pat_qoq_q1,
    pat_qoq_q2,
    pat_qoq_2q_min,
    pat_yoy_q1,
    pat_yoy_q2,
    pat_yoy_2q_min,
    eps_q1: latestQ?.eps ?? null,
    eps_qoq_q1: latestQ?.eps_qoq ?? null,
    eps_yoy_q1: latestQ?.eps_yoy ?? null,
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

  let best: (CachedFundamentals & { basis?: "consolidated" | "standalone" }) | null = null;
  for (const [suffix, basis] of [
    ["/consolidated/", "consolidated"],
    ["/", "standalone"],
  ] as const) {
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
      if (parsed && parsed.quarters.length >= 2) {
        best = { ...parsed, basis };
        // Prefer consolidated whenever available (matches Screener.in's default view)
        break;
      }
    } catch {
      continue;
    }
  }

  if (!best) {
    return NextResponse.json({
      symbol: sym,
      latest_quarter: null,
      rev_qoq_q1: null,
      rev_yoy_q1: null,
      pat_qoq_q1: null,
      pat_qoq_q2: null,
      pat_qoq_2q_min: null,
      pat_yoy_q1: null,
      pat_yoy_q2: null,
      pat_yoy_2q_min: null,
      eps_q1: null,
      eps_qoq_q1: null,
      eps_yoy_q1: null,
      quarters: [],
      source: "screener",
    });
  }

  memCache.set(sym, best);
  return NextResponse.json(best);
}


