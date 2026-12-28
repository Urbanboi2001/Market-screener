import csv
import io
from typing import List, Optional
from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse

from app.config import DEFAULT_SCREENER_UNIVERSE, UNIVERSES
from app.db import get_connection, get_latest_complete_trade_date
from app.routers.utils import clean_int, clean_num

router = APIRouter(prefix="/api", tags=["screener"])

ALLOWED_SORT_COLUMNS = {
    "symbol": "m.symbol",
    "company_name": "s.company_name",
    "industry": "s.industry",
    "close": "m.close",
    "pct_change_1d": "m.pct_change_1d",
    "rs_rating": "m.rs_rating",
    "rs_3m_rating": "m.rs_3m_rating",
    "mansfield_rs": "m.mansfield_rs",
    "market_cap_cr": "m.market_cap_cr",
    "pe_ratio": "s.pe_ratio",
    "pat_qoq_2q_min": "s.pat_qoq_2q_min",
    "pat_qoq_q1": "s.pat_qoq_q1",
    "rev_qoq_q1": "s.rev_qoq_q1",
    "pat_yoy_2q_min": "COALESCE(s.pat_yoy_2q_min, s.pat_yoy_q1)",
    "pat_yoy_q1": "s.pat_yoy_q1",
    "rev_yoy_q1": "s.rev_yoy_q1",
    "eps_q1": "s.eps_q1",
    "eps_qoq_q1": "s.eps_qoq_q1",
    "eps_yoy_q1": "s.eps_yoy_q1",
    "dma_200": "m.dma_200",
    "dist_dma_200_pct": "m.dist_dma_200_pct",
    "avg_turnover_20_cr": "m.avg_turnover_20_cr",
    "vol_ratio_20": "m.vol_ratio_20",
    "ret_1m": "m.ret_1m",
    "ret_3m": "m.ret_3m",
    "ret_6m": "m.ret_6m",
    "ret_1y": "m.ret_1y",
    "pct_from_52w_high": "m.pct_from_52w_high",
}


