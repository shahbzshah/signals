import { describe, expect, it } from 'vitest';
import { computeInternalStructure } from './marketStructure';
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
  closes.forEach((close, index) => {
    series.time[index] = 1_700_000_000 + index * 300;
    series.open[index] = close;
    series.high[index] = close + 0.5;
    series.low[index] = close - 0.5;
    series.close[index] = close;
    series.volume[index] = 1;
  });
  return series;
}

/** Zigzag with a 12-bar period (peaks every 12 bars, troughs 6 bars apart) and an upward drift. */
function driftingZigzag(bars: number): number[] {
  return Array.from({ length: bars }, (_, t) => 100 + 0.5 * t + (10 * Math.abs((t % 12) - 6)) / 6);
}

/** Deterministic noisy walk, so the test does not depend on Math.random. */
function noisyWalk(bars: number, seed: number): number[] {
  let state = seed;
  let price = 100;
  return Array.from({ length: bars }, () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    price += ((state / 2_147_483_648) - 0.5) * 2;
    return price;
  });
}

function mirror(series: CandleSeries): CandleSeries {
  const { length } = series;
  return {
    length,
    time: series.time,
    open: series.open.map((value) => -value),
    high: series.low.map((value) => -value),
    low: series.high.map((value) => -value),
    close: series.close.map((value) => -value),
    volume: series.volume,
  };
}

describe('computeInternalStructure', () => {
  it('stays at 0 on a monotonic rise, which has no pivots', () => {
    const trend = computeInternalStructure(seriesFromCloses(Array.from({ length: 200 }, (_, t) => 100 + t)));
    expect(trend.every((value) => value === 0)).toBe(true);
  });

  it('turns bullish only on a close above the swing high, after two swing lows', () => {
    const trend = computeInternalStructure(seriesFromCloses(driftingZigzag(60)));
    expect(Array.from(trend.slice(0, 34)).every((value) => value === 0)).toBe(true);
    expect(trend[34]).toBe(1);
    expect(trend[40]).toBe(1);
    expect(trend.includes(-1)).toBe(false);
  });

  it('is causal: the value at bar i does not change when later bars are removed', () => {
    const closes = noisyWalk(600, 7);
    const full = computeInternalStructure(seriesFromCloses(closes));
    const prefix = computeInternalStructure(seriesFromCloses(closes.slice(0, 400)));
    for (let i = 0; i < 400; i += 1) expect(prefix[i]).toBe(full[i]);
  });

  it('mirrors exactly: flipping price flips the trend sign', () => {
    const series = seriesFromCloses(noisyWalk(600, 11));
    const trend = computeInternalStructure(series);
    const flipped = computeInternalStructure(mirror(series));
    for (let i = 0; i < series.length; i += 1) expect(flipped[i]).toBe(0 - (trend[i] ?? 0));
    expect(trend.includes(1) && trend.includes(-1)).toBe(true);
  });
});
