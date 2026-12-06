import { describe, expect, it } from 'vitest';
import { buildTradePlans, computeAtr } from './tradePlan';
import type { CandleSeries, ProvisionalSignal } from './types';

function makeSeries(
  bars: number,
  closeAt: (bar: number) => number,
  highAt?: (bar: number) => number,
  lowAt?: (bar: number) => number,
): CandleSeries {
  const time = new Float64Array(bars);
  const open = new Float64Array(bars);
  const high = new Float64Array(bars);
  const low = new Float64Array(bars);
  const close = new Float64Array(bars);
  const volume = new Float64Array(bars);
  for (let bar = 0; bar < bars; bar += 1) {
    const closePrice = closeAt(bar);
    time[bar] = 1_700_000_000 + bar * 300;
    open[bar] = closePrice;
    high[bar] = highAt ? highAt(bar) : closePrice + 1;
    low[bar] = lowAt ? lowAt(bar) : closePrice - 1;
    close[bar] = closePrice;
    volume[bar] = 1;
  }
  return { length: bars, time, open, high, low, close, volume };
}

function signalAt(barIndex: number, action: 'BUY' | 'SELL', price: number): ProvisionalSignal {
  return {
    action,
    event: 'PROVISIONAL_POINT_1',
    lineColor: action === 'BUY' ? 'GREEN' : 'RED',
    time: 1_700_000_000 + barIndex * 300,
    barIndex,
    price,
    macd: 0,
    signal: 0,
    zone: 'BELOW_ZERO',
    extremeTime: 0,
    extremeMacd: 0,
  };
}

/** Slow drift: close 100 + 0.1/bar, range 2 every bar. */
function driftSeries(bars: number, overrides?: Map<number, { high: number; low: number }>) {
  return makeSeries(
    bars,
    (bar) => 100 + bar * 0.1,
    (bar) => overrides?.get(bar)?.high ?? 100 + bar * 0.1 + 1,
    (bar) => overrides?.get(bar)?.low ?? 100 + bar * 0.1 - 1,
  );
}

describe('computeAtr', () => {
  it('matches Wilder smoothing by hand', () => {
    // TRs: 1, 1.5, 1.5, 1.5 (|high - prev close| dominates after bar 0).
    const high = new Float64Array([10, 11, 12, 13]);
    const low = new Float64Array([9, 10, 11, 12]);
    const close = new Float64Array([9.5, 10.5, 11.5, 12.5]);
    const atr = computeAtr(high, low, close, 3);
    expect(Number.isNaN(atr[1])).toBe(true);
    // First ATR at bar 2: (1 + 1.5 + 1.5) / 3 = 1.3333...
    expect(atr[2]).toBeCloseTo(1.333333, 5);
    // Next: (1.3333 * 2 + 1.5) / 3 = 1.3889...
    expect(atr[3]).toBeCloseTo(1.388889, 5);
  });
});

describe('buildTradePlans', () => {
  it('sizes a BUY stop at 1 ATR and target at 2R', () => {
    const series = driftSeries(30);
    const [plan] = buildTradePlans(series, [signalAt(20, 'BUY', 102)]);
    expect(plan).toBeDefined();
    // Drift bars all have true range 2, so ATR(14) at bar 20 is 2:
    // entry 102, SL 100, TP 106.
    expect(plan?.risk).toBeCloseTo(2, 9);
    expect(plan?.entry).toBe(102);
    expect(plan?.stopLoss).toBeCloseTo(100, 9);
    expect(plan?.takeProfit).toBeCloseTo(106, 9);
    expect(plan?.outcome).toBe('OPEN');
    expect(plan?.resolveBar).toBe(-1);
    expect(plan?.resultR).toBe(0);
  });

  it('marks WIN +2R when the target is touched first', () => {
    const series = driftSeries(
      30,
      new Map([[21, { high: 107, low: 101 }]]),
    );
    const [plan] = buildTradePlans(series, [signalAt(20, 'BUY', 102)]);
    expect(plan?.outcome).toBe('WIN');
    expect(plan?.resolveBar).toBe(21);
    expect(plan?.resultR).toBe(2);
  });

  it('marks LOSS -1R when the stop is touched first', () => {
    const series = driftSeries(
      30,
      new Map([[21, { high: 103, low: 99 }]]),
    );
    const [plan] = buildTradePlans(series, [signalAt(20, 'BUY', 102)]);
    expect(plan?.outcome).toBe('LOSS');
    expect(plan?.resolveBar).toBe(21);
    expect(plan?.resultR).toBe(-1);
  });

  it('counts a bar touching both as a loss (stop checked first)', () => {
    const series = driftSeries(
      30,
      new Map([[21, { high: 107, low: 99 }]]),
    );
    const [plan] = buildTradePlans(series, [signalAt(20, 'BUY', 102)]);
    expect(plan?.outcome).toBe('LOSS');
    expect(plan?.resolveBar).toBe(21);
  });

  it('mirrors the plan for SELL', () => {
    const series = driftSeries(
      30,
      new Map([[21, { high: 103, low: 97 }]]),
    );
    const [plan] = buildTradePlans(series, [signalAt(20, 'SELL', 102)]);
    expect(plan?.stopLoss).toBeCloseTo(104, 9);
    expect(plan?.takeProfit).toBeCloseTo(98, 9);
    expect(plan?.outcome).toBe('WIN');
    expect(plan?.resolveBar).toBe(21);
    expect(plan?.resultR).toBe(2);
  });

  it('leaves a trade OPEN when neither level is touched', () => {
    const series = driftSeries(30);
    const [plan] = buildTradePlans(series, [signalAt(20, 'BUY', 102)]);
    expect(plan?.outcome).toBe('OPEN');
    expect(plan?.resolveBar).toBe(-1);
    expect(plan?.resultR).toBe(0);
  });

  it('does not check a trade on its own signal bar', () => {
    // Bar 20 itself sweeps both levels, but the trade only goes live at bar 21.
    const series = driftSeries(
      30,
      new Map([[20, { high: 107, low: 99 }]]),
    );
    const [plan] = buildTradePlans(series, [signalAt(20, 'BUY', 102)]);
    expect(plan?.outcome).toBe('OPEN');
  });

  it('falls back to the signal bar range when ATR is not ready', () => {
    const series = driftSeries(5);
    const [plan] = buildTradePlans(series, [signalAt(2, 'BUY', 100.2)]);
    expect(plan?.risk).toBeCloseTo(2, 9);
    expect(plan?.stopLoss).toBeCloseTo(98.2, 9);
    expect(plan?.takeProfit).toBeCloseTo(104.2, 9);
  });
});
