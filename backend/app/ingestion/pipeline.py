import logging
import threading
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional

import pandas as pd

from app.analytics.breadth import compute_all_universes_breadth
from app.analytics.indicators import compute_daily_metrics
from app.config import FUNDAMENTALS_TTL_DAYS, HISTORY_PERIOD, UNIVERSES
from app.db import get_connection, init_db
from app.ingestion.constituents import fetch_all_constituents
from app.ingestion.market_data import (
    fetch_benchmark_history,
    fetch_fundamentals_parallel,
    fetch_nse_bhavcopy,
    fetch_nse_pe_ratios,
    fetch_stock_history_batched,
    load_fundamentals_cache,
    save_fundamentals_cache,
)
from app.ingestion.quarterly import load_quarterly_cache, refresh_quarterly_cache_batch

logger = logging.getLogger(__name__)


class SyncState:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.running: bool = False
        self.stage: str = "idle"
        self.percent: int = 0
        self.message: str = "Ready"
        self.last_error: Optional[str] = None
        self.started_at: Optional[str] = None
        self.finished_at: Optional[str] = None

    def update(
        self,
        *,
        running: Optional[bool] = None,
        stage: Optional[str] = None,
        percent: Optional[int] = None,
        message: Optional[str] = None,
        last_error: Optional[str] = None,
    ) -> None:
        with self._lock:
            if running is not None:
                self.running = running
            if stage is not None:
                self.stage = stage
            if percent is not None:
                self.percent = percent
            if message is not None:
                self.message = message
            if last_error is not None:
                self.last_error = last_error

    def snapshot(self) -> Dict:
        with self._lock:
            return {
                "running": self.running,
                "stage": self.stage,
                "percent": self.percent,
                "message": self.message,
                "last_error": self.last_error,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
            }


sync_state = SyncState()


