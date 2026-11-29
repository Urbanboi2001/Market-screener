from fastapi import APIRouter, Query
from app.config import DEFAULT_UNIVERSE, UNIVERSES
from app.db import get_connection
from app.routers.utils import clean_int, clean_num

router = APIRouter(prefix="/api", tags=["industries"])


@router.get("/industries")
def get_industries_overview(universe: str = Query(DEFAULT_UNIVERSE)):
    uni = universe.upper() if universe.upper() in UNIVERSES else DEFAULT_UNIVERSE
    con = get_connection(read_only=True)
    try:
        latest_row = con.execute("SELECT MAX(trade_date) FROM daily_metrics").fetchone()
        latest_date = latest_row[0] if latest_row else None
        if latest_date is None:
            return {"latest_date": None, "universe": uni, "items": []}

        df = con.execute(
            """
            SELECT
                COALESCE(NULLIF(s.industry, ''), 'Other') AS industry,
                COUNT(*) AS stock_count,
                AVG(m.rs_rating) AS avg_rs,
                AVG(m.mansfield_rs) AS avg_mrs,
                100.0 * AVG(CASE WHEN m.dma_50 IS NOT NULL AND m.close > m.dma_50 THEN 1.0 ELSE 0.0 END) AS pct_above_50d,
                100.0 * AVG(CASE WHEN m.dma_200 IS NOT NULL AND m.close > m.dma_200 THEN 1.0 ELSE 0.0 END) AS pct_above_200d,
                MEDIAN(m.pct_change_1d) AS median_1d,
                MEDIAN(m.ret_1m) AS median_1m,
                MEDIAN(m.ret_3m) AS median_3m,
                SUM(m.turnover_cr) AS total_turnover_cr,
                SUM(CASE WHEN m.rs_rating >= 80 THEN 1 ELSE 0 END) AS leaders_count
            FROM daily_metrics m
            JOIN index_constituents ic ON m.symbol = ic.symbol AND ic.index_code = ?
            JOIN stocks s ON m.symbol = s.symbol
            WHERE m.trade_date = ?
            GROUP BY 1
            ORDER BY avg_rs DESC NULLS LAST
            """,
            [uni, latest_date],
        ).fetchdf()

        items = [
            {
                "industry": r.industry,
                "stock_count": clean_int(r.stock_count),
                "avg_rs": clean_num(r.avg_rs, 1),
                "avg_mrs": clean_num(r.avg_mrs, 2),
                "pct_above_50d": clean_num(r.pct_above_50d, 1),
                "pct_above_200d": clean_num(r.pct_above_200d, 1),
                "median_1d": clean_num(r.median_1d, 2),
                "median_1m": clean_num(r.median_1m, 1),
                "median_3m": clean_num(r.median_3m, 1),
                "total_turnover_cr": clean_num(r.total_turnover_cr, 1),
                "leaders_count": clean_int(r.leaders_count),
            }
            for r in df.itertuples(index=False)
        ]

        return {"latest_date": str(latest_date)[:10], "universe": uni, "items": items}
    finally:
        con.close()

