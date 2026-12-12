# Cross-pair test (BTC, NAS100) and trading costs

**Last updated**: 2026-12-12

When to open: BTC or NDX backtest results, fees, expectancy net vs gross, btc-/ndx- fixtures.

- Fixtures (gitignored like gold-*.json): `btc-1m-1y.json` (Binance spot,
  525,600 bars, 2025-12-12 to 2026-12-12, no gaps), `ndx-1h-2y.json` (5,081),
  `ndx-15m-60d.json` (1,550), `ndx-5m-60d.json` (4,646). NDX comes from Yahoo,
  which gives 1m for only 7 days, so NDX can't match the 1-year gold test.
  NDX index volume is 0 on many bars (the engine does not use volume for signals).
  One NDX bar (2026-11-23 14:30 UTC) moves +7.5%. Possibly a real gap, possibly bad data. Not verified.
- Gross results (no fees), live plans:
  - BTC 1m PP1 1R: n=5803, 48.9% win, -0.02R, PF 0.96. No edge.
  - BTC 5m RSI2 + structure: n=168, 53.6%, +0.07R, PF 1.15. Without structure: n=229, 51.1%, +0.02R. The structure filter also helps on BTC, which is out-of-sample for it.
  - BTC 15m PP1 1R: n=278, -0.09R. BTC 1h PP1 1R: n=57, +0.05R, halves disagree.
  - NDX 1h PP1 1R (2y): n=41, 29.3% win, -0.41R, PF 0.41. Both halves negative.
  - NDX 15m: n=1. NDX 5m RSI2: n=12, too few to judge.
- Gold control reproduces exactly: 1m n=3398 -0.05R; 5m n=119 +0.23R, and 176 / +0.17R without structure.
- **Costs decide everything.** At 0.1% per side (Binance standard, assumed), a
  round trip is 0.2% of notional. Median stop distance: BTC 5m 0.22%, gold 5m 0.15%,
  NDX 1h 0.56%. Net expectancy: BTC 5m -1.11R, gold 5m -1.08R, NDX 1h -0.78R.
  The gross edge only survives if the round-trip cost is below roughly 0.02-0.03%.
- The app's Win% and Exp in the signal rail are gross, before fees and slippage.
  Net figures would need a fee setting in the engine.
- Scripts: `test-results/fetch-pairs.mjs`, `pair-check.ts`, `cost-check.ts` (gitignored).
