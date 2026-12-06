from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.db import get_connection, get_latest_complete_trade_date
from app.routers.utils import clean_int, clean_num

router = APIRouter(prefix="/api/watchlists", tags=["watchlists"])


class CreateWatchlistBody(BaseModel):
    name: str


class AddItemBody(BaseModel):
    symbol: str


@router.get("")
def list_watchlists():
    con = get_connection(read_only=True)
    try:
        latest_date = get_latest_complete_trade_date(con)

        wls = con.execute("SELECT id, name, created_at FROM watchlists ORDER BY id ASC").fetchall()
        result = []
        for wl_id, name, created_at in wls:
            df = con.execute(
                """
                SELECT
                    wi.symbol,
                    s.company_name,
                    s.industry,
                    m.close,
                    m.pct_change_1d,
                    m.rs_rating,
                    m.mansfield_rs,
                    m.market_cap_cr,
                    s.pe_ratio,
                    m.dma_200,
                    m.dist_dma_200_pct,
                    m.avg_turnover_20_cr
                FROM watchlist_items wi
                JOIN stocks s ON wi.symbol = s.symbol
                LEFT JOIN daily_metrics m ON wi.symbol = m.symbol AND m.trade_date = ?
                WHERE wi.watchlist_id = ?
                ORDER BY m.rs_rating DESC NULLS LAST, wi.symbol ASC
                """,
                [latest_date, wl_id],
            ).fetchdf()

            items = [
                {
                    "symbol": r.symbol,
                    "company_name": r.company_name,
                    "industry": r.industry,
                    "close": clean_num(r.close, 2),
                    "pct_change_1d": clean_num(r.pct_change_1d, 2),
                    "rs_rating": clean_int(r.rs_rating),
                    "mansfield_rs": clean_num(r.mansfield_rs, 2),
                    "market_cap_cr": clean_num(r.market_cap_cr, 1),
                    "pe_ratio": clean_num(r.pe_ratio, 2),
                    "dma_200": clean_num(r.dma_200, 2),
                    "dist_dma_200_pct": clean_num(r.dist_dma_200_pct, 2),
                    "avg_turnover_20_cr": clean_num(r.avg_turnover_20_cr, 2),
                }
                for r in df.itertuples(index=False)
            ]

            result.append(
                {
                    "id": int(wl_id),
                    "name": name,
                    "created_at": str(created_at),
                    "items": items,
                }
            )
        return {"latest_date": str(latest_date)[:10] if latest_date else None, "watchlists": result}
    finally:
        con.close()


@router.post("")
def create_watchlist(body: CreateWatchlistBody):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Watchlist name cannot be empty")
    con = get_connection()
    try:
        next_id = int(con.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM watchlists").fetchone()[0])
        con.execute("INSERT INTO watchlists (id, name) VALUES (?, ?)", [next_id, name])
        return {"id": next_id, "name": name}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not create watchlist: {exc}")
    finally:
        con.close()


@router.delete("/{watchlist_id}")
def delete_watchlist(watchlist_id: int):
    con = get_connection()
    try:
        con.execute("DELETE FROM watchlist_items WHERE watchlist_id = ?", [watchlist_id])
        con.execute("DELETE FROM watchlists WHERE id = ?", [watchlist_id])
        return {"deleted": True}
    finally:
        con.close()


@router.post("/{watchlist_id}/items")
def add_watchlist_item(watchlist_id: int, body: AddItemBody):
    sym = body.symbol.strip().upper()
    con = get_connection()
    try:
        exists = con.execute("SELECT COUNT(*) FROM stocks WHERE symbol = ?", [sym]).fetchone()[0]
        if exists == 0:
            raise HTTPException(status_code=404, detail=f"Symbol '{sym}' not found")
        con.execute(
            "INSERT OR IGNORE INTO watchlist_items (watchlist_id, symbol) VALUES (?, ?)",
            [watchlist_id, sym],
        )
        return {"added": True, "symbol": sym}
    finally:
        con.close()


@router.delete("/{watchlist_id}/items/{symbol}")
def remove_watchlist_item(watchlist_id: int, symbol: str):
    sym = symbol.strip().upper()
    con = get_connection()
    try:
        con.execute(
            "DELETE FROM watchlist_items WHERE watchlist_id = ? AND symbol = ?",
            [watchlist_id, sym],
        )
        return {"removed": True, "symbol": sym}
    finally:
        con.close()

