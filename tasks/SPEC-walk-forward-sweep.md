# Spec: walk-forward-sweep

## Objective

Find whether any tested 5m-context/1m-entry setup reaches the user's 75% target
while remaining profitable after costs on unseen data, separately for gold and
BTC. Produce an honest "none qualified" result when evidence is insufficient.

## Tech stack and commands

- Node 22, TypeScript, existing `tsx`, and local fixtures only.
- Runner: `npx tsx scripts/scalping-sweep.ts`
- Build/typecheck: `npm run build`
- Focused tests: `npx vitest run scripts/scalping-sweep.test.ts`
- Full tests: `npm test`

## Project structure

- `scripts/scalping-sweep.ts`: load local fixtures, sweep, report JSON and a
  concise table; no live-network fetch during the backtest.
- `scripts/scalping-sweep.test.ts`: deterministic fixture-free checks for
  split boundaries, ranking, and qualification gates.

## Contract and code style

- Evaluate the entry thresholds, stop/target, exit, session, and cost settings
  defined by the preceding module specs.
- Use chronological expanding validation: train on the first 50% and test on
  the next 25%; then train on the first 75% and test on the final 25%. The
  selected training settings are evaluated unchanged in each following block.
- Report each fold and aggregate out-of-sample: sample count, win rate with a
  95% Wilson interval, gross/net expectancy, PF, max drawdown, costs, session,
  and settings. Report how many configurations were searched.
- A profile qualifies only if the same parameter/session profile is stable
  across folds, each OOS fold has at least 75% observed win rate and positive
  net expectancy, combined OOS has at least 300 resolved trades and PF ≥1.2.
  Otherwise report no qualification and the reason (sample too small,
  profitability, win rate, or instability).
- Gold/BTC use their local 1m fixtures. No NDX 1m fixture exists; report NDX
  as not evaluated for this MTF strategy, and show only cost scenarios if a
  compatible 1m dataset is later supplied. Existing NDX 5m/15m/1h fixtures
  cannot validate a 1m trigger.
- Keep code pure where possible, typed, deterministic, and dependency-free.

## Testing strategy

- Test no train/test overlap, correct chronological fold boundaries, stable
  parameter selection, qualification pass/fail, and insufficient sample.
- Use synthetic data for unit tests; do not make test results depend on the
  gitignored large fixtures.
- Run the command against available local fixtures and retain the output in
  ignored `test-results/` only.

## Boundaries

- Always: keep final validation data out of parameter selection; report sample
  size and uncertainty; label fixture and instrument proxy.
- Never: claim a live 75% edge from an in-sample or under-sized sample, or
  silently widen thresholds until a candidate passes.
- No live strategy is changed by the sweep script.

## Success criteria

- Runner completes on available gold/BTC fixtures and emits a machine-readable
  report plus human-readable summary.
- NDX is clearly marked as lacking 1m validation, never as a pass.
- A test proves a nonqualifying profile cannot be emitted as qualified.

## Open questions

- NDX 1m historical data and its actual round-trip cost are missing. No NDX
  MTF profile can qualify until both are supplied.

