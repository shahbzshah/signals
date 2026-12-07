import { describe, expect, it } from 'vitest';
import { applyTick, bucketStart, encodeXAU1, mergeCandles, shiftCandles } from './liveFeed.mjs';

describe('bucketStart', () => {
  it('floors an epoch to its UTC minute', () => {
    // 1_765_000_020 is a minute boundary (29,416,667 × 60).
    expect(bucketStart(1_765_000_021)).toBe(1_765_000_020);
    expect(bucketStart(1_765_000_020)).toBe(1_765_000_020);
    expect(bucketStart(1_765_000_079)).toBe(1_765_000_020);
  });
});

describe('applyTick', () => {
  // Minute buckets used below: [1_765_000_020, 1_765_000_080) then
  // [1_765_000_080, 1_765_000_140). The :25/:30/:50 ticks share a bucket.
  it('opens the forming bar on the first tick and folds later ticks into it', () => {
    const candles = [];
    const first = applyTick(candles, 1_765_000_025, 4000);
    expect(first.closed).toBeNull();
    expect(first.forming).toEqual({
      time: 1_765_000_020,
      open: 4000,
      high: 4000,
      low: 4000,
      close: 4000,
      volume: 1,
    });

    const second = applyTick(candles, 1_765_000_030, 4002.5);
    expect(second.closed).toBeNull();
    expect(second.forming?.high).toBe(4002.5);
    expect(second.forming?.close).toBe(4002.5);
    expect(second.forming?.volume).toBe(2);

    const third = applyTick(candles, 1_765_000_050, 3999);
    expect(third.forming?.low).toBe(3999);
    expect(third.forming?.volume).toBe(3);
    expect(candles).toHaveLength(1);
  });

  it('closes the old bar and opens a new one when the minute rolls over', () => {
    const candles = [];
    applyTick(candles, 1_765_000_025, 4000);
    applyTick(candles, 1_765_000_030, 4001);
    const rolled = applyTick(candles, 1_765_000_085, 4003);
    expect(rolled.closed).toEqual({
      time: 1_765_000_020,
      open: 4000,
      high: 4001,
      low: 4000,
      close: 4001,
      volume: 2,
    });
    expect(rolled.forming).toEqual({
      time: 1_765_000_080,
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
    applyTick(candles, 1_765_000_085, 4003);
    const stale = applyTick(candles, 1_765_000_010, 3990);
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
});

describe('shiftCandles', () => {
  it('shifts every price by the spread without changing shape', () => {
    const shifted = shiftCandles(
      [
        { time: 100, open: 3790, high: 3792, low: 3789, close: 3791, volume: 12 },
        { time: 160, open: 3791, high: 3793, low: 3790, close: 3792, volume: 9 },
      ],
      -28,
    );
    expect(shifted[0]).toEqual({ time: 100, open: 3762, high: 3764, low: 3761, close: 3763, volume: 12 });
    expect(shifted[1]?.close).toBe(3764);
    // Ranges (ATR inputs) are untouched by the shift.
    expect(shifted[0].high - shifted[0].low).toBe(3);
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
