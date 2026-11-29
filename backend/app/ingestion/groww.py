import json
import logging
import re
import threading
from typing import Dict, Optional
import httpx

from app.config import DATA_DIR

logger = logging.getLogger(__name__)

CACHE_PATH = DATA_DIR / "groww_slugs.json"
_cache_lock = threading.Lock()
_slug_cache: Optional[Dict[str, str]] = None

GROWW_SEARCH_URL = "https://groww.in/v1/api/search/v3/query/global/st_p_query"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/129.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
    "Referer": "https://groww.in/",
}


def _load_cache() -> Dict[str, str]:
    global _slug_cache
    if _slug_cache is not None:
        return _slug_cache
    if CACHE_PATH.exists():
        try:
            _slug_cache = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
            if isinstance(_slug_cache, dict):
                return _slug_cache
        except Exception:
            pass
    _slug_cache = {}
    return _slug_cache


def _save_cache(cache: Dict[str, str]) -> None:
    try:
        CACHE_PATH.write_text(json.dumps(cache, indent=2, sort_keys=True), encoding="utf-8")
    except Exception as exc:
        logger.debug("Could not persist groww slug cache: %s", exc)


def _slugify_company_name(company_name: str) -> str:
    s = company_name.lower().strip()
    s = s.replace("&", " and ")
    s = re.sub(r"\blimited\b\.?", "ltd", s)
    s = re.sub(r"[^a-z0-9]+", "-", s)
    s = re.sub(r"-+", "-", s).strip("-")
    return s


def resolve_groww_slug(symbol: str, isin: Optional[str] = None, company_name: Optional[str] = None) -> str:
    """
    Resolve an NSE trading symbol to Groww's exact stock search_id slug
    (e.g., RELIANCE -> 'reliance-industries-ltd', CUPID -> 'cupid-ltd').
    Caches resolved slugs on disk for instant subsequent redirects.
    """
    sym = symbol.strip().upper()
    with _cache_lock:
        cache = _load_cache()
        if sym in cache and cache[sym]:
            return cache[sym]

    slug: Optional[str] = None
    try:
        with httpx.Client(headers=HEADERS, timeout=8.0, follow_redirects=True) as client:
            resp = client.get(
                GROWW_SEARCH_URL,
                params={"page": 0, "query": sym, "size": 10, "web": "true"},
            )
            if resp.status_code == 200:
                payload = resp.json()
                items = payload.get("data", {}).get("content", []) or []
                stocks_only = [
                    it for it in items if str(it.get("entity_type", "")).lower() == "stocks"
                ]

                # 1. Exact NSE scrip code match
                for it in stocks_only:
                    if str(it.get("nse_scrip_code") or "").strip().upper() == sym:
                        slug = it.get("search_id") or it.get("id")
                        break

                # 2. Exact ISIN match
                if not slug and isin:
                    clean_isin = isin.strip().upper()
                    for it in stocks_only:
                        if str(it.get("isin") or "").strip().upper() == clean_isin:
                            slug = it.get("search_id") or it.get("id")
                            break

                # 3. First stock result if company name query helps
                if not slug and company_name:
                    resp2 = client.get(
                        GROWW_SEARCH_URL,
                        params={"page": 0, "query": company_name, "size": 5, "web": "true"},
                    )
                    if resp2.status_code == 200:
                        items2 = resp2.json().get("data", {}).get("content", []) or []
                        for it in items2:
                            if str(it.get("entity_type", "")).lower() == "stocks":
                                if str(it.get("nse_scrip_code") or "").strip().upper() == sym or not slug:
                                    slug = it.get("search_id") or it.get("id")
                                    if str(it.get("nse_scrip_code") or "").strip().upper() == sym:
                                        break
    except Exception as exc:
        logger.warning("Groww search lookup failed for %s: %s", sym, exc)

    if slug:
        with _cache_lock:
            cache = _load_cache()
            cache[sym] = slug
            _save_cache(cache)
        return slug

    # Fallback: clean company-name slug
    if company_name:
        return _slugify_company_name(company_name)
    return sym.lower()


def get_groww_chart_url(symbol: str, isin: Optional[str] = None, company_name: Optional[str] = None) -> str:
    slug = resolve_groww_slug(symbol, isin=isin, company_name=company_name)
    return f"https://groww.in/charts/stocks/{slug}?exchange=NSE"

