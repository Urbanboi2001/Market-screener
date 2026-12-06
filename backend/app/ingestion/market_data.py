import io
import json
import logging
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from typing import Callable, Dict, List, Optional, Tuple

import httpx
import numpy as np
import pandas as pd
import yfinance as yf

from app.config import DATA_DIR, HISTORY_PERIOD, NSE_BHAVCOPY_URL, NSE_PE_URL, UNIVERSES

logger = logging.getLogger(__name__)
FUNDAMENTALS_CACHE_PATH = DATA_DIR / "fundamentals_cache.json"


def load_fundamentals_cache() -> Dict[str, Dict]:
    if FUNDAMENTALS_CACHE_PATH.exists():
        try:
            data = json.loads(FUNDAMENTALS_CACHE_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def save_fundamentals_cache(cache: Dict[str, Dict]) -> None:
    try:
        FUNDAMENTALS_CACHE_PATH.write_text(
            json.dumps(cache, separators=(",", ":"), sort_keys=True), encoding="utf-8"
        )
    except Exception as exc:
        logger.debug("Failed to save fundamentals cache: %s", exc)

NSE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/129.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
    "Referer": "https://www.nseindia.com/",
}


def fetch_benchmark_history(period: str = HISTORY_PERIOD) -> pd.DataFrame:
    """
    Fetch historical daily OHLC for NSE benchmarks (Nifty 500 ^CRSLDX and Nifty 50 ^NSEI).
    Returns DataFrame with columns: index_code, trade_date, open, high, low, close
    """
    records = []
    seen_tickers: Dict[str, pd.DataFrame] = {}

    for index_code, meta in UNIVERSES.items():
        yf_ticker = meta["yf_ticker"]
        if yf_ticker not in seen_tickers:
            try:
                df = yf.download(
                    yf_ticker,
                    period=period,
                    interval="1d",
                    auto_adjust=True,
                    progress=False,
                    threads=False,
                )
                if df is not None and not df.empty:
                    if isinstance(df.columns, pd.MultiIndex):
                        df.columns = df.columns.get_level_values(0)
                    seen_tickers[yf_ticker] = df
                else:
                    seen_tickers[yf_ticker] = pd.DataFrame()
            except Exception as exc:
                logger.warning("Benchmark download failed for %s (%s): %s", index_code, yf_ticker, exc)
                seen_tickers[yf_ticker] = pd.DataFrame()

        df = seen_tickers.get(yf_ticker, pd.DataFrame())
        if df.empty and yf_ticker != "^NSEI" and "^NSEI" in seen_tickers and not seen_tickers["^NSEI"].empty:
            df = seen_tickers["^NSEI"]

        if not df.empty:
            tmp = df[["Open", "High", "Low", "Close"]].dropna(subset=["Close"]).copy()
            tmp["trade_date"] = pd.to_datetime(tmp.index).date
            tmp["index_code"] = index_code
            tmp = tmp.rename(columns={"Open": "open", "High": "high", "Low": "low", "Close": "close"})
            records.append(tmp[["index_code", "trade_date", "open", "high", "low", "close"]])

    if not records:
        return pd.DataFrame(columns=["index_code", "trade_date", "open", "high", "low", "close"])

    return pd.concat(records, ignore_index=True)


def _extract_symbol_frame(df: pd.DataFrame, yf_sym: str, nse_sym: str, multi: bool) -> Optional[pd.DataFrame]:
    try:
        if multi:
            if yf_sym not in df.columns.get_level_values(0):
                return None
            sub = df[yf_sym].copy()
        else:
            sub = df.copy()
            if isinstance(sub.columns, pd.MultiIndex):
                sub.columns = sub.columns.get_level_values(0)

        required = ["Open", "High", "Low", "Close", "Volume"]
        if not all(c in sub.columns for c in required):
            return None

        sub = sub[required].dropna(subset=["Close"])
        if sub.empty:
            return None

        sub["symbol"] = nse_sym
        sub["trade_date"] = pd.to_datetime(sub.index).date
        sub = sub.rename(
            columns={
                "Open": "open",
                "High": "high",
                "Low": "low",
                "Close": "close",
                "Volume": "volume",
            }
        )
        sub["volume"] = pd.to_numeric(sub["volume"], errors="coerce").fillna(0.0)
        sub["close"] = pd.to_numeric(sub["close"], errors="coerce")
        sub = sub.dropna(subset=["close"])
        sub = sub[sub["close"] > 0]
        sub["turnover_cr"] = (sub["close"] * sub["volume"]) / 1e7
        return sub[["symbol", "trade_date", "open", "high", "low", "close", "volume", "turnover_cr"]]
    except Exception:
        return None


