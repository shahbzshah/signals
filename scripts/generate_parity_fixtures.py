#!/usr/bin/env python3
"""Generate reference Provisional Point 1 fixtures from the Python bot.

The TypeScript engine is compared field-for-field against these snapshots.
Run with: python scripts/generate_parity_fixtures.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from standalone_macd_bot import ProvisionalPoint1Engine  # noqa: E402

FIXTURE_DIR = ROOT / "src" / "engine" / "__fixtures__"
SOURCES = [
    ("gold-5m-1y.json", "5m", "gold-5m-1y"),
    ("gold-1m-1y.json", "1m", "gold-1m-1y"),
]

OPTIONS = {
    "fastLength": 12,
    "slowLength": 26,
    "signalLength": 9,
    "zeroBreakConfirmBars": 7,
}


def serialize(signals: list[dict]) -> list[dict]:
    return [
        {
            "time": int(signal["time"] // 1000),
            "action": signal["action"],
            "lineColor": signal["line_color"],
            "price": signal["price"],
            "macd": signal["macd"],
            "signal": signal["signal"],
        }
        for signal in signals
    ]


def main() -> None:
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)

    for filename, timeframe, dataset_id in SOURCES:
        rows = json.loads((ROOT / filename).read_text(encoding="utf-8"))
        candles = [(row["epoch"] * 1000, row["close"]) for row in rows]

        default_signals = ProvisionalPoint1Engine().evaluate_closed_candles(candles)
        first_per_zone_signals = ProvisionalPoint1Engine(
            first_per_zone_only=True
        ).evaluate_closed_candles(candles)

        payload = {
            "dataset": dataset_id,
            "sourceFile": filename,
            "timeframe": timeframe,
            "bars": len(rows),
            "generatedBy": "standalone_macd_bot.py ProvisionalPoint1Engine",
            "options": OPTIONS,
            "signals": serialize(default_signals),
            "firstPerZoneSignals": serialize(first_per_zone_signals),
        }

        out_path = FIXTURE_DIR / f"reference-{timeframe}.json"
        out_path.write_text(
            json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8"
        )

        buys = sum(1 for signal in default_signals if signal["action"] == "BUY")
        print(
            f"{timeframe}: {len(default_signals)} signals "
            f"({buys} BUY / {len(default_signals) - buys} SELL), "
            f"{len(first_per_zone_signals)} first-per-zone -> {out_path.name}"
        )


if __name__ == "__main__":
    main()
