# Product Requirements Document: XAU/USD Provisional Point 1 Live Signal Web App

## 1. Product Vision & Scope

Build a fast, institutional-grade **web application** for **Gold (XAU/USD)** technical analysis and automated **Provisional Point 1 MACD** signal detection on the live market—with zero dependency on TradingView subscriptions or external messaging bots. (Replay was removed 2026-12-07; the app is live-only. Layout/component sections below still name the old replay parts; the live data section §3 is authoritative.)

### Explicit Non-Goals
- **No Telegram Bot:** Do not implement Telegram Bot API integrations, webhook/polling daemons, or chat-command interfaces. All signals, alerts, and inspections live natively inside the web application (with optional browser notifications and audio chimes).
- **No TradingView Widget/Subscription:** All charting, indicator math, and signal generation must run locally using open-source libraries and your own engine.
- **No Generic "AI-Slop" UI:** Strictly avoid purple/cyan gradients, glowing glassmorphism, oversized rounded cards, emoji-stuffed headings, and decorative KPI grids.

---

## 2. Core Indicator & Signal Engine (`CM_MACD_EXTREME V84`)

The AI coding agent must implement the exact **Provisional Point 1** state machine rather than a standard MACD crossover.

### 2.1 Indicator Math
- **Fast EMA:** `EMA(close, 12)` (`alpha = 2 / (12 + 1)`)
- **Slow EMA:** `EMA(close, 26)` (`alpha = 2 / (26 + 1)`)
- **MACD Line:** `fast_ema - slow_ema`
- **Signal Line:** `SMA(macd_line, 9)` (simple moving average, not EMA)
- **Line Color State:** `is_green = macd_curr >= signal_curr` (Green when MACD >= Signal; Red when MACD < Signal)

### 2.2 Zero-Line False-Breakout Filter (`zero_break_confirm_bars = 7`)
- Track `confirmed_zero_side` (`+1` above zero, `-1` below zero).
- When `macd_curr` crosses to the opposite side of `0`, do **not** immediately reset the zone. Count consecutive bars on the new side (`pending_zero_bars`).
- Any valid signal cross occurring during the 7-bar pending window is buffered in `pending_cross_*` arrays.
- Only when `pending_zero_bars > 7` does the zone flip (`zero_up` or `zero_down`), clearing the opposite zone's tracked extremes and promoting any buffered `pending_cross` candidates into the newly confirmed zone.
- If `macd_curr` returns to `confirmed_zero_side` before bar 8, discard the pending state and buffers.

### 2.3 Provisional Point 1 Extreme Tracking
- **BUY Signal (`PROVISIONAL_POINT_1`, Green):**
  - Triggered only on a **green cross** (`macd_prev <= sig_prev` and `macd_curr > sig_curr`) while **below zero** (`macd_curr < 0`).
  - Append `(macd_curr, bar_time)` to the active `green` zone list.
  - Find the **minimum** `macd` value in `green_values` (`best_time`).
  - Emit a `BUY` signal only if `best_time` is a **new** lowest extreme (`best_time != prev_prov_green1_time`) and `macd_is_green` is true.
- **SELL Signal (`PROVISIONAL_POINT_1`, Red):**
  - Triggered only on a **red cross** (`macd_prev >= sig_prev` and `macd_curr < sig_curr`) while **above zero** (`macd_curr > 0`).
  - Append `(macd_curr, bar_time)` to the active `red` zone list.
  - Find the **maximum** `macd` value in `red_values` (`best_time`).
  - Emit a `SELL` signal only if `best_time` is a **new** highest extreme (`best_time != prev_prov_red1_time`) and `not macd_is_green`.
- **Optional Mode (`first_per_zone_only`):** Expose a UI toggle allowing the user to restrict signals to at most one `BUY` or `SELL` per confirmed zero-line zone (`buy_sent_in_zone` / `sell_sent_in_zone`).

---

## 3. Live Data — Deriv Feed (since 2026-12-07; replay removed)

The app is **live-only**. There is no replay mode and no historical
dataset served to the client. The server (`server/liveFeed.mjs`) keeps one
connection to Deriv's free public WebSocket API (no key, no account),
symbol `frxXAUUSD`, app_id `1089`, with failover across Deriv's public
gateways. It backfills the last 5,000 1m candles via `ticks_history`,
subscribes to live ticks, aggregates them into the forming 1m candle
(volume = tick count), and serves:

- `GET /api/live/snapshot` — the current 1m series as XAU1 binary
  (503 until the feed seeds); `GET /api/live/status` — connection state.
- `GET /api/live/stream` — server-sent events: `tick` (forming bar),
  `candle` (just-closed bar), `status` (heartbeat every 10 s).

The client loads the snapshot once, then updates the worker incrementally
per bar; the chart updates the forming candle in place and appends new
bars at the live edge. Timeframes (`1m`–`1D`) resample the live 1m series
in the worker. Alerts fire only for signals on closed bars — a signal on
the forming bar is provisional and can vanish.

The old 1-year JSON datasets (`gold-1m-1y.json`, `gold-5m-1y.json`) are
no longer in the repo or served. They remain on the dev machine as
gitignored test fixtures only: the parity, resample, and perf unit tests
still load them to check the engine against the Python reference. A fresh
clone cannot run those three test files without them.

---

## 4. Anti-"AI-ish" UI/UX Design System

