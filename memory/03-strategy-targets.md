# Strategy targets: 1R vs 2R

**Last updated**: 2026-12-12

When to open: win rate, expectancy, targetR, STRATEGY_BY_TIMEFRAME, 1R/2R, breakeven.

- Live plans (`src/engine/confluence.ts` STRATEGY_BY_TIMEFRAME): 5m = RSI2
  1.5 ATR / 1R; 1m, 15m, 1h, 4h, 1D = PP1 1 ATR / 1R (switched from 2R on
  2026-12-12 at the user's request for a ~51% headline win rate).
- A 1R target wins ~50% by construction; 2R breaks even at 33.3%. Changing
  the target moves win rate a lot but changes expectancy too. It is NOT
  cosmetic.
- Fixture check (gold 1m, 1 year), live plan at 1R:
  - 1m: 47.7% win, −0.05R, PF 0.91 (was −0.00R, PF 1.00 at 2R). Now losing.
  - 15m: 51.0% win, +0.02R, PF 1.04 (unchanged expectancy).
  - 1h: 55.1% win, +0.10R, PF 1.23 (was +0.16R at 2R).
  - 4h: 13 signals, −0.23R (was −0.08R at 2R). Too few to trust.
  - 1D: 2 signals. Not meaningful.
  - 5m (RSI2, 1R): 58.5% win, +0.17R, PF 1.41. Unchanged.
- `analyzeCombinedSeries` (research, scripts/backtest-confluence.ts) still
  uses 2R so the earlier research tables stay reproducible.
- Tests: indicators.test.ts pins the PP1 plan at 1R. The 5m RSI2 test is
  unchanged. Full suite 76/76, typecheck clean.
- Open decision: revert 1m and/or 4h to 2R if expectancy matters more than
  the headline win rate.