def fetch_stock_history_batched(
    symbols: List[str],
    period: str = HISTORY_PERIOD,
    start_date: Optional[date] = None,
    batch_size: int = 50,
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
) -> pd.DataFrame:
    """
    Download split/bonus-adjusted OHLCV for NSE equities via yfinance (.NS suffix) in clean chunks.
    """
    all_frames: List[pd.DataFrame] = []
    total = len(symbols)
    if total == 0:
        return pd.DataFrame(columns=["symbol", "trade_date", "open", "high", "low", "close", "volume", "turnover_cr"])

    for start_idx in range(0, total, batch_size):
        chunk = symbols[start_idx : start_idx + batch_size]
        yf_tickers = [f"{s}.NS" for s in chunk]
        if progress_cb:
            progress_cb(
                start_idx,
                total,
                f"Downloading OHLCV batch {start_idx + 1}-{min(start_idx + batch_size, total)} of {total}...",
            )

        kwargs = {
            "tickers": yf_tickers if len(yf_tickers) > 1 else yf_tickers[0],
            "interval": "1d",
            "auto_adjust": True,
            "group_by": "ticker",
            "progress": False,
            "threads": True,
        }
        if start_date is not None:
            kwargs["start"] = start_date.isoformat()
        else:
            kwargs["period"] = period

        try:
            df = yf.download(**kwargs)
            if df is None or df.empty:
                continue
            is_multi = isinstance(df.columns, pd.MultiIndex) and len(chunk) > 1
            for nse_sym, yf_sym in zip(chunk, yf_tickers):
                frame = _extract_symbol_frame(df, yf_sym, nse_sym, is_multi)
                if frame is not None and not frame.empty:
                    all_frames.append(frame)
        except Exception as exc:
            logger.warning("Batch download failed (%d-%d): %s", start_idx, start_idx + len(chunk), exc)

    if progress_cb:
        progress_cb(total, total, f"Downloaded OHLCV for {len(all_frames)} symbols.")

    if not all_frames:
        return pd.DataFrame(columns=["symbol", "trade_date", "open", "high", "low", "close", "volume", "turnover_cr"])

    combined = pd.concat(all_frames, ignore_index=True)
    combined = combined.drop_duplicates(subset=["symbol", "trade_date"], keep="last")
    return combined


def fetch_nse_bhavcopy(target_date: date) -> Optional[pd.DataFrame]:
    """
    Attempt to download NSE UDiFF CM Bhavcopy CSV.zip for exact NSE EQ EOD turnover & close.
    Returns DataFrame with columns: symbol, trade_date, open, high, low, close, volume, turnover_cr
    or None if unavailable (weekend/holiday/not yet published).
    """
    date_str = target_date.strftime("%Y%m%d")
    url = NSE_BHAVCOPY_URL.format(date_str=date_str)
    try:
        with httpx.Client(headers=NSE_HEADERS, timeout=15.0, follow_redirects=True) as client:
            resp = client.get(url)
            if resp.status_code != 200:
                return None
            with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
                csv_names = [n for n in zf.namelist() if n.lower().endswith(".csv")]
                if not csv_names:
                    return None
                with zf.open(csv_names[0]) as fh:
                    raw = pd.read_csv(fh)

        col_map = {c.strip(): c for c in raw.columns}
        if "SctySrs" in col_map:
            raw = raw[raw[col_map["SctySrs"]].astype(str).str.strip().isin(["EQ", "BE"])]
        elif "SERIES" in col_map:
            raw = raw[raw[col_map["SERIES"]].astype(str).str.strip().isin(["EQ", "BE"])]

        sym_col = col_map.get("TckrSymb") or col_map.get("SYMBOL")
        open_col = col_map.get("OpnPric") or col_map.get("OPEN")
        high_col = col_map.get("HghPric") or col_map.get("HIGH")
        low_col = col_map.get("LwPric") or col_map.get("LOW")
        close_col = col_map.get("ClsPric") or col_map.get("CLOSE")
        vol_col = col_map.get("TtlTradgVol") or col_map.get("TOTTRDQTY")
        val_col = col_map.get("TtlTrfVal") or col_map.get("TOTTRDVAL")

        if not all([sym_col, open_col, high_col, low_col, close_col, vol_col]):
            return None

        out = pd.DataFrame(
            {
                "symbol": raw[sym_col].astype(str).str.strip().str.upper(),
                "trade_date": target_date,
                "open": pd.to_numeric(raw[open_col], errors="coerce"),
                "high": pd.to_numeric(raw[high_col], errors="coerce"),
                "low": pd.to_numeric(raw[low_col], errors="coerce"),
                "close": pd.to_numeric(raw[close_col], errors="coerce"),
                "volume": pd.to_numeric(raw[vol_col], errors="coerce").fillna(0.0),
            }
        )
        if val_col:
            out["turnover_cr"] = pd.to_numeric(raw[val_col], errors="coerce").fillna(0.0) / 1e7
        else:
            out["turnover_cr"] = (out["close"] * out["volume"]) / 1e7

        out = out.dropna(subset=["close"])
        out = out[out["close"] > 0]
        return out
    except Exception as exc:
        logger.debug("NSE Bhavcopy unavailable for %s: %s", target_date, exc)
        return None