The interface must feel like a focused **institutional FX/commodities desk** (inspired by Bloomberg Terminal, Linear, and TradingView's native dark workspace)—not a generic SaaS dashboard.

### 4.1 Visual Tokens & Restraint Rules
- **Color Palette (Dark Desk Default + Optional Warm Paper Light Mode):**
  - Canvas Background: `#0B0D10`
  - Panel Surface: `#111419`
  - Elevated / Hover Surface: `#171B22`
  - Hairline Borders: `1px solid #222731` (no drop shadows, no neon glows)
  - Primary Text: `#E6EAF0` | Muted Metadata: `#8B94A5`
  - Bullish / Buy: `#1FA971` (muted emerald) | Bearish / Sell: `#D94B57` (muted crimson)
  - Gold Accent (used sparingly for active tab underline, XAU/USD badge, and playhead): `#C9A227`
- **Typography:**
  - UI Labels: `Inter` or `IBM Plex Sans` (`12px–13px` body, `11px` uppercase tracked section headers).
  - Prices, Timestamps, MACD Values: `JetBrains Mono` with `font-variant-numeric: tabular-nums` so digits never jitter during replay.
- **Forbidden Patterns:**
  - Zero purple/blue/pink gradients, zero `backdrop-filter` glass cards, zero emoji icons in headers, zero 4-column vanity KPI cards above the chart.

### 4.2 Workspace Layout
1. **Top Utility Bar (`44px` height):**
   - Asset selector (`XAU/USD` + dataset source badge), Timeframe switcher (`1m`, `5m`, `15m`, `1h`, `4h`, `1D`), Engine parameters popover (`12 / 26 / 9`, `Zero Confirm: 7`, `First-Per-Zone` toggle), and Replay Mode toggle.
2. **Primary Chart Stack (Left ~76% width):**
   - **Upper Pane (70% height):** `lightweight-charts` candlestick series + subtle volume histogram + Provisional Point 1 `BUY` (up-arrow below bar) and `SELL` (down-arrow above bar) markers + interactive crosshair OHLCV readout in the top-left corner.
   - **Lower Pane (30% height, time-synced):** Custom MACD pane showing the MACD line (dynamically colored `#1FA971` when `>= signal`, `#D94B57` when `< signal`), SMA 9 signal line (`#8B94A5`), `0.00` dashed baseline, and Provisional Point 1 dot markers at the exact extreme.
3. **Signal & Replay Inspector Rail (Right ~24% width, `320px–360px`):**
   - **Replay Transport Bar (when active):** Play/Pause, Step +1 Bar, Speed (`1x`, `5x`, `20x`, `100x`), Jump-to-Date picker, and Progress Scrubber.
   - **Chronological Signal Feed:** Compact table/list of detected Provisional Point 1 signals (`Time UTC`, `Side`, `Price`, `MACD`, `Zone`). Clicking any row smoothly scrolls and centers the chart on that candle.
   - **Signal Alert Controls:** Browser Notification permission toggle + subtle synthesized Web Audio chime toggle (no external sound files needed).
   - **Zone State Readout:** Live display of `Confirmed Zero Side`, `Pending Zero Bars (0–7)`, and current zone extreme so the user can visually verify why a signal fired or was filtered.

---

## 5. Recommended Tech Stack & Architecture

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Frontend** | React + TypeScript + Vite | Fast local dev, strict typing for OHLCV & signal state |
| **Charting** | `lightweight-charts` (v4+) | Hardware-accelerated HTML5 Canvas; handles 350k+ bars and market gaps natively |
| **Compute** | Web Worker (TypeScript) | Runs `1m -> HTF` resampling and `ProvisionalPoint1Engine` off the main UI thread |
| **Styling** | Tailwind CSS + CSS Variables | Enforces exact hairline borders, `tabular-nums`, and zero-bloat tokens |
| **Data Serving** | Local static/range server or FastAPI | Streams `gold-1m-1y.json` / `gold-5m-1y.json` cleanly without bloating bundle size |
| **Testing** | Vitest + Playwright | Unit tests for MACD/Provisional Point 1 parity; E2E tests for replay & click-to-jump |

### Suggested Repository Structure
```text
xau-provisional-macd/
├── data/
│   ├── gold-1m-1y.json
│   └── gold-5m-1y.json
├── src/
│   ├── engine/
│   │   ├── macdProvisional.ts      # Exact CM_MACD_EXTREME V84 state machine
│   │   ├── resample.ts             # 1m -> 5m/15m/1h/4h/1D OHLCV aggregator
│   │   └── macdProvisional.test.ts # Fixture tests against gold-5m-1y.json
│   ├── workers/
│   │   └── marketWorker.ts         # Loads JSON, resamples, runs replay ticks
│   ├── components/
│   │   ├── TopBar.tsx
│   │   ├── ChartWorkspace.tsx      # Synced price + MACD lightweight-charts panes
│   │   ├── SignalRail.tsx          # Signal feed, zone state, alert toggles
│   │   └── ReplayControls.tsx      # Transport, speed, date jump
│   ├── styles/
│   │   └── tokens.css              # Anti-AI-ish obsidian/gold design tokens
│   └── App.tsx
└── package.json
```

---

## 6. Acceptance Criteria for the AI Coding Agent

1. **Algorithmic Parity:** Given identical closed candles, `macdProvisional.ts` produces the exact same `BUY` and `SELL` `PROVISIONAL_POINT_1` events (timestamps, actions, MACD values) as `standalone_macd_bot.py`.
2. **Resampling Accuracy:** Resampling `gold-1m-1y.json` to `5m` matches `gold-5m-1y.json` OHLCV values across aligned timestamps.
3. **60 FPS Responsiveness:** Switching timeframes (`1m` to `1D`) and scrubbing/replaying `gold-1m-1y.json` (`353,004` candles) never blocks the main thread for more than `50 ms`.
4. **Zero-Gap Visual Integrity:** Daily rollover and weekend gaps render cleanly without flat horizontal price bars.
5. **Web-Only & Design Compliance:** Zero Telegram dependencies; UI passes visual inspection against the Section 4 design tokens (no gradients, no glassmorphism, tabular monospace numbers, synced crosshairs).
