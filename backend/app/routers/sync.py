from typing import Optional
from fastapi import APIRouter
from pydantic import BaseModel

from app.db import get_connection, get_latest_complete_trade_date
from app.ingestion.pipeline import sync_state, trigger_sync_async

router = APIRouter(prefix="/api/sync", tags=["sync"])


class TriggerSyncBody(BaseModel):
    mode: str = "auto"  # auto | full | recompute
    max_symbols: Optional[int] = None


@router.get("/status")
def get_sync_status():
    con = get_connection(read_only=True)
    try:
        latest_trade_date = get_latest_complete_trade_date(con)
        total_stocks = (
            con.execute(
                "SELECT COUNT(DISTINCT symbol) FROM daily_metrics WHERE trade_date = ?",
                [latest_trade_date],
            ).fetchone()[0]
            if latest_trade_date
            else 0
        )
        last_run = con.execute(
            """
            SELECT id, started_at, finished_at, status, mode, symbols_synced, latest_trade_date, message
            FROM sync_runs
            ORDER BY id DESC
            LIMIT 1
            """
        ).fetchone()
    finally:
        con.close()

    return {
        "live_state": sync_state.snapshot(),
        "database": {
            "latest_trade_date": str(latest_trade_date)[:10] if latest_trade_date else None,
            "symbols_available": int(total_stocks),
        },
        "last_run": (
            {
                "id": last_run[0],
                "started_at": str(last_run[1]),
                "finished_at": str(last_run[2]) if last_run[2] else None,
                "status": last_run[3],
                "mode": last_run[4],
                "symbols_synced": last_run[5],
                "latest_trade_date": str(last_run[6])[:10] if last_run[6] else None,
                "message": last_run[7],
            }
            if last_run
            else None
        ),
    }


@router.post("/trigger")
def trigger_sync(body: TriggerSyncBody = TriggerSyncBody()):
    return trigger_sync_async(mode=body.mode, max_symbols=body.max_symbols)

