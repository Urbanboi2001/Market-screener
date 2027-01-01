"""
Exports precomputed NSE Market Health, Today's Action, Stock Screener,
Industries, Groww slugs, and per-stock chart JSON files into
`frontend/public/data/` for 100% free static hosting on Vercel + GitHub Actions.
"""

import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

from app.config import BASE_DIR, UNIVERSES
from app.db import get_connection, get_latest_complete_trade_date
from app.ingestion.groww import resolve_groww_slug
from app.ingestion.quarterly import load_quarterly_cache
from app.routers.industries import get_industries_overview
from app.routers.market_health import get_market_health, get_todays_action
from app.routers.utils import clean_int, clean_num

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

OUT_DIR = BASE_DIR / "frontend" / "public" / "data"
STOCKS_DIR = OUT_DIR / "stocks"


def _write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")


def _resolve_all_groww_slugs(rows: List[tuple], max_workers: int = 20) -> Dict[str, str]:
    slugs: Dict[str, str] = {}
    total = len(rows)
    logger.info("Resolving Groww chart slugs for %d NSE stocks (cached slugs are instant)...", total)
    completed = 0
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futs = {
            pool.submit(resolve_groww_slug, sym, isin, company_name): sym
            for sym, company_name, isin in rows
        }
        for fut in as_completed(futs):
            sym = futs[fut]
            try:
                slugs[sym] = fut.result()
            except Exception:
                slugs[sym] = sym.lower()
            completed += 1
            if completed % 100 == 0 or completed == total:
                logger.info("Groww slugs resolved: %d/%d", completed, total)
    return dict(sorted(slugs.items()))


