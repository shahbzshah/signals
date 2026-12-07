/**
 * Live XAU/USD feed from Deriv's free public WebSocket API (no key, no
 * account). The server keeps one connection, backfills recent 1m candles,
 * aggregates ticks into the forming candle, and fans updates out to browsers
 * over server-sent events. Nothing here is simulated: every candle comes
 * from Deriv's frxXAUUSD feed.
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

/** Floor an epoch to its UTC minute bucket. */
export function bucketStart(epochSeconds, granularity = GRANULARITY_SECONDS) {
  return Math.floor(epochSeconds / granularity) * granularity;
}

/**
 * Fold one tick into the candle array. Returns the closed candle (when the
 * tick rolled into a new minute) and the forming candle, or nulls when the
 * tick was stale. Volume is the tick count in the minute: Deriv ticks carry
 * no traded volume.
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
  let socket = null;
  let endpointIndex = 0;
  let reconnectDelayMs = RECONNECT_BASE_MS;
  let reconnectTimer = null;
  let pingTimer = null;
  let statusTimer = null;
  let connectTimer = null;
  let historyTimer = null;
  let seeded = false;
  let subscribed = false;
  let lastTick = null;
  let lastTickAtMs = 0;
  let connectAttempts = 0;
  let lastError = null;

  function status() {
    const nowMs = Date.now();
    return {
      connected: socket !== null && socket.readyState === 1 && subscribed,
      symbol: SYMBOL,
      candles: candles.length,
      lastTick,
      lastTickAgeMs: lastTickAtMs > 0 ? nowMs - lastTickAtMs : null,
      serverTime: Math.floor(nowMs / 1000),
      endpoint: ENDPOINTS[endpointIndex] ?? null,
      connectAttempts,
      lastError,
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

  function scheduleReconnect() {
    if (reconnectTimer) return;
    const delay = reconnectDelayMs;
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_MS);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      // A live socket may have recovered after the failure that scheduled
      // this; never open a second connection alongside it.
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
      mergeCandles(candles, incoming);
      seeded = true;
      reconnectDelayMs = RECONNECT_BASE_MS;
      subscribeTicks();
      broadcastStatus();
      return;
    }

    if (data.msg_type === 'tick' && data.tick) {
      const tick = data.tick;
      const quote = Number(tick.quote);
      const epoch = Number(tick.epoch);
      if (!Number.isFinite(quote) || !Number.isFinite(epoch)) return;
      lastTick = epoch;
      lastTickAtMs = Date.now();
      const { closed, forming } = applyTick(candles, epoch, quote);
      if (closed) broadcast('candle', closed);
      if (forming) broadcast('tick', { ...forming });
      return;
    }

    // Replies to our keepalive pings; nothing to do.
  }

  function connect() {
    const url = `${ENDPOINTS[endpointIndex] ?? ENDPOINTS[0]}?app_id=${APP_ID}`;
    connectAttempts += 1;
    console.log(`[live] connect attempt ${connectAttempts} to ${ENDPOINTS[endpointIndex]}`);
    let next;
    try {
      next = new WebSocket(url);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      console.error(`[live] WebSocket create failed: ${lastError}`);
      scheduleReconnect();
      return;
    }
    socket = next;

    // A handshake that never completes (or a socket that opens but never
    // answers the history request) must not park the feed forever: kill
    // it and rotate to the next gateway.
    connectTimer = setTimeout(() => {
      if (socket === next && next.readyState !== 1) {
        lastError = `connect timeout after ${CONNECT_TIMEOUT_MS} ms`;
        console.error(`[live] ${lastError} (${ENDPOINTS[endpointIndex]})`);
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
      console.log(`[live] connected to ${ENDPOINTS[endpointIndex]}`);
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
          lastError = `history timeout after ${HISTORY_TIMEOUT_MS} ms`;
          console.error(`[live] ${lastError} (${ENDPOINTS[endpointIndex]})`);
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
      if (event) {
        lastError = `socket closed (code ${event.code ?? '?'})`;
        console.error(`[live] ${lastError} (${ENDPOINTS[endpointIndex]})`);
      }
      stopTimers();
      broadcastStatus();
      scheduleReconnect();
    };
    next.addEventListener('close', onGone);
    next.addEventListener('error', (event) => {
      const message =
        event && event.message ? String(event.message) : 'websocket error';
      lastError = message;
      console.error(`[live] socket error: ${message} (${ENDPOINTS[endpointIndex]})`);
      // The close event is supposed to follow and schedule the reconnect,
      // but on some runtimes it never arrives for a failed handshake:
      // schedule it here too (guarded, so a later close is a no-op).
      scheduleReconnect();
    });
  }

  function start() {
    statusTimer = setInterval(broadcastStatus, STATUS_INTERVAL_MS);
    connect();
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
    get clientCount() {
      return clients.size;
    },
  };
}
