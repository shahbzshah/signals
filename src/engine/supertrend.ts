import { computeAtr } from './tradePlan';
import type { CandleSeries } from './types';

export const SUPERTREND_ATR_PERIOD = 10;
export const SUPERTREND_FACTOR = 3;

export interface SupertrendSeries {
  /** -1 = uptrend, 1 = downtrend (matches Pine's `direction`). */
  direction: Int8Array;
  /** Active trailing band. */
  line: Float64Array;
}

/**
 * Standard Supertrend, matching Pine's `ta.supertrend(factor, atrPeriod)`:
 * Wilder ATR bands around hl2, ratcheted so they only tighten, and a
 * direction flip when the close crosses the opposite band.
 */
export function computeSupertrend(
  series: CandleSeries,
  atrPeriod = SUPERTREND_ATR_PERIOD,
  factor = SUPERTREND_FACTOR,
): SupertrendSeries {
  const bars = series.length;
  const atr = computeAtr(series.high, series.low, series.close, atrPeriod);
  const direction = new Int8Array(bars);
  const line = new Float64Array(bars).fill(Number.NaN);

  let previousUpper = Number.NaN;
  let previousLower = Number.NaN;
  let currentDirection: -1 | 1 = 1;

  for (let index = 0; index < bars; index += 1) {
    const atrNow = atr[index] ?? Number.NaN;
    if (!Number.isFinite(atrNow)) {
      direction[index] = 1;
      previousUpper = Number.NaN;
      previousLower = Number.NaN;
      continue;
    }

    const hl2 = ((series.high[index] ?? 0) + (series.low[index] ?? 0)) / 2;
    const rawUpper = hl2 + factor * atrNow;
    const rawLower = hl2 - factor * atrNow;
    const upperSeed = Number.isFinite(previousUpper) ? previousUpper : rawUpper;
    const lowerSeed = Number.isFinite(previousLower) ? previousLower : rawLower;
    const previousClose = index > 0 ? (series.close[index - 1] ?? 0) : (series.close[index] ?? 0);

    const upper = previousClose > upperSeed ? Math.max(rawUpper, upperSeed) : rawUpper;
    const lower = previousClose < lowerSeed ? Math.min(rawLower, lowerSeed) : rawLower;

    // Until the previous bar has an ATR, Pine keeps direction at 1.
    if (index === 0 || !Number.isFinite(atr[index - 1] ?? Number.NaN)) {
      currentDirection = 1;
    } else {
      const close = series.close[index] ?? 0;
      if (close > previousUpper) currentDirection = -1;
      else if (close < previousLower) currentDirection = 1;
    }

    direction[index] = currentDirection;
    line[index] = currentDirection === -1 ? lower : upper;
    previousUpper = upper;
    previousLower = lower;
  }

  return { direction, line };
}