def export_all_static_data() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    STOCKS_DIR.mkdir(parents=True, exist_ok=True)

    con = get_connection()
    try:
        latest_date = get_latest_complete_trade_date(con)
        if latest_date is None:
            raise RuntimeError("DuckDB has no daily_metrics. Run `python sync_cli.py --mode full` first.")

        # 1. Market Health (full 1Y window; frontend slices 3M / 6M / 1Y) & Today's Action & Industries
        for uni in UNIVERSES.keys():
            logger.info("Exporting Market Health, Today's Action & Industries for %s...", uni)
            health = get_market_health(universe=uni, range_period="1Y")
            _write_json(OUT_DIR / f"market-health-{uni}.json", health)

            action = get_todays_action(universe=uni, limit=12)
            _write_json(OUT_DIR / f"todays-action-{uni}.json", action)

            industries = get_industries_overview(universe=uni)
            _write_json(OUT_DIR / f"industries-{uni}.json", industries)

        # 2. Index membership map: symbol -> [NIFTY500, NIFTY50, ...]
        ic_rows = con.execute("SELECT symbol, index_code FROM index_constituents").fetchall()
        sym_indices: Dict[str, List[str]] = {}
        for sym, idx_code in ic_rows:
            sym_indices.setdefault(sym, []).append(idx_code)

        # 3. Resolve Groww slugs for all active symbols
        stock_meta_rows = con.execute(
            """
            SELECT DISTINCT s.symbol, s.company_name, s.isin
            FROM stocks s
            JOIN daily_metrics m ON s.symbol = m.symbol AND m.trade_date = ?
            ORDER BY s.symbol
            """,
            [latest_date],
        ).fetchall()
        groww_slugs = _resolve_all_groww_slugs(stock_meta_rows)
        _write_json(OUT_DIR / "groww-slugs.json", groww_slugs)

        # 4. Full Screener dataset (latest trade date for all loaded NSE stocks)
        logger.info("Exporting full NSE Screener snapshot...")
        q_cache = load_quarterly_cache()
        screener_df = con.execute(
            """
            SELECT
                m.symbol,
                s.company_name,
                s.industry,
                s.isin,
                m.close,
                m.pct_change_1d,
                m.rs_rating,
                m.rs_3m_rating,
                m.rs_3m_crossed_75_10d,
                m.mansfield_rs,
                m.market_cap_cr,
                s.pe_ratio,
                s.pat_qoq_q1,
                s.pat_qoq_q2,
                s.pat_qoq_2q_min,
                s.rev_qoq_q1,
                s.pat_yoy_q1,
                s.pat_yoy_q2,
                s.pat_yoy_2q_min,
                s.rev_yoy_q1,
                s.eps_q1,
                s.eps_qoq_q1,
                s.eps_yoy_q1,
                s.latest_quarter,
                m.dma_20,
                m.dma_50,
                m.ema_50,
                m.dma_100,
                m.dma_150,
                m.dma_200,
                m.dist_dma_200_pct,
                m.dma_200_rising,
                m.avg_turnover_20_cr,
                m.turnover_cr,
                m.vol_ratio_20,
                m.ret_1m,
                m.ret_3m,
                m.ret_6m,
                m.ret_1y,
                m.high_52w,
                m.pct_from_52w_high,
                m.is_new_high_1y,
                m.is_up_4pct_vol,
                m.is_breakout,
                m.is_leader_slipping
            FROM daily_metrics m
            JOIN stocks s ON m.symbol = s.symbol
            WHERE m.trade_date = ?
            ORDER BY m.rs_rating DESC NULLS LAST, m.symbol ASC
            """,
            [latest_date],
        ).fetchdf()

        industries_list = sorted(
            {str(x) for x in screener_df["industry"].dropna().unique() if str(x).strip()}
        )

        screener_items = []
        summary_by_sym = {}
        for r in screener_df.itertuples(index=False):
            item = {
                "symbol": r.symbol,
                "company_name": r.company_name,
                "industry": r.industry,
                "indices": sorted(sym_indices.get(r.symbol, [])),
                "groww_slug": groww_slugs.get(r.symbol, r.symbol.lower()),
                "close": clean_num(r.close, 2),
                "pct_change_1d": clean_num(r.pct_change_1d, 2),
                "rs_rating": clean_int(r.rs_rating),
                "rs_3m_rating": clean_int(r.rs_3m_rating),
                "rs_3m_crossed_75_10d": bool(r.rs_3m_crossed_75_10d) if r.rs_3m_crossed_75_10d is not None else False,
                "mansfield_rs": clean_num(r.mansfield_rs, 2),
                "market_cap_cr": clean_num(r.market_cap_cr, 1),
                "pe_ratio": clean_num(r.pe_ratio, 2),
                "pat_qoq_q1": clean_num(r.pat_qoq_q1, 1),
                "pat_qoq_q2": clean_num(r.pat_qoq_q2, 1),
                "pat_qoq_2q_min": clean_num(r.pat_qoq_2q_min, 1),
                "rev_qoq_q1": clean_num(r.rev_qoq_q1, 1),
                "pat_yoy_q1": clean_num(r.pat_yoy_q1, 1),
                "pat_yoy_q2": clean_num(r.pat_yoy_q2, 1),
                "pat_yoy_2q_min": clean_num(r.pat_yoy_2q_min, 1),
                "rev_yoy_q1": clean_num(r.rev_yoy_q1, 1),
                "eps_q1": clean_num(r.eps_q1, 2),
                "eps_qoq_q1": clean_num(r.eps_qoq_q1, 1),
                "eps_yoy_q1": clean_num(r.eps_yoy_q1, 1),
                "latest_quarter": r.latest_quarter if isinstance(r.latest_quarter, str) else None,
                "dma_20": clean_num(r.dma_20, 2),
                "dma_50": clean_num(r.dma_50, 2),
                "dma_150": clean_num(r.dma_150, 2),
                "dma_200": clean_num(r.dma_200, 2),
                "dist_dma_200_pct": clean_num(r.dist_dma_200_pct, 2),
                "dma_200_rising": bool(r.dma_200_rising) if r.dma_200_rising is not None else False,
                "avg_turnover_20_cr": clean_num(r.avg_turnover_20_cr, 2),
                "turnover_cr": clean_num(r.turnover_cr, 2),
                "vol_ratio_20": clean_num(r.vol_ratio_20, 2),
                "ret_1m": clean_num(r.ret_1m, 1),
                "ret_3m": clean_num(r.ret_3m, 1),
                "ret_6m": clean_num(r.ret_6m, 1),
                "ret_1y": clean_num(r.ret_1y, 1),
                "pct_from_52w_high": clean_num(r.pct_from_52w_high, 1),
                "is_new_high_1y": bool(r.is_new_high_1y),
                "is_up_4pct_vol": bool(r.is_up_4pct_vol),
                "is_breakout": bool(r.is_breakout),
                "is_leader_slipping": bool(r.is_leader_slipping),
            }
            screener_items.append(item)
            summary_by_sym[r.symbol] = {
                "symbol": r.symbol,
                "company_name": r.company_name,
                "isin": r.isin,
                "industry": r.industry,
                "indices": sorted(sym_indices.get(r.symbol, [])),
                "summary": {
                    "close": clean_num(r.close, 2),
                    "pct_change_1d": clean_num(r.pct_change_1d, 2),
                    "rs_rating": clean_int(r.rs_rating),
                    "rs_3m_rating": clean_int(r.rs_3m_rating),
                    "mansfield_rs": clean_num(r.mansfield_rs, 2),
                    "market_cap_cr": clean_num(r.market_cap_cr, 1),
                    "pe_ratio": clean_num(r.pe_ratio, 2),
                    "pat_qoq_q1": clean_num(r.pat_qoq_q1, 1),
                    "pat_qoq_q2": clean_num(r.pat_qoq_q2, 1),
                    "pat_qoq_2q_min": clean_num(r.pat_qoq_2q_min, 1),
                    "rev_qoq_q1": clean_num(r.rev_qoq_q1, 1),
                    "pat_yoy_q1": clean_num(r.pat_yoy_q1, 1),
                    "pat_yoy_q2": clean_num(r.pat_yoy_q2, 1),
                    "pat_yoy_2q_min": clean_num(r.pat_yoy_2q_min, 1),
                    "rev_yoy_q1": clean_num(r.rev_yoy_q1, 1),
                    "eps_q1": clean_num(r.eps_q1, 2),
                    "eps_qoq_q1": clean_num(r.eps_qoq_q1, 1),
                    "eps_yoy_q1": clean_num(r.eps_yoy_q1, 1),
                    "latest_quarter": r.latest_quarter if isinstance(r.latest_quarter, str) else None,
                    "dma_20": clean_num(r.dma_20, 2),
                    "dma_50": clean_num(r.dma_50, 2),
                    "ema_50": clean_num(r.ema_50, 2),
                    "dma_100": clean_num(r.dma_100, 2),
                    "dma_150": clean_num(r.dma_150, 2),
                    "dma_200": clean_num(r.dma_200, 2),
                    "dist_dma_200_pct": clean_num(r.dist_dma_200_pct, 2),
                    "dma_200_rising": bool(r.dma_200_rising) if r.dma_200_rising is not None else False,
                    "avg_turnover_20_cr": clean_num(r.avg_turnover_20_cr, 2),
                    "turnover_cr": clean_num(r.turnover_cr, 2),
                    "vol_ratio_20": clean_num(r.vol_ratio_20, 2),
                    "ret_1m": clean_num(r.ret_1m, 1),
                    "ret_3m": clean_num(r.ret_3m, 1),
                    "ret_6m": clean_num(r.ret_6m, 1),
                    "ret_1y": clean_num(r.ret_1y, 1),
                    "high_52w": clean_num(r.high_52w, 2),
                    "pct_from_52w_high": clean_num(r.pct_from_52w_high, 1),
                },
            }

        _write_json(
            OUT_DIR / "screener.json",
            {
                "latest_date": str(latest_date)[:10],
                "industries": industries_list,
                "items": screener_items,
            },
        )

        # 5. Per-stock 1Y chart series (compact OHLCV + indicators, loaded lazily by StockDetailDrawer)
        logger.info("Exporting per-stock 1Y OHLCV chart JSON files for %d symbols...", len(summary_by_sym))
        hist_df = con.execute(
            """
            WITH ranked AS (
                SELECT
                    p.symbol,
                    p.trade_date,
                    p.open,
                    p.high,
                    p.low,
                    p.close,
                    p.volume,
                    m.dma_50,
                    m.dma_200,
                    m.rs_rating,
                    m.rs_3m_rating,
                    m.mansfield_rs,
                    ROW_NUMBER() OVER (PARTITION BY p.symbol ORDER BY p.trade_date DESC) AS rn
                FROM daily_prices p
                LEFT JOIN daily_metrics m ON p.symbol = m.symbol AND p.trade_date = m.trade_date
            )
            SELECT
                symbol, trade_date, open, high, low, close, volume,
                dma_50, dma_200, rs_rating, rs_3m_rating, mansfield_rs
            FROM ranked
            WHERE rn <= 300
            ORDER BY symbol ASC, trade_date ASC
            """
        ).fetchdf()

        # Clear stale stock json files
        for old_f in STOCKS_DIR.glob("*.json"):
            old_f.unlink()

        exported_count = 0
        for sym, grp in hist_df.groupby("symbol", sort=False):
            meta = summary_by_sym.get(str(sym))
            if not meta:
                continue
            series = [
                {
                    "date": str(r.trade_date)[:10],
                    "o": clean_num(r.open, 2),
                    "h": clean_num(r.high, 2),
                    "l": clean_num(r.low, 2),
                    "close": clean_num(r.close, 2),
                    "v": clean_int(r.volume),
                    "dma_50": clean_num(r.dma_50, 2),
                    "dma_200": clean_num(r.dma_200, 2),
                    "rs_rating": clean_int(r.rs_rating),
                    "rs_3m_rating": clean_int(r.rs_3m_rating),
                    "mansfield_rs": clean_num(r.mansfield_rs, 2),
                }
                for r in grp.itertuples(index=False)
            ]
            q_entry = q_cache.get(str(sym))
            q_list = q_entry.get("quarters", [])[-8:] if q_entry else []
            has_full_enriched = (
                bool(q_entry)
                and q_entry.get("source") == "screener"
                and q_entry.get("schema_v", 0) >= 3
                and len(q_list) >= 8
                and any(item.get("eps") is not None for item in q_list)
            )
            payload = {
                **meta,
                "in_watchlist": False,
                "latest_date": str(latest_date)[:10],
                "series": series,
                **({"quarters": q_list} if has_full_enriched else {}),
            }
            # Filename uses exact uppercase symbol (URL-safe on NSE except '&' which works on Linux/Windows/Vercel)
            _write_json(STOCKS_DIR / f"{sym}.json", payload)
            exported_count += 1

        # 5b. Historical RS Scan / Backtest dataset (weekly snapshots across available DuckDB history)
        logger.info("Exporting weekly historical RS scan dataset (history-scan.json)...")
        _export_history_scan_from_db(con, latest_date)

        # 6. Meta summary
        _write_json(
            OUT_DIR / "meta.json",
            {
                "latest_trade_date": str(latest_date)[:10],
                "symbols_available": len(screener_items),
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "universes": list(UNIVERSES.keys()),
            },
        )
        logger.info(
            "Static export complete: %d screener stocks, %d stock charts written to %s",
            len(screener_items),
            exported_count,
            OUT_DIR,
        )
    finally:
        con.close()


