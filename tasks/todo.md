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

## Live-only rebuild (2026-12-07, Megah's call: "Remove Replay, live only")
- [x] Server Deriv feed (`server/liveFeed.mjs`): one WS connection to Deriv public API (frxXAUUSD, app_id 1089, 5-gateway failover), 5,000-bar 1m backfill via ticks_history, tick aggregation into the forming candle (volume = tick count), SSE stream (`tick`/`candle`/`status`), `/api/live/snapshot` (XAU1 binary) + `/api/live/status`. Reconnects with backoff; `DERIV_WS_URLS` env overrides endpoints for local testing.
- [x] Client live pipeline: worker holds the live 1m series (`liveBar` applies forming/closed bars, re-analyzes current view); App consumes SSE with 500 ms throttle on forming ticks, immediate on closed candles; chart updates the forming bar in place and appends new bars at the live edge (pan/zoom survive ticks); alerts fire only for signals on closed bars.
- [x] Replay removed: ReplayControls, replay state/clock/seek/playhead, dataset picker + `/api/datasets` endpoints, `gold-1m-1y.json` + `gold-5m-1y.json` deleted from the repo (kept on disk, gitignored, as test fixtures for parity/resample/perf tests). E2E specs deleted (they asserted exact historical counts + replay transport; a live-aware rewrite is still owed).
- [x] Verified locally against a mock Deriv server (scripts in ~/workspace/mock-deriv.py + verify-live-app.mjs): feed connected first try, 5,001 candles, SSE ticks flowing, snapshot 200; headless Chromium: app boots LIVE, forming candle moves in seconds, 1m bar count 5,004 → 5,005 across a minute rollover, feed rows show SL/TP/WIN/LOSS, tapping a row shows Entry/SL/TP, zero page errors.
- [x] Verify on Render (Deriv from Render's network): /api/live/status connected + fresh lastTick, then browser-check the live site.
  - FAILED 2026-12-07: Deriv's WS gateways reject Render's Frankfurt egress — every handshake fails ("Connection was closed before it was established." / "Received network error or non-101 status code."), attempts cycle across all 6 gateways incl. the public gateway `wss://api.derivws.com/trading/v1/options/ws/public` (first in the list since commit 5233633). Deriv itself is up (deriv.com + developers.deriv.com load; status monitors report no outage). Same failure from this sandbox (HTTP 520 via proxy). Diagnosis: datacenter-egress rejection, not an outage. Commits along the way: c6ca5ce (timeouts + lastError), 0622e6f (reconnect from the error event — the close event never fires on a failed handshake), 5233633 (public gateway first).
  - FALLBACK SHIPPED 2026-12-07 (commit pending): `server/liveFeed.mjs` rewritten as a two-source feed — Deriv preferred, gold-api.com spot + Yahoo GC=F 1m history after a 45 s trial (DERIV_TRIAL_MS). History is shifted by the live spot−futures spread so levels match spot; the shift does not change candle shape, MACD or ATR ranges. GoldAPI polls spot every 5 s, applies a tick only when updatedAt changes (gold-api moves its price every ~30–60 s, so ticks arrive in bursts — normal, not a stall). First driver to seed owns the feed; the loser stops. **Verified locally 2026-12-07:** source gold-api, connected, 4,234 candles, snapshot 200, headless Chromium boots LIVE with "GoldAPI · 852 bars · 25 signals" in the footer, zero page errors. Liveness badge now driven by `connected` (not tick age < 15 s) in TopBar + StatusBar, because a 30–60 s tick gap is normal for GoldAPI.
  - Test lesson: `vitest.config.ts` only included `src/**/*.test.ts`, so `server/liveFeed.test.ts` was silently excluded from `npm test` until the include was fixed (now `src` + `server`, 8 files / 45 tests, all green). Check the include whenever a new test dir is added.
- [ ] Pinger: Render free sleeps after 15 min idle — Megah to point his UptimeRobot at https://xau-signals-f8jp.onrender.com/api/health (or the site root) so the feed stays awake; without it the live feed pauses whenever the service sleeps.
