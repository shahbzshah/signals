# Scalping win-rate build checklist

Plan: `tasks/scalping-winrate-map.md`; contracts: `tasks/SPEC-*.md`.
Research only — no broker orders, no live-default change without a pass.

## Phase 1 — mtf-entry-model

- [x] `src/engine/scalping.ts`: 5m closed-candle context (Q-Trend + Supertrend +
      internal structure + EMA-50), closed-1m RSI(2) reset + gap-continuation
      confirmation, 5m ATR carried per candidate.
- [x] `src/engine/scalping.test.ts`: fixture prefix-causality (no lookahead),
      both sides present, ATR well-formed, empty/short series.
- [x] Verify: `npx vitest run src/engine/scalping.test.ts` (20 tests).

## Phase 2 — trade-simulator

- [x] Next-1m-open fills, 5m-ATR stop, stop-first on same-bar collisions.
- [x] Exits: bracket, time-after-N-bars, breakeven at +0.3R.
- [x] Round-trip cost in R, session gate, one position at a time, slice edge
      drops open trades.
- [x] Stats: win rate with 95% Wilson interval, gross/net expectancy, PF,
      max drawdown.
- [x] Verify: same focused suite covers every branch above.

## Phase 3 — walk-forward-sweep

- [x] `scripts/scalping-sweep.ts`: 162 configs per asset (RSI 3/97, 5/95,
      10/90 × stops 1.5/2 ATR × targets 0.33/0.42/0.5R × bracket/time5/be03 ×
      all/session windows), expanding train, disjoint test windows.
- [x] Writes ignored `test-results/scalping-sweep.json`.
- [x] `qualifyScalpProfile` gates: same settings both folds, ≥75% per fold,
      positive net per fold, ≥300 combined trades, PF ≥1.2.
- [x] Verify: `npx tsx scripts/scalping-sweep.ts` + tests.

## Phase 4 — qualified-profile-wiring

- [ ] **BLOCKED — no profile qualified.** Gold combined OOS 32 trades,
      62.5% (95% CI 45.3–77.1), net −0.106R, PF 0.83, settings unstable across
      folds. BTC produced no positive-expectancy config in the second training
      window. Per spec, live defaults stay unchanged.
- [ ] Unblock requires ≥2–3 years of 1m data so a 25% OOS window can reach 300
      trades, or a materially higher-frequency entry rule; then re-run the
      sweep before any wiring.

## Deferred

- [ ] NAS100: no 1m fixture and no confirmed round-trip cost; not evaluated.
- [ ] Confirm whether user costs (gold 0.01%, BTC 0.05%) are round-trip or
      per-side. Sweep reports doubled-cost sensitivity.

## Final verification

- [x] `npm run typecheck`
- [x] `npm test` — 18 files / 109 tests
- [x] `npm run build`
