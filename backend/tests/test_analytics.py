from datetime import date, timedelta
import numpy as np
import pandas as pd
import pytest

from app.analytics.breadth import compute_universe_breadth
from app.analytics.indicators import compute_daily_metrics, compute_roc, compute_rsi


def _build_synthetic_fixture(n_days: int = 300):
    dates = []
    cur = date(2025, 1, 1)
    while len(dates) < n_days:
        if cur.weekday() < 5:
            dates.append(cur)
        cur += timedelta(days=1)

    t = np.arange(n_days, dtype=float)

    # Benchmark rises steadily 10% over period
    bench_close = 20000.0 * (1.0 + 0.0004 * t)
    bench_df = pd.DataFrame(
        {
            "index_code": "NIFTY500",
            "trade_date": dates,
            "open": bench_close,
            "high": bench_close * 1.005,
            "low": bench_close * 0.995,
            "close": bench_close,
        }
    )

    # Stock A: strong leader (+0.3% daily) with 2x volume spike + 5% jump on final day
    close_a = 100.0 * np.exp(0.003 * t)
    vol_a = np.full(n_days, 1_000_000.0)
    close_a[-1] = close_a[-2] * 1.055  # +5.5% jump on last day
    vol_a[-1] = 3_000_000.0  # 3x average volume

    # Stock B: flat / mild uptrend (~benchmark)
    close_b = 500.0 * (1.0 + 0.0004 * t)
    vol_b = np.full(n_days, 200_000.0)

    # Stock C: weak downtrend (-0.2% daily)
    close_c = 200.0 * np.exp(-0.002 * t)
    vol_c = np.full(n_days, 500_000.0)

    # Stock D: strong RS leader that slips below 50 EMA on final day
    close_d = 100.0 * np.exp(0.0032 * t)
    close_d[-25:] = close_d[-26] * np.linspace(1.0, 0.99, 25)  # hover near EMA50
    # Ensure penultimate day is above EMA50 and last day drops sharply below EMA50
    close_d[-2] = close_d[-26] * 1.03
    close_d[-1] = close_d[-26] * 0.90
    vol_d = np.full(n_days, 400_000.0)

    def _make_df(sym, c, v):
        return pd.DataFrame(
            {
                "symbol": sym,
                "trade_date": dates,
                "open": c * 0.995,
                "high": c * 1.005,
                "low": c * 0.99,
                "close": c,
                "volume": v,
                "turnover_cr": (c * v) / 1e7,
            }
        )

    prices_df = pd.concat(
        [
            _make_df("LEADER", close_a, vol_a),
            _make_df("BENCHM", close_b, vol_b),
            _make_df("LAGGARD", close_c, vol_c),
            _make_df("SLIPPER", close_d, vol_d),
        ],
        ignore_index=True,
    )

    stocks_df = pd.DataFrame(
        {
            "symbol": ["LEADER", "BENCHM", "LAGGARD", "SLIPPER"],
            "shares_outstanding": [1e8, 5e7, 2e8, 1e8],  # 10 Cr, 5 Cr, 20 Cr, 10 Cr shares
            "market_cap_cr": [np.nan, np.nan, np.nan, np.nan],
        }
    )

    return prices_df, bench_df, stocks_df, dates[-1]


