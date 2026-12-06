import type { CandleSeries } from './types';

/**
 * Aggregate candles into UTC-aligned buckets.
 * open = first, high = max, low = min, close = last, volume = sum.
 * Market gaps are preserved: empty buckets are never synthesised.
 */
export function resampleSeries(source: CandleSeries, bucketSeconds: number): CandleSeries {
  const seconds = Math.max(1, Math.floor(bucketSeconds));
  const count = source.length;

  if (count === 0) {
    const empty = new Float64Array(0);
    return {
      length: 0,
      time: empty,
      open: new Float64Array(0),
      high: new Float64Array(0),
      low: new Float64Array(0),
      close: new Float64Array(0),
      volume: new Float64Array(0),
    };
  }

  const times: number[] = [];
  const opens: number[] = [];
  const highs: number[] = [];
  const lows: number[] = [];
  const closes: number[] = [];
  const volumes: number[] = [];

  let bucket = Number.NaN;
  let open = 0;
  let high = 0;
  let low = 0;
  let close = 0;
  let volume = 0;

  for (let index = 0; index < count; index += 1) {
    const barTime = source.time[index] ?? 0;
    const aligned = Math.floor(barTime / seconds) * seconds;

    if (Number.isNaN(bucket) || aligned !== bucket) {
      if (!Number.isNaN(bucket)) {
        times.push(bucket);
        opens.push(open);
        highs.push(high);
        lows.push(low);
        closes.push(close);
        volumes.push(volume);
      }

      bucket = aligned;
      open = source.open[index] ?? 0;
      high = source.high[index] ?? 0;
      low = source.low[index] ?? 0;
      close = source.close[index] ?? 0;
      volume = source.volume[index] ?? 0;
    } else {
      high = Math.max(high, source.high[index] ?? 0);
      low = Math.min(low, source.low[index] ?? 0);
      close = source.close[index] ?? 0;
      volume += source.volume[index] ?? 0;
    }
  }

  if (!Number.isNaN(bucket)) {
    times.push(bucket);
    opens.push(open);
    highs.push(high);
    lows.push(low);
    closes.push(close);
    volumes.push(volume);
  }

  return {
    length: times.length,
    time: Float64Array.from(times),
    open: Float64Array.from(opens),
    high: Float64Array.from(highs),
    low: Float64Array.from(lows),
    close: Float64Array.from(closes),
    volume: Float64Array.from(volumes),
  };
}
