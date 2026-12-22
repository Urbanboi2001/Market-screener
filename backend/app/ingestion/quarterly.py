"""
Fetches and caches quarterly Revenue (Sales), PAT (Net Profit), and EPS for NSE equities
from Screener.in (consolidated preferred, standalone fallback) and Yahoo Finance (.NS).

Computes:
  - Last 8-12 quarters of Revenue (₹ Cr), PAT (₹ Cr), EPS (₹), plus QoQ % and YoY % growth
  - Screening metrics:
      * QoQ: pat_qoq_q1, pat_qoq_q2, pat_qoq_2q_min, rev_qoq_q1, eps_qoq_q1
      * YoY: pat_yoy_q1, pat_yoy_q2, pat_yoy_2q_min, rev_yoy_q1, eps_yoy_q1
      * Latest EPS: eps_q1
"""

import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

import httpx
import yfinance as yf

from app.config import DATA_DIR

logger = logging.getLogger(__name__)

QUARTERLY_CACHE_PATH = DATA_DIR / "quarterly_fundamentals.json"
QUARTERLY_TTL_DAYS = 21

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

_MONTH_MAP = {
    "jan": 0,
    "feb": 1,
    "mar": 2,
    "apr": 3,
    "may": 4,
    "jun": 5,
    "jul": 6,
    "aug": 7,
    "sep": 8,
    "oct": 9,
    "nov": 10,
    "dec": 11,
}


