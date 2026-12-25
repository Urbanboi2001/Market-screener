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
                    m.mansfield_rs,
                    ROW_NUMBER() OVER (PARTITION BY p.symbol ORDER BY p.trade_date DESC) AS rn
                FROM daily_prices p
                LEFT JOIN daily_metrics m ON p.symbol = m.symbol AND p.trade_date = m.trade_date
            )
            SELECT symbol, trade_date, open, high, low, close, volume, dma_50, dma_200, mansfield_rs
            FROM ranked
            WHERE rn <= 260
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


if __name__ == "__main__":
    export_all_static_data()

