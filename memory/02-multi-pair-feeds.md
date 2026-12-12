# Multi-pair feeds (gold / BTC / Nasdaq-100)

**Last updated**: 2026-12-12

When to open: pair switching, ?symbol= routing, BTCUSDT, ^NDX, yahooFeed.

- Three pairs behind one UI, switched in TopBar (persisted `xau.pair`):
  gold (default), `btc`, `ndx`. Server routes by `?symbol=` on
  `/api/live/status|snapshot|stream` (`feedFor` in server/index.mjs;
  accepts gold/btc/ndx prefixes).
- Gold: existing `createLiveFeed()` — Binance PAXGUSDT + Deriv frxXAUUSD
  fallback. BTC: `createLiveFeed({symbol:'BTCUSDT'})` — same module
  parameterized; Deriv fallback is gold-only and never seeds BTC.
  Endpoints derive from the symbol; `BINANCE_WS_URLS` env override is
  gold-only. BTC trades 24/7, so it is the Saturday/weekend pair.
- Nasdaq-100: `server/yahooFeed.mjs` polls Yahoo's public chart API
  (`^NDX`, 1m, range=5d ≈ 1,951 bars) every 10s and serves the same SSE/
  snapshot interface. No free real-time NDX stream exists; Yahoo 1m bars
  may be delayed. When US market is closed the bars stand still and
  `lastTickAgeMs` reports real bar age (countdown chip hides).
  `parseYahooBars` drops null bars — test caught Number(null)=0 bug.
- Client: `PairId`/`PAIRS` in src/data/protocol.ts; pair flows
  App -> MarketWorkerClient.loadLive -> worker -> snapshot?symbol=.
  Engine is symbol-agnostic (same MACD parameters for all pairs).
- Verified: typecheck clean, vitest 76/76, browser pair-switch
  gold->BTC (live, signals) -> NAS100 (Friday bars, signals) -> gold;
  snapshot min-close sanity per pair; zero console errors.
