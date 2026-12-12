# XAU/USD live signal workspace

Institutional-style web desk for live gold analysis. It keeps one Binance
PAXG/USDT WebSocket connection on the server, backfills 5,000 recent 1m
candles, and streams ticks/candles to the browser. All indicator math and
resampling run in a Web Worker.

## Signal engine

1. **MACD Provisional Point 1** (`CM_MACD_EXTREME V84`): EMA 12/26, SMA 9,
   zero-line false-break filter, and the exact extreme-tracking state machine.
   Python parity is checked by `src/engine/parity.test.ts`.
2. **Regime filter** (`src/engine/qtrend.ts`, `supertrend.ts`): a BUY is kept
   only when Q-Trend and Supertrend both point up, a SELL only when both point
   down. Signals from Q-Trend's warm-up window pass unfiltered and are marked
   `RAW`; aligned entries are marked `QT+ST` in the feed.
3. **Trade plan** (per timeframe, `STRATEGY_BY_TIMEFRAME`): entry at the
   signal close; stop/target in ATR(14) multiples. Live plans are 1 ATR / 1R
   for PP1 timeframes and 1.5 ATR / 1R for the 5m RSI2 stream. The 2R payoff
   survives only in the `analyzeCombinedSeries` research path — a 1R target
   breaks even at 50% wins, not 33.3%.

The rail's Win / expectancy / profit-factor header is computed in the worker
over resolved trades in the current ~5,000-bar window. Figures are *gross*
before fees and spread; the header also shows a net expectancy at an assumed
round-trip cost (see `ROUND_TRIP_COST_PCT` in `src/engine/tradeStats.ts`).

`npx tsx scripts/backtest-confluence.ts` reports raw vs filtered win rate on
the 1m fixture, including a live-start window for each timeframe.

## Run

```bash
npm install
npm run dev     # server + Vite on http://127.0.0.1:5173
npm run build
npm start       # production server (PORT, default 5174)
npm test
npm run typecheck
```

## Fixtures

`gold-1m-1y.json` and `gold-5m-1y.json` are gitignored local test fixtures used
only by the parity, resample, and performance suites. The live app does not
serve them.
