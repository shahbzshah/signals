import { describe, expect, it } from 'vitest';
import { loadCandles } from '../../tests/helpers/candles';
import { resampleSeries } from './resample';

const TIMEFRAMES = [
  { seconds: 300, bars: 70_615 },
  { seconds: 900, bars: 23_540 },
  { seconds: 3_600, bars: 5_888 },
  { seconds: 14_400, bars: 1_592 },
  { seconds: 86_400, bars: 311 },
] as const;

describe('UTC resampling', () => {
  const oneMinute = loadCandles('gold-1m-1y.json');

  it('reproduces the ground-truth 5m dataset exactly', () => {
    const expected = loadCandles('gold-5m-1y.json');
    const actual = resampleSeries(oneMinute, 300);

    expect(actual.length).toBe(expected.length);

    for (let index = 0; index < expected.length; index += 1) {
      expect(actual.time[index], `time at ${index}`).toBe(expected.time[index]);
      expect(actual.open[index], `open at ${index}`).toBeCloseTo(expected.open[index] ?? 0, 9);
      expect(actual.high[index], `high at ${index}`).toBeCloseTo(expected.high[index] ?? 0, 9);
      expect(actual.low[index], `low at ${index}`).toBeCloseTo(expected.low[index] ?? 0, 9);
      expect(actual.close[index], `close at ${index}`).toBeCloseTo(expected.close[index] ?? 0, 9);
      expect(actual.volume[index], `volume at ${index}`).toBeCloseTo(
        expected.volume[index] ?? 0,
        9,
      );
    }
  });

  it.each(TIMEFRAMES)('produces the reference $seconds-second bar count', ({ seconds, bars }) => {
    const actual = resampleSeries(oneMinute, seconds);
    expect(actual.length).toBe(bars);

    for (let index = 0; index < actual.length; index += 1) {
      expect((actual.time[index] ?? 0) % seconds).toBe(0);
    }
  });

  it('keeps the first UTC daily bucket aligned to midnight', () => {
    const daily = resampleSeries(oneMinute, 86_400);
    expect(daily.time[0]).toBe(1_762_041_600);
  });

  it('returns an empty series for an empty source', () => {
    const empty = {
      length: 0,
      time: new Float64Array(0),
      open: new Float64Array(0),
      high: new Float64Array(0),
      low: new Float64Array(0),
      close: new Float64Array(0),
      volume: new Float64Array(0),
    };
    expect(resampleSeries(empty, 300).length).toBe(0);
  });
});
