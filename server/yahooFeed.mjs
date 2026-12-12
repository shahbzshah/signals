/**
 * Nasdaq-100 (^NDX) feed from Yahoo Finance's public chart API.
 *
 * There is no free real-time NDX stream: Yahoo serves 1m bars (delayed on
 * some tiers) over a simple JSON endpoint, so this feed polls it and fans
 * merged bars out over the same SSE surface as the Binance feeds. During
 * US market hours the forming minute updates every poll; when the market
 * is closed (nights/weekends) the last session's bars simply stand still
 * and `lastTickAgeMs` honestly reports the bar's age.
 */

import { encodeXAU1, mergeCandles } from './liveFeed.mjs';

const SYMBOL = '^NDX';
const CHART_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/%5ENDX?interval=1m&range=5d';
const POLL_MS = 10000;
const STATUS_INTERVAL_MS = 10000;
const MAX_CANDLES = 6000;

/** Parse a Yahoo chart response into 1m candles (null bars dropped). */
export function parseYahooBars(json) {
  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) return [];
  const bars = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const raw = [quote.open?.[i], quote.high?.[i], quote.low?.[i], quote.close?.[i]];
    // Yahoo marks missing bars null; Number(null) is 0, so test nulls first.
    if (raw.some((v) => v == null)) continue;
    const [open, high, low, close] = raw.map(Number);
    if (![open, high, low, close].every(Number.isFinite)) continue;
    bars.push({
      time: Math.floor(Number(timestamps[i])),
      open,
      high,
      low,
      close,
      volume: Number(quote.volume?.[i] ?? 0) || 0,
    });
  }
  return bars;
}

export function createYahooFeed() {
  const candles = [];
  const clients = new Set();
  let seeded = false;
  let connected = false;
  let lastError = null;
  let lastPollAtMs = 0;
  let timer = null;
  let statusTimer = null;
  let inflight = false;

  function status() {
    const nowMs = Date.now();
    const last = candles[candles.length - 1];
    return {
      connected,
      source: 'yahoo',
      sourceLabel: 'Yahoo',
      symbol: SYMBOL,
      candles: candles.length,
      lastTick: last ? last.time : null,
      // Age of the newest bar itself: seconds during market hours, hours or
      // days when closed — never a fake fresh heartbeat.
      lastTickAgeMs: last ? Math.max(0, nowMs - last.time * 1000) : null,
      serverTime: Math.floor(nowMs / 1000),
      endpoint: CHART_URL,
      connectAttempts: 0,
      lastError,
    };
  }

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) {
      try {
        client.write(payload);
      } catch {
        // Dropped on its close handler.
      }
    }
  }

  async function poll() {
    if (inflight) return;
    inflight = true;
    try {
      const response = await fetch(CHART_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (!response.ok) throw new Error(`Yahoo chart error: ${response.status}`);
      const bars = parseYahooBars(await response.json());
      if (bars.length === 0) throw new Error('Yahoo chart returned no bars');

      const prevLast = candles[candles.length - 1];
      const prevCount = candles.length;
      mergeCandles(candles, bars);
      if (candles.length > MAX_CANDLES) candles.splice(0, candles.length - MAX_CANDLES);
      lastPollAtMs = Date.now();
      lastError = null;
      connected = true;

      if (!seeded) {
        seeded = true;
        console.log(`[live:^NDX] seeded ${candles.length} candles from Yahoo`);
      }
      const last = candles[candles.length - 1];
      if (candles.length > prevCount && prevLast) broadcast('candle', { ...prevLast });
      if (
        last &&
        (!prevLast || last.time !== prevLast.time || last.close !== prevLast.close)
      ) {
        broadcast('tick', { ...last });
      }
      broadcast('status', status());
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      console.error(`[live:^NDX] poll failed: ${lastError}`);
      connected = false;
      broadcast('status', status());
    } finally {
      inflight = false;
    }
  }

  function start() {
    void poll();
    timer = setInterval(() => void poll(), POLL_MS);
    statusTimer = setInterval(() => broadcast('status', status()), STATUS_INTERVAL_MS);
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
      return seeded ? 'yahoo' : null;
    },
    get clientCount() {
      return clients.size;
    },
  };
}
