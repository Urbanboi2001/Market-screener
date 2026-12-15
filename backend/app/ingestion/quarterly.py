"""
Fetches and caches quarterly Revenue (Sales) and PAT (Net Profit) for NSE equities
from Screener.in (consolidated preferred, standalone fallback).

Computes:
  - Last 8 quarters of Revenue (₹ Cr), Revenue YoY Growth %, PAT (₹ Cr), PAT YoY Growth %
  - Screening metrics: pat_yoy_q1, pat_yoy_q2, pat_yoy_2q_min (min of last 2 profitable quarters), rev_yoy_q1
"""

import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx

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


def _compute_yoy_pct(cur: Optional[float], prev_yr: Optional[float], require_positive_cur: bool = False) -> Optional[float]:
    if cur is None or prev_yr is None:
        return None
    if require_positive_cur and cur <= 0:
        return None
    if prev_yr > 0:
        return round(((cur - prev_yr) / prev_yr) * 100.0, 1)
    if prev_yr < 0 and cur > 0:
        # Turnaround from loss to profit
        return round(((cur - prev_yr) / abs(prev_yr)) * 100.0, 1)
    return None


def parse_screener_quarters_html(html: str) -> Optional[dict]:
    """
    Parses the <section id="quarters"> table from a Screener.in company HTML page.
    Returns structured last-8-quarter Revenue & PAT growth plus 2Q PAT screening metrics.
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

    for row in rows_html:
        tds = [
            re.sub(r"<[^>]+>", "", x).replace("&nbsp;", " ").strip()
            for x in re.findall(r"<td[^>]*>([\s\S]*?)</td>", row, re.IGNORECASE)
        ]
        if len(tds) < 2:
            continue
        label = re.sub(r"\s+", " ", tds[0]).replace("+", "").strip().lower()
        nums = [_parse_num(v) for v in tds[1 : 1 + len(quarter_labels)]]

        if rev_vals is None and (label == "sales" or label == "revenue" or label.startswith("sales") or label.startswith("revenue")):
            if "growth" not in label and "yoy" not in label:
                rev_vals = nums
        elif pat_vals is None and (label == "net profit" or label.startswith("net profit")):
            if "growth" not in label and "yoy" not in label and "margin" not in label:
                pat_vals = nums

    if not rev_vals and not pat_vals:
        return None

    n = len(quarter_labels)
    if rev_vals is None:
        rev_vals = [None] * n
    if pat_vals is None:
        pat_vals = [None] * n

    # Pad to length n
    rev_vals = (rev_vals + [None] * n)[:n]
    pat_vals = (pat_vals + [None] * n)[:n]

    full_quarters = []
    for i in range(n):
        rev_cur = rev_vals[i]
        pat_cur = pat_vals[i]
        rev_prev_yr = rev_vals[i - 4] if i >= 4 else None
        pat_prev_yr = pat_vals[i - 4] if i >= 4 else None

        rev_yoy = _compute_yoy_pct(rev_cur, rev_prev_yr, require_positive_cur=False)
        pat_yoy = _compute_yoy_pct(pat_cur, pat_prev_yr, require_positive_cur=False)

        full_quarters.append(
            {
                "q": quarter_labels[i],
                "rev": round(rev_cur, 2) if rev_cur is not None else None,
                "rev_yoy": rev_yoy,
                "pat": round(pat_cur, 2) if pat_cur is not None else None,
                "pat_yoy": pat_yoy,
            }
        )

    last_8 = full_quarters[-8:]
    latest_q = full_quarters[-1] if full_quarters else None
    prev_q = full_quarters[-2] if len(full_quarters) >= 2 else None

    # For "PAT growth of last 2 quarters >= X%", both quarters must be profitable (PAT > 0)
    pat_yoy_q1 = (
        latest_q["pat_yoy"]
        if (latest_q and latest_q["pat"] is not None and latest_q["pat"] > 0)
        else None
    )
    pat_yoy_q2 = (
        prev_q["pat_yoy"]
        if (prev_q and prev_q["pat"] is not None and prev_q["pat"] > 0)
        else None
    )
    pat_yoy_2q_min = (
        round(min(pat_yoy_q1, pat_yoy_q2), 1)
        if (pat_yoy_q1 is not None and pat_yoy_q2 is not None)
        else None
    )

    return {
        "latest_quarter": latest_q["q"] if latest_q else None,
        "rev_yoy_q1": latest_q["rev_yoy"] if latest_q else None,
        "pat_yoy_q1": pat_yoy_q1,
        "pat_yoy_q2": pat_yoy_q2,
        "pat_yoy_2q_min": pat_yoy_2q_min,
        "quarters": last_8,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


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
                    # If consolidated already has >= 6 quarters and valid pat_yoy_q1, no need for second hit
                    if len(parsed["quarters"]) >= 6 and parsed.get("pat_yoy_q1") is not None:
                        return sym, best, 200
        except Exception:
            continue

    return sym, best, last_status


def refresh_quarterly_cache_batch(
    priority_symbols: List[str],
    max_fetch: int = 250,
    max_workers: int = 4,
    ttl_days: int = QUARTERLY_TTL_DAYS,
) -> Dict[str, dict]:
    """
    Politely refreshes stale/missing symbols from Screener.in into quarterly_fundamentals.json.
    Backs off cleanly if rate-limited (HTTP 429) while persisting all progress.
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
                if dt > cutoff and existing.get("quarters"):
                    continue
            except Exception:
                pass
        to_fetch.append(s)
        if len(to_fetch) >= max_fetch:
            break

    if not to_fetch:
        logger.info("Quarterly fundamentals cache is up-to-date (%d symbols cached).", len(cache))
        return cache

    logger.info("Refreshing Screener.in quarterly Revenue & PAT for %d symbols...", len(to_fetch))
    rate_limit_hits = 0
    fetched_ok = 0

    with httpx.Client(headers=_HEADERS, timeout=15.0) as client:
        # Gentle sequential/low-concurrency pacing (~35 req/min) to respect Screener.in limits
        for idx, sym in enumerate(to_fetch):
            if rate_limit_hits >= 3:
                logger.warning(
                    "Screener.in rate limit encountered; saving %d fetched stocks and stopping batch.",
                    fetched_ok,
                )
                break
            sym_out, parsed, status = fetch_quarterly_for_symbol(sym, client)
            if status == 429:
                rate_limit_hits += 1
                logger.info("HTTP 429 on %s — backing off 15s (hit %d/3)...", sym_out, rate_limit_hits)
                time.sleep(15.0)
                # Retry once after backoff
                sym_out, parsed, status = fetch_quarterly_for_symbol(sym, client)
                if status == 429:
                    rate_limit_hits += 1
                    continue
            if parsed:
                cache[sym_out] = parsed
                fetched_ok += 1
            if (idx + 1) % 25 == 0:
                save_quarterly_cache(cache)
                logger.info(
                    "Quarterly fundamentals progress: %d/%d fetched (%d total cached)",
                    fetched_ok,
                    len(to_fetch),
                    len(cache),
                )
            time.sleep(1.5)

    save_quarterly_cache(cache)
    logger.info("Quarterly fundamentals sync complete: +%d updated (%d total cached)", fetched_ok, len(cache))
    return cache
