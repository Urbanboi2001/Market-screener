from app.ingestion.quarterly import (
    QUARTERLY_SCHEMA_VERSION,
    build_quarterly_payload,
    merge_quarterly_entries,
    parse_screener_quarters_html,
    sanitize_scale_outliers,
)


SAMPLE_SCREENER_HTML = """
<section id="quarters">
  <table>
    <thead>
      <tr>
        <th></th>
        <th>Dec 2024</th>
        <th>Mar 2025</th>
        <th>Jun 2025</th>
        <th>Sep 2025</th>
        <th>Dec 2025</th>
        <th>Mar 2026</th>
        <th>Jun 2026</th>
        <th>Sep 2026</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Sales +</td>
        <td>1000</td>
        <td>1100</td>
        <td>1200</td>
        <td>1300</td>
        <td>1200</td>
        <td>1320</td>
        <td>1500</td>
        <td>1690</td>
      </tr>
      <tr>
        <td>Net Profit +</td>
        <td>100</td>
        <td>110</td>
        <td>120</td>
        <td>130</td>
        <td>125</td>
        <td>140</td>
        <td>156</td>
        <td>195</td>
      </tr>
      <tr>
        <td>EPS in Rs</td>
        <td>10.00</td>
        <td>11.00</td>
        <td>12.00</td>
        <td>13.00</td>
        <td>12.50</td>
        <td>14.00</td>
        <td>15.60</td>
        <td>19.50</td>
      </tr>
    </tbody>
  </table>
</section>
"""


def test_parse_screener_quarters_html_rev_pat_eps_qoq_and_yoy():
    parsed = parse_screener_quarters_html(SAMPLE_SCREENER_HTML)
    assert parsed is not None
    assert parsed["latest_quarter"] == "Sep 2026"
    assert len(parsed["quarters"]) == 8

    # Latest quarter (Sep 2026) vs Jun 2026 (QoQ) and Sep 2025 (YoY)
    q_latest = parsed["quarters"][-1]
    assert q_latest["q"] == "Sep 2026"
    assert q_latest["rev"] == 1690.0
    assert q_latest["rev_qoq"] == 12.7  # (1690-1500)/1500
    assert q_latest["rev_yoy"] == 30.0  # (1690-1300)/1300

    assert q_latest["pat"] == 195.0
    assert q_latest["pat_qoq"] == 25.0  # (195-156)/156
    assert q_latest["pat_yoy"] == 50.0  # (195-130)/130

    assert q_latest["eps"] == 19.5
    assert q_latest["eps_qoq"] == 25.0  # (19.5-15.6)/15.6
    assert q_latest["eps_yoy"] == 50.0  # (19.5-13.0)/13.0

    # Summary metrics
    assert parsed["pat_qoq_q1"] == 25.0
    assert parsed["pat_qoq_q2"] == 11.4  # (156-140)/140
    assert parsed["pat_qoq_2q_min"] == 11.4

    assert parsed["pat_yoy_q1"] == 50.0
    assert parsed["pat_yoy_q2"] == 30.0  # (156-120)/120
    assert parsed["pat_yoy_2q_min"] == 30.0

    assert parsed["eps_q1"] == 19.5
    assert parsed["eps_qoq_q1"] == 25.0
    assert parsed["eps_yoy_q1"] == 50.0


def test_date_matched_qoq_and_yoy_with_missing_quarter():
    # Missing Sep 2025: Dec 2025 QoQ should be None (not compared to Jun 2025),
    # while Jun 2026 YoY should still match Jun 2025!
    raw = [
        {"q": "Jun 2025", "rev": 100, "pat": 10, "eps": 1.0},
        {"q": "Dec 2025", "rev": 120, "pat": 12, "eps": 1.2},
        {"q": "Mar 2026", "rev": 130, "pat": 15, "eps": 1.5},
        {"q": "Jun 2026", "rev": 150, "pat": 20, "eps": 2.0},
        {"q": "Sep 2026", "rev": 165, "pat": 24, "eps": 2.4},
    ]
    res = build_quarterly_payload(raw, source="yfinance")
    assert res is not None
    by_q = {x["q"]: x for x in res["quarters"]}

    assert by_q["Dec 2025"]["pat_qoq"] is None
    assert by_q["Mar 2026"]["pat_qoq"] == 25.0
    assert by_q["Jun 2026"]["pat_yoy"] == 100.0  # 20 vs 10 (Jun 2025)
    assert by_q["Jun 2026"]["eps_yoy"] == 100.0
    assert by_q["Sep 2026"]["pat_yoy"] is None  # Sep 2025 missing
    assert by_q["Sep 2026"]["pat_qoq"] == 20.0  # 24 vs 20


