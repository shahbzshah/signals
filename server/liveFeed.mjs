/**
 * Live XAU/USD feed. Two sources, first to seed wins:
 *
 * 1. Deriv's free public WebSocket API (no key, no account), symbol
 *    `frxXAUUSD`, app_id 1089, with failover across Deriv's public
 *    gateways. This is the preferred source: real ticks, exact candles.
 * 2. gold-api.com spot price (free, no key), polled every few seconds,
 *    seeded from Yahoo Finance gold-futures 1m candles (GC=F) shifted by
 *    the live spot–futures spread so the levels line up. Futures and spot
 *    move together; the shift only aligns levels, it does not change the
 *    shape the MACD reads.
 *
 * Deriv gets a short trial first. If it has not seeded by then, the
 * gold-api driver starts; whichever seeds first owns the feed and the
 * other stops. Nothing here is simulated: every candle comes from a real
 * market feed.
 *
 * The module has no side effects on import: call startLiveFeed() once from
 * the server entry point. The pure helpers (bucketStart, applyTick,
 * mergeCandles, encodeXAU1) are exported for tests.
 */

const SYMBOL = 'frxXAUUSD';
const GRANULARITY_SECONDS = 60;
const HISTORY_COUNT = 5000;
const MAX_CANDLES = 6000;
const APP_ID = process.env.DERIV_APP_ID ?? '1089';
const DERIV_TRIAL_MS = Number(process.env.DERIV_TRIAL_MS ?? 45000);
const GOLD_POLL_MS = Number(process.env.GOLD_API_POLL_MS ?? 5000);
const GOLD_API_URL = 'https://api.gold-api.com/price/XAU';
const YAHOO_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=5d&interval=1m&includePrePost=false';

// Same failover list the Crash 1000 bot used: Deriv's public gateways.
// The first entry is Deriv's public market-data gateway (no auth, and
// the most reliable of the lot per the crash bot's notes).
// DERIV_WS_URLS (comma-separated) overrides it — for local testing only.
const ENDPOINTS = process.env.DERIV_WS_URLS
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
const SEED_RETRY_MS = 30000;
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

/** Floor an epoch to its UTC minute bucket. */
export function bucketStart(epochSeconds, granularity = GRANULARITY_SECONDS) {
  return Math.floor(epochSeconds / granularity) * granularity;
}

/**
 * Fold one tick into the candle array. Returns the closed candle (when the
 * tick rolled into a new minute) and the forming candle, or nulls when the
 * tick was stale. Volume is the tick count in the minute: Deriv ticks and
 * gold-api polls carry no traded volume.
 */
export function applyTick(candles, epochSeconds, quote, granularity = GRANULARITY_SECONDS) {
  const bucket = bucketStart(epochSeconds, granularity);
  const last = candles[candles.length - 1];

  if (!last) {
    const bar = { time: bucket, open: quote, high: quote, low: quote, close: quote, volume: 1 };
    candles.push(bar);
    return { closed: null, forming: bar };
  }

  if (bucket === last.time) {
    if (quote > last.high) last.high = quote;
    if (quote < last.low) last.low = quote;
    last.close = quote;
    last.volume += 1;
    return { closed: null, forming: last };
  }

  if (bucket < last.time) return { closed: null, forming: null };

  const bar = { time: bucket, open: quote, high: quote, low: quote, close: quote, volume: 1 };
  candles.push(bar);
  if (candles.length > MAX_CANDLES) candles.splice(0, candles.length - MAX_CANDLES);
  return { closed: last, forming: bar };
}

/** Append history candles that are newer than the last one we hold. */
export function mergeCandles(existing, incoming) {
  const lastTime = existing.length > 0 ? (existing[existing.length - 1]?.time ?? 0) : 0;
  let added = 0;
  for (const bar of incoming) {
    if (bar.time <= lastTime) continue;
    existing.push(bar);
    added += 1;
  }
  if (existing.length > MAX_CANDLES) existing.splice(0, existing.length - MAX_CANDLES);
  return added;
}

/**
 * Shift futures history to the spot level. The spread is the live
 * spot–futures difference at seed time; shifting every bar by it aligns
 * levels without changing the shape (MACD and ATR read differences and
 * ranges, both untouched by a constant shift).
 */
export function shiftCandles(candles, spread) {
  return candles.map((bar) => ({
    time: bar.time,
    open: bar.open + spread,
    high: bar.high + spread,
    low: bar.low + spread,
    close: bar.close + spread,
    volume: bar.volume,
  }));
}

