#!/usr/bin/env python3
"""
Standalone Provisional Point 1 MACD Signal Bot (No TradingView Needed)
----------------------------------------------------------------------
Fetches live OHLCV candles directly from Binance's free public API (no API key
required), computes the exact CM_MACD_EXTREME V84 logic (EMA 12/26, SMA 9 signal,
7-bar zero-line false-breakout filter, and Provisional Point 1 extreme tracking),
and sends BUY / SELL signals to Telegram, Discord, and SQLite.

Zero external pip dependencies (Python 3.9+ standard library only).

Usage:
  export TELEGRAM_BOT_TOKEN="..."      # optional
  export TELEGRAM_CHAT_ID="..."        # optional
  export DISCORD_WEBHOOK_URL="..."     # optional
  python3 standalone_macd_bot.py --symbol BTCUSDT --interval 1h
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sqlite3
import time
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
log = logging.getLogger("standalone_macd_bot")

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
DISCORD_WEBHOOK_URL = os.getenv("DISCORD_WEBHOOK_URL", "").strip()
DB_PATH = Path(os.getenv("SIGNAL_DB_PATH", "standalone_signals.db"))


@dataclass
class ProvisionalPoint1Engine:
    fast_len: int = 12
    slow_len: int = 26
    signal_len: int = 9
    zero_break_confirm_bars: int = 7
    first_per_zone_only: bool = False

    confirmed_zero_side: int | None = None
    pending_zero_side: int = 0
    pending_zero_bars: int = 0

    green_values: list[float] = field(default_factory=list)
    green_times: list[int] = field(default_factory=list)
    red_values: list[float] = field(default_factory=list)
    red_times: list[int] = field(default_factory=list)

    pending_cross_values: list[float] = field(default_factory=list)
    pending_cross_times: list[int] = field(default_factory=list)
    pending_cross_is_green: list[bool] = field(default_factory=list)

    prev_prov_green1_time: int | None = None
    prev_prov_red1_time: int | None = None
    buy_sent_in_zone: bool = False
    sell_sent_in_zone: bool = False

    @staticmethod
    def _ema_series(values: list[float], period: int) -> list[float]:
        if not values:
            return []
        alpha = 2.0 / (period + 1)
        out = [values[0]]
        for v in values[1:]:
            out.append(alpha * v + (1.0 - alpha) * out[-1])
        return out

    @staticmethod
    def _sma_series(values: list[float], period: int) -> list[float | None]:
        out: list[float | None] = []
        running = 0.0
        for i, v in enumerate(values):
            running += v
            if i >= period:
                running -= values[i - period]
            if i >= period - 1:
                out.append(running / period)
            else:
                out.append(None)
        return out

    def reset_state(self) -> None:
        self.confirmed_zero_side = None
        self.pending_zero_side = 0
        self.pending_zero_bars = 0
        self.green_values.clear()
        self.green_times.clear()
        self.red_values.clear()
        self.red_times.clear()
        self.pending_cross_values.clear()
        self.pending_cross_times.clear()
        self.pending_cross_is_green.clear()
        self.prev_prov_green1_time = None
        self.prev_prov_red1_time = None
        self.buy_sent_in_zone = False
        self.sell_sent_in_zone = False

    def evaluate_closed_candles(
        self, candles: list[tuple[int, float]]
    ) -> list[dict[str, Any]]:
        """
        candles: list of (open_time_ms, close_price) for CLOSED candles in chronological order.
        Returns a list of signals triggered (typically inspected on the latest closed candle).
        """
        self.reset_state()
        closes = [c[1] for c in candles]
        times = [c[0] for c in candles]

        fast_ema = self._ema_series(closes, self.fast_len)
        slow_ema = self._ema_series(closes, self.slow_len)
        macd_line = [f - s for f, s in zip(fast_ema, slow_ema)]
        signal_line = self._sma_series(macd_line, self.signal_len)

        signals: list[dict[str, Any]] = []

        for i in range(1, len(candles)):
            sig_curr = signal_line[i]
            sig_prev = signal_line[i - 1]
            if sig_curr is None or sig_prev is None:
                continue

            macd_curr = macd_line[i]
            macd_prev = macd_line[i - 1]
            bar_time = times[i]
            close_price = closes[i]

            green_cross = macd_prev <= sig_prev and macd_curr > sig_curr
            red_cross = macd_prev >= sig_prev and macd_curr < sig_curr
            macd_is_green = macd_curr >= sig_curr

            # 1. Zero-line confirmation with false-breakout allowance
            zero_up = False
            zero_down = False
            current_zero_side = (
                1
                if macd_curr > 0
                else (-1 if macd_curr < 0 else (self.confirmed_zero_side or 0))
            )

            if self.confirmed_zero_side is None:
                self.confirmed_zero_side = current_zero_side
            elif current_zero_side == self.confirmed_zero_side or current_zero_side == 0:
                self.pending_zero_side = 0
                self.pending_zero_bars = 0
                self.pending_cross_values.clear()
                self.pending_cross_times.clear()
                self.pending_cross_is_green.clear()
            else:
                if self.pending_zero_side != current_zero_side:
                    self.pending_zero_side = current_zero_side
                    self.pending_zero_bars = 0
                self.pending_zero_bars += 1
                if self.pending_zero_bars > self.zero_break_confirm_bars:
                    zero_up = current_zero_side == 1
                    zero_down = current_zero_side == -1
                    self.confirmed_zero_side = current_zero_side
                    self.pending_zero_side = 0
                    self.pending_zero_bars = 0
                else:
                    candidate_cross = red_cross if current_zero_side == 1 else green_cross
                    if candidate_cross:
                        self.pending_cross_values.append(macd_curr)
                        self.pending_cross_times.append(bar_time)
                        self.pending_cross_is_green.append(current_zero_side != 1)

            # 2. Clear previous zone on confirmed zero-line breakout
            if zero_up:
                self.green_values.clear()
                self.green_times.clear()
                self.prev_prov_green1_time = None
                self.buy_sent_in_zone = False
                for v, t, is_g in zip(
                    self.pending_cross_values,
                    self.pending_cross_times,
                    self.pending_cross_is_green,
                ):
                    if not is_g:
                        self.red_values.append(v)
                        self.red_times.append(t)
                self.pending_cross_values.clear()
                self.pending_cross_times.clear()
                self.pending_cross_is_green.clear()

            if zero_down:
                self.red_values.clear()
                self.red_times.clear()
                self.prev_prov_red1_time = None
                self.sell_sent_in_zone = False
                for v, t, is_g in zip(
                    self.pending_cross_values,
                    self.pending_cross_times,
                    self.pending_cross_is_green,
                ):
                    if is_g:
                        self.green_values.append(v)
                        self.green_times.append(t)
                self.pending_cross_values.clear()
                self.pending_cross_times.clear()
                self.pending_cross_is_green.clear()

            # 3. Provisional Point 1 tracking (below zero -> BUY, above zero -> SELL)
            if green_cross and macd_curr < 0:
                self.green_values.append(macd_curr)
                self.green_times.append(bar_time)
                best_idx = min(
                    range(len(self.green_values)), key=lambda idx: self.green_values[idx]
                )
                best_time = self.green_times[best_idx]
                prov_bottom_1 = (
                    self.prev_prov_green1_time is None
                    or self.prev_prov_green1_time != best_time
                )
                self.prev_prov_green1_time = best_time

                if prov_bottom_1 and macd_is_green:
                    if not self.first_per_zone_only or not self.buy_sent_in_zone:
                        self.buy_sent_in_zone = True
                        signals.append(
                            {
                                "action": "BUY",
                                "event": "PROVISIONAL_POINT_1",
                                "line_color": "GREEN",
                                "price": close_price,
                                "macd": macd_curr,
                                "signal": sig_curr,
                                "time": bar_time,
                            }
                        )

            if red_cross and macd_curr > 0:
                self.red_values.append(macd_curr)
                self.red_times.append(bar_time)
                best_idx = max(
                    range(len(self.red_values)), key=lambda idx: self.red_values[idx]
                )
                best_time = self.red_times[best_idx]
                prov_top_1 = (
                    self.prev_prov_red1_time is None
                    or self.prev_prov_red1_time != best_time
                )
                self.prev_prov_red1_time = best_time

                if prov_top_1 and not macd_is_green:
                    if not self.first_per_zone_only or not self.sell_sent_in_zone:
                        self.sell_sent_in_zone = True
                        signals.append(
                            {
                                "action": "SELL",
                                "event": "PROVISIONAL_POINT_1",
                                "line_color": "RED",
                                "price": close_price,
                                "macd": macd_curr,
                                "signal": sig_curr,
                                "time": bar_time,
                            }
                        )

        return signals


def fetch_binance_closed_candles(
    symbol: str, interval: str, limit: int = 500
) -> list[tuple[int, float]]:
    url = (
        f"https://api.binance.com/api/v3/klines"
        f"?symbol={symbol.upper()}&interval={interval}&limit={limit}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "Standalone-MACD-Bot/1.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    now_ms = int(time.time() * 1000)
    # Exclude the still-forming candle (close_time > now_ms)
    closed = [
        (int(row[0]), float(row[4]))
        for row in raw
        if int(row[6]) <= now_ms
    ]
    return closed


def init_db(db_path: Path) -> None:
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS signals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dedupe_key TEXT UNIQUE NOT NULL,
                action TEXT NOT NULL,
                symbol TEXT NOT NULL,
                interval TEXT NOT NULL,
                price REAL NOT NULL,
                macd REAL NOT NULL,
                signal REAL NOT NULL,
                bar_time INTEGER NOT NULL,
                sent_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def record_and_check_new(
    db_path: Path, symbol: str, interval: str, sig: dict[str, Any]
) -> bool:
    dedupe_key = f"{symbol}:{interval}:{sig['action']}:{sig['time']}"
    try:
        with sqlite3.connect(db_path) as conn:
            conn.execute(
                """
                INSERT INTO signals (
                    dedupe_key, action, symbol, interval, price, macd, signal, bar_time, sent_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    dedupe_key,
                    sig["action"],
                    symbol,
                    interval,
                    sig["price"],
                    sig["macd"],
                    sig["signal"],
                    sig["time"],
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
            conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False


def post_json(url: str, body: dict[str, Any]) -> None:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "Standalone-MACD-Bot/1.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        if resp.status >= 400:
            raise RuntimeError(f"HTTP {resp.status}")


def send_notifications(symbol: str, interval: str, sig: dict[str, Any]) -> None:
    emoji = "🟢" if sig["action"] == "BUY" else "🔴"
    ts = datetime.fromtimestamp(sig["time"] / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    msg = (
        f"{emoji} **{sig['action']} SIGNAL — Provisional Point 1**\n"
        f"• **Symbol:** {symbol} ({interval})\n"
        f"• **Price:** {sig['price']}\n"
        f"• **MACD Line:** {sig['line_color']} ({sig['macd']:.5f} vs {sig['signal']:.5f})\n"
        f"• **Candle Time:** {ts}"
    )
    log.info("\n%s", msg)

    if TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID:
        try:
            post_json(
                f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage",
                {
                    "chat_id": TELEGRAM_CHAT_ID,
                    "text": msg.replace("**", "*"),
                    "parse_mode": "Markdown",
                },
            )
        except Exception as exc:
            log.error("Telegram send failed: %s", exc)

    if DISCORD_WEBHOOK_URL:
        try:
            post_json(DISCORD_WEBHOOK_URL, {"content": msg})
        except Exception as exc:
            log.error("Discord send failed: %s", exc)


def main() -> None:
    parser = argparse.ArgumentParser(description="TradingView-free Provisional Point 1 MACD Bot")
    parser.add_argument("--symbol", default="BTCUSDT", help="Trading pair (default: BTCUSDT)")
    parser.add_argument("--interval", default="1h", help="Candle interval (e.g. 15m, 1h, 4h)")
    parser.add_argument("--poll-seconds", type=int, default=30, help="Polling interval in seconds")
    parser.add_argument(
        "--first-per-zone",
        action="store_true",
        help="Only alert on the first Provisional Point 1 per zero-line zone",
    )
    args = parser.parse_args()

    init_db(DB_PATH)
    engine = ProvisionalPoint1Engine(first_per_zone_only=args.first_per_zone)
    log.info(
        "Started standalone bot for %s (%s) — no TradingView subscription needed.",
        args.symbol,
        args.interval,
    )

    last_seen_bar_time: int | None = None
    while True:
        try:
            candles = fetch_binance_closed_candles(args.symbol, args.interval, limit=500)
            if candles:
                latest_bar_time = candles[-1][0]
                if last_seen_bar_time is None:
                    # Warm-up pass: seed history without spamming old signals
                    signals = engine.evaluate_closed_candles(candles)
                    last_seen_bar_time = latest_bar_time
                    log.info(
                        "Warm-up complete (%d closed candles; %d historical Point 1 signals skipped).",
                        len(candles),
                        len(signals),
                    )
                elif latest_bar_time > last_seen_bar_time:
                    signals = engine.evaluate_closed_candles(candles)
                    last_seen_bar_time = latest_bar_time
                    for sig in signals:
                        if sig["time"] == latest_bar_time and record_and_check_new(
                            DB_PATH, args.symbol, args.interval, sig
                        ):
                            send_notifications(args.symbol, args.interval, sig)
        except Exception as exc:
            log.error("Loop error: %s", exc)

        time.sleep(args.poll_seconds)


if __name__ == "__main__":
    main()