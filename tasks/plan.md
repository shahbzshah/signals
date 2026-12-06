# Implementation Plan: XAU/USD Provisional Point 1 Workspace

Source of truth: `prd.md` at the repository root. This file tracks the build plan; the PRD remains the requirements document.

## Overview

A local-only React + TypeScript web workspace for XAU/USD analysis with a faithful port of the
`CM_MACD_EXTREME V84` Provisional Point 1 engine, synced price/MACD panes, historical replay,
and a chronological signal inspector. No Telegram, no TradingView dependency, no bundling of the
raw candle JSON.

## Architecture Decisions

- App lives at the repository root (`D:\signals`); raw data, Pine, Python and PRD files are read-only inputs.
- One Node process serves the Vite app in development and the built app in production.
- The server parses the two JSON datasets once at startup and exposes them as compact binary
  typed-array blocks (`Float64` time/OHLCV, 16-byte header). The worker parses those directly.
- All resampling, indicator math, signal generation and zone snapshots run in a Web Worker.
- The worker precomputes one analysis per dataset/timeframe/options combination, including per-bar
  zone snapshots, so replay is a main-thread cursor over preloaded data.
- Charts use lightweight-charts 5 with native panes, a single synced time scale, UTC labels and no
  filler candles for market gaps.
- Chart data is windowed (roughly 1.5k–10k bars) and replay appends revealed bars; no 353k-bar
  `setData` call is allowed on the main thread.
- The Python reference state machine is ported literally and frozen with generated fixtures.

## Task List

### Phase 1: Foundation

- [ ] Task 1: Scaffold Vite/React/TypeScript/Tailwind, strict checks, design tokens, app shell.
- [ ] Task 2: Node data server with metadata and binary dataset endpoints.
- [ ] Checkpoint: `npm run dev` loads dataset metadata; build and typecheck pass.

### Phase 2: Engine and parity

- [ ] Task 3: Port MACD series math and the Provisional Point 1 state machine.
- [ ] Task 4: Generate Python parity fixtures; add exact 5m and 1m parity tests.
- [ ] Task 5: Add UTC resampling and prove 1m to 5m equality against `gold-5m-1y.json`.
- [ ] Checkpoint: 2,452 5m signals and 12,356 1m signals match; full 1m pass under 150 ms.

### Phase 3: Worker and chart

- [ ] Task 6: Market worker with binary loading, caching, analysis and window requests.
- [ ] Task 7: Synced two-pane chart with candles, volume, two-color MACD, baseline, markers and readout.
- [ ] Checkpoint: 5m chart loads, weekend gaps render cleanly, no long tasks over 50 ms.

### Phase 4: Workspace

- [ ] Task 8: Top bar, dataset/timeframe/params controls, signal feed with click-to-jump, zone readout.
- [ ] Checkpoint: timeframe counts match fixtures; click-to-jump centers the chart.

### Phase 5: Replay

- [ ] Task 9: Replay transport, seek, step, speeds, scrubber, playhead, alert chimes/notifications.
- [ ] Checkpoint: replay reveals signals only after confirmation and never shows future candles.

### Phase 6: Verification

- [ ] Task 10: Playwright flows, performance assertions, design audit, README.
- [ ] Final checkpoint: all five PRD acceptance criteria demonstrated.

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Reference-engine quirks lost during port | Parity fails | Port literally; freeze Python fixtures; compare exact timestamps and 1e-9 floats |
| 353k-bar chart load blocks main thread | 60 FPS criterion fails | Windowed data, typed arrays, replay append batches, long-task observer |
| Scroll jump when replacing a chart window | Poor UX | Re-anchor visible logical range by absolute index and test edge scrolling |
| 40 MB 1m dataset load | Slow first paint | Binary endpoint, worker parse, default 5m, explicit loading state |
| lightweight-charts v5 API differences | Chart work stalls | Build and verify the pane/marker spike before the rail |
| Replay at 100x | Jank and skipped bars | Batch updates per frame, preloaded forward window, no per-tick setData |

## Open Questions

None blocking. Defaults chosen per PRD: UTC buckets, `first_per_zone_only` off, 1x = one candle per second.
