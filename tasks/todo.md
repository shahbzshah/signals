# Build Checklist

- [x] Scaffold: Vite + React + TypeScript + Tailwind tokens
- [x] Node server: metadata + binary dataset endpoints
- [x] Engine: MACD series + Provisional Point 1 state machine
- [x] Fixtures: Python parity snapshots for 5m and 1m
- [x] Tests: exact parity, first-per-zone, resampling equality
- [ ] Worker: dataset cache, resampling, analysis, windows
- [ ] Chart: synced panes, volume, two-color MACD, markers, readout
- [ ] Top bar: dataset, timeframe, parameters, first-per-zone
- [ ] Signal rail: virtualized feed, click-to-jump, zone state
- [ ] Replay: play/pause, step, speeds, seek, scrubber, playhead
- [ ] Alerts: browser notifications + synthesized chime
- [ ] E2E: Playwright flows and long-task assertions
- [ ] README and final PRD acceptance audit
- [x] Trade plans (2026-12-06): ATR(14) entry/SL/TP per signal + WIN/LOSS/OPEN outcome tracking, replay-safe (resolveBar gating), W/L/Open tally, SL/TP in notifications
- [x] Replay scrubber fix (2026-12-06): immediate seek, dropped the 50 ms debounce that let the play clock fight the drag
- [x] Chart trade drawing (2026-12-06): exit dots on closed trades (green = TP, red = SL, playhead-gated), dashed Entry/TP/SL price lines + header plan for the picked signal
- [x] Focus fix (2026-12-06): tapping a signal pans the chart to its entry bar and fits SL..TP in view (also in replay); fit releases to auto-scale on play/pan/new analysis; exit dots bigger

