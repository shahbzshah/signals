import type { CandleSeries, SignalAction } from './types';

/**
 * Port of the "Philakone 55 EMA" Pine strategy: a 21/55 EMA cross, kept only
 * when price is within `maxDistanceFrom55` of the 55 EMA and the 8/13 EMA pair
 * is at least `minSeparation813` apart at the signal bar.
 *
 * Disable a gate by passing Infinity / 0, which makes its comparison always
 * true. EMA seeding matches Pine: the first value is the first close, then
 * `alpha * close + (1 - alpha) * previous`.
 */
export interface PhilakoneOptions {
  maxDistanceFrom55: number;
  minSeparation813: number;
}

export const DEFAULT_PHILAKONE_OPTIONS: Readonly<PhilakoneOptions> = Object.freeze({
  maxDistanceFrom55: 20,
  minSeparation813: 0.75,
});

export interface PhilakoneSignal {
  barIndex: number;
  action: SignalAction;
  price: number;
}

export interface PhilakoneSeries {
  ma8: Float64Array;
  ma13: Float64Array;
  ma21: Float64Array;
  ma55: Float64Array;
  signals: PhilakoneSignal[];
}

export function ema(values: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(values.length);
  if (values.length === 0) return out;
  const alpha = 2 / (period + 1);
  out[0] = values[0] ?? 0;
  for (let index = 1; index < values.length; index += 1) {
    out[index] = alpha * (values[index] ?? 0) + (1 - alpha) * (out[index - 1] ?? 0);
  }
  return out;
}

export function computePhilakone(
  series: CandleSeries,
  optionsInput?: Partial<PhilakoneOptions>,
): PhilakoneSeries {
  const options = { ...DEFAULT_PHILAKONE_OPTIONS, ...optionsInput };
  const close = series.close;
  const ma8 = ema(close, 8);
  const ma13 = ema(close, 13);
  const ma21 = ema(close, 21);
  const ma55 = ema(close, 55);
  const signals: PhilakoneSignal[] = [];

  for (let bar = 1; bar < series.length; bar += 1) {
    const c = close[bar] ?? 0;
    const fast = ma8[bar] ?? 0;
    const medium = ma13[bar] ?? 0;
    const slow = ma21[bar] ?? 0;
    const base = ma55[bar] ?? 0;
    const prevSlow = ma21[bar - 1] ?? 0;
    const prevBase = ma55[bar - 1] ?? 0;

    if (Math.abs(c - base) > options.maxDistanceFrom55) continue;
    if (Math.abs(fast - medium) < options.minSeparation813) continue;

    const crossedUp = slow > base && prevSlow <= prevBase;
    const crossedDown = slow < base && prevSlow >= prevBase;
    if (crossedUp && fast > medium) {
      signals.push({ barIndex: bar, action: 'BUY', price: c });
    } else if (crossedDown && fast < medium) {
      signals.push({ barIndex: bar, action: 'SELL', price: c });
    }
  }

  return { ma8, ma13, ma21, ma55, signals };
}