def test_merge_quarterly_entries_accumulates_history():
    existing = build_quarterly_payload(
        [
            {"q": "Jun 2025", "rev": 100, "pat": 10, "eps": 1.0},
            {"q": "Sep 2025", "rev": 110, "pat": 11, "eps": 1.1},
            {"q": "Dec 2025", "rev": 120, "pat": 12, "eps": 1.2},
        ],
        source="yfinance",
    )
    fresh = build_quarterly_payload(
        [
            {"q": "Sep 2025", "rev": 110, "pat": 11, "eps": 1.1},
            {"q": "Dec 2025", "rev": 120, "pat": 12, "eps": 1.2},
            {"q": "Mar 2026", "rev": 130, "pat": 13, "eps": 1.3},
            {"q": "Jun 2026", "rev": 140, "pat": 15, "eps": 1.5},
            {"q": "Sep 2026", "rev": 165, "pat": 22, "eps": 2.2},
        ],
        source="yfinance",
    )
    assert existing is not None and fresh is not None
    merged = merge_quarterly_entries(existing, fresh)
    assert len(merged["quarters"]) == 6
    assert merged["pat_yoy_q1"] == 100.0  # Sep 2026 (22) vs Sep 2025 (11)
    assert merged["pat_yoy_q2"] == 50.0   # Jun 2026 (15) vs Jun 2025 (10)
    assert merged["pat_yoy_2q_min"] == 50.0
    assert merged["eps_yoy_q1"] == 100.0


def test_merge_never_mixes_screener_and_yfinance_sources():
    screener_entry = build_quarterly_payload(
        [
            {"q": "Jun 2025", "rev": 125729.0, "pat": 21201.0, "eps": 23.0},
            {"q": "Sep 2025", "rev": 128000.0, "pat": 21861.0, "eps": 23.5},
        ],
        source="screener",
        schema_v=QUARTERLY_SCHEMA_VERSION,
    )
    yf_entry = build_quarterly_payload(
        [
            {"q": "Sep 2025", "rev": 67494.0, "pat": 21861.0, "eps": 22.8},
            {"q": "Dec 2025", "rev": 71450.0, "pat": 21317.0, "eps": 23.1},
        ],
        source="yfinance",
        schema_v=QUARTERLY_SCHEMA_VERSION,
    )
    assert screener_entry is not None and yf_entry is not None

    # Fresh yfinance must NOT overwrite or blend into a current v3 Screener.in entry
    kept = merge_quarterly_entries(screener_entry, yf_entry)
    assert kept["source"] == "screener"
    assert len(kept["quarters"]) == 2
    assert kept["quarters"][0]["rev"] == 125729.0

    # Fresh Screener.in replaces yfinance cleanly without keeping Yahoo quarters
    replaced = merge_quarterly_entries(yf_entry, screener_entry)
    assert replaced["source"] == "screener"
    assert all(q["rev"] > 100000 for q in replaced["quarters"])


def test_sanitize_scale_outliers_removes_yahoo_100x_glitch():
    raw = [
        {"q": "Sep 2025", "rev": 21248.0, "pat": 3199.0, "eps": 27.5},
        {"q": "Dec 2025", "rev": 24820.0, "pat": 580.0, "eps": 5.0},
        {"q": "Mar 2026", "rev": 26966.0, "pat": 3845.0, "eps": 33.0},
        {"q": "Jun 2026", "rev": 32924.0, "pat": -1160.0, "eps": -8.9},
        {"q": "Sep 2026", "rev": 3721562.0, "pat": 1492.0, "eps": 11.05},  # 100x glitch
    ]
    cleaned, had_outlier = sanitize_scale_outliers(raw)
    assert had_outlier is True
    assert cleaned[-1]["rev"] is None
    assert cleaned[-1]["pat"] == 1492.0
    assert cleaned[0]["rev"] == 21248.0

