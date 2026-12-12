# Wickline chart port

**Last updated**: 2026-12-12

When to open: chart looks/themes, ChartWorkspace, countdown, to-latest button, wickline-ref.

- Wickline cloned to `wickline-ref/` (gitignored reference only, not shipped).
  Its chart is `public/js/chart-view.js` (2,500 lines, coupled to ~30 modules:
  datafeed, drawings, indicators, layouts). Porting the whole app would have
  replaced the signal engine, so only the chart layer was ported into the
  existing `src/components/ChartWorkspace.tsx` — same props, same
  AnalysisSnapshot, engine/worker/server untouched.
- Ported: Wickline "crimson" dark preset (`theme.js`): bg `#0F0F11`, grid
  `#1B1B1F`, border `#26262B`, scale text `#A8A4A6`, crosshair `#77737A`,
  up `#2EBD85`, down `#F6465D`, accent `#E5484D`; system font 12px (was
  JetBrains Mono 10); solid crosshair; rightOffset 10; legend halo
  (`.chart-legend` text-shadow in tokens.css); volume alpha 0.5.
  Tokens in `src/styles/tokens.css` changed to match, so the signal rail
  recolors too; `--color-gold` now holds the crimson accent.
- Added Wickline's bar-close countdown as a legend chip
  (`src/components/chartCountdown.ts`, pure + tested). Bar times are Binance
  exchange time, ~208s ahead of this PC, so the offset is sampled from the
  live-status heartbeat (`lastTick + lastTickAgeMs - Date.now()`, passed from
  App as `liveStatus` prop) — not from new-bar arrivals (up to 5 min on 5m).
- Added Wickline's "go to latest" round button: shown when the visible right
  edge is behind the DATA edge (`start + range.to < bars - 1.5`), unlike
  `followRef` which tracks the window edge. Click follows the live edge.
  (Rebased onto remote's whole-series native-pan rework: no window rebuild
  on click anymore — the applyWindow branch was dropped in the rebase.)
- Verified: typecheck clean, full vitest 74/74 (incl. Python parity),
  Playwright check: LIVE, 14 signals rendered, countdown ticking, button
  appears on pan-back and hides on click, zero console errors.