/** Encode candles in the XAU1 binary layout the client worker parses. */
export function encodeXAU1(candles) {
  const count = candles.length;
  const stride = count * 8;
  const buffer = Buffer.allocUnsafe(16 + stride * 6);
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

export function createLiveFeed() {
  const candles = [];
  const clients = new Set();
  let seeded = false;
  let seededBy = null;
  let source = null;
  let connected = false;
  let lastTick = null;
  let lastTickAtMs = 0;
  let statusTimer = null;
  let trialTimer = null;

  const derivState = { endpoint: null, connectAttempts: 0, lastError: null };
  const goldState = { polls: 0, failures: 0, lastError: null };

  function status() {
    const nowMs = Date.now();
    const active = source === 'deriv' ? derivState : source === 'gold-api' ? goldState : null;
    return {
      connected,
      source,
      sourceLabel: source === 'deriv' ? 'Deriv' : source === 'gold-api' ? 'GoldAPI' : null,
      symbol: SYMBOL,
      candles: candles.length,
      lastTick,
      lastTickAgeMs: lastTickAtMs > 0 ? nowMs - lastTickAtMs : null,
      serverTime: Math.floor(nowMs / 1000),
      endpoint:
        source === 'deriv'
          ? derivState.endpoint
          : source === 'gold-api'
            ? GOLD_API_URL
            : null,
      connectAttempts:
        source === 'deriv' ? derivState.connectAttempts : source === 'gold-api' ? goldState.polls : 0,
      lastError: active?.lastError ?? null,
    };
  }

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) {
      try {
        client.write(payload);
      } catch {
        // A dead client is dropped on its close handler; ignore here.
      }
    }
  }

  function broadcastStatus() {
    broadcast('status', status());
  }

  /** First driver to seed owns the feed; later seeds are ignored. */
  function trySeed(bars, sourceName) {
    if (seeded) return false;
    mergeCandles(candles, bars);
    if (candles.length === 0) return false;
    seeded = true;
    seededBy = sourceName;
    source = sourceName;
    console.log(`[live] seeded ${candles.length} candles from ${sourceName}`);
    broadcastStatus();
    return true;
  }

  function onTick(epochSeconds, quote) {
    if (!seeded) return;
    lastTick = epochSeconds;
    lastTickAtMs = Date.now();
    const { closed, forming } = applyTick(candles, epochSeconds, quote);
    if (closed) broadcast('candle', closed);
    if (forming) broadcast('tick', { ...forming });
  }

  function setConnected(value) {
    if (connected === value) return;
    connected = value;
    broadcastStatus();
  }

  // ---- Deriv driver (preferred source) ----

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
        endpointIndex = (endpointIndex + 1) % ENDPOINTS.length;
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
          ticks_history: SYMBOL,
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
      socket.send(JSON.stringify({ ticks: SYMBOL, subscribe: 1 }));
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
        if (!trySeed(incoming, 'deriv')) {
          // The fallback already seeded: this driver is done.
          stop();
          return;
        }
        reconnectDelayMs = RECONNECT_BASE_MS;
        subscribeTicks();
        setConnected(true);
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
      const url = `${ENDPOINTS[endpointIndex] ?? ENDPOINTS[0]}?app_id=${APP_ID}`;
      derivState.endpoint = ENDPOINTS[endpointIndex] ?? null;
      derivState.connectAttempts += 1;
      console.log(`[live] Deriv connect attempt ${derivState.connectAttempts} to ${ENDPOINTS[endpointIndex]}`);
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
          console.error(`[live] ${derivState.lastError} (${ENDPOINTS[endpointIndex]})`);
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
        console.log(`[live] Deriv connected to ${ENDPOINTS[endpointIndex]}`);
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
            console.error(`[live] ${derivState.lastError} (${ENDPOINTS[endpointIndex]})`);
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
          console.error(`[live] ${derivState.lastError} (${ENDPOINTS[endpointIndex]})`);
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
        console.error(`[live] Deriv socket error: ${message} (${ENDPOINTS[endpointIndex]})`);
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

  // ---- gold-api driver (fallback source) ----

  const gold = (() => {
    let pollTimer = null;
    let seedTimer = null;
    let stopped = false;
    let lastUpdatedAt = null;
    let consecutiveFailures = 0;

    async function fetchSpot() {
      const response = await fetch(GOLD_API_URL, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`gold-api ${response.status}`);
      const data = await response.json();
      const price = Number(data.price);
      const updatedAt = Date.parse(data.updatedAt ?? '') / 1000;
      if (!Number.isFinite(price)) throw new Error('gold-api returned no price');
      return { price, updatedAt: Number.isFinite(updatedAt) ? updatedAt : Math.floor(Date.now() / 1000) };
    }

    async function fetchFuturesHistory() {
      const response = await fetch(YAHOO_URL, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`Yahoo ${response.status}`);
      const data = await response.json();
      const result = data?.chart?.result?.[0];
      const timestamps = result?.timestamp;
      const quote = result?.indicators?.quote?.[0];
      if (!Array.isArray(timestamps) || !quote) throw new Error('Yahoo returned no candles');
      const bars = [];
      for (let index = 0; index < timestamps.length; index += 1) {
        const open = quote.open?.[index];
        const high = quote.high?.[index];
        const low = quote.low?.[index];
        const close = quote.close?.[index];
        if (![open, high, low, close].every(Number.isFinite)) continue;
        bars.push({
          time: timestamps[index],
          open,
          high,
          low,
          close,
          volume: Number.isFinite(quote.volume?.[index]) ? quote.volume[index] : 0,
        });
      }
      if (bars.length === 0) throw new Error('Yahoo returned no usable candles');
      return bars.slice(-HISTORY_COUNT);
    }

    async function seed() {
      if (stopped || seeded) return;
      try {
        const [spot, history] = await Promise.all([fetchSpot(), fetchFuturesHistory()]);
        if (stopped || seeded) return;
        const spread = spot.price - history[history.length - 1].close;
        const shifted = shiftCandles(history, spread);
        if (!trySeed(shifted, 'gold-api')) return;
        // The fallback won: stop Deriv's retry loop instead of letting it
        // burn a failed connection attempt every 30 s forever.
        deriv.stop();
        console.log(`[live] gold-api seeded (spread ${spread.toFixed(2)}, spot ${spot.price})`);
        lastUpdatedAt = spot.updatedAt;
        onTick(spot.updatedAt, spot.price);
        setConnected(true);
        schedulePoll();
      } catch (error) {
        goldState.lastError = error instanceof Error ? error.message : String(error);
        console.error(`[live] gold-api seed failed: ${goldState.lastError}`);
        if (!stopped && !seeded) {
          seedTimer = setTimeout(seed, SEED_RETRY_MS);
        }
      }
    }

    function schedulePoll() {
      if (stopped) return;
      pollTimer = setTimeout(poll, GOLD_POLL_MS);
    }

    async function poll() {
      pollTimer = null;
      if (stopped || !seeded) return;
      goldState.polls += 1;
      try {
        const spot = await fetchSpot();
        consecutiveFailures = 0;
        goldState.failures = 0;
        if (spot.updatedAt !== lastUpdatedAt) {
          lastUpdatedAt = spot.updatedAt;
          onTick(spot.updatedAt, spot.price);
        }
        setConnected(true);
      } catch (error) {
        consecutiveFailures += 1;
        goldState.failures = consecutiveFailures;
        goldState.lastError = error instanceof Error ? error.message : String(error);
        console.error(`[live] gold-api poll failed (${consecutiveFailures}): ${goldState.lastError}`);
        if (consecutiveFailures >= 3) setConnected(false);
      }
      schedulePoll();
    }

    function start() {
      stopped = false;
      seed();
    }

    function stop() {
      stopped = true;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (seedTimer) {
        clearTimeout(seedTimer);
        seedTimer = null;
      }
    }

    return { start, stop };
  })();

  function start() {
    statusTimer = setInterval(broadcastStatus, STATUS_INTERVAL_MS);
    deriv.start();
    // Deriv gets a head start; if it has not seeded by then, the fallback
    // starts. Whichever seeds first owns the feed (see trySeed).
    trialTimer = setTimeout(() => {
      if (!seeded) {
        console.log('[live] Deriv trial expired, starting gold-api fallback');
        gold.start();
      }
    }, DERIV_TRIAL_MS);
  }

  function snapshotBuffer() {
    if (!seeded || candles.length === 0) return null;
    return encodeXAU1(candles);
  }

  function addClient(response) {
    clients.add(response);
    try {
      response.write(`event: status\ndata: ${JSON.stringify(status())}\n\n`);
    } catch {
      clients.delete(response);
    }
  }

  function removeClient(response) {
    clients.delete(response);
  }

  return {
    start,
    status,
    snapshotBuffer,
    addClient,
    removeClient,
    get seeded() {
      return seeded;
    },
    get source() {
      return source;
    },
    get clientCount() {
      return clients.size;
    },
  };
}