def fetch_nse_pe_ratios(max_lookback_days: int = 7) -> Dict[str, float]:
    """
    Fetch official NSE daily P/E ratios from NSE's PE_ddmmyy.csv archive.
    Prefers SYMBOL P/E and falls back to ADJUSTED P/E when SYMBOL P/E is missing.
    """
    today_dt = date.today()
    with httpx.Client(headers=NSE_HEADERS, timeout=15.0, follow_redirects=True) as client:
        for offset in range(0, max_lookback_days + 1):
            candidate = today_dt - timedelta(days=offset)
            if candidate.weekday() >= 5:
                continue
            date_str = candidate.strftime("%d%m%y")
            url = NSE_PE_URL.format(date_str=date_str)
            try:
                resp = client.get(url)
                if resp.status_code != 200 or "SYMBOL" not in resp.text[:120]:
                    continue
                raw = pd.read_csv(io.StringIO(resp.text))
                col_map = {c.strip().upper(): c for c in raw.columns}
                sym_col = col_map.get("SYMBOL")
                sym_pe_col = col_map.get("SYMBOL P/E")
                adj_pe_col = col_map.get("ADJUSTED P/E")
                if not sym_col:
                    continue

                pe_map: Dict[str, float] = {}
                # Vectorized parsing handles column names with spaces/slashes cleanly
                syms = raw[sym_col].astype(str).str.strip().str.upper()
                sym_pe = (
                    pd.to_numeric(raw[sym_pe_col], errors="coerce")
                    if sym_pe_col
                    else pd.Series(np.nan, index=raw.index)
                )
                adj_pe = (
                    pd.to_numeric(raw[adj_pe_col], errors="coerce")
                    if adj_pe_col
                    else pd.Series(np.nan, index=raw.index)
                )
                chosen = sym_pe.where(sym_pe.notna() & (sym_pe > 0), adj_pe)
                for s, val in zip(syms, chosen):
                    if s and pd.notna(val) and np.isfinite(float(val)) and float(val) > 0:
                        pe_map[s] = round(float(val), 2)

                if pe_map:
                    logger.info("Fetched NSE P/E ratios (%s) for %d symbols", candidate, len(pe_map))
                    return pe_map
            except Exception as exc:
                logger.debug("NSE P/E CSV unavailable for %s: %s", candidate, exc)
    return {}


def _fetch_single_fundamental(symbol: str) -> Tuple[str, Optional[float], Optional[float], Optional[str]]:
    """
    Fetch shares_outstanding, market_cap_cr, sector from yfinance fast_info (fast, low overhead).
    """
    try:
        ticker = yf.Ticker(f"{symbol}.NS")
        fi = ticker.fast_info
        shares = fi.get("shares") if hasattr(fi, "get") else getattr(fi, "shares", None)
        mcap = fi.get("market_cap") if hasattr(fi, "get") else getattr(fi, "market_cap", None)
        last_price = fi.get("last_price") if hasattr(fi, "get") else getattr(fi, "last_price", None)

        mcap_cr: Optional[float] = None
        shares_val: Optional[float] = None

        if shares and np.isfinite(float(shares)) and float(shares) > 0:
            shares_val = float(shares)
        if mcap and np.isfinite(float(mcap)) and float(mcap) > 0:
            mcap_cr = float(mcap) / 1e7
        elif shares_val and last_price and float(last_price) > 0:
            mcap_cr = (shares_val * float(last_price)) / 1e7

        if not shares_val and mcap_cr and last_price and float(last_price) > 0:
            shares_val = (mcap_cr * 1e7) / float(last_price)

        return symbol, shares_val, mcap_cr, None
    except Exception:
        return symbol, None, None, None


def fetch_fundamentals_parallel(
    symbols: List[str],
    max_workers: int = 12,
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
) -> Dict[str, Dict[str, Optional[float]]]:
    """
    Concurrently fetch shares_outstanding & market_cap_cr for symbols needing fundamental refresh.
    """
    results: Dict[str, Dict[str, Optional[float]]] = {}
    total = len(symbols)
    if total == 0:
        return results

    completed = 0
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        future_map = {pool.submit(_fetch_single_fundamental, sym): sym for sym in symbols}
        for fut in as_completed(future_map):
            sym, shares, mcap_cr, sector = fut.result()
            if shares is not None or mcap_cr is not None:
                results[sym] = {
                    "shares_outstanding": shares,
                    "market_cap_cr": mcap_cr,
                    "sector": sector,
                }
            completed += 1
            if progress_cb and (completed % 25 == 0 or completed == total):
                progress_cb(
                    completed,
                    total,
                    f"Fetched market cap & share counts for {completed}/{total} stocks...",
                )
    return results

