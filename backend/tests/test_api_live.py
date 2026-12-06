from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_market_health_and_todays_action_endpoints():
    r = client.get("/api/market-health?universe=NIFTY500&range=6M")
    assert r.status_code == 200
    data = r.json()
    assert data["has_data"] is True
    assert data["kpis"]["total_stocks"] >= 450
    assert len(data["series"]) >= 100
    latest = data["series"][-1]
    assert latest["pct_above_50d"] is not None
    assert latest["pct_above_200d"] is not None
    assert latest["ad_ratio_20d"] is not None

    r2 = client.get("/api/todays-action?universe=NIFTY500")
    assert r2.status_code == 200
    act = r2.json()
    assert "up_4pct_vol" in act["buckets"]
    assert "breakouts" in act["buckets"]
    assert "new_52w_highs" in act["buckets"]
    assert "leaders_slipping" in act["buckets"]


def test_screener_all_five_criteria_and_stock_detail():
    r = client.get(
        "/api/screener",
        params={
            "universe": "NIFTY500",
            "rs_min": 80,
            "mrs_min": 0,
            "mcap_min": 5000,
            "dma200_pos": "above",
            "turnover_min": 10,
            "price_min": 50,
            "sort_by": "rs_rating",
            "sort_dir": "desc",
        },
    )
    assert r.status_code == 200
    payload = r.json()
    assert payload["total"] > 0
    top = payload["items"][0]
    assert top["rs_rating"] >= 80
    assert top["mansfield_rs"] >= 0
    assert top["market_cap_cr"] >= 5000
    assert top["close"] > top["dma_200"]
    assert top["avg_turnover_20_cr"] >= 10
    assert top["close"] >= 50

    # Verify stock detail drawer endpoint
    detail_r = client.get(f"/api/stocks/{top['symbol']}?range=1Y")
    assert detail_r.status_code == 200
    detail = detail_r.json()
    assert detail["symbol"] == top["symbol"]
    assert len(detail["series"]) >= 100
    assert detail["summary"]["dma_200"] is not None

    # Verify CSV export
    csv_r = client.get("/api/screener/export?universe=NIFTY500&rs_min=85")
    assert csv_r.status_code == 200
    assert "IBD RS Rating" in csv_r.text

    # Verify Industries & Watchlists
    ind_r = client.get("/api/industries?universe=NIFTY500")
    assert ind_r.status_code == 200
    assert len(ind_r.json()["items"]) >= 10

    wl_r = client.get("/api/watchlists")
    assert wl_r.status_code == 200
    assert len(wl_r.json()["watchlists"]) >= 1

    # Verify P/E screening filter works cleanly
    pe_r = client.get("/api/screener", params={"universe": "ALL_NSE", "pe_min": 5, "pe_max": 30})
    assert pe_r.status_code == 200
    pe_payload = pe_r.json()
    assert pe_payload["total"] > 100
    assert all(5 <= it["pe_ratio"] <= 30 for it in pe_payload["items"])

    # Verify Groww chart redirect resolves exact slug
    groww_r = client.get("/api/stocks/RELIANCE/groww-chart", follow_redirects=False)
    assert groww_r.status_code == 302
    assert groww_r.headers["location"] == "https://groww.in/charts/stocks/reliance-industries-ltd?exchange=NSE"

