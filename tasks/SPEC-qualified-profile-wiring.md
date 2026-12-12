# Spec: qualified-profile-wiring

## Objective

Use the research result in the live signal desk only when a pair profile passed
the walk-forward gate. Keep the existing strategy unchanged if no profile
qualifies.

## Tech stack and commands

- Existing React/TypeScript app, Web Worker, and live feed protocol.
- Build/typecheck: `npm run build`
- Tests: `npm test`
- Browser verification: `npm run start` and inspect the 800px and desktop
  workspaces with the existing browser tooling.

## Project structure

- `src/engine/confluence.ts` and worker pipeline select an eligible
  pair-specific profile.
- `src/data/protocol.ts` carries its label, context timeframe, entry timeframe,
  session, cost, and validation status to the view.
- `src/components/SignalRail.tsx` and/or existing status UI identify an active
  qualified profile and its net metrics; keep the current design language.

## Contract and code style

- 5m remains the context/chart view; 1m signals are calculated from raw 1m
  candles and mapped to the containing 5m candle for chart markers, while the
  signal feed retains the exact 1m entry timestamp.
- Apply pair-specific costs to net stats. Outside a validated profile's
  session, do not show the profile as active or generate profile entries.
- Keep the existing strategy for any pair without a qualifying profile.
- Only add or activate a static profile after the sweep emits a passing
  profile with its tested data range/settings. No auto-promote from a report.
- NAS100 is ineligible while the live source is delayed Yahoo data and no
  matching 1m out-of-sample fixture exists.

## Testing strategy

- Worker tests verify pair/profile selection, session gating, exact 1m signal
  time, containing 5m chart index, and unchanged fallback for unqualified pairs.
- Browser smoke verifies the profile label and net cost are visible without
  changing the existing chart layout or signal-feed interactions.

## Boundaries

- Always: fail closed to the existing profile when qualification metadata is
  missing/stale; disclose that PAXG/USDT is a proxy for spot XAUUSD.
- Never: place orders, silently enable an unqualified strategy, or claim the
  backtest guarantees live performance.

## Success criteria

- A qualifying gold/BTC profile can be selected and rendered with correct
  1m-entry/5m-context semantics; unqualified assets remain unchanged.
- No profile is wired if the walk-forward gate fails.
- Build, full unit tests, and browser smoke pass.

## Open questions

- This integration is conditional. If no profile qualifies, the research
  report is the deliverable and existing live strategy defaults stay in place.