def load_quarterly_cache() -> Dict[str, dict]:
    if not QUARTERLY_CACHE_PATH.exists():
        return {}
    try:
        data = json.loads(QUARTERLY_CACHE_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_quarterly_cache(cache: Dict[str, dict]) -> None:
    QUARTERLY_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    QUARTERLY_CACHE_PATH.write_text(
        json.dumps(cache, separators=(",", ":")),
        encoding="utf-8",
    )


def _parse_num(raw: str) -> Optional[float]:
    cleaned = re.sub(r"[₹,\s%]", "", raw or "")
    if not cleaned or cleaned in ("-", "--", "N/A"):
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def _parse_quarter_month_idx(label: str) -> Optional[int]:
    m = re.match(r"^([A-Za-z]{3})\s+(\d{4})$", (label or "").strip())
    if not m:
        return None
    mon = _MONTH_MAP.get(m.group(1).lower())
    if mon is None:
        return None
    return int(m.group(2)) * 12 + mon


def _compute_growth_pct(
    cur: Optional[float],
    prev: Optional[float],
    require_positive_cur: bool = False,
) -> Optional[float]:
    if cur is None or prev is None:
        return None
    if require_positive_cur and cur <= 0:
        return None
    if prev > 0:
        return round(((cur - prev) / prev) * 100.0, 1)
    if prev < 0 and cur > 0:
        # Turnaround from loss to profit
        return round(((cur - prev) / abs(prev)) * 100.0, 1)
    return None


# Backwards-compatible alias
_compute_yoy_pct = _compute_growth_pct


def build_quarterly_payload(
    raw_quarters: List[dict],
    source: Optional[str] = None,
    max_stored: int = 12,
    updated_at: Optional[str] = None,
    schema_v: Optional[int] = 2,
) -> Optional[dict]:
    """
    Given raw quarter dicts [{q, rev, pat, eps}], deduplicates, sorts chronologically,
    computes exact date-matched QoQ % and YoY % for Revenue, PAT, and EPS,
    and returns the full cache entry dict.
    """
    dedup: Dict[str, dict] = {}
    for idx, item in enumerate(raw_quarters):
        q_label = str(item.get("q") or "").strip()
        if not q_label:
            continue
        m_idx = _parse_quarter_month_idx(q_label)
        if m_idx is None:
            continue
        prev = dedup.get(q_label)
        rev = item.get("rev")
        pat = item.get("pat")
        eps = item.get("eps")
        if prev is not None:
            rev = rev if rev is not None else prev.get("rev")
            pat = pat if pat is not None else prev.get("pat")
            eps = eps if eps is not None else prev.get("eps")
        dedup[q_label] = {
            "q": q_label,
            "m_idx": m_idx,
            "order": idx,
            "rev": round(float(rev), 2) if rev is not None else None,
            "pat": round(float(pat), 2) if pat is not None else None,
            "eps": round(float(eps), 2) if eps is not None else None,
        }

    ordered = sorted(dedup.values(), key=lambda x: (x["m_idx"], x["order"]))
    if len(ordered) < 2:
        return None

    by_month: Dict[int, dict] = {x["m_idx"]: x for x in ordered}
    full_quarters: List[dict] = []

    for i, item in enumerate(ordered):
        m_idx = item["m_idx"]

        # Sequential QoQ predecessor (~3 months prior; allow 2-4 month gap)
        prev_q = by_month.get(m_idx - 3)
        if prev_q is None and i >= 1:
            cand = ordered[i - 1]
            if 2 <= (m_idx - cand["m_idx"]) <= 4:
                prev_q = cand

        # Year-over-year predecessor (same quarter previous year; allow 11-13 month gap)
        prev_yr = by_month.get(m_idx - 12)
        if prev_yr is None:
            for cand in ordered[:i]:
                if 11 <= (m_idx - cand["m_idx"]) <= 13:
                    prev_yr = cand
                    break

        rev_cur = item["rev"]
        pat_cur = item["pat"]
        eps_cur = item["eps"]

        full_quarters.append(
            {
                "q": item["q"],
                "rev": rev_cur,
                "rev_qoq": _compute_growth_pct(rev_cur, prev_q["rev"] if prev_q else None),
                "rev_yoy": _compute_growth_pct(rev_cur, prev_yr["rev"] if prev_yr else None),
                "pat": pat_cur,
                "pat_qoq": _compute_growth_pct(pat_cur, prev_q["pat"] if prev_q else None),
                "pat_yoy": _compute_growth_pct(pat_cur, prev_yr["pat"] if prev_yr else None),
                "eps": eps_cur,
                "eps_qoq": _compute_growth_pct(eps_cur, prev_q["eps"] if prev_q else None),
                "eps_yoy": _compute_growth_pct(eps_cur, prev_yr["eps"] if prev_yr else None),
            }
        )

    stored_quarters = full_quarters[-max_stored:]
    latest_q = full_quarters[-1]
    prev_q_item = full_quarters[-2] if len(full_quarters) >= 2 else None

    # For "PAT growth >= X%", profitable quarters (PAT > 0) are required
    pat_qoq_q1 = (
        latest_q["pat_qoq"]
        if (latest_q["pat"] is not None and latest_q["pat"] > 0)
        else None
    )
    pat_qoq_q2 = (
        prev_q_item["pat_qoq"]
        if (prev_q_item and prev_q_item["pat"] is not None and prev_q_item["pat"] > 0)
        else None
    )
    pat_qoq_2q_min = (
        round(min(pat_qoq_q1, pat_qoq_q2), 1)
        if (pat_qoq_q1 is not None and pat_qoq_q2 is not None)
        else None
    )

    pat_yoy_q1 = (
        latest_q["pat_yoy"]
        if (latest_q["pat"] is not None and latest_q["pat"] > 0)
        else None
    )
    pat_yoy_q2 = (
        prev_q_item["pat_yoy"]
        if (prev_q_item and prev_q_item["pat"] is not None and prev_q_item["pat"] > 0)
        else None
    )
    pat_yoy_2q_min = (
        round(min(pat_yoy_q1, pat_yoy_q2), 1)
        if (pat_yoy_q1 is not None and pat_yoy_q2 is not None)
        else None
    )

    payload = {
        "latest_quarter": latest_q["q"],
        "rev_qoq_q1": latest_q["rev_qoq"],
        "rev_yoy_q1": latest_q["rev_yoy"],
        "pat_qoq_q1": pat_qoq_q1,
        "pat_qoq_q2": pat_qoq_q2,
        "pat_qoq_2q_min": pat_qoq_2q_min,
        "pat_yoy_q1": pat_yoy_q1,
        "pat_yoy_q2": pat_yoy_q2,
        "pat_yoy_2q_min": pat_yoy_2q_min,
        "eps_q1": latest_q["eps"],
        "eps_qoq_q1": latest_q["eps_qoq"],
        "eps_yoy_q1": latest_q["eps_yoy"],
        "quarters": stored_quarters,
        "updated_at": updated_at or datetime.now(timezone.utc).isoformat(),
    }
    if source:
        payload["source"] = source
    if schema_v is not None:
        payload["schema_v"] = schema_v
    return payload


def merge_quarterly_entries(existing: Optional[dict], fresh: dict) -> dict:
    """
    Merges existing cached quarters with newly fetched quarters so historical quarters
    (e.g. from Screener.in or earlier yfinance syncs) accumulate over time and unlock
    both Q1 and Q2 YoY coverage across the NSE universe.
    """
    if not existing or not existing.get("quarters"):
        return fresh

    merged_raw: List[dict] = []
    # Put existing first, then fresh so fresh values take priority for overlapping quarters
    for item in existing.get("quarters", []):
        merged_raw.append(
            {
                "q": item.get("q"),
                "rev": item.get("rev"),
                "pat": item.get("pat"),
                "eps": item.get("eps"),
            }
        )
    for item in fresh.get("quarters", []):
        merged_raw.append(
            {
                "q": item.get("q"),
                "rev": item.get("rev"),
                "pat": item.get("pat"),
                "eps": item.get("eps"),
            }
        )

    source = fresh.get("source") or existing.get("source")
    rebuilt = build_quarterly_payload(
        merged_raw,
        source=source,
        max_stored=12,
        updated_at=fresh.get("updated_at"),
    )
    return rebuilt or fresh


def parse_screener_quarters_html(html: str) -> Optional[dict]:
    """
    Parses the <section id="quarters"> table from a Screener.in company HTML page.
    Returns structured last-quarter Revenue, PAT & EPS with both QoQ and YoY growth.
    """
    m = re.search(r'<section id="quarters"[\s\S]*?</section>', html, re.IGNORECASE)
    if not m:
        return None
    section = m.group(0)

    # Extract quarter headers from thead/th
    ths = [
        re.sub(r"<[^>]+>", "", x).replace("&nbsp;", " ").strip()
        for x in re.findall(r"<th[^>]*>([\s\S]*?)</th>", section, re.IGNORECASE)
    ]
    # First header is usually blank (row label column)
    quarter_labels = [h for h in ths if re.match(r"^[A-Za-z]{3}\s+\d{4}$", h)]
    if len(quarter_labels) < 2:
        return None

    rows_html = re.findall(r"<tr[^>]*>([\s\S]*?)</tr>", section, re.IGNORECASE)
    rev_vals: Optional[List[Optional[float]]] = None
    pat_vals: Optional[List[Optional[float]]] = None
    eps_vals: Optional[List[Optional[float]]] = None

    for row in rows_html:
        tds = [
            re.sub(r"<[^>]+>", "", x).replace("&nbsp;", " ").strip()
            for x in re.findall(r"<td[^>]*>([\s\S]*?)</td>", row, re.IGNORECASE)
        ]
        if len(tds) < 2:
            continue
        label = re.sub(r"\s+", " ", tds[0]).replace("+", "").strip().lower()
        nums = [_parse_num(v) for v in tds[1 : 1 + len(quarter_labels)]]

        if rev_vals is None and (
            label == "sales" or label == "revenue" or label.startswith("sales") or label.startswith("revenue")
        ):
            if "growth" not in label and "yoy" not in label and "qoq" not in label:
                rev_vals = nums
        elif pat_vals is None and (label == "net profit" or label.startswith("net profit")):
            if "growth" not in label and "yoy" not in label and "qoq" not in label and "margin" not in label:
                pat_vals = nums
        elif eps_vals is None and (label == "eps in rs" or label == "eps" or label.startswith("eps")):
            if "growth" not in label and "yoy" not in label and "qoq" not in label and "%" not in label:
                eps_vals = nums

    if not rev_vals and not pat_vals and not eps_vals:
        return None

    n = len(quarter_labels)
    rev_vals = ((rev_vals or []) + [None] * n)[:n]
    pat_vals = ((pat_vals or []) + [None] * n)[:n]
    eps_vals = ((eps_vals or []) + [None] * n)[:n]

    raw_quarters = [
        {
            "q": quarter_labels[i],
            "rev": rev_vals[i],
            "pat": pat_vals[i],
            "eps": eps_vals[i],
        }
        for i in range(n)
    ]
    return build_quarterly_payload(raw_quarters, source="screener", max_stored=12)


def fetch_quarterly_for_symbol(symbol: str, client: httpx.Client) -> Tuple[str, Optional[dict], int]:
    """
    Returns (symbol, parsed_dict_or_None, http_status).
    Tries consolidated page first, falls back to standalone if consolidated has < 4 quarters.
    """
    sym = symbol.strip().upper()
    best: Optional[dict] = None
    last_status = 0

    for suffix in ("/consolidated/", "/"):
        url = f"https://www.screener.in/company/{sym}{suffix}"
        try:
            r = client.get(url, timeout=12.0, follow_redirects=True)
            last_status = r.status_code
            if r.status_code == 429:
                return sym, None, 429
            if r.status_code == 200:
                parsed = parse_screener_quarters_html(r.text)
                if parsed:
                    if best is None or len(parsed["quarters"]) > len(best["quarters"]):
                        best = parsed
                    # If consolidated already has >= 6 quarters and valid QoQ/YoY PAT, no need for second hit
                    if len(parsed["quarters"]) >= 6 and (
                        parsed.get("pat_qoq_q1") is not None or parsed.get("pat_yoy_q1") is not None
                    ):
                        return sym, best, 200
        except Exception:
            continue

    return sym, best, last_status


def fetch_quarterly_yfinance_symbol(symbol: str) -> Tuple[str, Optional[dict]]:
    """
    Fast parallel fetcher for last 4-6 quarters of Revenue, PAT & EPS via Yahoo Finance (.NS).
    Computes exact date-matched QoQ and YoY growth across the NSE universe.
    """
    sym = symbol.strip().upper()
    try:
        tk = yf.Ticker(f"{sym}.NS")
        q = tk.quarterly_income_stmt
        if q is None or q.empty:
            return sym, None

        pat_row = None
        for key in (
            "Net Income",
            "Net Income Common Stockholders",
            "Net Income Including Noncontrolling Interests",
            "Net Income Continuous Operations",
        ):
            if key in q.index:
                pat_row = q.loc[key]
                break

        rev_row = None
        for key in ("Total Revenue", "Operating Revenue"):
            if key in q.index:
                rev_row = q.loc[key]
                break

        eps_row = None
        for key in ("Diluted EPS", "Basic EPS"):
            if key in q.index:
                eps_row = q.loc[key]
                break

        shares_row = None
        if eps_row is None:
            for key in ("Diluted Average Shares", "Basic Average Shares"):
                if key in q.index:
                    shares_row = q.loc[key]
                    break

        if pat_row is None and rev_row is None and eps_row is None:
            return sym, None

        raw_quarters: List[dict] = []
        for col in q.columns:
            try:
                dt = col.to_pydatetime() if hasattr(col, "to_pydatetime") else datetime.fromisoformat(str(col)[:10])
            except Exception:
                continue

            raw_p = pat_row.get(col) if pat_row is not None else None
            pat_val = None
            if raw_p is not None and raw_p == raw_p:
                pat_val = round(float(raw_p) / 1e7, 2)

            rev_val = None
            if rev_row is not None:
                raw_r = rev_row.get(col)
                if raw_r is not None and raw_r == raw_r:
                    rev_val = round(float(raw_r) / 1e7, 2)

            eps_val = None
            if eps_row is not None:
                raw_e = eps_row.get(col)
                if raw_e is not None and raw_e == raw_e:
                    eps_val = round(float(raw_e), 2)
            elif shares_row is not None and raw_p is not None and raw_p == raw_p:
                raw_s = shares_row.get(col)
                if raw_s is not None and raw_s == raw_s and float(raw_s) > 0:
                    eps_val = round(float(raw_p) / float(raw_s), 2)

            if pat_val is not None or rev_val is not None or eps_val is not None:
                raw_quarters.append(
                    {
                        "q": dt.strftime("%b %Y"),
                        "rev": rev_val,
                        "pat": pat_val,
                        "eps": eps_val,
                    }
                )

        if len(raw_quarters) < 2:
            return sym, None

        return sym, build_quarterly_payload(raw_quarters, source="yfinance", max_stored=12)
    except Exception:
        return sym, None


def refresh_quarterly_cache_batch(
    priority_symbols: List[str],
    max_fetch: int = 3000,
    max_workers: int = 16,
    ttl_days: int = QUARTERLY_TTL_DAYS,
) -> Dict[str, dict]:
    """
    Fast parallel quarterly Revenue, PAT & EPS cache refresher across all NSE equities using
    Yahoo Finance quarterly income statements (21-day TTL). Merges newly fetched quarters
    with previously cached quarters to accumulate richer YoY history over time.
    """
    cache = load_quarterly_cache()
    cutoff = datetime.now(timezone.utc) - timedelta(days=ttl_days)

    to_fetch: List[str] = []
    seen = set()
    for sym in priority_symbols:
        s = sym.strip().upper()
        if not s or s in seen:
            continue
        seen.add(s)
        existing = cache.get(s)
        if existing and existing.get("updated_at"):
            try:
                dt = datetime.fromisoformat(existing["updated_at"].replace("Z", "+00:00"))
                if (
                    dt > cutoff
                    and existing.get("latest_quarter")
                    and existing.get("schema_v") == 2
                ):
                    continue
            except Exception:
                pass
        to_fetch.append(s)
        if len(to_fetch) >= max_fetch:
            break

    if not to_fetch:
        logger.info("Quarterly fundamentals cache is up-to-date (%d symbols cached).", len(cache))
        return cache

    logger.info(
        "Fetching quarterly Revenue, PAT & EPS via yfinance for %d NSE symbols (%d workers)...",
        len(to_fetch),
        max_workers,
    )
    fetched_ok = 0
    done = 0

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futs = {pool.submit(fetch_quarterly_yfinance_symbol, sym): sym for sym in to_fetch}
        for fut in as_completed(futs):
            done += 1
            sym_out, parsed = fut.result()
            if parsed:
                existing = cache.get(sym_out)
                cache[sym_out] = merge_quarterly_entries(existing, parsed)
                fetched_ok += 1
            if done % 250 == 0 or done == len(to_fetch):
                save_quarterly_cache(cache)
                logger.info(
                    "Quarterly fundamentals progress: %d/%d processed (%d valid, %d total cached)",
                    done,
                    len(to_fetch),
                    fetched_ok,
                    len(cache),
                )

    save_quarterly_cache(cache)
    logger.info("Quarterly fundamentals sync complete: +%d updated (%d total cached)", fetched_ok, len(cache))
    return cache

