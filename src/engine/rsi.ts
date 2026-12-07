import type { CandleSeries, SignalAction } from './types';

/** Wilder RSI with the standard first-average seed. */
export function computeRsi(values: ArrayLike<number>, period = 2): Float64Array {
  const out = new Float64Array(values.length).fill(Number.NaN);
  if (values.length === 0 || period < 1) return out;

  let gain = 0;
  let loss = 0;
  for (let index = 1; index < values.length; index += 1) {
    const change = (values[index] ?? 0) - (values[index - 1] ?? 0);
    const up = Math.max(change, 0);
    const down = Math.max(-change, 0);
    if (index <= period) {
      gain += up;
      loss += down;
      if (index === period) {
        gain /= period;
        loss /= period;
        out[index] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
      continue;
    }
    gain = (gain * (period - 1) + up) / period;
    loss = (loss * (period - 1) + down) / period;
    out[index] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export interface RsiPullbackOptions {
  period: number;
  /** BUY when RSI is below this (an oversold dip). */
  oversold: number;
  /** SELL when RSI is above this (an overbought spike). */
  overbought: number;
}

export const DEFAULT_RSI_PULLBACK: Readonly<RsiPullbackOptions> = Object.freeze({
  period: 2,
  oversold: 5,
  overbought: 95,
});

export interface RsiEntry {
  barIndex: number;
  action: SignalAction;
  price: number;
}

/**
 * Mean-reversion entries: buy an oversold dip, sell an overbought spike. The
 * trend filter is applied later, so this returns both sides of the range.
 */
export function computeRsiPullback(
  series: CandleSeries,
  optionsInput?: Partial<RsiPullbackOptions>,
): RsiEntry[] {
  const options = { ...DEFAULT_RSI_PULLBACK, ...optionsInput };
  const rsi = computeRsi(series.close, options.period);
  const entries: RsiEntry[] = [];
  for (let bar = 1; bar < series.length; bar += 1) {
    const level = rsi[bar] ?? 50;
    if (level < options.oversold) {
      entries.push({ barIndex: bar, action: 'BUY', price: series.close[bar] ?? 0 });
    } else if (level > options.overbought) {
      entries.push({ barIndex: bar, action: 'SELL', price: series.close[bar] ?? 0 });
    }
  }
  return entries;
}
