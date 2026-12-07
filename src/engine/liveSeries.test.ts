import { describe, expect, it } from 'vitest';
import { applyLiveBar, candlesToSeries } from './liveSeries';
import type { Candle } from './types';

const bar = (time: number, close: number): Candle => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
});

describe('candlesToSeries', () => {
  it('lays candles out column-wise in order', () => {
    const series = candlesToSeries([bar(100, 4000), bar(160, 4001)]);
    expect(series.length).toBe(2);
    expect(series.time[1]).toBe(160);
    expect(series.close[0]).toBe(4000);
    expect(series.close[1]).toBe(4001);
  });
});

describe('applyLiveBar', () => {
  it('appends the first bar, replaces the forming bar, appends a newer one', () => {
    const candles: Candle[] = [];
    expect(applyLiveBar(candles, bar(100, 4000))).toBe('appended');
    expect(applyLiveBar(candles, { ...bar(100, 4001), high: 4002 })).toBe('replaced');
    expect(candles).toHaveLength(1);
    expect(candles[0]?.close).toBe(4001);
    expect(candles[0]?.high).toBe(4002);
    expect(applyLiveBar(candles, bar(160, 4003))).toBe('appended');
    expect(candles).toHaveLength(2);
  });

  it('ignores a stale bar and caps the series length', () => {
    const candles: Candle[] = [bar(100, 4000), bar(160, 4001)];
    expect(applyLiveBar(candles, bar(100, 3999))).toBe('ignored');
    expect(candles).toHaveLength(2);
    expect(applyLiveBar(candles, bar(220, 4002), 2)).toBe('appended');
    expect(candles.map((item) => item.time)).toEqual([160, 220]);
  });
});
