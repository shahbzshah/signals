# Product Requirements Document: XAU/USD Provisional Point 1 Signal & Replay Web App

## 1. Product Vision & Scope

Build a fast, institutional-grade **web application** for **Gold (XAU/USD)** technical analysis, automated **Provisional Point 1 MACD** signal detection, and historical **market replay**—with zero dependency on TradingView subscriptions or external messaging bots.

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

## 3. Test Datasets & How the AI Coding Agent Must Use Them

Two real 1-year XAU/USD OHLCV JSON datasets are provided for development, testing, and replay:

| File | Size | Candles | Date Range (UTC) | Price Range (`low`–`high`) | Volume Range |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gold-1m-1y.json` | 38.33 MB | 353,004 | `2025-11-02 23:00:00` (`1762124400`) to `2026-10-30 20:59:00` (`1793393940`) | `3869.984` – `5596.805` | `0.00009` – `2.08425` |
| `gold-5m-1y.json` | 7.93 MB | 70,615 | `2025-11-02 23:00:00` (`1762124400`) to `2026-10-30 20:55:00` (`1793393700`) | `3869.984` – `5596.805` | `0.00009` – `3.14755` |

### 3.1 Exact JSON Schema
Each file is a chronological JSON array of candlestick objects:
```json
{
  "epoch": 1762124400,
  "open": 3983.498,
  "high": 3990.348,
  "low": 3978.025,
  "close": 3984.048,
  "volume": 0.05034
}
```
- `epoch`: Unix timestamp in **seconds** (UTC). Convert to milliseconds (`epoch * 1000`) only where JS `Date` requires it; `lightweight-charts` accepts Unix seconds natively.
- **Market Gaps:** Both files contain real daily rollover breaks (~1 hour) and weekend market closures. The chart time scale must render candles sequentially without drawing flat filler bars or broken X-axes.

### 3.2 Four-Phase Agent Usage Plan
1. **Default Local Seed & Backend/Worker Ingestion:**
   - Do **not** `import` the 38.33 MB `gold-1m-1y.json` directly into the main Vite/Next.js client bundle.
   - Serve/stream slices from a lightweight local API (FastAPI or Node/Express) or load into a dedicated **Web Worker** / IndexedDB cache on demand, defaulting initial chart mount to `gold-5m-1y.json` (7.93 MB, 70,615 bars) or the most recent window of `gold-1m-1y.json` for sub-second first paint.
2. **Multi-Timeframe Resampling & Parity Validation:**
   - Resample `gold-1m-1y.json` into `5m`, `15m`, `1h`, `4h`, and `1D` OHLCV buckets (`open` = first, `high` = max, `low` = min, `close` = last, `volume` = sum, aligned to UTC bucket boundaries).
   - Use `gold-5m-1y.json` as the **ground-truth test fixture** to assert that the `1m -> 5m` resampling function produces matching OHLCV candles.
3. **Deterministic Market Replay & Live Signal Simulation:**
   - Feed candles one-by-one from a user-selected start timestamp in `gold-1m-1y.json` or `gold-5m-1y.json` to simulate live market ticks without needing a paid broker/TradingView feed.
   - Verify that Provisional Point 1 markers appear only on closed-candle confirmation, update the live Signal Feed, and trigger browser/audio alerts.
4. **Automated Performance & Indicator Regression Tests:**
   - Benchmark the indicator engine against all `353,004` 1m candles in CI/unit tests (target: `< 150 ms` full pass in Web Worker or Python/Rust backend).
   - Snapshot signal timestamps on `gold-5m-1y.json` so UI refactors never alter signal math.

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
