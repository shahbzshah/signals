# Spec: trade-simulator

## Objective

Score `mtf-entry-model` candidates with conservative, reproducible 1m execution,
user costs, session windows, and alternative scalp exits.

## Tech stack and commands

- TypeScript and existing `CandleSeries`, `TradePlan`, `computeAtr`, and
  `computeTradeStats`; no new dependencies.
- Build/typecheck: `npm run build`
- Focused tests: `npx vitest run src/engine/scalping.test.ts`
- Full tests: `npm test`

## Project structure

- `src/engine/tradePlan.ts` remains the canonical bracket logic where possible.
- Add the smallest simulator module beside existing engine code only if the
  existing trade-plan contract cannot express 1m entry / 5m risk.
- Tests stay beside the engine source.

## Contract and code style

- Signal is known at a closed 1m candle; fill at the next 1m candle open.
- Stop distance uses ATR(14) from the last fully closed 5m candle.
- Test stop multipliers 1, 1.5, 2, and 2.5; targets 0.25, 0.33, 0.42, 0.5,
  0.75, and 1R.
- Exit candidates: fixed bracket, time exit after 3/5/10 1m bars, and
  breakeven stop activated after +0.3R. A same-1m-bar stop/target collision
  resolves as a loss. If a breakeven activation and its stop are both touched
  in one 1m bar, use the adverse-first result.
- At most one open position per pair/profile; ignore new entries until exit.
- Net R is gross R minus `entry * roundTripCostPct / stopDistance`.
- Gold cost input: 0.01%; BTC: 0.05%, initially interpreted as round trip.
  Report a doubled-cost sensitivity in case values were per-side. NDX cost
  remains a scenario grid (0.01%, 0.05%, 0.10%), not a confirmed user value.
- Session definitions are explicit UTC candidate windows, with an all-day
  baseline: gold London 07:00–11:00 and NY 13:30–17:00; BTC Asia 00:00–04:00,
  London 07:00–11:00, NY 13:30–18:00; NAS100 NY 13:35–16:30.
- Stats include count, win rate, gross/net expectancy, profit factor, and
  peak-to-trough drawdown in R. Break-even exits are reported separately and
  remain in the resolved-trade denominator.

## Testing strategy

- Synthetic minute bars prove next-open fill, stop/target ordering, gaps,
  5m-ATR selection, time exits, breakeven exits, session boundaries, costs,
  overlapping-signal suppression, and drawdown.
- Test an entry at a 5m boundary uses only completed context.
- Test empty/no-trade and unresolved final trades.

## Boundaries

- Always: charge costs, use conservative same-bar ordering, and disclose the
  assumed cost unit.
- Never: use a 5m bar's final OHLC to decide an earlier 1m entry; silently
  replace missing NDX 1m data with synthetic data.
- This is a backtest model, not broker fill simulation or order routing.

## Success criteria

- Simulator results are reproducible and unit-tested at boundaries.
- All candidate exits produce complete gross and net metrics.
- `npm run build` and `npm test` pass.

## Open questions

- Confirm later whether 0.01% gold / 0.05% BTC are round-trip or per-side;
  until confirmed, both interpretations must be shown.

