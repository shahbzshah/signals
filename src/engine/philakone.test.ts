import { describe, expect, it } from 'vitest';
import { computePhilakone, ema } from './philakone';
import type { CandleSeries } from './types';

function ramp(down: number, up: number): CandleSeries {
  const closes: number[] = [300];
  for (let index = 1; index <= down; index += 1) closes.push(300 - (120 / down) * index);
  const turn = closes[closes.length - 1] ?? 180;
  for (let index = 1; index <= up; index += 1) closes.push(turn + (120 / up) * index);

  const length = closes.length;
  const series: CandleSeries = {
    length,
    time: new Float64Array(length),
    open: Float64Array.from(closes),
    high: Float64Array.from(closes),
    low: Float64Array.from(closes),
    close: Float64Array.from(closes),
    volume: new Float64Array(length),
  };
  return series;
}

const GATES_OFF = { maxDistanceFrom55: Number.POSITIVE_INFINITY, minSeparation813: 0 };

describe('ema', () => {
  it('seeds with the first value, then applies 2/(n+1)', () => {
    const values = ema([10, 11, 12], 3);
    expect(values[0]).toBe(10);
    expect(values[1]).toBeCloseTo(10.5);
    expect(values[2]).toBeCloseTo(11.25);
  });
});

describe('computePhilakone', () => {
  it('prints a BUY when 21 crosses 55 up and 8 is above 13', () => {
    const series = ramp(120, 80);
    const result = computePhilakone(series, GATES_OFF);
    const buys = result.signals.filter((signal) => signal.action === 'BUY');
    expect(buys.length).toBeGreaterThan(0);
    // The upturn starts after the 120-bar decline.
    expect(buys[0]?.barIndex).toBeGreaterThan(120);
    expect(buys[0]?.price).toBeGreaterThan(180);
  });

  it('keeps only signals that pass both dollar gates', () => {
    const series = ramp(120, 80);
    const result = computePhilakone(series);
    for (const signal of result.signals) {
      const bar = signal.barIndex;
      expect(Math.abs((series.close[bar] ?? 0) - (result.ma55[bar] ?? 0))).toBeLessThanOrEqual(20);
      expect(Math.abs((result.ma8[bar] ?? 0) - (result.ma13[bar] ?? 0))).toBeGreaterThanOrEqual(
        0.75,
      );
    }
  });

  it('the gates are monotonic: tighter gates never add signals', () => {
    const series = ramp(120, 80);
    const base = computePhilakone(series, GATES_OFF).signals.length;
    const distance = computePhilakone(series, { ...GATES_OFF, maxDistanceFrom55: 20 }).signals.length;
    const both = computePhilakone(series).signals.length;
    const impossible = computePhilakone(series, { minSeparation813: 1e9 }).signals.length;
    expect(both).toBeLessThanOrEqual(distance);
    expect(distance).toBeLessThanOrEqual(base);
    expect(impossible).toBe(0);
  });
});