def _build_screener_query(
    con,
    universe: str,
    search: Optional[str],
    industry: Optional[str],
    rs_min: Optional[int],
    rs_max: Optional[int],
    rs3m_min: Optional[int],
    rs3m_max: Optional[int],
    rs3m_crossed_75_10d: Optional[bool],
    mrs_min: Optional[float],
    mrs_max: Optional[float],
    mcap_min: Optional[float],
    mcap_max: Optional[float],
    pe_min: Optional[float],
    pe_max: Optional[float],
    pat_growth_2q_min: Optional[float],
    pat_growth_yoy_min: Optional[float],
    dma200_pos: Optional[str],
    dma200_dist_min: Optional[float],
    dma200_dist_max: Optional[float],
    dma200_rising: Optional[bool],
    stage2_only: Optional[bool],
    turnover_min: Optional[float],
    turnover_max: Optional[float],
    price_min: Optional[float],
    price_max: Optional[float],
    action: Optional[str],
):
    latest_date = get_latest_complete_trade_date(con)
    if latest_date is None:
        return None, "", []

    where_clauses: List[str] = ["m.trade_date = ?"]
    params: list = [latest_date]

    join_sql = "FROM daily_metrics m JOIN stocks s ON m.symbol = s.symbol"
    uni = universe.upper()
    if uni != "ALL" and uni in UNIVERSES:
        join_sql += " JOIN index_constituents ic ON m.symbol = ic.symbol AND ic.index_code = ?"
        params.insert(0, uni)

    if search and search.strip():
        like_term = f"%{search.strip().upper()}%"
        where_clauses.append("(UPPER(m.symbol) LIKE ? OR UPPER(s.company_name) LIKE ? OR UPPER(s.industry) LIKE ?)")
        params.extend([like_term, like_term, like_term])

    if industry and industry.strip() and industry.upper() != "ALL":
        where_clauses.append("s.industry = ?")
        params.append(industry.strip())

    if rs_min is not None:
        where_clauses.append("m.rs_rating >= ?")
        params.append(rs_min)
    if rs_max is not None:
        where_clauses.append("m.rs_rating <= ?")
        params.append(rs_max)

    if rs3m_min is not None:
        where_clauses.append("m.rs_3m_rating >= ?")
        params.append(rs3m_min)
    if rs3m_max is not None:
        where_clauses.append("m.rs_3m_rating <= ?")
        params.append(rs3m_max)
    if rs3m_crossed_75_10d is True:
        where_clauses.append("m.rs_3m_crossed_75_10d = TRUE")

    if mrs_min is not None:
        where_clauses.append("m.mansfield_rs >= ?")
        params.append(mrs_min)
    if mrs_max is not None:
        where_clauses.append("m.mansfield_rs <= ?")
        params.append(mrs_max)

    if mcap_min is not None:
        where_clauses.append("m.market_cap_cr >= ?")
        params.append(mcap_min)
    if mcap_max is not None:
        where_clauses.append("m.market_cap_cr <= ?")
        params.append(mcap_max)

    if pe_min is not None:
        where_clauses.append("s.pe_ratio >= ?")
        params.append(pe_min)
    if pe_max is not None:
        where_clauses.append("s.pe_ratio <= ?")
        params.append(pe_max)

    if pat_growth_2q_min is not None:
        where_clauses.append("s.pat_qoq_2q_min IS NOT NULL AND s.pat_qoq_2q_min >= ?")
        params.append(pat_growth_2q_min)

    if pat_growth_yoy_min is not None:
        where_clauses.append("COALESCE(s.pat_yoy_2q_min, s.pat_yoy_q1) IS NOT NULL AND COALESCE(s.pat_yoy_2q_min, s.pat_yoy_q1) >= ?")
        params.append(pat_growth_yoy_min)

    if dma200_pos == "above":
        where_clauses.append("m.dma_200 IS NOT NULL AND m.close > m.dma_200")
    elif dma200_pos == "below":
        where_clauses.append("m.dma_200 IS NOT NULL AND m.close < m.dma_200")

    if dma200_dist_min is not None:
        where_clauses.append("m.dist_dma_200_pct >= ?")
        params.append(dma200_dist_min)
    if dma200_dist_max is not None:
        where_clauses.append("m.dist_dma_200_pct <= ?")
        params.append(dma200_dist_max)

    if dma200_rising is True:
        where_clauses.append("m.dma_200_rising = TRUE")

    if stage2_only is True:
        where_clauses.append(
            "m.dma_50 IS NOT NULL AND m.dma_150 IS NOT NULL AND m.dma_200 IS NOT NULL "
            "AND m.close > m.dma_50 AND m.dma_50 > m.dma_150 AND m.dma_150 > m.dma_200 "
            "AND m.dma_200_rising = TRUE"
        )

    if turnover_min is not None:
        where_clauses.append("m.avg_turnover_20_cr >= ?")
        params.append(turnover_min)
    if turnover_max is not None:
        where_clauses.append("m.avg_turnover_20_cr <= ?")
        params.append(turnover_max)

    if price_min is not None:
        where_clauses.append("m.close >= ?")
        params.append(price_min)
    if price_max is not None:
        where_clauses.append("m.close <= ?")
        params.append(price_max)

    if action == "up_4pct_vol":
        where_clauses.append("m.is_up_4pct_vol = TRUE")
    elif action == "breakouts":
        where_clauses.append("m.is_breakout = TRUE")
    elif action == "new_52w_highs":
        where_clauses.append("m.is_new_high_1y = TRUE")
    elif action == "leaders_slipping":
        where_clauses.append("m.is_leader_slipping = TRUE")

    from_where = f"{join_sql} WHERE " + " AND ".join(where_clauses)
    return latest_date, from_where, params


