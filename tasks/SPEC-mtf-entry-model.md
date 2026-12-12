# Spec: mtf-entry-model

## Objective

Generate causal 1m entry signals that agree with the last completed 5m trend.
The user's goal is a 75% win-rate profile, but signals are candidates until
the downstream cost-aware, out-of-sample test passes.

## Tech stack and commands

- Node 22, TypeScript, existing engine helpers; no new dependencies.
- Build/typecheck: `npm run build`
- Focused tests: `npx vitest run src/engine/scalping.test.ts`
- Full tests: `npm test`

## Project structure

- `src/engine/`: pure strategy functions; reuse RSI, Q-Trend, Supertrend,
  internal structure, ATR, and resampling already present.
- `src/engine/scalping.test.ts`: synthetic causal and boundary tests.

## Contract and code style

- Input is the ordered 1m `CandleSeries` plus typed entry settings.
- Output is ordered candidate entries with source 1m bar index, side, and price.
- 5m context uses only the last fully closed 5m candle before the entry.
- A long requires 5m Q-Trend, Supertrend, internal structure, and close vs
  EMA-50 to agree bullish; short is the exact inverse. Neutral/mixed means skip.
- Entry candidates use a closed 1m RSI(2) pullback reset and a confirming
  two-candle structure break: long RSI crosses back above oversold, current
  low is above the prior low, and current close exceeds prior high; short is
  mirrored. The sweep may test RSI thresholds 3/97, 5/95, and 10/90.
- Follow existing typed-array, named-export, and Vitest conventions.

## Testing strategy

- Test both directions, mixed/neutral 5m context, RSI thresholds, and
  insufficient warm-up.
- Test that a 1m entry inside a forming 5m bucket cannot see that 5m candle's
  final high/low/close or indicators.
- Test signal ordering and empty/short series.

## Boundaries

- Always: closed 5m context only; no look-ahead; no future data in entry rules.
- Never: place orders, claim a guaranteed win rate, or change live defaults in
  this module.
- Use only the strategy rules above and existing project indicators; no MT5
  connection or external skill execution.

## Success criteria

- All entry decisions are deterministic and causally valid.
- Unit tests prove the 5m boundary rule and long/short symmetry.
- `npm run build` and `npm test` pass.

## Open questions

- Gold feed is PAXG/USDT, a spot-gold proxy; results are not exact broker XAUUSD
  fills. Report this limitation with every result.

