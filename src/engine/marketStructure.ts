import type { CandleSeries } from './types';

/** Bars on each side a pivot must lead by (the internal swing used for the 5m filter). */
export const INTERNAL_PIVOT_BARS = 5;

function isPivotHigh(high: Float64Array, pivot: number, bars: number): boolean {
  for (let k = pivot - bars; k < pivot; k += 1) if ((high[k] ?? 0) >= (high[pivot] ?? 0)) return false;
  for (let k = pivot + 1; k <= pivot + bars; k += 1) if ((high[k] ?? 0) > (high[pivot] ?? 0)) return false;
  return true;
}

function isPivotLow(low: Float64Array, pivot: number, bars: number): boolean {
  for (let k = pivot - bars; k < pivot; k += 1) if ((low[k] ?? 0) <= (low[pivot] ?? 0)) return false;
  for (let k = pivot + 1; k <= pivot + bars; k += 1) if ((low[k] ?? 0) < (low[pivot] ?? 0)) return false;
  return true;
}

/**
 * Internal market-structure trend per bar: 1 after a close breaks above the
 * latest confirmed pivot high, -1 after a close breaks below the latest
 * confirmed pivot low, 0 until the first break.
 *
 * A pivot is confirmed only once `pivotBars` later bars exist, so bar i uses
 * bars up to i and nothing after it (safe for the live feed). A bullish break
 * needs at least two pivot lows so far, a bearish break at least two pivot
 * highs. A bar that is both a pivot high and a pivot low records only the high.
 */
export function computeInternalStructure(
  series: CandleSeries,
  pivotBars = INTERNAL_PIVOT_BARS,
): Int8Array {
  const { high, low, close } = series;
  const trend = new Int8Array(series.length);
  let pendingHigh: number | null = null;
  let pendingLow: number | null = null;
  let highCount = 0;
  let lowCount = 0;
  let state = 0;

  for (let i = 1; i < series.length; i += 1) {
    const pivot = i - pivotBars;
    if (pivot - pivotBars >= 0) {
      if (isPivotHigh(high, pivot, pivotBars)) {
        pendingHigh = high[pivot] ?? 0;
        highCount += 1;
      } else if (isPivotLow(low, pivot, pivotBars)) {
        pendingLow = low[pivot] ?? 0;
        lowCount += 1;
      }
    }

    const now = close[i] ?? 0;
    const before = close[i - 1] ?? 0;
    if (pendingHigh !== null && lowCount > 1 && now > pendingHigh && before <= pendingHigh) {
      state = 1;
      pendingHigh = null;
    }
    if (pendingLow !== null && highCount > 1 && now < pendingLow && before >= pendingLow) {
      state = -1;
      pendingLow = null;
    }
    trend[i] = state;
  }

  return trend;
}
