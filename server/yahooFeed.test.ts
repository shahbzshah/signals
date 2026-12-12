import { describe, expect, it } from 'vitest';
import { parseYahooBars } from './yahooFeed.mjs';

describe('parseYahooBars', () => {
  it('maps timestamps and quote arrays, dropping null bars', () => {
    const bars = parseYahooBars({
      chart: {
        result: [
          {
            timestamp: [1000, 1060, 1120],
            indicators: {
              quote: [
                {
                  open: [10, null, 12],
                  high: [11, null, 13],
                  low: [9, null, 11],
                  close: [10.5, null, 12.5],
                  volume: [100, null, 300],
                },
              ],
            },
          },
        ],
      },
    });
    expect(bars).toEqual([
      { time: 1000, open: 10, high: 11, low: 9, close: 10.5, volume: 100 },
      { time: 1120, open: 12, high: 13, low: 11, close: 12.5, volume: 300 },
    ]);
  });

  it('returns [] for malformed payloads', () => {
    expect(parseYahooBars(null)).toEqual([]);
    expect(parseYahooBars({ chart: { result: null } })).toEqual([]);
    expect(parseYahooBars({})).toEqual([]);
  });
});
