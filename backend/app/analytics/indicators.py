import logging
from typing import Optional
import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)


def compute_ibd_rs_raw(close: pd.Series) -> pd.Series:
    """
    IBD-style weighted 12-month Relative Strength raw score:
      RS_raw = 0.40 * R_63 + 0.20 * R_126 + 0.20 * R_189 + 0.20 * R_252
    Gracefully re-weights available horizons when a stock has >= 63 trading days
    of history (e.g., recent IPOs) so leaders aren't dropped prematurely.
    """
    r63 = close / close.shift(63) - 1.0
    r126 = close / close.shift(126) - 1.0
    r189 = close / close.shift(189) - 1.0
    r252 = close / close.shift(252) - 1.0

    weights = [
        (r63, 0.40),
        (r126, 0.20),
        (r189, 0.20),
        (r252, 0.20),
    ]

    weighted_sum = pd.Series(0.0, index=close.index, dtype="float64")
    total_weight = pd.Series(0.0, index=close.index, dtype="float64")

    for ret, w in weights:
        valid = ret.notna()
        weighted_sum = weighted_sum + ret.fillna(0.0) * w
        total_weight = total_weight + valid.astype("float64") * w

    # Require at least 63-day return to produce a meaningful RS score
    rs_raw = np.where(r63.notna() & (total_weight > 0), weighted_sum / total_weight, np.nan)
    return pd.Series(rs_raw, index=close.index, dtype="float64")


def compute_mansfield_rs(close: pd.Series, benchmark_close: pd.Series) -> pd.Series:
    """
    Mansfield Relative Strength vs benchmark (Nifty 500):
      RP_t = Close_stock,t / Close_benchmark,t
      MRS_t = ((RP_t / SMA_252(RP)_t) - 1) * 100
    Uses min_periods=126 so stocks with 6-12 months of history still get a baseline.
    """
    valid_bench = benchmark_close.replace(0, np.nan)
    rp = close / valid_bench
    rp_sma = rp.rolling(window=252, min_periods=126).mean()
    mrs = ((rp / rp_sma) - 1.0) * 100.0
    return mrs


def compute_rsi(close: pd.Series, period: int = 14) -> pd.Series:
    """
    Wilder's Relative Strength Index (default 14-period, RMA smoothing seeded by
    the SMA of the first `period` price changes). Matches TradingView / Groww.
    """
    c = close.astype("float64")
    out = pd.Series(np.nan, index=c.index, dtype="float64")
    valid_pos = np.flatnonzero(c.notna().to_numpy())
    if len(valid_pos) <= period:
        return out

    vals = c.to_numpy()
    gains = np.zeros(len(valid_pos), dtype="float64")
    losses = np.zeros(len(valid_pos), dtype="float64")
    for k in range(1, len(valid_pos)):
        delta = vals[valid_pos[k]] - vals[valid_pos[k - 1]]
        if delta > 0:
            gains[k] = delta
        elif delta < 0:
            losses[k] = -delta

    avg_gain = float(np.mean(gains[1 : period + 1]))
    avg_loss = float(np.mean(losses[1 : period + 1]))

    def _rsi(ag: float, al: float) -> float:
        if al == 0.0:
            return 50.0 if ag == 0.0 else 100.0
        rs = ag / al
        return 100.0 - (100.0 / (1.0 + rs))

    out.iloc[valid_pos[period]] = _rsi(avg_gain, avg_loss)
    for k in range(period + 1, len(valid_pos)):
        avg_gain = (avg_gain * (period - 1) + gains[k]) / period
        avg_loss = (avg_loss * (period - 1) + losses[k]) / period
        out.iloc[valid_pos[k]] = _rsi(avg_gain, avg_loss)

    return out


def compute_roc(close: pd.Series, period: int = 25) -> pd.Series:
    """
    Rate of Change (%) over `period` trading sessions:
      ROC(n)_t = ((Close_t - Close_{t-n}) / Close_{t-n}) * 100
    """
    c = close.astype("float64")
    out = pd.Series(np.nan, index=c.index, dtype="float64")
    valid_pos = np.flatnonzero(c.notna().to_numpy())
    if len(valid_pos) <= period:
        return out

    vals = c.to_numpy()
    for k in range(period, len(valid_pos)):
        curr = vals[valid_pos[k]]
        base = vals[valid_pos[k - period]]
        if base > 0:
            out.iloc[valid_pos[k]] = ((curr - base) / base) * 100.0
    return out


