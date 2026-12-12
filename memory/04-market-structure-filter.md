# Internal market-structure filter (5m)

**Last updated**: 2026-12-12

When to open: market structure, BOS/CHoCH, 5m plan, structure filter, marketStructure.ts, ruddy.

- New module `src/engine/marketStructure.ts`: `computeInternalStructure` gives a
  per-bar trend (1 bullish, -1 bearish, 0 before the first break). Break =
  close through the latest confirmed 5-bar pivot high/low. Causal (bar i uses
  bars up to i). Written from the concept, not copied from `ruddy.pine`.
- `StrategyPlan.structure?: 'internal'` opts a plan in. Only the 5m RSI(2) plan
  uses it. `analyzeWithPlan` applies it after the Q-Trend/Supertrend filter.
- Replaces the empty stub `src/engine/ruddyTrend.ts` (deleted).
- Gold fixture, 5m live plan: 119 of 176 signals kept, 61.3% wins, +0.23R,
  PF 1.59 (was 58.5%, +0.17R, PF 1.41). Both halves of the year improve
  (first +0.31R vs +0.23R, second +0.15R vs +0.12R).
- Swing structure was rejected: it lowered 5m expectancy to +0.11R.
  Premium/discount and the 1m plan showed no gain.
- Caveat: one year of gold data, about 16 filter/timeframe combinations tried,
  so some of the gain may be chance. Not tested on BTC or NAS100.
- `ruddy.pine` is CC BY-NC-SA 4.0 (non-commercial, share-alike). It is kept
  uncommitted and must not be copied into the repo.
- Tests: `marketStructure.test.ts` (flat, zigzag, causality, mirror symmetry),
  `structureFilter.test.ts` (fixture: 119 signals, 61.3%, +0.23R).
  Suite 83/83, typecheck clean.
