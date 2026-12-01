import csv
import io
import logging
from typing import Dict, List, Tuple
import httpx

from app.config import UNIVERSES

logger = logging.getLogger(__name__)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/129.0.0.0 Safari/537.36"
    ),
    "Accept": "text/csv,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.niftyindices.com/",
}

# Fallback starter constituents (Nifty 50 core) if niftyindices.com is temporarily unreachable
FALLBACK_NIFTY50: List[Tuple[str, str, str, str]] = [
    ("RELIANCE", "Reliance Industries Ltd.", "Oil Gas & Consumable Fuels", "INE002A01018"),
    ("TCS", "Tata Consultancy Services Ltd.", "Information Technology", "INE467B01029"),
    ("HDFCBANK", "HDFC Bank Ltd.", "Financial Services", "INE040A01034"),
    ("ICICIBANK", "ICICI Bank Ltd.", "Financial Services", "INE090A01021"),
    ("BHARTIARTL", "Bharti Airtel Ltd.", "Telecommunication", "INE397D01024"),
    ("INFY", "Infosys Ltd.", "Information Technology", "INE009A01021"),
    ("SBIN", "State Bank of India", "Financial Services", "INE062A01020"),
    ("ITC", "ITC Ltd.", "Fast Moving Consumer Goods", "INE154A01025"),
    ("HINDUNILVR", "Hindustan Unilever Ltd.", "Fast Moving Consumer Goods", "INE030A01027"),
    ("LT", "Larsen & Toubro Ltd.", "Construction", "INE018A01030"),
    ("BAJFINANCE", "Bajaj Finance Ltd.", "Financial Services", "INE296A01024"),
    ("KOTAKBANK", "Kotak Mahindra Bank Ltd.", "Financial Services", "INE237A01028"),
    ("AXISBANK", "Axis Bank Ltd.", "Financial Services", "INE238A01034"),
    ("MARUTI", "Maruti Suzuki India Ltd.", "Automobile and Auto Components", "INE585B01010"),
    ("SUNPHARMA", "Sun Pharmaceutical Industries Ltd.", "Healthcare", "INE044A01036"),
    ("M&M", "Mahindra & Mahindra Ltd.", "Automobile and Auto Components", "INE101A01026"),
    ("HCLTECH", "HCL Technologies Ltd.", "Information Technology", "INE860A01027"),
    ("NTPC", "NTPC Ltd.", "Power", "INE733E01010"),
    ("TITAN", "Titan Company Ltd.", "Consumer Durables", "INE280A01028"),
    ("ULTRACEMCO", "UltraTech Cement Ltd.", "Construction Materials", "INE481G01011"),
    ("ONGC", "Oil & Natural Gas Corporation Ltd.", "Oil Gas & Consumable Fuels", "INE213A01029"),
    ("POWERGRID", "Power Grid Corporation of India Ltd.", "Power", "INE752E01010"),
    ("TATAMOTORS", "Tata Motors Ltd.", "Automobile and Auto Components", "INE155A01022"),
    ("ADANIPORTS", "Adani Ports and Special Economic Zone Ltd.", "Services", "INE742F01042"),
    ("WIPRO", "Wipro Ltd.", "Information Technology", "INE075A01022"),
    ("COALINDIA", "Coal India Ltd.", "Oil Gas & Consumable Fuels", "INE522F01014"),
    ("BAJAJFINSV", "Bajaj Finserv Ltd.", "Financial Services", "INE918I01026"),
    ("JSWSTEEL", "JSW Steel Ltd.", "Metals & Mining", "INE019A01038"),
    ("TATASTEEL", "Tata Steel Ltd.", "Metals & Mining", "INE081A01020"),
    ("ASIANPAINT", "Asian Paints Ltd.", "Consumer Durables", "INE021A01026"),
    ("BAJAJ-AUTO", "Bajaj Auto Ltd.", "Automobile and Auto Components", "INE917I01010"),
    ("TRENT", "Trent Ltd.", "Consumer Services", "INE849A01020"),
    ("BEL", "Bharat Electronics Ltd.", "Capital Goods", "INE263A01024"),
    ("NESTLEIND", "Nestle India Ltd.", "Fast Moving Consumer Goods", "INE239A01024"),
    ("HINDALCO", "Hindalco Industries Ltd.", "Metals & Mining", "INE038A01020"),
    ("GRASIM", "Grasim Industries Ltd.", "Construction Materials", "INE047A01021"),
    ("TECHM", "Tech Mahindra Ltd.", "Information Technology", "INE669C01036"),
    ("SBILIFE", "SBI Life Insurance Company Ltd.", "Financial Services", "INE123W01016"),
    ("DRREDDY", "Dr. Reddy's Laboratories Ltd.", "Healthcare", "INE089A01031"),
    ("CIPLA", "Cipla Ltd.", "Healthcare", "INE059A01026"),
    ("EICHERMOT", "Eicher Motors Ltd.", "Automobile and Auto Components", "INE066A01021"),
    ("APOLLOHOSP", "Apollo Hospitals Enterprise Ltd.", "Healthcare", "INE437A01024"),
    ("TATACONSUM", "Tata Consumer Products Ltd.", "Fast Moving Consumer Goods", "INE192A01025"),
    ("SHRIRAMFIN", "Shriram Finance Ltd.", "Financial Services", "INE721A01013"),
    ("HDFCLIFE", "HDFC Life Insurance Company Ltd.", "Financial Services", "INE795G01014"),
    ("HEROMOTOCO", "Hero MotoCorp Ltd.", "Automobile and Auto Components", "INE158A01026"),
    ("INDUSINDBK", "IndusInd Bank Ltd.", "Financial Services", "INE095A01012"),
    ("ADANIENT", "Adani Enterprises Ltd.", "Metals & Mining", "INE423A01024"),
    ("DIVISLAB", "Divi's Laboratories Ltd.", "Healthcare", "INE361B01024"),
    ("LTIM", "LTIMindtree Ltd.", "Information Technology", "INE214T01019"),
]


