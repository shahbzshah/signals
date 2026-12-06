import type { MacdSeries } from './types';

/**
 * Exponential moving average seeded with the first close, matching the Python
 * reference implementation exactly (`out[0] = values[0]`).
 */
function emaSeries(values: ArrayLike<number>, period: number): Float64Array {
  const length = values.length;
  const out = new Float64Array(length);
  if (length === 0) return out;

  const alpha = 2 / (period + 1);
  out[0] = values[0] ?? 0;

  for (let index = 1; index < length; index += 1) {
    const value = values[index] ?? 0;
    out[index] = alpha * value + (1 - alpha) * (out[index - 1] ?? 0);
  }

  return out;
}

/**
 * MACD(12, 26, 9): fast EMA minus slow EMA, with a simple moving average as the
 * signal line. The signal line is NaN for indices before the SMA has 9 values.
 */
export function computeMacdSeries(
  close: ArrayLike<number>,
  fastLength = 12,
  slowLength = 26,
  signalLength = 9,
): MacdSeries {
  const length = close.length;
  const macd = new Float64Array(length);
  const signal = new Float64Array(length);
  signal.fill(Number.NaN);

  if (length === 0) return { macd, signal };

  const fast = emaSeries(close, Math.max(1, Math.floor(fastLength)));
  const slow = emaSeries(close, Math.max(1, Math.floor(slowLength)));

  for (let index = 0; index < length; index += 1) {
    macd[index] = (fast[index] ?? 0) - (slow[index] ?? 0);
  }

  const period = Math.max(1, Math.floor(signalLength));
  let running = 0;

  for (let index = 0; index < length; index += 1) {
    running += macd[index] ?? 0;
    if (index >= period) {
      running -= macd[index - period] ?? 0;
    }
    if (index >= period - 1) {
      signal[index] = running / period;
    }
  }

  return { macd, signal };
}
