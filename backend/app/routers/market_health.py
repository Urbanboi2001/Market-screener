from fastapi import APIRouter, Query
from app.config import DEFAULT_UNIVERSE, UNIVERSES
from app.db import get_connection
from app.routers.utils import ad_ratio_status, clean_int, clean_num, participation_status

router = APIRouter(prefix="/api", tags=["market-health"])

RANGE_TRADING_DAYS = {
    "3M": 65,
    "6M": 130,
    "1Y": 255,
}


@router.get("/market-health")
def get_market_health(
    universe: str = Query(DEFAULT_UNIVERSE),
    range_period: str = Query("6M", alias="range"),
):
    uni = universe.upper() if universe.upper() in UNIVERSES else DEFAULT_UNIVERSE
    days = RANGE_TRADING_DAYS.get(range_period.upper(), 130)

    con = get_connection(read_only=True)
    try:
        breadth_df = con.execute(
            """
            SELECT * FROM market_breadth_daily
            WHERE index_code = ?
            ORDER BY trade_date DESC
            LIMIT ?
            """,
            [uni, days],
        ).fetchdf()

        if breadth_df.empty:
            return {
                "has_data": False,
                "universe": uni,
                "universe_label": UNIVERSES[uni]["label"],
                "available_universes": [
                    {"code": k, "label": v["label"]} for k, v in UNIVERSES.items()
                ],
                "range": range_period.upper(),
                "latest_date": None,
                "kpis": None,
                "latest_internals": None,
                "series": [],
            }

        breadth_df = breadth_df.sort_values("trade_date").reset_index(drop=True)
        min_dt = breadth_df["trade_date"].iloc[0]

        bench_df = con.execute(
            """
            SELECT trade_date, close FROM benchmark_prices
            WHERE index_code = ? AND trade_date >= ?
            ORDER BY trade_date ASC
            """,
            [uni, min_dt],
        ).fetchdf()

        # Fallback to NIFTY500 benchmark if sub-universe uses same proxy
        if bench_df.empty:
            bench_df = con.execute(
                """
                SELECT trade_date, close FROM benchmark_prices
                WHERE index_code = 'NIFTY500' AND trade_date >= ?
                ORDER BY trade_date ASC
                """,
                [min_dt],
            ).fetchdf()

        bench_map = {}
        bench_dates = []
        if not bench_df.empty:
            for row in bench_df.itertuples(index=False):
                d_str = str(row.trade_date)[:10]
                bench_map[d_str] = float(row.close)
                bench_dates.append((d_str, float(row.close)))

        # Compute benchmark daily % change on latest day
        bench_latest = None
        bench_change_pct = None
        if len(bench_dates) >= 2:
            bench_latest = bench_dates[-1][1]
            prev_b = bench_dates[-2][1]
            if prev_b > 0:
                bench_change_pct = ((bench_latest - prev_b) / prev_b) * 100.0
        elif len(bench_dates) == 1:
            bench_latest = bench_dates[-1][1]

        series = []
        last_bench = None
        for row in breadth_df.itertuples(index=False):
            d_str = str(row.trade_date)[:10]
            b_val = bench_map.get(d_str, last_bench)
            if b_val is not None:
                last_bench = b_val

            series.append(
                {
                    "date": d_str,
                    "benchmark_close": clean_num(b_val, 2),
                    "total_stocks": clean_int(row.total_stocks),
                    "advances": clean_int(row.advances),
                    "declines": clean_int(row.declines),
                    "unchanged": clean_int(row.unchanged),
                    "median_return_pct": clean_num(row.median_return_pct, 2),
                    "total_turnover_cr": clean_num(row.total_turnover_cr, 1),
                    "pct_above_20d": clean_num(row.pct_above_20d, 1),
                    "pct_above_50d": clean_num(row.pct_above_50d, 1),
                    "pct_above_100d": clean_num(row.pct_above_100d, 1),
                    "pct_above_200d": clean_num(row.pct_above_200d, 1),
                    "nh_1m": clean_int(row.nh_1m),
                    "nl_1m": clean_int(row.nl_1m),
                    "net_hl_1m": clean_int(row.net_hl_1m),
                    "net_hl_sma9_1m": clean_num(row.net_hl_sma9_1m, 1),
                    "nh_3m": clean_int(row.nh_3m),
                    "nl_3m": clean_int(row.nl_3m),
                    "net_hl_3m": clean_int(row.net_hl_3m),
                    "net_hl_sma9_3m": clean_num(row.net_hl_sma9_3m, 1),
                    "nh_1y": clean_int(row.nh_1y),
                    "nl_1y": clean_int(row.nl_1y),
                    "net_hl_1y": clean_int(row.net_hl_1y),
                    "net_hl_sma9_1y": clean_num(row.net_hl_sma9_1y, 1),
                    "ad_ratio_20d": clean_num(row.ad_ratio_20d, 2),
                    "ad_ratio_40d": clean_num(row.ad_ratio_40d, 2),
                    "ad_line_cum": clean_int(row.ad_line_cum),
                }
            )

        latest = series[-1]
        latest_internals = {
            "participation": {
                "20D": {
                    "value": latest["pct_above_20d"],
                    "status": participation_status(latest["pct_above_20d"]),
                },
                "50D": {
                    "value": latest["pct_above_50d"],
                    "status": participation_status(latest["pct_above_50d"]),
                },
                "100D": {
                    "value": latest["pct_above_100d"],
                    "status": participation_status(latest["pct_above_100d"]),
                },
                "200D": {
                    "value": latest["pct_above_200d"],
                    "status": participation_status(latest["pct_above_200d"]),
                },
            },
            "new_highs_lows": {
                "1M": {
                    "nh": latest["nh_1m"],
                    "nl": latest["nl_1m"],
                    "net": latest["net_hl_1m"],
                    "sma9": latest["net_hl_sma9_1m"],
                    "status": "More highs than lows" if (latest["net_hl_1m"] or 0) >= 0 else "More lows than highs",
                },
                "3M": {
                    "nh": latest["nh_3m"],
                    "nl": latest["nl_3m"],
                    "net": latest["net_hl_3m"],
                    "sma9": latest["net_hl_sma9_3m"],
                    "status": "More highs than lows" if (latest["net_hl_3m"] or 0) >= 0 else "More lows than highs",
                },
                "1Y": {
                    "nh": latest["nh_1y"],
                    "nl": latest["nl_1y"],
                    "net": latest["net_hl_1y"],
                    "sma9": latest["net_hl_sma9_1y"],
                    "status": "More highs than lows" if (latest["net_hl_1y"] or 0) >= 0 else "More lows than highs",
                },
            },
            "advance_decline": {
                "20D": {
                    "value": latest["ad_ratio_20d"],
                    "status": ad_ratio_status(latest["ad_ratio_20d"]),
                },
                "40D": {
                    "value": latest["ad_ratio_40d"],
                    "status": ad_ratio_status(latest["ad_ratio_40d"]),
                },
                "AD_LINE": {
                    "value": latest["ad_line_cum"],
                    "status": "Advancing" if (latest["advances"] or 0) >= (latest["declines"] or 0) else "Declining",
                },
                "advances": latest["advances"],
                "declines": latest["declines"],
            },
        }

        return {
            "has_data": True,
            "universe": uni,
            "universe_label": UNIVERSES[uni]["label"],
            "available_universes": [
                {"code": k, "label": v["label"]} for k, v in UNIVERSES.items()
            ],
            "range": range_period.upper(),
            "latest_date": latest["date"],
            "kpis": {
                "advances": latest["advances"],
                "declines": latest["declines"],
                "unchanged": latest["unchanged"],
                "total_stocks": latest["total_stocks"],
                "median_return_pct": latest["median_return_pct"],
                "total_turnover_cr": latest["total_turnover_cr"],
                "benchmark_close": clean_num(bench_latest, 2),
                "benchmark_change_pct": clean_num(bench_change_pct, 2),
            },
            "latest_internals": latest_internals,
            "series": series,
        }
    finally:
        con.close()