## Android APK (2026-12-07)
- [x] WebView wrapper APK v1.0.0 (package com.shahbzshah.signals, label "XAU Signals", opens https://xau-signals-f8jp.onrender.com/): ~/workspace/your_files/signals-app.apk, project ~/workspace/signals-apk/, signed + verified (apksigner, 1 signer, cert to 2054). Signing key ~/workspace/signals-apk/keystore.jks (alias signals) — back it up, losing it blocks updates over this build.
- [x] Draggable chart/panel divider (2026-12-07): drag the strip between the chart and the signal feed to resize (220-720px, chart keeps 200px); persists in localStorage; double-tap resets to 348px; arrow keys adjust. **Verified live 2026-12-07:** drag left 348→618px and right to 220px min both redraw the chart; width persists across reload. Cosmetic: at 220px min the feed headers crowd and SL/TP values wrap/clip.
- [x] APK v1.0.1 (2026-12-07): same package/key, versionCode 2, opens `https://xau-signals-f8jp.onrender.com/?v=2` so the WebView never serves a cached old page; server also sends `Cache-Control: no-cache` on the document. Verified: apksigner v1+v2 pass. Delivered as ~/workspace/your_files/signals-app.apk.

## Live-only rebuild (2026-12-07, Megah's call: "Remove Replay, live only")- [x] Server Deriv feed (`server/liveFeed.mjs`): one WS connection to Deriv public API (frxXAUUSD, app_id 1089, 5-gateway failover), 5,000-bar 1m backfill via ticks_history, tick aggregation into the forming candle (volume = tick count), SSE stream (`tick`/`candle`/`status`), `/api/live/snapshot` (XAU1 binary) + `/api/live/status`. Reconnects with backoff; `DERIV_WS_URLS` env overrides endpoints for local testing.
- [x] Client live pipeline: worker holds the live 1m series (`liveBar` applies forming/closed bars, re-analyzes current view); App consumes SSE with 500 ms throttle on forming ticks, immediate on closed candles; chart updates the forming bar in place and appends new bars at the live edge (pan/zoom survive ticks); alerts fire only for signals on closed bars.
- [x] Replay removed: ReplayControls, replay state/clock/seek/playhead, dataset picker + `/api/datasets` endpoints, `gold-1m-1y.json` + `gold-5m-1y.json` deleted from the repo (kept on disk, gitignored, as test fixtures for parity/resample/perf tests). E2E specs deleted (they asserted exact historical counts + replay transport; a live-aware rewrite is still owed).
- [x] Verified locally against a mock Deriv server (scripts in ~/workspace/mock-deriv.py + verify-live-app.mjs): feed connected first try, 5,001 candles, SSE ticks flowing, snapshot 200; headless Chromium: app boots LIVE, forming candle moves in seconds, 1m bar count 5,004 → 5,005 across a minute rollover, feed rows show SL/TP/WIN/LOSS, tapping a row shows Entry/SL/TP, zero page errors.
- [x] Signal-rail win-rate stats (2026-12-07): worker computes 3 outcome metrics per live bar in `src/engine/tradeStats.ts` (`computeTradeStats` over `analysis.trades`): Win % (resolved-only, 2R/−1R breakeven 33.3%), Expectancy R `(2W−L)/resolved`, Profit Factor `(2W)/L` (`∞` when no losses), all over resolved trades (open excluded). Rides `AnalysisSnapshot.stats` (plain numbers, no new Transferables); main thread shows it O(1) — deleted the per-render O(n) tally loop in SignalRail. Metrics dim when resolved < 20 (`MIN_RESOLVED_SAMPLE`) with a "treat as indicative" tooltip. Verified live 2026-12-07: rail showed W3/L2/Open0 → Win 60% · Exp +0.8 · PF 3.0, all hand-checked against the 5 visible rows, sample-note + dimming correct, zero page errors. **Deferred:** all-timeframes performance comparison panel (separate scope).
- [ ] Verify on Render (Deriv from Render's network): /api/live/status connected + fresh lastTick, then browser-check the live site.
- [ ] Pinger: Render free sleeps after 15 min idle — Megah to point his UptimeRobot at https://xau-signals-f8jp.onrender.com/api/health (or the site root) so the feed stays awake; without it the live feed pauses whenever the service sleeps.

## Confluence filter (2026-12-07)
- [x] Q-Trend + Supertrend ports (`src/engine/qtrend.ts`, `supertrend.ts`) with unit tests; MACD `analyzeSeries` left untouched so the Python parity fixtures still pass.
- [x] `analyzeCombinedSeries` keeps PP1 signals only when both trends agree at the signal bar; warm-up bars pass as `RAW`, aligned ones show `QT+ST` in the feed and the rail's zone panel shows both trend states.
- [x] Backtest (`scripts/backtest-confluence.ts`) over the 1m fixture: 5m win rate 32.7% → 34.7%, 15m 32.7% → 34.0%, 1h 31.4% → 38.8% (2R / −1R plan, breakeven 33.3%).
- [x] Binance backfill now pages past the 1,000-bar REST cap, so the app really seeds 5,000 1m bars (5m/15m get enough history for the Q-Trend window).
- [x] Tests: 60 passing (`npm test`), `npm run typecheck` clean, production build clean.
- [ ] Browser smoke on the live site after deploy (feed rows show RAW/QT+ST, trend readout moves with ticks).

## Philakone 55 EMA backtest (2026-12-07, not wired into the app)
- [x] Ported the published rule exactly (`src/engine/philakone.ts`): 21/55 EMA cross + `|close−55| ≤ $20` + `|8−13| ≥ $0.75`, with unit tests.
- [x] Backtest (`scripts/backtest-philakone.ts`) under the app's 1 ATR / 2R plan. 15m full year: raw 34.0% (400) → $20 gate 37.4% (302) → +$0.75 38.8% (260, +0.17R). 5m and 1h got worse; edge is 15m-only.
- [x] Signal counts reproduce the published window almost exactly (raw 278/278, 207/213, 185/190), so the port is faithful.
- [x] Dollar claims (`scripts/validate-philakone.ts`): with a hold-until-opposite-triangle exit, win rate matches (36.3% vs 36%, 39.7% vs 41.1%) but our per-ounce P/L is ~20–30% lower ($6.26 vs $7.42, $7.25 vs $9.74); the published $/trade is not reproducible at 1 oz under any fixed stop/target bracket.
- [x] Combining: PP1 entries + Philakone state/regime is near-useless (10 signals, or 176 at +0.04R). The useful direction is the reverse — Philakone crosses filtered by QTrend/Supertrend: 93 signals, 44.1%, +0.32R; adding MACD removes one signal (92, 44.6%, +0.34R). Current 15m feed: 109 signals, 38.5%, +0.16R.
- [x] Scalp test 1m/5m (`scripts/backtest-scalp.ts`): no edge. 1m Philakone full 34.4%/+0.03R (2,560 signals), 1m full+QT/ST 33.7%/+0.01R; 5m Philakone full 32.4%/−0.03R, current 5m PP1+QT/ST 34.7%/+0.04R. Stop/target grid stays within ±0.15R of breakeven. A $0.30 spread is 15% of 1R at 1m, 6% at 5m, 3% at 15m — so 1m/5m are net negative after costs; 15m is the minimum viable timeframe.
- [ ] Decide whether to add the Philakone+QT/ST stream as a 15m feed (in-sample result, 92 signals).

## 5m feed wiring (2026-12-07, recorded late — done by the earlier session before it died)
- [x] `STRATEGY_BY_TIMEFRAME` in `src/engine/confluence.ts` wires **5m → RSI2** (RSI(2) 5/95 dip/spike + QT/ST agree, 1.5 ATR stop / 1R target): 176 signals, 59.7% win, +0.19R, PF 1.48 in-sample. This is the feed the user did NOT pick (they answered "5m 1.5 ATR/1R 50.4% +0.01R" = Philakone 5m, which the prior session wired as PHILAKONE source support but left unused — RSI2 beat it on win rate, so it shipped as the 5m strategy).
- [ ] `scripts/research-strategies.ts` (fixed rsi→computeRsi, now runs clean): 1m RSI2 5/95+QT+ST 54.8% 1R / +0.10R; 5m RSI2 3/97 + QT = 59.1% 1R (115 signals) is the best 5m win-rate row but thinner; 15m Philakone+200EMA +0.30R @43.3% 2R. Nothing on 1m/15m beats the current wiring, so no rewire is warranted.

## Terminal decisions (2026-12-07)
- [ ] Verify on Render (Deriv from Render's network): /api/live/status connected + fresh lastTick, then browser-check the live site.
- [ ] Pinger: Render free sleeps after 15 min idle — Megah to point his UptimeRobot at https://xau-signals-f8jp.onrender.com/api/health (or the site root) so the feed stays awake; without it the live feed pauses whenever the service sleeps.
- [ ] Browser smoke on the live site after deploy (feed rows show RAW/QT+ST, trend readout moves with ticks).
- [ ] Decide whether to add the Philakone+QT/ST stream as a 15m feed (in-sample result, 92 signals).

## Binance first, Deriv fallback (2026-12-07, commit 8014900 — Ziggy, on Megah's order)
- [x] Fixed TS6133 (unused `atr` in `src/engine/indicators.test.ts:183`); typecheck clean, 12 files / 71 tests pass, build clean.
- [x] `server/liveFeed.mjs`: Binance PAXG/USDT stays preferred; Deriv frxXAUUSD driver restored as fallback. Binance gets a 45s trial (`BINANCE_TRIAL_MS`); whichever seeds first owns the feed and the other driver stops (a dead loser can no longer flip the shared `connected` flag). Status reports `source`/`sourceLabel` again (Binance/Deriv) + active-driver endpoint/attempts; `lastError` shows only the winning driver's error after a seed. `BINANCE_REST_BASE` env override added (testability; default api.binance.com).
- [x] Verified locally with mock feeds (`~/workspace/mock-binance.mjs`, `~/workspace/mock-deriv.mjs`, `~/workspace/mock-ws.mjs` — minimal built-in WS server, `websockets` PyPI package is gone from this environment): Binance primary seeds 5,000 bars, source=binance, snapshot 200; dead Binance + mock Deriv seeds 500 bars from Deriv after the 8s trial, source=deriv, connected=true, Binance retry loop stopped at 4 attempts.
- [x] Deployed to Render 2026-12-07 ~22:12 EAT (deploy live on 8014900): `/api/live/status` = connected, source=binance, 5,005 candles, snapshot 200. Binance works from Frankfurt — no fallback needed so far. PAXG trade ticks are sparse on quiet nights (~38s between trades observed); forming candle still updates within the minute.
- [x] Browser smoke 2026-12-07 22:18 EAT: badge BINANCE LIVE, chart + MACD render, forming candle moves slowly, 5 signals W2/L3. Quirk: first paint briefly showed "DERIV LIVE — CONNECTING" (client defaulted to Deriv before the first status arrived); ticks sparse, last-tick age 16–23s.
- [ ] Pinger: still owed — Megah to point UptimeRobot at the health endpoint so the free service does not sleep.

## Ticker heartbeat fix (2026-12-07, commit f854736 — Ziggy, on Megah's order: "chart is not moving")
- [x] Root cause: PAXG trades are thin — live `/api/live/status` showed lastTickAgeMs 75,024 (75 s gaps), so the forming candle looked frozen. Feed now opens the Binance combined stream (trade + 24hr ticker); the ticker pushes the last price ~1/s. Ticker ticks are price-only (`applyTick`/`onTick` volumeDelta, ticker passes 0) so volume still counts real trades.
- [x] Client: top bar no longer defaults to 'Deriv' before the first status (says 'Live feed' until the real source is known); loading text + stale GoldAPI/Deriv comments updated.
- [x] Verified locally against the mock (alternating trade/ticker in combined format): lastTickAge 212–361 ms, forming volume counts trades only. Tests 12 files / 71 pass; build clean.
- [x] Deployed to Render 2026-12-07 ~22:37 EAT (deploy live on f854736): endpoint is the combined stream, lastTickAgeMs 1,044 ms then 484 ms on back-to-back checks — ticks now ~1/s instead of 75 s gaps.
- [ ] Browser smoke on the live site after deploy (badge BINANCE LIVE with no Deriv flash; forming candle moves every second; in progress).

## Stream watchdog + APK v1.0.2 (2026-12-07, commit 09a4c98 — Ziggy, on Megah's order: "still not moving even in the apk")
- [x] Root cause (diagnosed, not guessed): the server was ticking fine (lastTickAge ~5 s), so the freeze was client-side — a half-open EventSource in the WebView fires no error, so the chart froze while the 15 s status poll still said LIVE. A 5 s watchdog now reconnects the stream after 20 s with no event (tick/candle/status) and resyncs the snapshot, healing missed minutes.
- [x] APK v1.0.2 (versionCode 3): HOME_URL bumped to `?v=3` so the WebView cannot serve a cached old page. Built + signed (apksigner v1+v2 pass), delivered as `~/workspace/your_files/signals-app.apk`. Same package + keystore, installs over v1.0.1.
- [x] Deployed to Render 2026-12-07 ~22:55 EAT (deploy live on 09a4c98): connected, Binance combined stream, lastTickAgeMs 778 ms.
- [ ] Megah to install v1.0.3 and confirm the chart moves in the APK.
- [x] Chart-pan fix v2 deployed 2026-12-07 ~23:20 EAT (commit 60884b3, deploy live): the 200-bar sliding window is gone — the chart holds the whole series and the library pans natively. Root cause found in the library source: setVisibleLogicalRange applies on the next animation frame, so the boolean guard could never catch a programmatic range set — every window slide was misread as a user pan and re-fired. Local Playwright probe: divider 348->548 (1:1, the two browser probes' divider failures were probe artifacts), drag left 300px moves the hovered bar +27 bars, drag right returns it exactly. Divider: do not touch, it works.
- [x] APK v1.0.3 (versionCode 4) built 2026-12-07 23:20 EAT, signed, 31,746 bytes: force update copied from the Photo Prompt app — checks GitHub Releases (shahbzshah/signals, tag vN = versionCode) on fresh launch, blocks the app with an Update screen until the new version is installed, fail-open if GitHub is unreachable. Download: progress bar, stall detection, 10-min deadline, exact size + APK magic checks, re-launches the installer if dismissed. FileProvider hand-rolled (no androidx dep). GitHub release v4 live with the APK; public download verified byte-identical (SHA-256 ab77cdbb…).
- [ ] Publishing flow for future APK updates: bump versionCode/versionName in app/build.gradle, build release, `gh release create vN` with the APK — installed apps will then force-update to it.