def compute_daily_metrics(
    prices_df: pd.DataFrame,
    benchmark_df: pd.DataFrame,
    stocks_df: pd.DataFrame,
    benchmark_index: str = "NIFTY500",
) -> pd.DataFrame:
    """
    Compute all per-stock daily indicators, RS Rating (1-99), Mansfield RS,
    DMAs, Turnover, New Highs/Lows, and Today's Action flags across all dates.

    prices_df columns: symbol, trade_date, open, high, low, close, volume, turnover_cr
    benchmark_df columns: index_code, trade_date, close
    stocks_df columns: symbol, shares_outstanding, market_cap_cr
    """
    if prices_df.empty:
        return pd.DataFrame()

    df = prices_df.copy()
    df["trade_date"] = pd.to_datetime(df["trade_date"])
    df = df.sort_values(["symbol", "trade_date"]).reset_index(drop=True)

    # Prepare benchmark series (prefer NIFTY500, fall back to NIFTY50 or equal-weighted proxy)
    bench_sub = benchmark_df[benchmark_df["index_code"] == benchmark_index] if not benchmark_df.empty else pd.DataFrame()
    if bench_sub.empty and not benchmark_df.empty:
        bench_sub = benchmark_df.drop_duplicates(subset=["trade_date"])

    if not bench_sub.empty:
        bench_map = (
            bench_sub.assign(trade_date=pd.to_datetime(bench_sub["trade_date"]))
            .sort_values("trade_date")
            .drop_duplicates(subset=["trade_date"], keep="last")
            .set_index("trade_date")["close"]
        )
        # Reindex to all trading dates in prices_df with forward fill for minor holiday alignment
        all_dates = pd.Index(sorted(df["trade_date"].unique()))
        bench_aligned = bench_map.reindex(all_dates).ffill().bfill()
    else:
        # Synthetic equal-weighted close index fallback
        bench_aligned = df.groupby("trade_date")["close"].mean().sort_index()

    # Map shares_outstanding & fallback market_cap_cr
    shares_map = {}
    fallback_mcap_map = {}
    if not stocks_df.empty:
        for row in stocks_df.itertuples(index=False):
            if pd.notna(getattr(row, "shares_outstanding", None)) and row.shares_outstanding > 0:
                shares_map[row.symbol] = float(row.shares_outstanding)
            if pd.notna(getattr(row, "market_cap_cr", None)) and row.market_cap_cr > 0:
                fallback_mcap_map[row.symbol] = float(row.market_cap_cr)

    # Vectorized per-symbol feature computation
    out_chunks = []
    for symbol, grp in df.groupby("symbol", sort=False):
        g = grp.sort_values("trade_date").copy()
        close = g["close"].astype("float64")
        high = g["high"].astype("float64")
        vol = g["volume"].astype("float64").fillna(0.0)
        turnover = g["turnover_cr"].astype("float64")
        turnover = turnover.where(turnover.notna() & (turnover > 0), (close * vol) / 1e7)

        prev_close = close.shift(1)
        g["pct_change_1d"] = ((close - prev_close) / prev_close) * 100.0

        # Moving Averages
        g["dma_20"] = close.rolling(20, min_periods=20).mean()
        g["dma_50"] = close.rolling(50, min_periods=50).mean()
        g["ema_50"] = close.ewm(span=50, adjust=False, min_periods=50).mean()
        g["dma_100"] = close.rolling(100, min_periods=100).mean()
        g["dma_150"] = close.rolling(150, min_periods=150).mean()
        g["dma_200"] = close.rolling(200, min_periods=200).mean()

        g["dist_dma_200_pct"] = ((close - g["dma_200"]) / g["dma_200"]) * 100.0
        g["dma_200_rising"] = (g["dma_200"] > g["dma_200"].shift(21)).fillna(False)

        # Volume & Turnover
        g["avg_vol_20"] = vol.rolling(20, min_periods=10).mean()
        g["vol_ratio_20"] = np.where(g["avg_vol_20"] > 0, vol / g["avg_vol_20"], np.nan)
        g["turnover_cr"] = turnover
        g["avg_turnover_20_cr"] = turnover.rolling(20, min_periods=10).mean()

        # Trailing returns (%)
        g["ret_1m"] = (close / close.shift(21) - 1.0) * 100.0
        g["ret_3m"] = (close / close.shift(63) - 1.0) * 100.0
        g["ret_6m"] = (close / close.shift(126) - 1.0) * 100.0
        g["ret_1y"] = (close / close.shift(252) - 1.0) * 100.0

        # IBD RS raw score
        g["rs_raw"] = compute_ibd_rs_raw(close)

        # Mansfield RS vs Benchmark
        bench_series = g["trade_date"].map(bench_aligned).astype("float64")
        g["mansfield_rs"] = compute_mansfield_rs(close, bench_series)

        # 52W High & Distance
        g["high_52w"] = close.rolling(252, min_periods=63).max()
        g["pct_from_52w_high"] = ((close - g["high_52w"]) / g["high_52w"]) * 100.0

        # New Highs / New Lows (closing-price basis vs prior N trading days)
        prior_close = close.shift(1)
        g["is_new_high_1m"] = (close > prior_close.rolling(21, min_periods=15).max()).fillna(False)
        g["is_new_low_1m"] = (close < prior_close.rolling(21, min_periods=15).min()).fillna(False)
        g["is_new_high_3m"] = (close > prior_close.rolling(63, min_periods=42).max()).fillna(False)
        g["is_new_low_3m"] = (close < prior_close.rolling(63, min_periods=42).min()).fillna(False)
        g["is_new_high_1y"] = (close > prior_close.rolling(252, min_periods=180).max()).fillna(False)
        g["is_new_low_1y"] = (close < prior_close.rolling(252, min_periods=180).min()).fillna(False)

        # Action scans (independent of RS rating; leader_slipping computed after RS percentile)
        g["is_up_4pct_vol"] = (
            (g["pct_change_1d"] >= 4.0) & (g["vol_ratio_20"] >= 2.0)
        ).fillna(False)

        prior_20d_high = high.shift(1).rolling(20, min_periods=15).max()
        g["is_breakout"] = (
            (close > prior_20d_high)
            & (g["pct_change_1d"] >= 2.0)
            & (g["vol_ratio_20"] >= 1.5)
            & (close > g["dma_50"])
        ).fillna(False)

        # Helper columns for leaders slipping (computed after RS rating)
        g["_crossed_below_ema50"] = (
            (prev_close >= g["ema_50"].shift(1)) & (close < g["ema_50"])
        ).fillna(False)

        # Dynamic Market Cap (₹ Cr)
        shares = shares_map.get(symbol)
        if shares:
            g["market_cap_cr"] = (close * shares) / 1e7
        else:
            # Scale cached latest market cap linearly with close if shares_outstanding unavailable
            fallback_mcap = fallback_mcap_map.get(symbol)
            last_c = close.iloc[-1]
            if fallback_mcap and last_c > 0:
                g["market_cap_cr"] = fallback_mcap * (close / last_c)
            else:
                g["market_cap_cr"] = np.nan

        out_chunks.append(g)

    metrics = pd.concat(out_chunks, ignore_index=True)

    # Cross-sectional IBD RS Rating (1-99 percentile per trade_date)
    ranks = metrics.groupby("trade_date")["rs_raw"].rank(method="average")
    counts = metrics.groupby("trade_date")["rs_raw"].transform("count")
    norm_pct = np.where(counts > 1, (ranks - 1.0) / (counts - 1.0), 0.5)
    rs_rating = np.where(ranks.notna(), np.round(norm_pct * 98.0) + 1.0, np.nan)
    metrics["rs_rating"] = pd.Series(rs_rating, index=metrics.index).clip(1, 99).astype("Int64")

    # Cross-sectional 3-Month RS Rating (1-99 percentile of 63-day return per trade_date)
    ranks_3m = metrics.groupby("trade_date")["ret_3m"].rank(method="average")
    counts_3m = metrics.groupby("trade_date")["ret_3m"].transform("count")
    norm_pct_3m = np.where(counts_3m > 1, (ranks_3m - 1.0) / (counts_3m - 1.0), 0.5)
    rs_3m_rating = np.where(ranks_3m.notna(), np.round(norm_pct_3m * 98.0) + 1.0, np.nan)
    metrics["rs_3m_rating"] = pd.Series(rs_3m_rating, index=metrics.index).clip(1, 99).astype("Int64")

    # Fresh 3M RS breakout: currently > 75 and was <= 75 at least once in the prior 10 trading sessions
    rs3m_float = metrics["rs_3m_rating"].astype("float64")
    rs3m_prev_10d_min = rs3m_float.groupby(metrics["symbol"], sort=False).transform(
        lambda s: s.shift(1).rolling(10, min_periods=1).min()
    )
    metrics["rs_3m_crossed_75_10d"] = (
        (rs3m_float > 75.0) & rs3m_prev_10d_min.notna() & (rs3m_prev_10d_min <= 75.0)
    ).fillna(False)

    # Leaders Slipping: RS 80+ stocks closing below their 50-day EMA today
    metrics["is_leader_slipping"] = (
        (metrics["rs_rating"].fillna(0) >= 80) & metrics["_crossed_below_ema50"]
    ).fillna(False)

    metrics["trade_date"] = metrics["trade_date"].dt.date

    cols = [
        "symbol",
        "trade_date",
        "close",
        "pct_change_1d",
        "dma_20",
        "dma_50",
        "ema_50",
        "dma_100",
        "dma_150",
        "dma_200",
        "dist_dma_200_pct",
        "dma_200_rising",
        "avg_vol_20",
        "vol_ratio_20",
        "turnover_cr",
        "avg_turnover_20_cr",
        "rs_raw",
        "rs_rating",
        "rs_3m_rating",
        "rs_3m_crossed_75_10d",
        "mansfield_rs",
        "ret_1m",
        "ret_3m",
        "ret_6m",
        "ret_1y",
        "high_52w",
        "pct_from_52w_high",
        "is_new_high_1m",
        "is_new_low_1m",
        "is_new_high_3m",
        "is_new_low_3m",
        "is_new_high_1y",
        "is_new_low_1y",
        "is_up_4pct_vol",
        "is_breakout",
        "is_leader_slipping",
        "market_cap_cr",
    ]
    return metrics[cols]
