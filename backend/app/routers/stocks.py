from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import RedirectResponse
from app.analytics.indicators import compute_roc, compute_rsi
from app.db import get_connection, get_latest_complete_trade_date
from app.ingestion.groww import get_groww_chart_url
from app.routers.utils import clean_int, clean_num

router = APIRouter(prefix="/api/stocks", tags=["stocks"])

RANGE_DAYS = {"1M": 24, "3M": 65, "6M": 130, "1Y": 255, "2Y": 520}
INDICATOR_WARMUP_DAYS = 100


@router.get("/{symbol}/groww-chart")
def redirect_to_groww_chart(symbol: str):
    sym = symbol.strip().upper()
    isin = None
    company_name = None
    con = get_connection(read_only=True)
    try:
        row = con.execute(
            "SELECT company_name, isin FROM stocks WHERE symbol = ?",
            [sym],
        ).fetchone()
        if row:
            company_name, isin = row[0], row[1]
    finally:
        con.close()

    url = get_groww_chart_url(sym, isin=isin, company_name=company_name)
    return RedirectResponse(url=url, status_code=302)


@router.get("/search")
def search_stocks(q: str = Query(..., min_length=1), limit: int = Query(12, ge=1, le=30)):
    term = f"%{q.strip().upper()}%"
    prefix = f"{q.strip().upper()}%"
    con = get_connection(read_only=True)
    try:
        latest_date = get_latest_complete_trade_date(con)

        df = con.execute(
            """
            SELECT
                s.symbol,
                s.company_name,
                s.industry,
                m.close,
                m.pct_change_1d,
                m.rs_rating,
                m.market_cap_cr
            FROM stocks s
            LEFT JOIN daily_metrics m ON s.symbol = m.symbol AND m.trade_date = ?
            WHERE UPPER(s.symbol) LIKE ? OR UPPER(s.company_name) LIKE ?
            ORDER BY
                CASE WHEN UPPER(s.symbol) LIKE ? THEN 0 ELSE 1 END,
                m.market_cap_cr DESC NULLS LAST,
                s.symbol ASC
            LIMIT ?
            """,
            [latest_date, term, term, prefix, limit],
        ).fetchdf()

        return {
            "items": [
                {
                    "symbol": r.symbol,
                    "company_name": r.company_name,
                    "industry": r.industry,
                    "close": clean_num(r.close, 2),
                    "pct_change_1d": clean_num(r.pct_change_1d, 2),
                    "rs_rating": clean_int(r.rs_rating),
                    "market_cap_cr": clean_num(r.market_cap_cr, 1),
                }
                for r in df.itertuples(index=False)
            ]
        }
    finally:
        con.close()