@router.get("/screener")
def screen_stocks(
    universe: str = Query(DEFAULT_SCREENER_UNIVERSE),
    search: Optional[str] = Query(None),
    industry: Optional[str] = Query(None),
    rs_min: Optional[int] = Query(None),
    rs_max: Optional[int] = Query(None),
    rs3m_min: Optional[int] = Query(None),
    rs3m_max: Optional[int] = Query(None),
    rs3m_crossed_75_10d: Optional[bool] = Query(None),
    mrs_min: Optional[float] = Query(None),
    mrs_max: Optional[float] = Query(None),
    mcap_min: Optional[float] = Query(None),
    mcap_max: Optional[float] = Query(None),
    pe_min: Optional[float] = Query(None),
    pe_max: Optional[float] = Query(None),
    pat_growth_2q_min: Optional[float] = Query(None),
    pat_growth_yoy_min: Optional[float] = Query(None),
    dma200_pos: Optional[str] = Query("any"),
    dma200_dist_min: Optional[float] = Query(None),
    dma200_dist_max: Optional[float] = Query(None),
    dma200_rising: Optional[bool] = Query(None),
    stage2_only: Optional[bool] = Query(None),
    turnover_min: Optional[float] = Query(None),
    turnover_max: Optional[float] = Query(None),
    price_min: Optional[float] = Query(None),
    price_max: Optional[float] = Query(None),
    action: Optional[str] = Query(None),
    sort_by: str = Query("rs_rating"),
    sort_dir: str = Query("desc"),
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=3000),
):
    con = get_connection(read_only=True)
    try:
        latest_date, from_where, params = _build_screener_query(
            con,
            universe,
            search,
            industry,
            rs_min,
            rs_max,
            rs3m_min,
            rs3m_max,
            rs3m_crossed_75_10d,
            mrs_min,
            mrs_max,
            mcap_min,
            mcap_max,
            pe_min,
            pe_max,
            pat_growth_2q_min,
            pat_growth_yoy_min,
            dma200_pos,
            dma200_dist_min,
            dma200_dist_max,
            dma200_rising,
            stage2_only,
            turnover_min,
            turnover_max,
            price_min,
            price_max,
            action,
        )
        if latest_date is None:
            return {"latest_date": None, "total": 0, "page": page, "limit": limit, "industries": [], "items": []}

        total = con.execute(f"SELECT COUNT(*) {from_where}", params).fetchone()[0]

        sort_col = ALLOWED_SORT_COLUMNS.get(sort_by, "m.rs_rating")
        direction = "ASC" if sort_dir.lower() == "asc" else "DESC"
        offset = (page - 1) * limit

        df = con.execute(
            f"""
            SELECT
                m.symbol,
                s.company_name,
                s.industry,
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
                m.pct_from_52w_high,
                m.is_new_high_1y,
                m.is_up_4pct_vol,
                m.is_breakout,
                m.is_leader_slipping
            {from_where}
            ORDER BY {sort_col} {direction} NULLS LAST, m.symbol ASC
            LIMIT ? OFFSET ?
            """,
            params + [limit, offset],
        ).fetchdf()

        # Fetch distinct industries for dropdown
        industries = [
            r[0]
            for r in con.execute(
                "SELECT DISTINCT industry FROM stocks WHERE industry IS NOT NULL AND industry <> '' ORDER BY industry"
            ).fetchall()
        ]

        # Watchlist symbols set for star indicators
        wl_syms = {
            r[0] for r in con.execute("SELECT DISTINCT symbol FROM watchlist_items").fetchall()
        }

        items = []
        for r in df.itertuples(index=False):
            items.append(
                {
                    "symbol": r.symbol,
                    "company_name": r.company_name,
                    "industry": r.industry,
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
                    "latest_quarter": r.latest_quarter,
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
                    "in_watchlist": r.symbol in wl_syms,
                }
            )

        return {
            "latest_date": str(latest_date)[:10],
            "total": int(total),
            "page": page,
            "limit": limit,
            "industries": industries,
            "items": items,
        }
    finally:
        con.close()