def test_rs_mansfield_dma200_turnover_and_mcap():
    prices_df, bench_df, stocks_df, latest_date = _build_synthetic_fixture(300)
    metrics = compute_daily_metrics(prices_df, bench_df, stocks_df)
    latest = metrics[metrics["trade_date"] == latest_date].set_index("symbol")

    # 1. IBD RS Rating ordering (1-99)
    assert latest.loc["LEADER", "rs_rating"] == 99
    assert latest.loc["LAGGARD", "rs_rating"] == 1
    assert latest.loc["LEADER", "rs_rating"] > latest.loc["BENCHM", "rs_rating"] > latest.loc["LAGGARD", "rs_rating"]

    # 2. Mansfield RS sign vs Nifty 500
    assert latest.loc["LEADER", "mansfield_rs"] > 0
    assert latest.loc["LAGGARD", "mansfield_rs"] < 0
    assert abs(latest.loc["BENCHM", "mansfield_rs"]) < 1.0

    # 3. DMA 200 & position
    assert latest.loc["LEADER", "close"] > latest.loc["LEADER", "dma_200"]
    assert latest.loc["LEADER", "dist_dma_200_pct"] > 0
    assert bool(latest.loc["LEADER", "dma_200_rising"]) is True

    assert latest.loc["LAGGARD", "close"] < latest.loc["LAGGARD", "dma_200"]
    assert latest.loc["LAGGARD", "dist_dma_200_pct"] < 0
    assert bool(latest.loc["LAGGARD", "dma_200_rising"]) is False

    # 4. 20D Avg Turnover (₹ Cr) and Dynamic Market Cap (₹ Cr)
    assert latest.loc["LEADER", "avg_turnover_20_cr"] > 0
    expected_mcap = (latest.loc["LEADER", "close"] * 1e8) / 1e7
    assert pytest.approx(latest.loc["LEADER", "market_cap_cr"], rel=1e-4) == expected_mcap

    # 5. Today's Action flags
    assert bool(latest.loc["LEADER", "is_up_4pct_vol"]) is True
    assert bool(latest.loc["LEADER", "is_breakout"]) is True
    assert bool(latest.loc["LEADER", "is_new_high_1y"]) is True
    assert bool(latest.loc["LAGGARD", "is_new_low_1y"]) is True


def test_market_breadth_internals():
    prices_df, bench_df, stocks_df, latest_date = _build_synthetic_fixture(300)
    metrics = compute_daily_metrics(prices_df, bench_df, stocks_df)
    breadth = compute_universe_breadth(
        metrics,
        index_code="NIFTY500",
        symbols=["LEADER", "BENCHM", "LAGGARD", "SLIPPER"],
    )

    latest = breadth[breadth["trade_date"] == latest_date].iloc[0]

    # LEADER, BENCHM, SLIPPER are above 200 DMA (3 of 4 = 75%)
    assert pytest.approx(latest["pct_above_200d"], abs=0.1) == 75.0
    # LEADER & BENCHM rose; LAGGARD & SLIPPER fell on last day
    assert latest["advances"] == 2
    assert latest["declines"] == 2
    assert latest["nh_1y"] >= 2  # LEADER and BENCHM hit 1Y high
    assert latest["nl_1y"] == 1  # LAGGARD hit 1Y low
    assert latest["net_hl_1y"] == latest["nh_1y"] - latest["nl_1y"]
    assert pd.notna(latest["net_hl_sma9_1y"])
    assert pd.notna(latest["ad_ratio_20d"])
    assert pd.notna(latest["ad_ratio_40d"])
    assert latest["total_turnover_cr"] > 0