@router.get("/{symbol}")
def get_stock_detail(symbol: str, range_period: str = Query("1Y", alias="range")):
    sym = symbol.strip().upper()
    days = RANGE_DAYS.get(range_period.upper(), 255)
    con = get_connection(read_only=True)
    try:
        stock_row = con.execute(
            """
            SELECT
                symbol, company_name, isin, industry, shares_outstanding, market_cap_cr, pe_ratio,
                pat_qoq_q1, pat_qoq_q2, pat_qoq_2q_min, rev_qoq_q1,
                pat_yoy_q1, pat_yoy_q2, pat_yoy_2q_min, rev_yoy_q1,
                eps_q1, eps_qoq_q1, eps_yoy_q1, latest_quarter
            FROM stocks WHERE symbol = ?
            """,
            [sym],
        ).fetchone()
        if not stock_row:
            raise HTTPException(status_code=404, detail=f"Symbol '{sym}' not found")

        indices = [
            r[0]
            for r in con.execute(
                "SELECT index_code FROM index_constituents WHERE symbol = ? ORDER BY index_code",
                [sym],
            ).fetchall()
        ]

        hist_df = con.execute(
            """
            SELECT
                p.trade_date,
                p.open,
                p.high,
                p.low,
                p.close,
                p.volume,
                p.turnover_cr,
                m.pct_change_1d,
                m.dma_20,
                m.dma_50,
                m.ema_50,
                m.dma_100,
                m.dma_150,
                m.dma_200,
                m.dist_dma_200_pct,
                m.dma_200_rising,
                m.avg_turnover_20_cr,
                m.vol_ratio_20,
                m.rs_rating,
                m.rs_3m_rating,
                m.mansfield_rs,
                m.ret_1m,
                m.ret_3m,
                m.ret_6m,
                m.ret_1y,
                m.high_52w,
                m.pct_from_52w_high,
                m.market_cap_cr
            FROM daily_prices p
            LEFT JOIN daily_metrics m ON p.symbol = m.symbol AND p.trade_date = m.trade_date
            WHERE p.symbol = ?
            ORDER BY p.trade_date DESC
            LIMIT ?
            """,
            [sym, days + INDICATOR_WARMUP_DAYS],
        ).fetchdf()

        if hist_df.empty:
            raise HTTPException(status_code=404, detail=f"No price history for '{sym}'")

        hist_df = hist_df.sort_values("trade_date").reset_index(drop=True)
        hist_df["rsi_14"] = compute_rsi(hist_df["close"], period=14)
        hist_df["roc_25"] = compute_roc(hist_df["close"], period=25)
        if len(hist_df) > days:
            hist_df = hist_df.iloc[-days:].reset_index(drop=True)
        latest = hist_df.iloc[-1]

        in_wl = (
            con.execute("SELECT COUNT(*) FROM watchlist_items WHERE symbol = ?", [sym]).fetchone()[0] > 0
        )

        series = []
        for r in hist_df.itertuples(index=False):
            series.append(
                {
                    "date": str(r.trade_date)[:10],
                    "open": clean_num(r.open, 2),
                    "high": clean_num(r.high, 2),
                    "low": clean_num(r.low, 2),
                    "close": clean_num(r.close, 2),
                    "volume": clean_int(r.volume),
                    "turnover_cr": clean_num(r.turnover_cr, 2),
                    "dma_20": clean_num(r.dma_20, 2),
                    "dma_50": clean_num(r.dma_50, 2),
                    "dma_200": clean_num(r.dma_200, 2),
                    "rs_rating": clean_int(r.rs_rating),
                    "rs_3m_rating": clean_int(r.rs_3m_rating),
                    "mansfield_rs": clean_num(r.mansfield_rs, 2),
                    "rsi_14": clean_num(r.rsi_14, 2),
                    "roc_25": clean_num(r.roc_25, 2),
                }
            )

        return {
            "symbol": stock_row[0],
            "company_name": stock_row[1],
            "isin": stock_row[2],
            "industry": stock_row[3],
            "indices": indices,
            "in_watchlist": in_wl,
            "latest_date": str(latest["trade_date"])[:10],
            "summary": {
                "close": clean_num(latest["close"], 2),
                "pct_change_1d": clean_num(latest["pct_change_1d"], 2),
                "rs_rating": clean_int(latest["rs_rating"]),
                "rs_3m_rating": clean_int(latest["rs_3m_rating"]),
                "mansfield_rs": clean_num(latest["mansfield_rs"], 2),
                "market_cap_cr": clean_num(latest["market_cap_cr"] or stock_row[5], 1),
                "pe_ratio": clean_num(stock_row[6], 2),
                "pat_qoq_q1": clean_num(stock_row[7], 1),
                "pat_qoq_q2": clean_num(stock_row[8], 1),
                "pat_qoq_2q_min": clean_num(stock_row[9], 1),
                "rev_qoq_q1": clean_num(stock_row[10], 1),
                "pat_yoy_q1": clean_num(stock_row[11], 1),
                "pat_yoy_q2": clean_num(stock_row[12], 1),
                "pat_yoy_2q_min": clean_num(stock_row[13], 1),
                "rev_yoy_q1": clean_num(stock_row[14], 1),
                "eps_q1": clean_num(stock_row[15], 2),
                "eps_qoq_q1": clean_num(stock_row[16], 1),
                "eps_yoy_q1": clean_num(stock_row[17], 1),
                "latest_quarter": stock_row[18],
                "dma_20": clean_num(latest["dma_20"], 2),
                "dma_50": clean_num(latest["dma_50"], 2),
                "ema_50": clean_num(latest["ema_50"], 2),
                "dma_100": clean_num(latest["dma_100"], 2),
                "dma_150": clean_num(latest["dma_150"], 2),
                "dma_200": clean_num(latest["dma_200"], 2),
                "dist_dma_200_pct": clean_num(latest["dist_dma_200_pct"], 2),
                "dma_200_rising": bool(latest["dma_200_rising"]) if latest["dma_200_rising"] is not None else False,
                "avg_turnover_20_cr": clean_num(latest["avg_turnover_20_cr"], 2),
                "turnover_cr": clean_num(latest["turnover_cr"], 2),
                "vol_ratio_20": clean_num(latest["vol_ratio_20"], 2),
                "ret_1m": clean_num(latest["ret_1m"], 1),
                "ret_3m": clean_num(latest["ret_3m"], 1),
                "ret_6m": clean_num(latest["ret_6m"], 1),
                "ret_1y": clean_num(latest["ret_1y"], 1),
                "high_52w": clean_num(latest["high_52w"], 2),
                "pct_from_52w_high": clean_num(latest["pct_from_52w_high"], 1),
                "rsi_14": clean_num(latest["rsi_14"], 2),
                "roc_25": clean_num(latest["roc_25"], 2),
            },
            "series": series,
        }
    finally:
        con.close()