def parse_nse_index_csv(text: str) -> List[Dict[str, str]]:
    rows: List[Dict[str, str]] = []
    reader = csv.DictReader(io.StringIO(text.strip()))
    for raw in reader:
        # Normalize column names (handles EQUITY_L.csv headers like ' SERIES', ' ISIN NUMBER', 'NAME OF COMPANY')
        norm = {k.strip().lower(): (v.strip() if isinstance(v, str) else "") for k, v in raw.items() if k}
        symbol = norm.get("symbol", "").upper()
        if not symbol or symbol == "DUMMY" or symbol.startswith("DUMMY"):
            continue
        series = norm.get("series", "EQ").upper()
        if series and series not in ("EQ", "BE", ""):
            continue
        company_name = (
            norm.get("company name")
            or norm.get("name of company")
            or norm.get("company_name")
            or symbol
        )
        isin = norm.get("isin code") or norm.get("isin number") or norm.get("isin") or ""
        industry = norm.get("industry") or ""
        rows.append(
            {
                "symbol": symbol,
                "company_name": company_name,
                "industry": industry,
                "isin": isin,
            }
        )
    return rows


def fetch_universe_constituents(index_code: str, timeout: float = 20.0) -> List[Dict[str, str]]:
    meta = UNIVERSES.get(index_code)
    if not meta:
        raise ValueError(f"Unknown universe: {index_code}")

    url = meta["csv_url"]
    headers = {**HEADERS}
    if "nseindia.com" in url:
        headers["Referer"] = "https://www.nseindia.com/"
    try:
        with httpx.Client(headers=headers, timeout=timeout, follow_redirects=True) as client:
            resp = client.get(url)
            resp.raise_for_status()
            parsed = parse_nse_index_csv(resp.text)
            if parsed:
                logger.info("Fetched %d constituents for %s from NSE", len(parsed), index_code)
                return parsed
    except Exception as exc:
        logger.warning("Failed to fetch %s from %s: %s", index_code, url, exc)

    if index_code in ("NIFTY50", "NIFTY500", "ALL_NSE"):
        logger.warning("Using built-in Nifty 50 fallback constituents for %s", index_code)
        return [
            {"symbol": sym, "company_name": name, "industry": ind, "isin": isin}
            for sym, name, ind, isin in FALLBACK_NIFTY50
        ]
    return []


def fetch_all_constituents(universes: List[str] | None = None) -> Tuple[Dict[str, Dict[str, str]], Dict[str, List[str]]]:
    """
    Returns:
      stocks_map: {symbol: {symbol, company_name, industry, isin}}
      membership: {index_code: [symbols]}
    """
    target_universes = universes or list(UNIVERSES.keys())
    stocks_map: Dict[str, Dict[str, str]] = {}
    membership: Dict[str, List[str]] = {}

    for code in target_universes:
        rows = fetch_universe_constituents(code)
        membership[code] = [r["symbol"] for r in rows]
        for r in rows:
            sym = r["symbol"]
            if sym not in stocks_map:
                stocks_map[sym] = dict(r)
            else:
                # Prefer richer industry & ISIN metadata from Nifty index CSVs
                if r.get("industry") and (not stocks_map[sym].get("industry") or stocks_map[sym]["industry"] == "Other"):
                    stocks_map[sym]["industry"] = r["industry"]
                if not stocks_map[sym].get("isin") and r.get("isin"):
                    stocks_map[sym]["isin"] = r["isin"]

    # Ensure ALL_NSE includes any Nifty index constituent as well, and default blank industry cleanly
    if "ALL_NSE" in membership:
        all_set = set(membership["ALL_NSE"])
        for sym in stocks_map:
            all_set.add(sym)
        membership["ALL_NSE"] = sorted(all_set)

    for info in stocks_map.values():
        if not info.get("industry"):
            info["industry"] = "Other NSE"

    return stocks_map, membership