def run_sync_pipeline(mode: str = "auto", max_symbols: Optional[int] = None) -> Dict:
    """
    End-to-end NSE ingestion & analytics recomputation pipeline.
    mode:
      - 'auto': full backfill if DB empty, otherwise incremental update
      - 'full': full 2-year backfill + fundamentals refresh
      - 'recompute': recompute daily_metrics & market_breadth_daily from stored prices
    """
    if sync_state.running:
        return {"status": "already_running", **sync_state.snapshot()}

    init_db()
    sync_state.started_at = datetime.now().isoformat()
    sync_state.finished_at = None
    sync_state.update(running=True, stage="starting", percent=2, message="Initializing sync...", last_error="")

    con = get_connection()
    run_id = None
    try:
        next_id = con.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM sync_runs").fetchone()[0]
        run_id = int(next_id)
        con.execute(
            "INSERT INTO sync_runs (id, started_at, status, mode, message) VALUES (?, ?, ?, ?, ?)",
            [run_id, datetime.now(), "running", mode, "Sync started"],
        )

        # Check existing state
        existing_price_rows = con.execute("SELECT COUNT(*) FROM daily_prices").fetchone()[0]
        latest_stored_date = con.execute("SELECT MAX(trade_date) FROM daily_prices").fetchone()[0]
        effective_mode = mode
        if mode == "auto":
            effective_mode = "full" if existing_price_rows < 1000 else "incremental"

        if effective_mode != "recompute":
            # 1. Fetch NSE index constituents
            sync_state.update(stage="constituents", percent=6, message="Fetching NSE index constituents...")
            stocks_map, membership = fetch_all_constituents(list(UNIVERSES.keys()))
            symbols = sorted(stocks_map.keys())
            if max_symbols:
                symbols = symbols[:max_symbols]
                stocks_map = {s: stocks_map[s] for s in symbols}
                membership = {k: [s for s in v if s in stocks_map] for k, v in membership.items()}

            # Upsert stocks metadata (preserving existing shares_outstanding / market_cap_cr)
            for sym, info in stocks_map.items():
                con.execute(
                    """
                    INSERT INTO stocks (symbol, company_name, isin, industry)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT (symbol) DO UPDATE SET
                        company_name = excluded.company_name,
                        isin = COALESCE(NULLIF(excluded.isin, ''), stocks.isin),
                        industry = COALESCE(NULLIF(excluded.industry, ''), stocks.industry)
                    """,
                    [sym, info["company_name"], info.get("isin", ""), info.get("industry", "Other")],
                )

            # Replace index_constituents cleanly
            con.execute("DELETE FROM index_constituents")
            ic_rows = [(idx, sym) for idx, syms in membership.items() for sym in syms]
            if ic_rows:
                ic_df = pd.DataFrame(ic_rows, columns=["index_code", "symbol"])
                con.register("tmp_ic", ic_df)
                con.execute("INSERT INTO index_constituents SELECT index_code, symbol FROM tmp_ic")
                con.unregister("tmp_ic")

            # 2. Fetch Benchmark history (Nifty 500 & Nifty 50)
            sync_state.update(stage="benchmarks", percent=12, message="Downloading Nifty 500 & Nifty 50 benchmarks...")
            bench_df = fetch_benchmark_history(period=HISTORY_PERIOD)
            if not bench_df.empty:
                con.register("tmp_bench", bench_df)
                con.execute(
                    """
                    INSERT OR REPLACE INTO benchmark_prices
                    SELECT index_code, trade_date, open, high, low, close FROM tmp_bench
                    """
                )
                con.unregister("tmp_bench")

            # 3. Fetch Stock OHLCV history
            start_dt: Optional[date] = None
            if effective_mode == "incremental" and latest_stored_date is not None:
                # Re-pull last 10 calendar days for overlap + corporate action check
                start_dt = latest_stored_date - timedelta(days=10)

            def _ohlcv_progress(done: int, total: int, msg: str) -> None:
                pct = 15 + int((done / max(1, total)) * 45)
                sync_state.update(stage="prices", percent=pct, message=msg)

            prices_df = fetch_stock_history_batched(
                symbols=symbols,
                period=HISTORY_PERIOD,
                start_date=start_dt,
                batch_size=100,
                progress_cb=_ohlcv_progress,
            )

            if not prices_df.empty:
                con.register("tmp_prices", prices_df)
                con.execute(
                    """
                    INSERT OR REPLACE INTO daily_prices
                    SELECT symbol, trade_date, open, high, low, close, volume, turnover_cr
                    FROM tmp_prices
                    """
                )
                con.unregister("tmp_prices")

            # Overlay/insert latest NSE Bhavcopy EOD prices & exact turnover if available
            sync_state.update(stage="bhavcopy", percent=62, message="Fetching NSE EOD Bhavcopy for authoritative prices & turnover...")
            today_dt = date.today()
            for offset in range(0, 5):
                candidate = today_dt - timedelta(days=offset)
                if candidate.weekday() >= 5:
                    continue
                bhav = fetch_nse_bhavcopy(candidate)
                if bhav is not None and not bhav.empty:
                    bhav = bhav[bhav["symbol"].isin(stocks_map)].drop_duplicates(subset=["symbol"], keep="last")
                    if not bhav.empty:
                        con.register("tmp_bhav", bhav)
                        # Guard against unadjusted corporate-action split spikes (>30% single-day jump vs prior close)
                        con.execute(
                            """
                            INSERT OR REPLACE INTO daily_prices
                            SELECT
                                b.symbol,
                                b.trade_date,
                                b.open,
                                b.high,
                                b.low,
                                b.close,
                                b.volume,
                                b.turnover_cr
                            FROM tmp_bhav b
                            LEFT JOIN (
                                SELECT symbol, close AS prev_close
                                FROM daily_prices
                                QUALIFY ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY trade_date DESC) = 1
                            ) prev ON b.symbol = prev.symbol
                            WHERE prev.prev_close IS NULL
                               OR (b.close / NULLIF(prev.prev_close, 0) BETWEEN 0.70 AND 1.35)
                            """
                        )
                        con.unregister("tmp_bhav")
                        logger.info("Merged NSE Bhavcopy (%s) for %d tracked symbols", candidate, len(bhav))
                    break

            # 4. Hydrate fundamentals (shares, mcap, PE) from persistent disk cache, then refresh
            fund_cache = load_fundamentals_cache()
            if fund_cache:
                cache_rows = []
                for sym, vals in fund_cache.items():
                    if sym in stocks_map and (vals.get("shares") or vals.get("mcap_cr") or vals.get("pe_ratio")):
                        cache_rows.append(
                            (
                                sym,
                                vals.get("shares"),
                                vals.get("mcap_cr"),
                                vals.get("pe_ratio"),
                                vals.get("updated_at") or datetime.now().isoformat(),
                            )
                        )
                if cache_rows:
                    cache_df = pd.DataFrame(
                        cache_rows,
                        columns=["symbol", "shares_outstanding", "market_cap_cr", "pe_ratio", "updated_at"],
                    )
                    cache_df["updated_at"] = pd.to_datetime(cache_df["updated_at"], errors="coerce").fillna(
                        pd.Timestamp.now()
                    )
                    con.register("tmp_fcache", cache_df)
                    con.execute(
                        """
                        UPDATE stocks AS s
                        SET shares_outstanding = COALESCE(s.shares_outstanding, c.shares_outstanding),
                            market_cap_cr = COALESCE(s.market_cap_cr, c.market_cap_cr),
                            pe_ratio = COALESCE(s.pe_ratio, c.pe_ratio),
                            fundamentals_updated_at = COALESCE(s.fundamentals_updated_at, c.updated_at)
                        FROM tmp_fcache AS c
                        WHERE s.symbol = c.symbol
                        """
                    )
                    con.unregister("tmp_fcache")

            # Fetch latest official NSE daily P/E ratios (single fast CSV for all NSE equities)
            sync_state.update(stage="pe_ratios", percent=63, message="Fetching official NSE daily P/E ratios...")
            pe_map = fetch_nse_pe_ratios(max_lookback_days=7)
            if pe_map:
                pe_rows = [(sym, val) for sym, val in pe_map.items() if sym in stocks_map]
                if pe_rows:
                    pe_df = pd.DataFrame(pe_rows, columns=["symbol", "pe_ratio"])
                    con.register("tmp_pe", pe_df)
                    con.execute(
                        """
                        UPDATE stocks AS s
                        SET pe_ratio = p.pe_ratio
                        FROM tmp_pe AS p
                        WHERE s.symbol = p.symbol
                        """
                    )
                    con.unregister("tmp_pe")
                    for sym, val in pe_rows:
                        entry = fund_cache.get(sym, {})
                        entry["pe_ratio"] = val
                        fund_cache[sym] = entry
                    save_fundamentals_cache(fund_cache)

            ttl_cutoff = datetime.now() - timedelta(days=FUNDAMENTALS_TTL_DAYS)
            stale_syms = [
                r[0]
                for r in con.execute(
                    """
                    SELECT DISTINCT s.symbol
                    FROM stocks s
                    JOIN daily_prices dp ON s.symbol = dp.symbol
                    WHERE s.shares_outstanding IS NULL
                       OR s.fundamentals_updated_at IS NULL
                       OR s.fundamentals_updated_at < ?
                    """,
                    [ttl_cutoff],
                ).fetchall()
            ]

            if stale_syms:
                logger.info("Fetching fundamentals (shares & market cap) for %d symbols...", len(stale_syms))

                def _fund_progress(done: int, total: int, msg: str) -> None:
                    pct = 64 + int((done / max(1, total)) * 18)
                    sync_state.update(stage="fundamentals", percent=pct, message=msg)

                fund_map = fetch_fundamentals_parallel(stale_syms, max_workers=20, progress_cb=_fund_progress)
                now_ts = datetime.now()
                now_iso = now_ts.isoformat()
                for sym, vals in fund_map.items():
                    con.execute(
                        """
                        UPDATE stocks
                        SET shares_outstanding = COALESCE(?, shares_outstanding),
                            market_cap_cr = COALESCE(?, market_cap_cr),
                            fundamentals_updated_at = ?
                        WHERE symbol = ?
                        """,
                        [vals.get("shares_outstanding"), vals.get("market_cap_cr"), now_ts, sym],
                    )
                    existing_entry = fund_cache.get(sym, {})
                    existing_entry.update(
                        {
                            "shares": vals.get("shares_outstanding"),
                            "mcap_cr": vals.get("market_cap_cr"),
                            "updated_at": now_iso,
                        }
                    )
                    fund_cache[sym] = existing_entry
                save_fundamentals_cache(fund_cache)

            # Hydrate & gently refresh quarterly Revenue/PAT/EPS growth (yfinance / Screener.in cache)
            sync_state.update(stage="quarterly", percent=83, message="Syncing quarterly Revenue, PAT & EPS growth...")
            priority_q_syms = [
                r[0]
                for r in con.execute(
                    """
                    SELECT DISTINCT s.symbol
                    FROM stocks s
                    LEFT JOIN index_constituents ic ON s.symbol = ic.symbol AND ic.index_code = 'NIFTY500'
                    ORDER BY CASE WHEN ic.symbol IS NOT NULL THEN 0 ELSE 1 END,
                             s.market_cap_cr DESC NULLS LAST,
                             s.symbol ASC
                    """
                ).fetchall()
            ]
            q_cache = refresh_quarterly_cache_batch(priority_q_syms, max_fetch=3000, max_workers=16)
            if q_cache:
                q_rows = [
                    (
                        vals.get("pat_qoq_q1"),
                        vals.get("pat_qoq_q2"),
                        vals.get("pat_qoq_2q_min"),
                        vals.get("rev_qoq_q1"),
                        vals.get("pat_yoy_q1"),
                        vals.get("pat_yoy_q2"),
                        vals.get("pat_yoy_2q_min"),
                        vals.get("rev_yoy_q1"),
                        vals.get("eps_q1"),
                        vals.get("eps_qoq_q1"),
                        vals.get("eps_yoy_q1"),
                        vals.get("latest_quarter"),
                        sym,
                    )
                    for sym, vals in q_cache.items()
                    if sym in stocks_map
                ]
                if q_rows:
                    con.executemany(
                        """
                        UPDATE stocks
                        SET pat_qoq_q1 = ?,
                            pat_qoq_q2 = ?,
                            pat_qoq_2q_min = ?,
                            rev_qoq_q1 = ?,
                            pat_yoy_q1 = ?,
                            pat_yoy_q2 = ?,
                            pat_yoy_2q_min = ?,
                            rev_yoy_q1 = ?,
                            eps_q1 = ?,
                            eps_qoq_q1 = ?,
                            eps_yoy_q1 = ?,
                            latest_quarter = ?
                        WHERE symbol = ?
                        """,
                        q_rows,
                    )

        # Always hydrate quarterly PAT/Rev/EPS columns from disk cache even in recompute mode
        if mode == "recompute":
            q_cache = load_quarterly_cache()
            if q_cache:
                q_rows = [
                    (
                        vals.get("pat_qoq_q1"),
                        vals.get("pat_qoq_q2"),
                        vals.get("pat_qoq_2q_min"),
                        vals.get("rev_qoq_q1"),
                        vals.get("pat_yoy_q1"),
                        vals.get("pat_yoy_q2"),
                        vals.get("pat_yoy_2q_min"),
                        vals.get("rev_yoy_q1"),
                        vals.get("eps_q1"),
                        vals.get("eps_qoq_q1"),
                        vals.get("eps_yoy_q1"),
                        vals.get("latest_quarter"),
                        sym,
                    )
                    for sym, vals in q_cache.items()
                ]
                if q_rows:
                    con.executemany(
                        """
                        UPDATE stocks
                        SET pat_qoq_q1 = ?,
                            pat_qoq_q2 = ?,
                            pat_qoq_2q_min = ?,
                            rev_qoq_q1 = ?,
                            pat_yoy_q1 = ?,
                            pat_yoy_q2 = ?,
                            pat_yoy_2q_min = ?,
                            rev_yoy_q1 = ?,
                            eps_q1 = ?,
                            eps_qoq_q1 = ?,
                            eps_yoy_q1 = ?,
                            latest_quarter = ?
                        WHERE symbol = ?
                        """,
                        q_rows,
                    )

        # 5. Recompute daily_metrics & market_breadth_daily
        sync_state.update(stage="analytics", percent=85, message="Computing RS Ratings, Mansfield RS, DMAs & Turnover...")
        all_prices = con.execute("SELECT * FROM daily_prices").fetchdf()
        all_bench = con.execute("SELECT * FROM benchmark_prices").fetchdf()
        all_stocks = con.execute("SELECT symbol, shares_outstanding, market_cap_cr FROM stocks").fetchdf()
        ic_df = con.execute("SELECT index_code, symbol FROM index_constituents").fetchdf()

        membership_map: Dict[str, List[str]] = {}
        if not ic_df.empty:
            for idx_code, grp in ic_df.groupby("index_code"):
                membership_map[str(idx_code)] = grp["symbol"].tolist()

        metrics_df = compute_daily_metrics(all_prices, all_bench, all_stocks)
        if not metrics_df.empty:
            con.execute("DELETE FROM daily_metrics")
            con.register("tmp_metrics", metrics_df)
            con.execute("INSERT INTO daily_metrics BY NAME SELECT * FROM tmp_metrics")
            con.unregister("tmp_metrics")

            # Also update latest market_cap_cr back on stocks table for quick display
            latest_dt = metrics_df["trade_date"].max()
            latest_mcap = metrics_df[metrics_df["trade_date"] == latest_dt][["symbol", "market_cap_cr"]].dropna()
            if not latest_mcap.empty:
                con.register("tmp_lmcap", latest_mcap)
                con.execute(
                    """
                    UPDATE stocks AS s
                    SET market_cap_cr = m.market_cap_cr
                    FROM tmp_lmcap AS m
                    WHERE s.symbol = m.symbol AND m.market_cap_cr > 0
                    """
                )
                con.unregister("tmp_lmcap")

        sync_state.update(stage="breadth", percent=93, message="Computing Market Internals breadth across NSE indices...")
        breadth_df = compute_all_universes_breadth(metrics_df, membership_map)
        if not breadth_df.empty:
            con.execute("DELETE FROM market_breadth_daily")
            con.register("tmp_breadth", breadth_df)
            con.execute("INSERT INTO market_breadth_daily SELECT * FROM tmp_breadth")
            con.unregister("tmp_breadth")

        latest_trade_date = con.execute("SELECT MAX(trade_date) FROM daily_metrics").fetchone()[0]
        sym_count = con.execute("SELECT COUNT(DISTINCT symbol) FROM daily_metrics").fetchone()[0]

        con.execute(
            """
            UPDATE sync_runs
            SET finished_at = ?, status = 'completed', symbols_synced = ?,
                latest_trade_date = ?, message = ?
            WHERE id = ?
            """,
            [
                datetime.now(),
                int(sym_count),
                latest_trade_date,
                f"Synced {sym_count} NSE symbols through {latest_trade_date}",
                run_id,
            ],
        )

        sync_state.finished_at = datetime.now().isoformat()
        sync_state.update(
            running=False,
            stage="completed",
            percent=100,
            message=f"Synced {sym_count} NSE symbols through {latest_trade_date}",
        )
        return {
            "status": "completed",
            "symbols_synced": int(sym_count),
            "latest_trade_date": str(latest_trade_date) if latest_trade_date else None,
        }
    except Exception as exc:
        logger.exception("Sync pipeline failed")
        if run_id is not None:
            con.execute(
                "UPDATE sync_runs SET finished_at = ?, status = 'failed', message = ? WHERE id = ?",
                [datetime.now(), str(exc)[:500], run_id],
            )
        sync_state.finished_at = datetime.now().isoformat()
        sync_state.update(running=False, stage="failed", message=f"Sync failed: {exc}", last_error=str(exc))
        raise
    finally:
        con.close()


def trigger_sync_async(mode: str = "auto", max_symbols: Optional[int] = None) -> Dict:
    if sync_state.running:
        return {"started": False, "reason": "Sync already in progress", "state": sync_state.snapshot()}

    thread = threading.Thread(
        target=run_sync_pipeline,
        kwargs={"mode": mode, "max_symbols": max_symbols},
        daemon=True,
    )
    thread.start()
    return {"started": True, "state": sync_state.snapshot()}

