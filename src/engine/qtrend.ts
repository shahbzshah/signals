import { computeAtr } from './tradePlan';
import type { CandleSeries } from './types';

export interface QTrendOptions {
  /** Highest/lowest window for the trend line (Pine default 200). */
  period: number;
  /** ATR period for the band (Pine default 14). */
  atrPeriod: number;
  /** ATR multiplier: the band width around the trend line (Pine default 1.0). */
  multiplier: number;
  /** How many recent bars count for the "strong" flag (Pine uses 5). */
  strongLookback: number;
}

export const DEFAULT_QTREND_OPTIONS: Readonly<QTrendOptions> = Object.freeze({
  period: 200,
  atrPeriod: 14,
  multiplier: 1,
  strongLookback: 5,
});

export interface QTrendSeries {
  /** 1 = last signal BUY, -1 = last signal SELL, 0 = none yet. */
  trend: Int8Array;
  /** Trend line value (Pine `m`). */
  line: Float64Array;
  /** Fresh non-strong BUY/SELL flips. */
  buy: Uint8Array;
  sell: Uint8Array;
  /** Fresh BUY/SELL flips while price sits at the edge of the range. */
  strongBuy: Uint8Array;
  strongSell: Uint8Array;
}

/**
 * Port of the Q-Trend indicator's Type A logic (default inputs).
 *
 * The line ratchets by one ATR-multiplier step whenever the close leaves the
 * band; the signal flips only when the close exits the opposite band, so
 * signals alternate BUY/SELL and duplicates in a row are suppressed.
 */
export function computeQTrend(
  series: CandleSeries,
  optionsInput?: Partial<QTrendOptions>,
): QTrendSeries {
  const options = { ...DEFAULT_QTREND_OPTIONS, ...optionsInput };
  const period = Math.max(1, Math.floor(options.period));
  const atrPeriod = Math.max(1, Math.floor(options.atrPeriod));
  const multiplier = options.multiplier;
  const lookback = Math.max(1, Math.floor(options.strongLookback));

  const bars = series.length;
  const atr = computeAtr(series.high, series.low, series.close, atrPeriod);
  const trend = new Int8Array(bars);
  const line = new Float64Array(bars).fill(Number.NaN);
  const buy = new Uint8Array(bars);
  const sell = new Uint8Array(bars);
  const strongBuy = new Uint8Array(bars);
  const strongSell = new Uint8Array(bars);

  // The Pine "strong" flag is a 5-bar OR of open-at-range-edge.
  const edgeBuy = new Uint8Array(bars);
  const edgeSell = new Uint8Array(bars);

  let lastSignal: -1 | 0 | 1 = 0;

  // Monotonic deques over the rolling window: each bar enters and leaves
  // once, so the window high/low is O(1) amortized instead of O(period).
  const maxDeque: number[] = [];
  const minDeque: number[] = [];
  let maxHead = 0;
  let minHead = 0;

  for (let index = 0; index < bars; index += 1) {
    const windowStart = Math.max(0, index - period + 1);
    const closeNow = series.close[index] ?? 0;
    while (maxHead < maxDeque.length && (maxDeque[maxHead] ?? 0) < windowStart) maxHead += 1;
    while (
      maxDeque.length > maxHead &&
      (series.close[maxDeque[maxDeque.length - 1] ?? 0] ?? 0) <= closeNow
    ) {
      maxDeque.pop();
    }
    maxDeque.push(index);
    while (minHead < minDeque.length && (minDeque[minHead] ?? 0) < windowStart) minHead += 1;
    while (
      minDeque.length > minHead &&
      (series.close[minDeque[minDeque.length - 1] ?? 0] ?? 0) >= closeNow
    ) {
      minDeque.pop();
    }
    minDeque.push(index);
    const highest = series.close[maxDeque[maxHead] ?? index] ?? 0;
    const lowest = series.close[minDeque[minHead] ?? index] ?? 0;
    const spread = highest - lowest;
    const mid = (highest + lowest) / 2;
    const open = series.open[index] ?? 0;
    edgeBuy[index] = open < lowest + spread / 8 && open >= lowest ? 1 : 0;
    edgeSell[index] = open > highest - spread / 8 && open <= highest ? 1 : 0;

    // Pine carries the previous final line after the warm-up window.
    const carried = index > period ? (line[index - 1] ?? mid) : mid;
    const previousLine = index > 0 ? (line[index - 1] ?? Number.NaN) : Number.NaN;
    const epsilon = multiplier * (atr[index - 1] ?? Number.NaN);
    const canMove = Number.isFinite(epsilon);
    const changeUp = canMove ? (series.close[index] ?? 0) > carried + epsilon : false;
    const changeDown = canMove ? (series.close[index] ?? 0) < carried - epsilon : false;

    const previousSignal = lastSignal;
    if (changeUp) lastSignal = 1;
    else if (changeDown) lastSignal = -1;

    let nextLine: number;
    if ((changeUp || changeDown) && !Object.is(carried, previousLine)) {
      nextLine = carried;
    } else if (changeUp) {
      nextLine = carried + epsilon;
    } else if (changeDown) {
      nextLine = carried - epsilon;
    } else {
      nextLine = Number.isFinite(previousLine) ? previousLine : carried;
    }
    line[index] = nextLine;
    trend[index] = lastSignal;

    let strongUp = false;
    let strongDown = false;
    for (let offset = 0; offset < lookback && index - offset >= 0; offset += 1) {
      if (edgeBuy[index - offset]) strongUp = true;
      if (edgeSell[index - offset]) strongDown = true;
    }

    if (changeUp && previousSignal !== 1) {
      if (strongUp) strongBuy[index] = 1;
      else buy[index] = 1;
    }
    if (changeDown && previousSignal !== -1) {
      if (strongDown) strongSell[index] = 1;
      else sell[index] = 1;
    }
  }

  return { trend, line, buy, sell, strongBuy, strongSell };
}