def test_rs_3m_crossed_75_10d_filter():
    n_days = 100
    dates = []
    cur = date(2025, 1, 1)
    while len(dates) < n_days:
        if cur.weekday() < 5:
            dates.append(cur)
        cur += timedelta(days=1)

    t = np.arange(n_days, dtype=float)
    bench_df = pd.DataFrame(
        {
            "index_code": "NIFTY500",
            "trade_date": dates,
            "open": 20000.0 + t,
            "high": 20050.0 + t,
            "low": 19950.0 + t,
            "close": 20000.0 + t,
        }
    )

    # 17 stocks total so top 4 on any day have rs_3m_rating > 75 (80, 86, 93, 99).
    def _make_df(sym, c):
        return pd.DataFrame(
            {
                "symbol": sym,
                "trade_date": dates,
                "open": c,
                "high": c,
                "low": c,
                "close": c,
                "volume": np.full(n_days, 100_000.0),
                "turnover_cr": (c * 100_000.0) / 1e7,
            }
        )

    series_map = {}
    # 12 steady laggards/mid-pack stocks
    for i, slope in enumerate([-0.004, -0.003, -0.002, -0.001, 0.0, 0.0005]):
        series_map[f"BASE{i}"] = 100.0 * np.exp(slope * t)
    for i in range(6, 12):
        series_map[f"BASE{i}"] = 100.0 * np.exp((-0.005 + 0.0001 * i) * t)

    # Sustained top leader: always > 75 well beyond 10 trading days -> False
    series_map["SUSTAINED"] = 100.0 * np.exp(0.010 * t)

    # Crossed > 75 exactly 11 trading days ago (-11 is >75, -12 was <=75) -> False
    c_11d = 100.0 * np.exp(0.0002 * t)
    c_11d[-11:] = c_11d[-11:] * 1.80
    series_map["CROSSED_11D_AGO"] = c_11d

    # Crossed > 75 exactly 10 trading days ago (-10 is >75, -11 was <=75) -> True
    c_10d = 100.0 * np.exp(0.0001 * t)
    c_10d[-10:] = c_10d[-10:] * 1.75
    series_map["CROSSED_10D_AGO"] = c_10d

    # Fresh crossover 2 days ago -> True
    c_fresh = 100.0 * np.exp(0.0003 * t)
    c_fresh[-2:] = c_fresh[-2:] * 2.50
    series_map["FRESH_CROSS"] = c_fresh

    # Crossed > 75 recently but slipped back <= 75 on the latest day -> False
    c_slipped = 100.0 * np.exp(0.0002 * t)
    c_slipped[-5:-1] = c_slipped[-5:-1] * 2.20
    c_slipped[-1] = c_slipped[-1] * 0.50
    series_map["SLIPPED_BELOW"] = c_slipped

    prices_df = pd.concat([_make_df(sym, c) for sym, c in series_map.items()], ignore_index=True)
    stocks_df = pd.DataFrame(
        {
            "symbol": list(series_map.keys()),
            "shares_outstanding": [1e7] * len(series_map),
            "market_cap_cr": [np.nan] * len(series_map),
        }
    )

    metrics = compute_daily_metrics(prices_df, bench_df, stocks_df)
    latest = metrics[metrics["trade_date"] == dates[-1]].set_index("symbol")

    assert latest.loc["SUSTAINED", "rs_3m_rating"] > 75
    assert bool(latest.loc["SUSTAINED", "rs_3m_crossed_75_10d"]) is False

    assert latest.loc["CROSSED_11D_AGO", "rs_3m_rating"] > 75
    assert bool(latest.loc["CROSSED_11D_AGO", "rs_3m_crossed_75_10d"]) is False

    assert latest.loc["CROSSED_10D_AGO", "rs_3m_rating"] > 75
    assert bool(latest.loc["CROSSED_10D_AGO", "rs_3m_crossed_75_10d"]) is True

    assert latest.loc["FRESH_CROSS", "rs_3m_rating"] > 75
    assert bool(latest.loc["FRESH_CROSS", "rs_3m_crossed_75_10d"]) is True

    assert latest.loc["SLIPPED_BELOW", "rs_3m_rating"] <= 75
    assert bool(latest.loc["SLIPPED_BELOW", "rs_3m_crossed_75_10d"]) is False

    assert latest.loc["BASE0", "rs_3m_rating"] <= 75
    assert bool(latest.loc["BASE0", "rs_3m_crossed_75_10d"]) is False


def test_rsi_14_and_roc_25():
    # Classic Wilder RSI(14) textbook reference sequence
    wilder_closes = pd.Series(
        [
            44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
            45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64,
        ]
    )
    rsi = compute_rsi(wilder_closes, period=14)
    assert rsi.iloc[:14].isna().all()
    assert pytest.approx(rsi.iloc[14], abs=0.05) == 70.46
    assert pytest.approx(rsi.iloc[15], abs=0.05) == 66.25
    assert pytest.approx(rsi.iloc[19], abs=0.05) == 57.92

    # Monotonic rise -> RSI == 100; monotonic fall -> RSI == 0; flat -> RSI == 50
    assert compute_rsi(pd.Series(np.arange(1.0, 25.0)), period=14).iloc[-1] == pytest.approx(100.0)
    assert compute_rsi(pd.Series(np.arange(25.0, 1.0, -1.0)), period=14).iloc[-1] == pytest.approx(0.0)
    assert compute_rsi(pd.Series([100.0] * 20), period=14).iloc[-1] == pytest.approx(50.0)

    # ROC(25): ((close[t] - close[t-25]) / close[t-25]) * 100
    roc_closes = pd.Series([100.0] * 25 + [125.0, 80.0])
    roc = compute_roc(roc_closes, period=25)
    assert roc.iloc[:25].isna().all()
    assert roc.iloc[25] == pytest.approx(25.0)
    assert roc.iloc[26] == pytest.approx(-20.0)
