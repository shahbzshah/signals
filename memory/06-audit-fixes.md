# Audit fixes (ponytail-audit, all 18 findings)

**Last updated**: 2026-12-12

When to open: volume units, health 503, outlier ticks, Deriv takeover, net expectancy/cost, feedHub, snapshot.ts, error boundary, dead code removed.

- **Volume units**: REST backfill stores base-asset volume; live Binance trades now pass `q` (quantity) via `binanceTradeTick` instead of counting ticks. Ticker ticks still add 0. Verified live: BTC live bars ~13 vs history median 13.7 (was ~3,000).
- **Health**: `/api/health` returns 503 until the feed connects, so Render does not call a dead deploy healthy.
- **Outlier guard**: ticks jumping >3% from the last close are held (`rejectedTicks` in status, shown in the status bar) until a second print agrees within 0.5% — real jumps land one tick late, single bad prints never set a wick.
- **Failover**: if Binance dies after seeding, Deriv takes over after `BINANCE_FAILOVER_MS` (default 120 s), replaces the series, and broadcasts an SSE `reset` event; the app reloads the snapshot on `reset`.
- **Net expectancy**: `ROUND_TRIP_COST_PCT = 0.0005` in `src/engine/tradeStats.ts`; the rail shows `Net` beside gross `Exp`/`PF` (per-trade cost `entry*costPct/risk`). Stats are a rolling ~5,000-bar window — the tooltip says so.
- **Feed hub**: `server/feedHub.mjs` owns the SSE client set/broadcast for both feeds; snapshot buffers are cached by (count, first, last time/close/volume).
- **Snapshot module**: `src/workers/snapshot.ts` (buildSignalTable/buildSnapshot) split out of the worker with `snapshot.test.ts`. `tsconfig.test.json` excludes only `market.worker.ts` from typecheck.
- **Error boundary**: `src/components/ErrorBoundary.tsx` wraps the app with a reload pane.
- **5m popover**: MACD length inputs disabled on non-PP1 timeframes with a note (entries are RSI2 there).
- **Dead code deleted**: `src/engine/index.ts`, root `test.ts`, `formatDateTimeInput`/`parseDateTimeInput`, `.replay-range` CSS.
- **Q-Trend**: rolling high/low via monotonic deques (O(1) amortized per bar).
- **CSV export**: button in the signal feed header downloads the visible feed.
- Gold source label now reads "Binance PAXG" (the feed is PAXG/USDT, not spot XAU/USD).
- Tests: 89 passing (6 new). Build + typecheck clean. Server restarted on the new build after a `hub.hub.broadcast` rename bug was caught in verification — final verification clean.

Deferred additions needing a decision: server-side alerting (webhook destination), signal journal persistence, position sizing input, PWA/push, higher-timeframe context row.
