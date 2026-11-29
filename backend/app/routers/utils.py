import math
from typing import Any


def clean_num(val: Any, digits: int = 2) -> Any:
    if val is None:
        return None
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        return round(f, digits)
    except (TypeError, ValueError):
        return val


def clean_int(val: Any) -> Any:
    if val is None:
        return None
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        return int(round(f))
    except (TypeError, ValueError):
        return None


def participation_status(pct: float | None) -> str:
    if pct is None:
        return "No data"
    if pct > 80:
        return "Stretched"
    if pct >= 50:
        return "Healthy"
    if pct >= 20:
        return "Weakening"
    return "Washed out"


def ad_ratio_status(ratio: float | None) -> str:
    if ratio is None:
        return "No data"
    if ratio > 1.25:
        return "Strong"
    if ratio >= 0.75:
        return "Neutral"
    return "Weak"