@router.get("/screener/export")
def export_screener_csv(
    universe: str = Query(DEFAULT_SCREENER_UNIVERSE),
    search: Optional[str] = Query(None),
    industry: Optional[str] = Query(None),
    rs_min: Optional[int] = Query(None),
    rs_max: Optional[int] = Query(None),
    rs3m_min: Optional[int] = Query(None),
    rs3m_max: Optional[int] = Query(None),
    rs3m_crossed_75_10d: Optional[bool] = Query(None),
    mrs_min: Optional[float] = Query(None),
    mrs_max: Optional[float] = Query(None),
    mcap_min: Optional[float] = Query(None),
    mcap_max: Optional[float] = Query(None),
    pe_min: Optional[float] = Query(None),
    pe_max: Optional[float] = Query(None),
    pat_growth_2q_min: Optional[float] = Query(None),
    pat_growth_yoy_min: Optional[float] = Query(None),
    dma200_pos: Optional[str] = Query("any"),
    dma200_dist_min: Optional[float] = Query(None),
    dma200_dist_max: Optional[float] = Query(None),
    dma200_rising: Optional[bool] = Query(None),
    stage2_only: Optional[bool] = Query(None),
    turnover_min: Optional[float] = Query(None),
    turnover_max: Optional[float] = Query(None),
    price_min: Optional[float] = Query(None),
    price_max: Optional[float] = Query(None),
    action: Optional[str] = Query(None),
    sort_by: str = Query("rs_rating"),
    sort_dir: str = Query("desc"),
):
    con = get_connection(read_only=True)
    try:
        latest_date, from_where, params = _build_screener_query(
            con,
            universe,
            search,
            industry,
            rs_min,
            rs_max,
            rs3m_min,
            rs3m_max,
            rs3m_crossed_75_10d,
            mrs_min,
            mrs_max,
            mcap_min,
            mcap_max,
            pe_min,
            pe_max,
            pat_growth_2q_min,
            pat_growth_yoy_min,
            dma200_pos,
            dma200_dist_min,
            dma200_dist_max,
            dma200_rising,
            stage2_only,
            turnover_min,
            turnover_max,
            price_min,
            price_max,
            action,
        )
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(
            [
                "Symbol",
                "Company",
                "Industry",
                "Price (INR)",
                "1D %",
                "IBD RS Rating",
                "3M RS Rating",
                "Mansfield RS",
                "Market Cap (Cr)",
                "P/E Ratio",
                "PAT QoQ Q1 %",
                "PAT QoQ Q2 %",
                "PAT 2Q QoQ Min %",
                "PAT YoY Q1 %",
                "PAT YoY Q2 %",
                "PAT 2Q YoY Min %",
                "EPS Q1 (INR)",
                "EPS QoQ Q1 %",
                "EPS YoY Q1 %",
                "DMA 200",
                "% vs DMA 200",
                "20D Avg Turnover (Cr)",
                "Vol Ratio 20D",
                "3M Return %",
                "1Y Return %",
                "% from 52W High",
            ]
        )

        if latest_date is not None:
            sort_col = ALLOWED_SORT_COLUMNS.get(sort_by, "m.rs_rating")
            direction = "ASC" if sort_dir.lower() == "asc" else "DESC"
            df = con.execute(
                f"""
                SELECT
                    m.symbol, s.company_name, s.industry, m.close, m.pct_change_1d,
                    m.rs_rating, m.rs_3m_rating, m.mansfield_rs, m.market_cap_cr, s.pe_ratio,
                    s.pat_qoq_q1, s.pat_qoq_q2, s.pat_qoq_2q_min,
                    s.pat_yoy_q1, s.pat_yoy_q2, s.pat_yoy_2q_min,
                    s.eps_q1, s.eps_qoq_q1, s.eps_yoy_q1,
                    m.dma_200,
                    m.dist_dma_200_pct, m.avg_turnover_20_cr, m.vol_ratio_20,
                    m.ret_3m, m.ret_1y, m.pct_from_52w_high
                {from_where}
                ORDER BY {sort_col} {direction} NULLS LAST
                """,
                params,
            ).fetchdf()

            for r in df.itertuples(index=False):
                writer.writerow(
                    [
                        r.symbol,
                        r.company_name,
                        r.industry,
                        clean_num(r.close, 2),
                        clean_num(r.pct_change_1d, 2),
                        clean_int(r.rs_rating),
                        clean_int(r.rs_3m_rating),
                        clean_num(r.mansfield_rs, 2),
                        clean_num(r.market_cap_cr, 1),
                        clean_num(r.pe_ratio, 2),
                        clean_num(r.pat_qoq_q1, 1),
                        clean_num(r.pat_qoq_q2, 1),
                        clean_num(r.pat_qoq_2q_min, 1),
                        clean_num(r.pat_yoy_q1, 1),
                        clean_num(r.pat_yoy_q2, 1),
                        clean_num(r.pat_yoy_2q_min, 1),
                        clean_num(r.eps_q1, 2),
                        clean_num(r.eps_qoq_q1, 1),
                        clean_num(r.eps_yoy_q1, 1),
                        clean_num(r.dma_200, 2),
                        clean_num(r.dist_dma_200_pct, 2),
                        clean_num(r.avg_turnover_20_cr, 2),
                        clean_num(r.vol_ratio_20, 2),
                        clean_num(r.ret_3m, 1),
                        clean_num(r.ret_1y, 1),
                        clean_num(r.pct_from_52w_high, 1),
                    ]
                )

        output.seek(0)
        filename = f"nse_screener_{universe.lower()}_{latest_date or 'empty'}.csv"
        return StreamingResponse(
            iter([output.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    finally:
        con.close()


