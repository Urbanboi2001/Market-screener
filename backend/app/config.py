from pathlib import Path
from typing import Dict

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "market_screener.duckdb"

# NSE universes supported in the Market Health dashboard & screener
UNIVERSES: Dict[str, Dict[str, str]] = {
    "ALL_NSE": {
        "label": "All NSE",
        "csv_url": "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
        "yf_ticker": "^CRSLDX",
    },
    "NIFTY500": {
        "label": "Nifty 500",
        "csv_url": "https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv",
        "yf_ticker": "^CRSLDX",
    },
    "NIFTY50": {
        "label": "Nifty 50",
        "csv_url": "https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv",
        "yf_ticker": "^NSEI",
    },
    "NIFTYMID150": {
        "label": "Nifty Midcap 150",
        "csv_url": "https://www.niftyindices.com/IndexConstituent/ind_niftymidcap150list.csv",
        "yf_ticker": "^CRSLDX",
    },
    "NIFTYSML250": {
        "label": "Nifty Smallcap 250",
        "csv_url": "https://www.niftyindices.com/IndexConstituent/ind_niftysmallcap250list.csv",
        "yf_ticker": "^CRSLDX",
    },
}

DEFAULT_UNIVERSE = "NIFTY500"
DEFAULT_SCREENER_UNIVERSE = "ALL_NSE"

# History backfill depth (needs >= 252 trading days + 200 DMA warmup = ~460 trading days ~ 2y)
HISTORY_PERIOD = "2y"

# Fundamentals refresh TTL in days (cached in data/fundamentals_cache.json)
FUNDAMENTALS_TTL_DAYS = 14

# NSE Bhavcopy UDiFF URL template: YYYYMMDD
NSE_BHAVCOPY_URL = (
    "https://nsearchives.nseindia.com/content/cm/"
    "BhavCopy_NSE_CM_0_0_0_{date_str}_F_0000.csv.zip"
)

# NSE daily P/E ratio CSV URL template: ddmmyy
NSE_PE_URL = (
    "https://nsearchives.nseindia.com/content/equities/peDetail/"
    "PE_{date_str}.csv"
)
