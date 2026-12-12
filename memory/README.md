# memory/

External memory managed by `/mem` skill. Topic-split markdown files.
Recall only the chapter you need → save context window.

Committed in the project repo — do not gitignore (chapters survive Render
restarts). Never write secrets, tokens, or keys into a chapter.

## Quick Reference

- Entry point: http://127.0.0.1:5173 (`npm run dev`)
- Deploy: `npm run build` + `npm start` (Render, see render.yaml)
- Repo: (this project's own git remote)

## File Index

| File | When to open |
|---|---|
| `01-wickline-chart.md` | Chart theme/port, countdown, to-latest, wickline-ref |
| `02-multi-pair-feeds.md` | Pair switching, ?symbol= routing, BTCUSDT, ^NDX/Yahoo feed |
| `03-strategy-targets.md` | 1R vs 2R targets, win rate vs expectancy, STRATEGY_BY_TIMEFRAME |
| `04-market-structure-filter.md` | Internal structure filter on 5m, marketStructure.ts, ruddy license |
| `05-cross-pair-and-costs.md` | BTC/NDX backtests, fixtures, fees vs gross expectancy |
| `06-audit-fixes.md` | Volume units, outlier guard, Deriv takeover, net expectancy, dead code |
| `07-scalping-research.md` | 5m/1m scalping sweep, qualification result, sample-size wall, scalping skill |

## Usage

- Restore context: `/mem catchup`
- Keyword search: `/mem recall <keyword>`
- New memo: `/mem save <topic>`
- Visualize: `/mem visualize`