def _export_history_scan_from_db(con, latest_date) -> None:
    """
    Exports `frontend/public/data/history-scan.json` with weekly trading-date
    snapshots (last trading day of each ISO week + latest_date) so users can
    run historical RS scans between any two dates and verify forward returns,
    max gain, max drawdown, and benchmark alpha without look-ahead bias.
    """
    date_rows = con.execute(
        """
        SELECT trade_date, COUNT(*) AS cnt
        FROM daily_metrics
        WHERE rs_3m_rating IS NOT NULL
        GROUP BY trade_date
        HAVING COUNT(*) >= 300
        ORDER BY trade_date ASC
        """
    ).fetchall()

    if not date_rows:
        logger.warning("No complete historical dates with rs_3m_rating found; skipping history-scan.json")
        return

    # Pick last trading day of each ISO (year, week), always including latest_date
    week_last: Dict[tuple, object] = {}
    for d, _cnt in date_rows:
        iso = d.isocalendar()
        week_last[(iso[0], iso[1])] = d
    snap_dates = sorted(set(week_last.values()))
    if latest_date not in snap_dates and any(d == latest_date for d, _ in date_rows):
        snap_dates.append(latest_date)
        snap_dates.sort()

    snap_strs = [str(d)[:10] for d in snap_dates]
    snap_idx_map = {ds: i for i, ds in enumerate(snap_strs)}
    n_snaps = len(snap_strs)

    # Benchmark closes aligned to snap_dates for each universe
    benchmarks: Dict[str, List[object]] = {}
    for uni in UNIVERSES.keys():
        bench_rows = con.execute(
            """
            SELECT trade_date, close
            FROM benchmark_prices
            WHERE index_code = ?
            ORDER BY trade_date ASC
            """,
            [uni],
        ).fetchall()
        if not bench_rows:
            bench_rows = con.execute(
                """
                SELECT trade_date, close
                FROM benchmark_prices
                WHERE index_code = 'NIFTY500'
                ORDER BY trade_date ASC
                """
            ).fetchall()
        b_list = [(str(d)[:10], clean_num(c, 2)) for d, c in bench_rows if c is not None]
        aligned: List[object] = []
        bi = 0
        last_val = None
        for ds in snap_strs:
            while bi < len(b_list) and b_list[bi][0] <= ds:
                last_val = b_list[bi][1]
                bi += 1
            aligned.append(last_val)
        benchmarks[uni] = aligned

    # Fetch daily prices between first and last snap date to compute intra-week high/low
    first_d = snap_dates[0]
    last_d = snap_dates[-1]
    hl_rows = con.execute(
        """
        SELECT symbol, trade_date, high, low, close
        FROM daily_prices
        WHERE trade_date >= ? AND trade_date <= ?
        ORDER BY symbol ASC, trade_date ASC
        """,
        [first_d, last_d],
    ).fetchall()

    # Map each trading date to its next-or-equal snapshot bucket index
    # (period hi/lo for snapshot i covers dates strictly after snap_dates[i-1] up to snap_dates[i])
    import bisect

    period_hi: Dict[str, Dict[int, float]] = {}
    period_lo: Dict[str, Dict[int, float]] = {}
    for sym, td, hi, lo, cl in hl_rows:
        ds = str(td)[:10]
        idx = bisect.bisect_left(snap_strs, ds)
        if idx >= n_snaps:
            continue
        hv = hi if (hi is not None and hi > 0) else cl
        lv = lo if (lo is not None and lo > 0) else cl
        if hv is not None:
            d_hi = period_hi.setdefault(sym, {})
            prev = d_hi.get(idx)
            if prev is None or hv > prev:
                d_hi[idx] = float(hv)
        if lv is not None:
            d_lo = period_lo.setdefault(sym, {})
            prev = d_lo.get(idx)
            if prev is None or lv < prev:
                d_lo[idx] = float(lv)

    # Fetch metrics strictly on the selected weekly snapshot dates
    placeholders = ",".join(["?"] * len(snap_dates))
    m_df = con.execute(
        f"""
        SELECT
            symbol,
            trade_date,
            close,
            rs_rating,
            rs_3m_rating,
            rs_3m_crossed_75_10d,
            mansfield_rs,
            dist_dma_200_pct,
            avg_turnover_20_cr,
            dma_50,
            dma_150,
            dma_200,
            dma_200_rising,
            is_new_high_1y,
            is_breakout,
            is_up_4pct_vol,
            is_leader_slipping
        FROM daily_metrics
        WHERE trade_date IN ({placeholders})
        ORDER BY symbol ASC, trade_date ASC
        """,
        snap_dates,
    ).fetchdf()

    stocks_map: Dict[str, object] = {}
    for sym, grp in m_df.groupby("symbol", sort=False):
        sym_str = str(sym)
        by_idx = {}
        for r in grp.itertuples(index=False):
            ds = str(r.trade_date)[:10]
            idx = snap_idx_map.get(ds)
            if idx is not None:
                by_idx[idx] = r
        if not by_idx:
            continue
        start_i = min(by_idx.keys())
        end_i = max(by_idx.keys())
        c_arr, hi_arr, lo_arr, rs_arr, r3_arr, m_arr, d_arr, t_arr, f_arr = (
            [], [], [], [], [], [], [], [], []
        )
        sym_hi = period_hi.get(sym_str, {})
        sym_lo = period_lo.get(sym_str, {})
        for idx in range(start_i, end_i + 1):
            r = by_idx.get(idx)
            if r is None:
                c_arr.append(None)
                hi_arr.append(None)
                lo_arr.append(None)
                rs_arr.append(None)
                r3_arr.append(None)
                m_arr.append(None)
                d_arr.append(None)
                t_arr.append(None)
                f_arr.append(0)
                continue
            cl = clean_num(r.close, 2)
            c_arr.append(cl)
            hi_arr.append(clean_num(sym_hi.get(idx, cl), 2))
            lo_arr.append(clean_num(sym_lo.get(idx, cl), 2))
            rs_arr.append(clean_int(r.rs_rating))
            r3_arr.append(clean_int(r.rs_3m_rating))
            m_arr.append(clean_num(r.mansfield_rs, 1))
            d_arr.append(clean_num(r.dist_dma_200_pct, 1))
            t_arr.append(clean_num(r.avg_turnover_20_cr, 1))

            d200_rising = bool(r.dma_200_rising) if r.dma_200_rising is not None else False
            stage2 = (
                r.close is not None
                and r.dma_50 is not None
                and r.dma_150 is not None
                and r.dma_200 is not None
                and r.close > r.dma_50
                and r.dma_50 > r.dma_150
                and r.dma_150 > r.dma_200
                and d200_rising
            )
            flags = 0
            if d200_rising:
                flags |= 1
            if stage2:
                flags |= 2
            if bool(r.is_new_high_1y):
                flags |= 4
            if bool(r.is_breakout):
                flags |= 8
            if bool(r.is_up_4pct_vol):
                flags |= 16
            if bool(r.is_leader_slipping):
                flags |= 32
            if bool(r.rs_3m_crossed_75_10d) if r.rs_3m_crossed_75_10d is not None else False:
                flags |= 64
            f_arr.append(flags)

        stocks_map[sym_str] = {
            "s": start_i,
            "c": c_arr,
            "hi": hi_arr,
            "lo": lo_arr,
            "rs": rs_arr,
            "r3": r3_arr,
            "m": m_arr,
            "d": d_arr,
            "t": t_arr,
            "f": f_arr,
        }

    _write_json(
        OUT_DIR / "history-scan.json",
        {
            "dates": snap_strs,
            "benchmarks": benchmarks,
            "stocks": stocks_map,
        },
    )
    logger.info(
        "Exported history-scan.json: %d weekly snapshots (%s -> %s), %d symbols",
        len(snap_strs),
        snap_strs[0],
        snap_strs[-1],
        len(stocks_map),
    )


if __name__ == "__main__":
    export_all_static_data()

