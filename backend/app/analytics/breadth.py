from typing import Dict, List
import numpy as np
import pandas as pd


def compute_universe_breadth(
    metrics_df: pd.DataFrame,
    index_code: str,
    symbols: List[str],
) -> pd.DataFrame:
    """
    Compute daily Market Internals breadth series for a given NSE universe:
      - Advances / Declines / Unchanged / Median Return / Total Turnover
      - Participation: % closing above 20D, 50D, 100D, 200D SMA
      - New Highs - Lows (1M, 3M, 1Y) + 9-session SMA
      - Advance / Decline Ratio (20D, 40D) & Cumulative A-D Line
    """
    if metrics_df.empty or not symbols:
        return pd.DataFrame()

    sub = metrics_df[metrics_df["symbol"].isin(symbols)].copy()
    if sub.empty:
        return pd.DataFrame()

    sub["trade_date"] = pd.to_datetime(sub["trade_date"])

    # Precompute indicator booleans for fast vectorized aggregation
    sub["is_adv"] = (sub["pct_change_1d"] > 0).fillna(False).astype("int32")
    sub["is_dec"] = (sub["pct_change_1d"] < 0).fillna(False).astype("int32")
    sub["is_unch"] = (sub["pct_change_1d"] == 0).fillna(False).astype("int32")

    for ma in (20, 50, 100, 200):
        col = f"dma_{ma}"
        valid = sub[col].notna()
        sub[f"valid_{ma}"] = valid.astype("int32")
        sub[f"above_{ma}"] = (valid & (sub["close"] > sub[col])).astype("int32")

    for w in ("1m", "3m", "1y"):
        sub[f"nh_{w}"] = sub[f"is_new_high_{w}"].fillna(False).astype("int32")
        sub[f"nl_{w}"] = sub[f"is_new_low_{w}"].fillna(False).astype("int32")

    grouped = sub.groupby("trade_date", sort=True)

    agg = pd.DataFrame(
        {
            "total_stocks": grouped["symbol"].count(),
            "advances": grouped["is_adv"].sum(),
            "declines": grouped["is_dec"].sum(),
            "unchanged": grouped["is_unch"].sum(),
            "median_return_pct": grouped["pct_change_1d"].median(),
            "total_turnover_cr": grouped["turnover_cr"].sum(),
            "above_20": grouped["above_20"].sum(),
            "valid_20": grouped["valid_20"].sum(),
            "above_50": grouped["above_50"].sum(),
            "valid_50": grouped["valid_50"].sum(),
            "above_100": grouped["above_100"].sum(),
            "valid_100": grouped["valid_100"].sum(),
            "above_200": grouped["above_200"].sum(),
            "valid_200": grouped["valid_200"].sum(),
            "nh_1m": grouped["nh_1m"].sum(),
            "nl_1m": grouped["nl_1m"].sum(),
            "nh_3m": grouped["nh_3m"].sum(),
            "nl_3m": grouped["nl_3m"].sum(),
            "nh_1y": grouped["nh_1y"].sum(),
            "nl_1y": grouped["nl_1y"].sum(),
        }
    ).sort_index()

    # Drop sparse/partial dates (<50% of typical universe coverage) so breadth never spikes on holidays/partial feeds
    if len(agg) >= 5:
        median_cov = float(agg["total_stocks"].median())
        agg = agg[agg["total_stocks"] >= max(1.0, median_cov * 0.5)]

    # Participation percentages
    for ma in (20, 50, 100, 200):
        agg[f"pct_above_{ma}d"] = np.where(
            agg[f"valid_{ma}"] > 0,
            (agg[f"above_{ma}"] / agg[f"valid_{ma}"]) * 100.0,
            np.nan,
        )

    # New Highs - Lows and 9-session SMA
    for w in ("1m", "3m", "1y"):
        agg[f"net_hl_{w}"] = agg[f"nh_{w}"] - agg[f"nl_{w}"]
        agg[f"net_hl_sma9_{w}"] = agg[f"net_hl_{w}"].rolling(9, min_periods=1).mean()

    # Rolling 20D & 40D Advance / Decline Ratio: sum(adv) / sum(dec)
    adv_20 = agg["advances"].rolling(20, min_periods=5).sum()
    dec_20 = agg["declines"].rolling(20, min_periods=5).sum()
    agg["ad_ratio_20d"] = np.where(dec_20 > 0, adv_20 / dec_20, np.nan)

    adv_40 = agg["advances"].rolling(40, min_periods=10).sum()
    dec_40 = agg["declines"].rolling(40, min_periods=10).sum()
    agg["ad_ratio_40d"] = np.where(dec_40 > 0, adv_40 / dec_40, np.nan)

    # Cumulative Advance-Decline Line
    agg["ad_line_cum"] = (agg["advances"] - agg["declines"]).cumsum().astype("int64")

    agg = agg.reset_index()
    agg["index_code"] = index_code
    agg["trade_date"] = agg["trade_date"].dt.date

    cols = [
        "index_code",
        "trade_date",
        "total_stocks",
        "advances",
        "declines",
        "unchanged",
        "median_return_pct",
        "total_turnover_cr",
        "pct_above_20d",
        "pct_above_50d",
        "pct_above_100d",
        "pct_above_200d",
        "nh_1m",
        "nl_1m",
        "net_hl_1m",
        "net_hl_sma9_1m",
        "nh_3m",
        "nl_3m",
        "net_hl_3m",
        "net_hl_sma9_3m",
        "nh_1y",
        "nl_1y",
        "net_hl_1y",
        "net_hl_sma9_1y",
        "ad_ratio_20d",
        "ad_ratio_40d",
        "ad_line_cum",
    ]
    return agg[cols]


def compute_all_universes_breadth(
    metrics_df: pd.DataFrame,
    membership: Dict[str, List[str]],
) -> pd.DataFrame:
    frames = []
    for index_code, syms in membership.items():
        if not syms:
            continue
        bdf = compute_universe_breadth(metrics_df, index_code, syms)
        if not bdf.empty:
            frames.append(bdf)
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True)

