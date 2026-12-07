import type { Candle, CandleSeries } from './types';

/** Convert a plain candle array into the Float64 column layout the engine reads. */
export function candlesToSeries(candles: readonly Candle[]): CandleSeries {
  const count = candles.length;
  const time = new Float64Array(count);
  const open = new Float64Array(count);
  const high = new Float64Array(count);
  const low = new Float64Array(count);
  const close = new Float64Array(count);
  const volume = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    const bar = candles[index];
    if (!bar) continue;
    time[index] = bar.time;
    open[index] = bar.open;
    high[index] = bar.high;
    low[index] = bar.low;
    close[index] = bar.close;
    volume[index] = bar.volume;
  }
  return { length: count, time, open, high, low, close, volume };
}

/**
 * Fold one live bar into the held 1m series: replace the forming bar when
 * the time matches, append when it is newer, ignore stale bars. The series
 * is capped so a months-long session cannot grow without bound.
 */
export function applyLiveBar(
  candles: Candle[],
  bar: Candle,
  maxCandles = 6000,
): 'replaced' | 'appended' | 'ignored' {
  const last = candles[candles.length - 1];
  if (!last) {
    candles.push({ ...bar });
    return 'appended';
  }
  if (bar.time === last.time) {
    candles[candles.length - 1] = { ...bar };
    return 'replaced';
  }
  if (bar.time < last.time) return 'ignored';
  candles.push({ ...bar });
  if (candles.length > maxCandles) candles.splice(0, candles.length - maxCandles);
  return 'appended';
}
