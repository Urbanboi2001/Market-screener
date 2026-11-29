import argparse
import logging
from app.ingestion.pipeline import run_sync_pipeline

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run NSE Market Screener data sync")
    parser.add_argument("--mode", default="auto", choices=["auto", "full", "recompute"])
    parser.add_argument("--max-symbols", type=int, default=None)
    args = parser.parse_args()

    result = run_sync_pipeline(mode=args.mode, max_symbols=args.max_symbols)
    print("Sync complete:", result)

