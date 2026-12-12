# Scalping research (5m context / 1m entry) and the scalping skill

**Last updated**: 2026-12-12

When to open: scalping, win rate, walk-forward, 5m context, 1m entry, MTF sweep,
claude-skill-scalping, MT5 demo.

- **Skill install**: `scalping` from `aQie20/claude-skill-scalping` (commit
  `cd7b893`) installed project-locally to `.agents/skills/scalping` and
  `.claude/skills/scalping`; source recorded in `skills-lock.json`. Only the
  SKILL.md was installed, not `scalping-watcher/watcher.py`. It drives an MT5
  demo through a MetaTrader MCP and does **not** connect to this app.
- **Research module**: `src/engine/scalping.ts` — 5m regime (Q-Trend +
  Supertrend + internal structure + EMA-50), closed-1m RSI(2) reset plus
  gap-continuation confirmation, 5m ATR stop, 1m next-open fills, bracket /
  time / breakeven exits, cost in R, session gate, Wilson interval,
  qualification gates.
- **Runner**: `npx tsx scripts/scalping-sweep.ts` → ignored
  `test-results/scalping-sweep.json`. 162 configs/asset, expanding-window
  walk-forward with disjoint test slices.
- **Result (2026-12-12, gold/btc 1m year fixtures)**: no profile qualified.
  Gold combined OOS 32 trades, 62.5% (CI 45.3–77.1), net −0.106R, PF 0.83,
  settings unstable across folds. BTC had no positive-expectancy config in the
  second training window. NDX not evaluated (no 1m fixture, unknown cost).
- **Sample-size wall**: the strict 5m stack + confirmation leaves ~50–100 gold
  entries/year, so a 25% OOS window holds 12–20 trades. The ≥300-trade gate is
  unreachable with one year of data; 2–3 years of 1m data is required before a
  75% claim can be tested.
- **Costs**: treated as user-supplied round trip (gold 0.01%, BTC 0.05%);
  doubled-cost sensitivity is printed. Confirm the unit with the user.
- **Not wired**: per spec, live `STRATEGY_BY_TIMEFRAME` is untouched until a
  profile passes. Research does not place orders.
