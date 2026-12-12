/**
 * Live gold feed. Two sources, first to seed wins:
 *
 * 1. Binance PAXG/USDT (preferred): free public WebSocket API, no key, no
 *    account. The server keeps one connection, backfills recent 1m candles
 *    via REST, and aggregates ticks into the forming candle. PAXG is a
 *    gold-backed token, so it tracks spot gold.
 * 2. Deriv frxXAUUSD (fallback): free public WebSocket API, symbol
 *    `frxXAUUSD`, app_id 1089, with failover across Deriv's public
 *    gateways. This is the fallback because Deriv's gateways have rejected
 *    datacenter egress before (Render, this sandbox).
 *
 * Binance gets a short trial first. If it has not seeded by then, the
 * Deriv driver starts; whichever seeds first owns the feed and the other
 * stops. Nothing here is simulated: every candle comes from a real
 * market feed.
 *
 * The module has no side effects on import: call startLiveFeed() once from
 * the server entry point. The pure helpers (bucketStart, applyTick,
 * mergeCandles, encodeXAU1) are exported for tests.
 */

import { createFeedHub } from './feedHub.mjs';

const SYMBOL = 'PAXGUSDT';
const DERIV_SYMBOL = 'frxXAUUSD';
const GRANULARITY_SECONDS = 60;
const HISTORY_COUNT = 5000;
const MAX_CANDLES = 6000;
const DERIV_APP_ID = process.env.DERIV_APP_ID ?? '1089';
const BINANCE_TRIAL_MS = Number(process.env.BINANCE_TRIAL_MS ?? 45000);

