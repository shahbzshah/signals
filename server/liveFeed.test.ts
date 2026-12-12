import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTick,
  binanceTradeTick,
  bucketStart,
  createLiveFeed,
  encodeXAU1,
  fetchHistory,
  isOutlierTick,
  mergeCandles,
} from './liveFeed.mjs';

const MINUTE = 1_765_000_020; // divisible by 60: a true UTC minute boundary

describe('bucketStart', () => {
  it('floors an epoch to its UTC minute', () => {
    expect(bucketStart(MINUTE + 41)).toBe(MINUTE);
    expect(bucketStart(MINUTE)).toBe(MINUTE);
    expect(bucketStart(MINUTE + 59)).toBe(MINUTE);
  });
});

describe('applyTick', () => {
  it('opens the forming bar on the first tick and folds later ticks into it', () => {
    const candles = [];
    const first = applyTick(candles, MINUTE + 5, 4000);
    expect(first.closed).toBeNull();
    expect(first.forming).toEqual({
      time: MINUTE,
      open: 4000,
      high: 4000,
      low: 4000,
      close: 4000,
      volume: 1,
    });

    const second = applyTick(candles, MINUTE + 30, 4002.5);
    expect(second.closed).toBeNull();
    expect(second.forming?.high).toBe(4002.5);
    expect(second.forming?.close).toBe(4002.5);
    expect(second.forming?.volume).toBe(2);

    const third = applyTick(candles, MINUTE + 50, 3999);
    expect(third.forming?.low).toBe(3999);
    expect(third.forming?.volume).toBe(3);
    expect(candles).toHaveLength(1);
  });

  it('closes the old bar and opens a new one when the minute rolls over', () => {
    const candles = [];
    applyTick(candles, MINUTE + 5, 4000);
    applyTick(candles, MINUTE + 30, 4001);
    const rolled = applyTick(candles, MINUTE + 65, 4003);
    expect(rolled.closed).toEqual({
      time: MINUTE,
      open: 4000,
      high: 4001,
      low: 4000,
      close: 4001,
      volume: 2,
    });
    expect(rolled.forming).toEqual({
      time: MINUTE + 60,
      open: 4003,
      high: 4003,
      low: 4003,
      close: 4003,
      volume: 1,
    });
    expect(candles).toHaveLength(2);
  });

  it('ignores a stale tick from an earlier minute', () => {
    const candles = [];
    applyTick(candles, MINUTE + 65, 4003);
    const stale = applyTick(candles, MINUTE + 10, 3990);
    expect(stale.closed).toBeNull();
    expect(stale.forming).toBeNull();
    expect(candles).toHaveLength(1);
    expect(candles[0]?.close).toBe(4003);
  });
});

describe('mergeCandles', () => {
  it('appends only candles newer than the last one held', () => {
    const existing = [
      { time: 100, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 160, open: 2, high: 2, low: 2, close: 2, volume: 1 },
    ];
    const added = mergeCandles(existing, [
      { time: 100, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 160, open: 2, high: 2, low: 2, close: 2, volume: 1 },
      { time: 220, open: 3, high: 3, low: 3, close: 3, volume: 1 },
      { time: 280, open: 4, high: 4, low: 4, close: 4, volume: 1 },
    ]);
    expect(added).toBe(2);
    expect(existing.map((bar) => bar.time)).toEqual([100, 160, 220, 280]);
  });

  it('merges the overlap bar: REST open/volume, live close and extremes', () => {
    const existing = [{ time: 1_000, open: 9, high: 11, low: 8, close: 10, volume: 7 }];
    const added = mergeCandles(existing, [
      { time: 880, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 940, open: 2, high: 2, low: 2, close: 2, volume: 1 },
      { time: 1_000, open: 6, high: 10, low: 3, close: 8, volume: 40 },
    ]);
    expect(added).toBe(2);
    expect(existing.map((bar) => bar.time)).toEqual([880, 940, 1_000]);
    expect(existing[2]).toEqual({
      time: 1_000,
      open: 6,
      high: 11,
      low: 3,
      close: 10,
      volume: 40,
    });
  });
});

describe('fetchHistory', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pages backwards past Binance\'s 1,000-bar cap and returns ascending candles', async () => {
    const kline = (time: number) => [
      time * 1000,
      String(time),
      String(time + 2),
      String(time - 2),
      String(time + 1),
      String(time),
    ];
    const newer = Array.from({ length: 1000 }, (_, index) => kline(1_000 + index));
    const older = Array.from({ length: 1000 }, (_, index) => kline(index));
    const urls: string[] = [];
    const responses = [newer, older, []];
    let call = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        urls.push(String(input));
        const data = responses[call] ?? [];
        call += 1;
        return { ok: true, json: async () => data } as Response;
      }),
    );

    const candles = await fetchHistory();
    expect(urls).toHaveLength(3);
    expect(urls[1]).toContain('endTime=999999');
    expect(candles).toHaveLength(2000);
    expect(candles[0]?.time).toBe(0);
    expect(candles[1999]?.time).toBe(1_999);
    expect(candles[0]?.close).toBe(1);
  });
});

describe('binanceTradeTick', () => {
  it('uses traded quantity q as volume, matching REST base-asset units', () => {
    expect(binanceTradeTick({ p: '3700.5', T: 1_765_000_020_000, q: '2.5' })).toEqual({
      quote: 3700.5,
      epochMs: 1_765_000_020_000,
      quantity: 2.5,
    });
    expect(binanceTradeTick({ p: 'x', T: 1, q: '1' })).toBeNull();
  });
});

describe('isOutlierTick', () => {
  it('flags a jump beyond the deviation limit and passes ordinary moves', () => {
    expect(isOutlierTick(4000, 4000)).toBe(false);
    expect(isOutlierTick(4080, 4000)).toBe(false); // +2%
    expect(isOutlierTick(4200, 4000)).toBe(true); // +5%
    expect(isOutlierTick(3800, 4000)).toBe(true); // −5%
    expect(isOutlierTick(4200, 0)).toBe(false); // no reference close yet
  });
});

describe('createLiveFeed snapshot contract', () => {
  it('has no snapshot before seeding and emits a status frame to a new client', () => {
    const feed = createLiveFeed();
    expect(feed.snapshotBuffer()).toBeNull();
    const written: string[] = [];
    const client = { write: (chunk: string) => written.push(chunk) };
    feed.addClient(client);
    expect(written.join('')).toContain('event: status');
    expect(written.join('')).toContain('"connected":false');
    feed.removeClient(client);
  });
});

describe('encodeXAU1', () => {
  it('round-trips candles through the binary layout', () => {
    const candles = [
      { time: 100, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 },
      { time: 160, open: 1.5, high: 1.8, low: 1.2, close: 1.7, volume: 5 },
    ];
    const buffer = encodeXAU1(candles);
    expect(buffer.toString('ascii', 0, 4)).toBe('XAU1');
    expect(buffer.readUInt32LE(4)).toBe(1);
    expect(buffer.readUInt32LE(8)).toBe(2);
    const stride = 2 * 8;
    const at = (index: number) => 16 + stride * index;
    const close = new Float64Array(buffer.buffer, buffer.byteOffset + at(4), 2);
    expect(close[0]).toBe(1.5);
    expect(close[1]).toBe(1.7);
    const time = new Float64Array(buffer.buffer, buffer.byteOffset + at(0), 2);
    expect(time[0]).toBe(100);
    expect(time[1]).toBe(160);
  });
});
