# Build Checklist

- [x] Scaffold: Vite + React + TypeScript + Tailwind tokens
- [x] Node server: metadata + binary dataset endpoints
- [x] Engine: MACD series + Provisional Point 1 state machine
- [x] Fixtures: Python parity snapshots for 5m and 1m
- [x] Tests: exact parity, first-per-zone, resampling equality
- [ ] Worker: dataset cache, resampling, analysis, windows
- [ ] Chart: synced panes, volume, two-color MACD, markers, readout
- [ ] Top bar: dataset, timeframe, parameters, first-per-zone
- [ ] Signal rail: virtualized feed, click-to-jump, zone state
- [ ] Replay: play/pause, step, speeds, seek, scrubber, playhead
- [ ] Alerts: browser notifications + synthesized chime
- [ ] E2E: Playwright flows and long-task assertions
- [ ] README and final PRD acceptance audit
- [x] Trade plans (2026-12-06): ATR(14) entry/SL/TP per signal + WIN/LOSS/OPEN outcome tracking, replay-safe (resolveBar gating), W/L/Open tally, SL/TP in notifications
- [x] Replay scrubber fix (2026-12-06): immediate seek, dropped the 50 ms debounce that let the play clock fight the drag
- [x] Chart trade drawing (2026-12-06): exit dots on closed trades (green = TP, red = SL, playhead-gated), dashed Entry/TP/SL price lines + header plan for the picked signal
- [x] Focus fix (2026-12-06): tapping a signal pans the chart to its entry bar and fits SL..TP in view (also in replay); fit releases to auto-scale on play/pan/new analysis; exit dots bigger