@router.get("/todays-action")
def get_todays_action(
    universe: str = Query(DEFAULT_UNIVERSE),
    limit: int = Query(8, ge=1, le=50),
):
    uni = universe.upper() if universe.upper() in UNIVERSES else DEFAULT_UNIVERSE
    con = get_connection(read_only=True)
    try:
        latest_row = con.execute("SELECT MAX(trade_date) FROM daily_metrics").fetchone()
        latest_date = latest_row[0] if latest_row else None
        if latest_date is None:
            return {"latest_date": None, "universe": uni, "buckets": {}}

        def _fetch_bucket(where_clause: str, order_by: str):
            total = con.execute(
                f"""
                SELECT COUNT(*)
                FROM daily_metrics m
                JOIN index_constituents ic ON m.symbol = ic.symbol AND ic.index_code = ?
                WHERE m.trade_date = ? AND {where_clause}
                """,
                [uni, latest_date],
            ).fetchone()[0]

            df = con.execute(
                f"""
                SELECT
                    m.symbol,
                    s.company_name,
                    s.industry,
                    m.close,
                    m.pct_change_1d,
                    m.vol_ratio_20,
                    m.rs_rating,
                    m.mansfield_rs,
                    m.market_cap_cr,
                    m.avg_turnover_20_cr
                FROM daily_metrics m
                JOIN index_constituents ic ON m.symbol = ic.symbol AND ic.index_code = ?
                JOIN stocks s ON m.symbol = s.symbol
                WHERE m.trade_date = ? AND {where_clause}
                ORDER BY {order_by}
                LIMIT ?
                """,
                [uni, latest_date, limit],
            ).fetchdf()

            items = []
            for r in df.itertuples(index=False):
                items.append(
                    {
                        "symbol": r.symbol,
                        "company_name": r.company_name,
                        "industry": r.industry,
                        "close": clean_num(r.close, 2),
                        "pct_change_1d": clean_num(r.pct_change_1d, 2),
                        "vol_ratio_20": clean_num(r.vol_ratio_20, 1),
                        "rs_rating": clean_int(r.rs_rating),
                        "mansfield_rs": clean_num(r.mansfield_rs, 2),
                        "market_cap_cr": clean_num(r.market_cap_cr, 1),
                        "avg_turnover_20_cr": clean_num(r.avg_turnover_20_cr, 2),
                    }
                )
            return {"total_count": int(total), "items": items}

        return {
            "latest_date": str(latest_date)[:10],
            "universe": uni,
            "buckets": {
                "up_4pct_vol": _fetch_bucket("m.is_up_4pct_vol = TRUE", "m.pct_change_1d DESC"),
                "breakouts": _fetch_bucket("m.is_breakout = TRUE", "m.vol_ratio_20 DESC"),
                "new_52w_highs": _fetch_bucket("m.is_new_high_1y = TRUE", "m.rs_rating DESC NULLS LAST, m.pct_change_1d DESC"),
                "leaders_slipping": _fetch_bucket("m.is_leader_slipping = TRUE", "m.rs_rating DESC NULLS LAST, m.pct_change_1d ASC"),
            },
        }
    finally:
        con.close()

