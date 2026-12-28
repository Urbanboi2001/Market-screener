import threading
import duckdb
from pathlib import Path
from typing import Optional
from app.config import DB_PATH

_shared_lock = threading.Lock()
_shared_connections: dict[str, duckdb.DuckDBPyConnection] = {}


def get_connection(db_path: Optional[Path] = None, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    """
    Returns an isolated DuckDB cursor backed by a shared read-write database handle
    per process so concurrent API reads and background sync writes never conflict.
    """
    path = str(db_path or DB_PATH)
    with _shared_lock:
        base = _shared_connections.get(path)
        if base is None:
            base = duckdb.connect(path, read_only=False)
            _shared_connections[path] = base
        return base.cursor()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS stocks (
    symbol VARCHAR PRIMARY KEY,
    company_name VARCHAR NOT NULL,
    isin VARCHAR,
    industry VARCHAR,
    sector VARCHAR,
    shares_outstanding DOUBLE,
    market_cap_cr DOUBLE,
    pe_ratio DOUBLE,
    pat_qoq_q1 DOUBLE,
    pat_qoq_q2 DOUBLE,
    pat_qoq_2q_min DOUBLE,
    rev_qoq_q1 DOUBLE,
    pat_yoy_q1 DOUBLE,
    pat_yoy_q2 DOUBLE,
    pat_yoy_2q_min DOUBLE,
    rev_yoy_q1 DOUBLE,
    eps_q1 DOUBLE,
    eps_qoq_q1 DOUBLE,
    eps_yoy_q1 DOUBLE,
    latest_quarter VARCHAR,
    fundamentals_updated_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS index_constituents (
    index_code VARCHAR NOT NULL,
    symbol VARCHAR NOT NULL,
    PRIMARY KEY (index_code, symbol)
);

CREATE TABLE IF NOT EXISTS daily_prices (
    symbol VARCHAR NOT NULL,
    trade_date DATE NOT NULL,
    open DOUBLE,
    high DOUBLE,
    low DOUBLE,
    close DOUBLE NOT NULL,
    volume DOUBLE,
    turnover_cr DOUBLE,
    PRIMARY KEY (symbol, trade_date)
);

CREATE TABLE IF NOT EXISTS benchmark_prices (
    index_code VARCHAR NOT NULL,
    trade_date DATE NOT NULL,
    open DOUBLE,
    high DOUBLE,
    low DOUBLE,
    close DOUBLE NOT NULL,
    PRIMARY KEY (index_code, trade_date)
);

CREATE TABLE IF NOT EXISTS daily_metrics (
    symbol VARCHAR NOT NULL,
    trade_date DATE NOT NULL,
    close DOUBLE,
    pct_change_1d DOUBLE,
    dma_20 DOUBLE,
    dma_50 DOUBLE,
    ema_50 DOUBLE,
    dma_100 DOUBLE,
    dma_150 DOUBLE,
    dma_200 DOUBLE,
    dist_dma_200_pct DOUBLE,
    dma_200_rising BOOLEAN,
    avg_vol_20 DOUBLE,
    vol_ratio_20 DOUBLE,
    turnover_cr DOUBLE,
    avg_turnover_20_cr DOUBLE,
    rs_raw DOUBLE,
    rs_rating INTEGER,
    rs_3m_rating INTEGER,
    rs_3m_crossed_75_10d BOOLEAN,
    mansfield_rs DOUBLE,
    ret_1m DOUBLE,
    ret_3m DOUBLE,
    ret_6m DOUBLE,
    ret_1y DOUBLE,
    high_52w DOUBLE,
    pct_from_52w_high DOUBLE,
    is_new_high_1m BOOLEAN,
    is_new_low_1m BOOLEAN,
    is_new_high_3m BOOLEAN,
    is_new_low_3m BOOLEAN,
    is_new_high_1y BOOLEAN,
    is_new_low_1y BOOLEAN,
    is_up_4pct_vol BOOLEAN,
    is_breakout BOOLEAN,
    is_leader_slipping BOOLEAN,
    market_cap_cr DOUBLE,
    PRIMARY KEY (symbol, trade_date)
);

CREATE TABLE IF NOT EXISTS market_breadth_daily (
    index_code VARCHAR NOT NULL,
    trade_date DATE NOT NULL,
    total_stocks INTEGER,
    advances INTEGER,
    declines INTEGER,
    unchanged INTEGER,
    median_return_pct DOUBLE,
    total_turnover_cr DOUBLE,
    pct_above_20d DOUBLE,
    pct_above_50d DOUBLE,
    pct_above_100d DOUBLE,
    pct_above_200d DOUBLE,
    nh_1m INTEGER,
    nl_1m INTEGER,
    net_hl_1m INTEGER,
    net_hl_sma9_1m DOUBLE,
    nh_3m INTEGER,
    nl_3m INTEGER,
    net_hl_3m INTEGER,
    net_hl_sma9_3m DOUBLE,
    nh_1y INTEGER,
    nl_1y INTEGER,
    net_hl_1y INTEGER,
    net_hl_sma9_1y DOUBLE,
    ad_ratio_20d DOUBLE,
    ad_ratio_40d DOUBLE,
    ad_line_cum INTEGER,
    PRIMARY KEY (index_code, trade_date)
);

CREATE TABLE IF NOT EXISTS watchlists (
    id INTEGER PRIMARY KEY,
    name VARCHAR NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS watchlist_items (
    watchlist_id INTEGER NOT NULL,
    symbol VARCHAR NOT NULL,
    added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (watchlist_id, symbol)
);

CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY,
    started_at TIMESTAMP NOT NULL,
    finished_at TIMESTAMP,
    status VARCHAR NOT NULL,
    mode VARCHAR NOT NULL,
    symbols_synced INTEGER DEFAULT 0,
    latest_trade_date DATE,
    message VARCHAR
);
"""


def init_db(db_path: Optional[Path] = None) -> None:
    con = get_connection(db_path=db_path)
    try:
        con.execute(SCHEMA_SQL)
        # Safe additive migrations for existing databases
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pe_ratio DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pat_qoq_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pat_qoq_q2 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pat_qoq_2q_min DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS rev_qoq_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pat_yoy_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pat_yoy_q2 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS pat_yoy_2q_min DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS rev_yoy_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS eps_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS eps_qoq_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS eps_yoy_q1 DOUBLE")
        con.execute("ALTER TABLE stocks ADD COLUMN IF NOT EXISTS latest_quarter VARCHAR")
        con.execute("ALTER TABLE daily_metrics ADD COLUMN IF NOT EXISTS rs_3m_rating INTEGER")
        con.execute("ALTER TABLE daily_metrics ADD COLUMN IF NOT EXISTS rs_3m_crossed_75_10d BOOLEAN")
        # Ensure a default watchlist exists
        count = con.execute("SELECT COUNT(*) FROM watchlists").fetchone()[0]
        if count == 0:
            con.execute("INSERT INTO watchlists (id, name) VALUES (1, 'Focus Leaders')")
    finally:
        con.close()


def get_latest_complete_trade_date(con: duckdb.DuckDBPyConnection):
    """
    Returns the most recent trade_date in daily_metrics that has at least 50%
    of peak stock coverage, preventing partial Yahoo/holiday dates from hiding
    the full NSE universe.
    """
    row = con.execute(
        """
        WITH counts AS (
            SELECT trade_date, COUNT(*) AS cnt
            FROM daily_metrics
            GROUP BY trade_date
        ),
        peak AS (
            SELECT MAX(cnt) AS max_cnt FROM counts
        )
        SELECT c.trade_date
        FROM counts c, peak p
        WHERE c.cnt >= GREATEST(1, p.max_cnt * 0.5)
        ORDER BY c.trade_date DESC
        LIMIT 1
        """
    ).fetchone()
    return row[0] if row else None

