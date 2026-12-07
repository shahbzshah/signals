import { describe, expect, it } from 'vitest';
import { computeRsi, computeRsiPullback } from './rsi';
import type { CandleSeries } from './types';

function seriesFromCloses(closes: number[]): CandleSeries {
  const length = closes.length;
  const series: CandleSeries = {
    length,
    time: new Float64Array(length),
    open: new Float64Array(length),
    high: new Float64Array(length),
    low: new Float64Array(length),
    close: new Float64Array(length),
    volume: new Float64Array(length),
  };
  for (let index = 0; index < length; index += 1) {
    const close = closes[index] ?? 0;
    series.time[index] = 1_700_000_000 + index * 300;
    series.open[index] = close;
    series.high[index] = close + 1;
    series.low[index] = close - 1;
    series.close[index] = close;
    series.volume[index] = 1;
  }
  return series;
}

describe('computeRsi', () => {
  it('pins a steady rise at 100 and a steady fall at 0', () => {
    expect(computeRsi(Array.from({ length: 10 }, (_, index) => 100 + index), 2)[9]).toBe(100);
    expect(computeRsi(Array.from({ length: 10 }, (_, index) => 100 - index), 2)[9]).toBe(0);
  });
});

describe('computeRsiPullback', () => {
  it('buys after two sharp drops into an uptrend', () => {
    const closes = [
      ...Array.from({ length: 40 }, (_, index) => 100 + index),
      129,
      119,
      120,
      121,
    ];
    const entries = computeRsiPullback(seriesFromCloses(closes));
    expect(entries.some((entry) => entry.action === 'BUY' && entry.barIndex === 41)).toBe(true);
  });

  it('sells a sharp pop out of a downtrend', () => {
    const closes = [
      ...Array.from({ length: 40 }, (_, index) => 200 - index),
      171,
      181,
      180,
      179,
    ];
    const entries = computeRsiPullback(seriesFromCloses(closes));
    // With period=2, RSI crosses overbought(95) on the second up-bar (bar 41), not the first (bar 40)
    expect(entries.some((entry) => entry.action === 'SELL' && entry.barIndex === 41)).toBe(true);
  });
});