// Binance Spot WebSocket streams (lowercase symbols). The combined stream
// is first: PAXG trades are thin (gaps of 60 s+ on quiet nights, which made
// the chart look frozen), while the 24hr ticker pushes the last price about
// once a second — that 1 s heartbeat is what keeps the forming candle
// visibly moving. Ticker ticks carry no volume (see handleTickerMessage).
// Per-symbol endpoints (gold override via BINANCE_WS_URLS is gold-only: the
// override URLs name PAXG streams, so other symbols always derive their own).
function binanceEndpoints(symbol) {
  if (symbol === SYMBOL && process.env.BINANCE_WS_URLS) {
    return process.env.BINANCE_WS_URLS.split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  const s = symbol.toLowerCase();
  return [
    `wss://stream.binance.com:9443/stream?streams=${s}@trade/${s}@ticker`,
    `wss://stream.binance.com:9443/ws/${s}@ticker`,
    `wss://stream.binance.com:9443/ws/${s}@trade`,
  ];
}

// Same failover list the Crash 1000 bot used: Deriv's public gateways.
// The first entry is Deriv's public market-data gateway (no auth, and
// the most reliable of the lot per the crash bot's notes).
// DERIV_WS_URLS (comma-separated) overrides it — for local testing only.
const DERIV_ENDPOINTS = process.env.DERIV_WS_URLS
  ? process.env.DERIV_WS_URLS.split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  : [
      'wss://api.derivws.com/trading/v1/options/ws/public',
      'wss://ws.derivws.com/websockets/v3',
      'wss://ws.binaryws.com/websockets/v3',
      'wss://green.derivws.com/websockets/v3',
      'wss://blue.derivws.com/websockets/v3',
      'wss://red.derivws.com/websockets/v3',
    ];

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;
const PING_INTERVAL_MS = 30000;
const STATUS_INTERVAL_MS = 10000;
const CONNECT_TIMEOUT_MS = 10000;
const HISTORY_TIMEOUT_MS = 20000;
const REST_BASE = process.env.BINANCE_REST_BASE ?? 'https://api.binance.com';
/** How long Binance may stay dead after seeding before Deriv takes over. */
const FAILOVER_MS = Number(process.env.BINANCE_FAILOVER_MS ?? 120_000);

/** Floor an epoch to its UTC minute bucket. */
export function bucketStart(epochSeconds, granularity = GRANULARITY_SECONDS) {
  return Math.floor(epochSeconds / granularity) * granularity;
}

/**
 * Fold one tick into the candle array. Returns the closed candle (when the
 * tick rolled into a new minute) and the forming candle, or nulls when the
 * tick was stale. Volume is the tick count in the minute; pass volumeDelta 0
 * for a price-only heartbeat (the Binance ticker) so it moves the candle
 * without inflating volume.
 */
export function applyTick(candles, epochSeconds, quote, granularity = GRANULARITY_SECONDS, volumeDelta = 1) {
  const bucket = bucketStart(epochSeconds, granularity);
  const last = candles[candles.length - 1];

  if (!last) {
    const bar = { time: bucket, open: quote, high: quote, low: quote, close: quote, volume: volumeDelta };
    candles.push(bar);
    return { closed: null, forming: bar };
  }

  if (bucket === last.time) {
    if (quote > last.high) last.high = quote;
    if (quote < last.low) last.low = quote;
    last.close = quote;
    last.volume += volumeDelta;
    return { closed: null, forming: last };
  }

  if (bucket < last.time) return { closed: null, forming: null };

  const bar = { time: bucket, open: quote, high: quote, low: quote, close: quote, volume: volumeDelta };
  candles.push(bar);
  if (candles.length > MAX_CANDLES) candles.splice(0, candles.length - MAX_CANDLES);
  return { closed: last, forming: bar };
}

/**
 * Merge history into the held candles by time. The WebSocket can open a
 * forming bar before the REST backfill returns, so incoming history is mostly
 * older than what we already hold; the held bar wins on a same-minute overlap
 * because it carries the live tick volume.
 */
export function mergeCandles(existing, incoming) {
  if (incoming.length === 0) return 0;
  if (existing.length === 0) {
    existing.push(...incoming);
    if (existing.length > MAX_CANDLES) existing.splice(0, existing.length - MAX_CANDLES);
    return incoming.length;
  }

  const held = new Map();
  for (const bar of existing) held.set(bar.time, bar);

  let added = 0;
  for (const bar of incoming) {
    const live = held.get(bar.time);
    if (live) {
      // The REST backfill and the live socket overlap on the current minute.
      // REST knows the minute's true open and full volume; the held bar has
      // the freshest close and any post-backfill extremes.
      if (live === existing[existing.length - 1]) {
        held.set(bar.time, {
          ...bar,
          high: Math.max(bar.high, live.high),
          low: Math.min(bar.low, live.low),
          close: live.close,
          volume: Math.max(bar.volume, live.volume),
        });
      }
      continue;
    }
    held.set(bar.time, bar);
    added += 1;
  }

  const merged = [...held.values()].sort((a, b) => a.time - b.time);
  if (merged.length > MAX_CANDLES) merged.splice(0, merged.length - MAX_CANDLES);
  existing.length = 0;
  existing.push(...merged);
  return added;
}

/** Encode candles in the XAU1 binary layout the client worker parses. */
export function encodeXAU1(candles) {
  const count = candles.length;
  const stride = count * 8;
  // Explicit ArrayBuffer (not the pool): typed-array views below need exact
  // 8-byte alignment, which pool offsets do not guarantee.
  const buffer = Buffer.from(new ArrayBuffer(16 + stride * 6));
  buffer.write('XAU1', 0, 'ascii');
  buffer.writeUInt32LE(1, 4);
  buffer.writeUInt32LE(count, 8);
  buffer.writeUInt32LE(0, 12);

  const at = (index) => 16 + stride * index;
  const time = new Float64Array(buffer.buffer, buffer.byteOffset + at(0), count);
  const open = new Float64Array(buffer.buffer, buffer.byteOffset + at(1), count);
  const high = new Float64Array(buffer.buffer, buffer.byteOffset + at(2), count);
  const low = new Float64Array(buffer.buffer, buffer.byteOffset + at(3), count);
  const close = new Float64Array(buffer.buffer, buffer.byteOffset + at(4), count);
  const volume = new Float64Array(buffer.buffer, buffer.byteOffset + at(5), count);

  for (let index = 0; index < count; index += 1) {
    const bar = candles[index];
    if (!bar) continue;
    time[index] = bar.time;
    open[index] = bar.open;
    high[index] = bar.high;
    low[index] = bar.low;
    close[index] = bar.close;
    volume[index] = bar.volume;
  }
  return buffer;
}

/** One outlier tick further than this fraction from the last close is held. */
export const MAX_TICK_DEVIATION = 0.03;

/** True when `quote` jumps more than `maxDeviation` from `lastClose`. */
export function isOutlierTick(quote, lastClose, maxDeviation = MAX_TICK_DEVIATION) {
  return (
    Number.isFinite(quote) &&
    Number.isFinite(lastClose) &&
    lastClose > 0 &&
    Math.abs(quote - lastClose) / lastClose > maxDeviation
  );
}

/**
 * Parse one Binance trade message. Volume is the traded quantity `q` in
 * base-asset units — the same unit the REST backfill stores — so history
 * and live bars can share one column.
 */
export function binanceTradeTick(data) {
  const quote = Number(data?.p);
  const epochMs = Number(data?.T);
  const quantity = Number(data?.q);
  if (!Number.isFinite(quote) || !Number.isFinite(epochMs)) return null;
  return { quote, epochMs, quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 0 };
}

/** Fetch recent 1m candles from Binance REST API for backfill. */
export async function fetchHistory(symbol = SYMBOL) {
  const pageSize = 1000; // Binance's cap per klines request
  const pages = Math.ceil(HISTORY_COUNT / pageSize);
  const collected = [];
  let endTime = null;

  for (let page = 0; page < pages; page += 1) {
    const limit = Math.min(pageSize, HISTORY_COUNT - collected.length);
    const params = new URLSearchParams({
      symbol,
      interval: '1m',
      limit: String(limit),
    });
    if (endTime !== null) params.set('endTime', String(endTime));

    const response = await fetch(`${REST_BASE}/api/v3/klines?${params}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`Binance REST error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    if (!Array.isArray(data) || data.length === 0) break;

    // Pages are fetched newest-first, so each older page goes in front.
    collected.unshift(...data);
    endTime = Number(data[0]?.[0] ?? 0) - 1;
    if (data.length < limit) break;
  }

  return collected.map((kline) => ({
    time: Math.floor(kline[0] / 1000), // open time in seconds
    open: Number(kline[1]),
    high: Number(kline[2]),
    low: Number(kline[3]),
    close: Number(kline[4]),
    volume: Number(kline[5]), // base asset volume (the unit live bars must match)
  }));
}

export function createLiveFeed({ symbol = SYMBOL } = {}) {
  // The Deriv fallback quotes gold only (frxXAUUSD); other symbols are
  // Binance-only and must never seed from it.
  const isGold = symbol === SYMBOL;
  const endpoints = binanceEndpoints(symbol);
  const candles = [];
  const hub = createFeedHub(() => status());
  let seeded = false;
  let seededBy = null;
  let source = null;
  let connected = false;
  let lastTick = null;
  let lastTickAtMs = 0;
  let rejectedTicks = 0;
  let pendingOutlier = null;
  let cachedBuffer = null;
  let cachedBufferKey = '';
  let failoverTimer = null;
  let derivTakeover = false;
  let statusTimer = null;
  let trialTimer = null;

  const binanceState = { endpoint: null, connectAttempts: 0, lastError: null };
  const derivState = { endpoint: null, connectAttempts: 0, lastError: null };

  function status() {
    const nowMs = Date.now();
    const active = source === 'binance' ? binanceState : source === 'deriv' ? derivState : null;
    return {
      connected,
      source,
      sourceLabel:
        source === 'binance' ? (isGold ? 'Binance PAXG' : 'Binance') : source === 'deriv' ? 'Deriv' : null,
      rejectedTicks,
      symbol: source === 'deriv' ? DERIV_SYMBOL : symbol,
      candles: candles.length,
      lastTick,
      lastTickAgeMs: lastTickAtMs > 0 ? nowMs - lastTickAtMs : null,
      serverTime: Math.floor(nowMs / 1000),
      endpoint: active?.endpoint ?? binanceState.endpoint,
      connectAttempts: active?.connectAttempts ?? binanceState.connectAttempts,
      // Before any driver seeds, show whichever error exists (diagnostic).
      // After a driver wins, only its own error counts — the loser's stale
      // failure must not look like the live feed is broken.
      lastError:
        active?.lastError ?? (source === null ? (binanceState.lastError ?? derivState.lastError) : null),
    };
  }

  function broadcastStatus() {
    hub.broadcast('status', status());
  }

  /** First driver to seed owns the feed; later seeds are ignored. */
  function trySeed(bars, sourceName) {
    if (seeded) return false;
    mergeCandles(candles, bars);
    if (candles.length === 0) return false;
    seeded = true;
    seededBy = sourceName;
    source = sourceName;
    console.log(`[live:${symbol}] seeded ${candles.length} candles from ${sourceName}`);
    broadcastStatus();
    return true;
  }

  function onTick(epochSeconds, quote, volumeDelta = 1) {
    if (!seeded) return;
    // One bad print must not set the forming bar's wick (it feeds ATR and
    // the next stop). Hold an outlier until a second print agrees with it,
    // so a real jump still lands, just one tick late.
    const held = candles[candles.length - 1];
    if (held && isOutlierTick(quote, held.close)) {
      const confirmed =
        pendingOutlier !== null && Math.abs(quote - pendingOutlier) / pendingOutlier <= 0.005;
      if (!confirmed) {
        pendingOutlier = quote;
        rejectedTicks += 1;
        return;
      }
    }
    pendingOutlier = null;
    lastTick = epochSeconds;
    lastTickAtMs = Date.now();
    const { closed, forming } = applyTick(candles, epochSeconds, quote, GRANULARITY_SECONDS, volumeDelta);
    if (closed) hub.broadcast('candle', closed);
    if (forming) hub.broadcast('tick', { ...forming });
  }

  function setConnected(value) {
    if (connected === value) return;
    connected = value;
    broadcastStatus();
  }

  // ---- Binance driver (preferred source) ----

  const binance = (() => {
    let socket = null;
    let endpointIndex = 0;
    let reconnectDelayMs = RECONNECT_BASE_MS;
    let reconnectTimer = null;
    let pingTimer = null;
    let connectTimer = null;
    let stopped = false;

    function scheduleReconnect() {
      if (stopped || reconnectTimer) return;
      const delay = reconnectDelayMs;
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_MS);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (stopped) return;
        // A live socket may have recovered after the failure that scheduled
        // this; never open a second connection alongside it.
        if (socket !== null && socket.readyState === 1) return;
        endpointIndex = (endpointIndex + 1) % endpoints.length;
        connect();
      }, delay);
    }

    function stopTimers() {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
    }

    function handleTradeMessage(data) {
      // Binance trade stream format:
      // { "e": "trade", "E": 123456789, "s": "PAXGUSDT", "t": 12345, "p": "1234.56", "q": "0.10", "T": 123456785, "m": true, "M": true }
      const tick = binanceTradeTick(data);
      if (!tick) return;
      onTick(tick.epochMs / 1000, tick.quote, tick.quantity);
    }

    function handleTickerMessage(data) {
      // Binance ticker stream format (24hr ticker):
      // { "e": "24hrTicker", "E": 123456789, "s": "PAXGUSDT", "c": "0.0025", ... }
      // The ticker is a ~1 s price heartbeat, not a trade: it moves the
      // forming candle's close/high/low but adds no volume.
      const quote = Number(data.c); // last price
      const epochMs = Number(data.E); // event time in milliseconds
      if (!Number.isFinite(quote) || !Number.isFinite(epochMs)) return;
      onTick(epochMs / 1000, quote, 0);
    }

    function handleMessage(raw) {
      let data;
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }

      // Handle combined stream format (when using /stream?streams=...)
      if (data.stream && data.data) {
        data = data.data;
      }

      if (data.e === 'trade') {
        handleTradeMessage(data);
        return;
      }

      if (data.e === '24hrTicker') {
        handleTickerMessage(data);
        return;
      }

      // Ignore other message types (ping/pong responses, etc.)
    }

    async function connect() {
      if (stopped) return;
      const url = endpoints[endpointIndex] ?? endpoints[0];
      binanceState.endpoint = url;
      binanceState.connectAttempts += 1;
      console.log(`[live:${symbol}] Binance connect attempt ${binanceState.connectAttempts} to ${url}`);
      let next;
      try {
        next = new WebSocket(url);
      } catch (error) {
        binanceState.lastError = error instanceof Error ? error.message : String(error);
        console.error(`[live] Binance WebSocket create failed: ${binanceState.lastError}`);
        scheduleReconnect();
        return;
      }
      socket = next;

      // A handshake that never completes must not park the feed forever.
      connectTimer = setTimeout(() => {
        if (socket === next && next.readyState !== 1) {
          binanceState.lastError = `connect timeout after ${CONNECT_TIMEOUT_MS} ms`;
          console.error(`[live] ${binanceState.lastError} (${url})`);
          try {
            next.close();
          } catch {
            // Already gone; the close handler schedules the reconnect.
          }
          scheduleReconnect();
        }
      }, CONNECT_TIMEOUT_MS);

      next.addEventListener('open', async () => {
        console.log(`[live] Binance connected to ${url}`);
        if (failoverTimer) {
          clearTimeout(failoverTimer);
          failoverTimer = null;
          derivTakeover = false;
        }
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }

        // Deriv already won the race: this driver is done.
        if (seeded && source === 'deriv') {
          stop();
          return;
        }

        // Backfill history via REST on first connect or after reconnect.
        if (!seeded) {
          try {
            console.log('[live] fetching history from Binance REST...');
            const history = await fetchHistory(symbol);
            if (stopped) return;
            if (!trySeed(history, 'binance')) {
              // Deriv seeded while the REST pages were in flight.
              stop();
              return;
            }
            // Binance won: stop Deriv's retry loop instead of letting it
            // burn a failed connection attempt every 30 s forever.
            deriv.stop();
            reconnectDelayMs = RECONNECT_BASE_MS;
            setConnected(true);
            console.log(`[live] seeded ${candles.length} candles from Binance REST`);
          } catch (error) {
            binanceState.lastError = error instanceof Error ? error.message : String(error);
            console.error(`[live] Binance history fetch failed: ${binanceState.lastError}`);
            // Don't reconnect immediately; let the WebSocket stay alive for
            // live ticks and retry history on next reconnect. The Deriv
            // fallback starts on the trial timer regardless.
          }
        } else {
          // Already seeded from Binance, just broadcast status.
          broadcastStatus();
        }

        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        // Binance expects WebSocket ping/pong control frames; send ping every 30s.
        pingTimer = setInterval(() => {
          if (next.readyState === 1) {
            try {
              next.ping();
            } catch {
              // The socket is gone; its close handler schedules a reconnect.
            }
          }
        }, PING_INTERVAL_MS);
      });

      next.addEventListener('message', (event) => handleMessage(event.data));

      const onGone = (event) => {
        if (socket !== next) return;
        socket = null;
        setConnected(false);
        if (event) {
          binanceState.lastError = `socket closed (code ${event.code ?? '?'})`;
          console.error(`[live] ${binanceState.lastError} (${url})`);
        }
        stopTimers();
        broadcastStatus();
        scheduleReconnect();
        // Binance seeded us, then died: give its reconnect loop a window,
        // then let Deriv take over instead of retrying a dead source forever.
        if (isGold && seeded && source === 'binance' && !failoverTimer) {
          failoverTimer = setTimeout(() => {
            failoverTimer = null;
            derivTakeover = true;
            console.log(`[live] Binance down for ${FAILOVER_MS} ms, Deriv takeover`);
            deriv.start();
          }, FAILOVER_MS);
        }
      };
      next.addEventListener('close', onGone);
      next.addEventListener('error', (event) => {
        const message =
          event && event.message ? String(event.message) : 'websocket error';
        binanceState.lastError = message;
        console.error(`[live] Binance socket error: ${message} (${url})`);
        // The close event is supposed to follow and schedule the reconnect,
        // but on some runtimes it never arrives for a failed handshake:
        // schedule it here too (guarded, so a later close is a no-op).
        scheduleReconnect();
      });
    }

    function start() {
      stopped = false;
      connect();
    }

    function stop() {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      stopTimers();
      if (socket) {
        try {
          socket.close();
        } catch {
          // Already gone.
        }
        socket = null;
      }
    }

    return { start, stop };
  })();

  // ---- Deriv driver (fallback source) ----

  const deriv = (() => {
    let socket = null;
    let endpointIndex = 0;
    let reconnectDelayMs = RECONNECT_BASE_MS;
    let reconnectTimer = null;
    let pingTimer = null;
    let connectTimer = null;
    let historyTimer = null;
    let subscribed = false;
    let stopped = false;

    function scheduleReconnect() {
      if (stopped || reconnectTimer) return;
      const delay = reconnectDelayMs;
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_MS);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (socket !== null && socket.readyState === 1) return;
        endpointIndex = (endpointIndex + 1) % DERIV_ENDPOINTS.length;
        connect();
      }, delay);
    }

    function stopTimers() {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      if (historyTimer) {
        clearTimeout(historyTimer);
        historyTimer = null;
      }
    }

    function requestHistory() {
      if (!socket || socket.readyState !== 1) return;
      socket.send(
        JSON.stringify({
          ticks_history: DERIV_SYMBOL,
          style: 'candles',
          granularity: GRANULARITY_SECONDS,
          count: HISTORY_COUNT,
          end: 'latest',
        }),
      );
    }

    function subscribeTicks() {
      if (!socket || socket.readyState !== 1) return;
      subscribed = true;
      socket.send(JSON.stringify({ ticks: DERIV_SYMBOL, subscribe: 1 }));
    }

    function handleMessage(raw) {
      let data;
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (data.error) {
        console.error(`[live] Deriv error: ${data.error.code ?? ''} ${data.error.message ?? ''}`);
        return;
      }

      if (data.msg_type === 'candles' && Array.isArray(data.candles)) {
        if (historyTimer) {
          clearTimeout(historyTimer);
          historyTimer = null;
        }
        const incoming = data.candles.map((bar) => ({
          time: Number(bar.epoch),
          open: Number(bar.open),
          high: Number(bar.high),
          low: Number(bar.low),
          close: Number(bar.close),
          // Deriv candle history carries no volume; live bars count ticks.
          volume: 0,
        }));
        if (derivTakeover && seeded) {
          // Binance seeded first but died: replace its series wholesale.
          candles.length = 0;
          seeded = false;
          seededBy = null;
          source = null;
          derivTakeover = false;
        }
        if (!trySeed(incoming, 'deriv')) {
          // Binance already seeded: this driver is done.
          stop();
          return;
        }
        // Deriv won: stop Binance's retry loop instead of letting its
        // failures keep flipping the shared connected flag.
        binance.stop();
        reconnectDelayMs = RECONNECT_BASE_MS;
        subscribeTicks();
        setConnected(true);
        hub.broadcast('reset', status());
        return;
      }

      if (data.msg_type === 'tick' && data.tick) {
        const tick = data.tick;
        const quote = Number(tick.quote);
        const epoch = Number(tick.epoch);
        if (!Number.isFinite(quote) || !Number.isFinite(epoch)) return;
        onTick(epoch, quote);
        return;
      }

      // Replies to our keepalive pings; nothing to do.
    }

    function connect() {
      if (stopped) return;
      const url = `${DERIV_ENDPOINTS[endpointIndex] ?? DERIV_ENDPOINTS[0]}?app_id=${DERIV_APP_ID}`;
      derivState.endpoint = DERIV_ENDPOINTS[endpointIndex] ?? null;
      derivState.connectAttempts += 1;
      console.log(`[live] Deriv connect attempt ${derivState.connectAttempts} to ${DERIV_ENDPOINTS[endpointIndex]}`);
      let next;
      try {
        next = new WebSocket(url);
      } catch (error) {
        derivState.lastError = error instanceof Error ? error.message : String(error);
        console.error(`[live] Deriv WebSocket create failed: ${derivState.lastError}`);
        scheduleReconnect();
        return;
      }
      socket = next;

      // A handshake that never completes (or a socket that opens but never
      // answers the history request) must not park the feed forever: kill
      // it and rotate to the next gateway.
      connectTimer = setTimeout(() => {
        if (socket === next && next.readyState !== 1) {
          derivState.lastError = `connect timeout after ${CONNECT_TIMEOUT_MS} ms`;
          console.error(`[live] ${derivState.lastError} (${DERIV_ENDPOINTS[endpointIndex]})`);
          try {
            next.close();
          } catch {
            // Already gone; the close handler schedules the reconnect.
          }
          // close() does not always produce a close event on a socket that
          // never opened: schedule the reconnect here too (guarded).
          scheduleReconnect();
        }
      }, CONNECT_TIMEOUT_MS);

      next.addEventListener('open', () => {
        console.log(`[live] Deriv connected to ${DERIV_ENDPOINTS[endpointIndex]}`);
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }
        subscribed = false;
        requestHistory();
        historyTimer = setTimeout(() => {
          if (socket === next && !seeded) {
            derivState.lastError = `history timeout after ${HISTORY_TIMEOUT_MS} ms`;
            console.error(`[live] ${derivState.lastError} (${DERIV_ENDPOINTS[endpointIndex]})`);
            try {
              next.close();
            } catch {
              // Already gone; the close handler schedules the reconnect.
            }
            scheduleReconnect();
          }
        }, HISTORY_TIMEOUT_MS);
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        pingTimer = setInterval(() => {
          if (next.readyState === 1) {
            try {
              next.send(JSON.stringify({ ping: 1 }));
            } catch {
              // The socket is gone; its close handler schedules a reconnect.
            }
          }
        }, PING_INTERVAL_MS);
      });

      next.addEventListener('message', (event) => handleMessage(event.data));

      const onGone = (event) => {
        if (socket !== next) return;
        socket = null;
        subscribed = false;
        setConnected(false);
        if (event) {
          derivState.lastError = `socket closed (code ${event.code ?? '?'})`;
          console.error(`[live] ${derivState.lastError} (${DERIV_ENDPOINTS[endpointIndex]})`);
        }
        stopTimers();
        broadcastStatus();
        scheduleReconnect();
      };
      next.addEventListener('close', onGone);
      next.addEventListener('error', (event) => {
        const message =
          event && event.message ? String(event.message) : 'websocket error';
        derivState.lastError = message;
        console.error(`[live] Deriv socket error: ${message} (${DERIV_ENDPOINTS[endpointIndex]})`);
        // The close event is supposed to follow and schedule the reconnect,
        // but on some runtimes it never arrives for a failed handshake:
        // schedule it here too (guarded, so a later close is a no-op).
        scheduleReconnect();
      });
    }

    function start() {
      stopped = false;
      connect();
    }

    function stop() {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      stopTimers();
      if (socket) {
        try {
          socket.close();
        } catch {
          // Already gone.
        }
        socket = null;
      }
    }

    return { start, stop };
  })();

  function start() {
    statusTimer = setInterval(broadcastStatus, STATUS_INTERVAL_MS);
    binance.start();
    // Binance gets a head start; if it has not seeded by then, the Deriv
    // fallback starts. Whichever seeds first owns the feed (see trySeed).
    trialTimer = setTimeout(() => {
      if (!seeded && isGold) {
        console.log('[live] Binance trial expired, starting Deriv fallback');
        deriv.start();
      }
    }, BINANCE_TRIAL_MS);
  }

  function snapshotBuffer() {
    if (!seeded || candles.length === 0) return null;
    const first = candles[0];
    const last = candles[candles.length - 1];
    const key = `${candles.length}|${first?.time}|${last?.time}|${last?.close}|${last?.volume}`;
    if (key === cachedBufferKey && cachedBuffer) return cachedBuffer;
    cachedBufferKey = key;
    cachedBuffer = encodeXAU1(candles);
    return cachedBuffer;
  }

  return {
    start,
    status,
    snapshotBuffer,
    addClient: hub.addClient,
    removeClient: hub.removeClient,
    get seeded() {
      return seeded;
    },
    get source() {
      return source;
    },
    get clientCount() {
      return hub.clientCount;
    },
  };
}
