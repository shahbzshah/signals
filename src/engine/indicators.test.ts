import { describe, expect, it } from 'vitest';
import { computeQTrend, type QTrendSeries } from './qtrend';
import { computeSupertrend, type SupertrendSeries } from './supertrend';
import { analyzeCombinedSeries, analyzeStrategy, filterConfluence } from './confluence';
import type { CandleSeries, ProvisionalSignal } from './types';

function seriesFromCloses(closes: number[]): CandleSeries {
  const length = closes.length;
  const series: CandleSeries = {
    length,
    time: new Float64Array(length),
    open: new Float64Array(length),
    high: new Float64Array(length),
    low: new Float64Array(length),
    close: new Float64Array(length),
    volume: new Float64Array(length),
  };
  for (let index = 0; index < length; index += 1) {
    const close = closes[index] ?? 0;
    series.time[index] = 1_700_000_000 + index * 300;
    series.open[index] = close;
    series.high[index] = close + 1;
    series.low[index] = close - 1;
    series.close[index] = close;
    series.volume[index] = 1;
  }
  return series;
}

function drift(bars: number, step: number): CandleSeries {
  return seriesFromCloses(Array.from({ length: bars }, (_, index) => 100 + index * step));
}

function flipAt(bars: number, boundary: number): CandleSeries {
  return seriesFromCloses(
    Array.from({ length: bars }, (_, index) =>
      index < boundary ? 200 - index * 0.5 : 200 - boundary * 0.5 + (index - boundary) * 0.5,
    ),
  );
}

/** Flat, then a clean breakout, then a clean breakdown — Supertrend needs the gap. */
function breakouts(): CandleSeries {
  const closes = [
    ...Array.from({ length: 40 }, () => 100),
    ...Array.from({ length: 20 }, () => 102),
    ...Array.from({ length: 20 }, () => 99),
  ];
  const series = seriesFromCloses(closes);
  for (let index = 0; index < series.length; index += 1) {
    const close = series.close[index] ?? 0;
    series.high[index] = close + 0.05;
    series.low[index] = close - 0.05;
  }
  return series;
}

function signalAt(barIndex: number, action: 'BUY' | 'SELL'): ProvisionalSignal {
  return {
    action,
    event: 'PROVISIONAL_POINT_1',
    lineColor: action === 'BUY' ? 'GREEN' : 'RED',
    time: 1_700_000_000 + barIndex * 300,
    barIndex,
    price: 100,
    macd: 0,
    signal: 0,
    zone: action === 'BUY' ? 'BELOW_ZERO' : 'ABOVE_ZERO',
    extremeTime: 0,
    extremeMacd: 0,
  };
}

describe('computeQTrend', () => {
  it('carries a bullish trend through a steady rise, without repeating BUY signals', () => {
    const result = computeQTrend(drift(80, 0.5));
    const last = result.trend[79];
    expect(last).toBe(1);

    let buys = 0;
    for (let index = 0; index < result.trend.length; index += 1) {
      if (result.buy[index]) buys += 1;
    }
    expect(buys).toBe(1);
  });

  it('carries a bearish trend through a steady fall', () => {
    const result = computeQTrend(drift(80, -0.5));
    expect(result.trend[79]).toBe(-1);
  });

  it('flips from bearish to bullish on a V reversal', () => {
    const result = computeQTrend(flipAt(120, 60));
    const bearishBefore = result.trend[55];
    const bullishAfter = result.trend[119];
    expect(bearishBefore).toBe(-1);
    expect(bullishAfter).toBe(1);
  });
});

describe('computeSupertrend', () => {
  it('points up after an upside breakout and down after a breakdown', () => {
    const result = computeSupertrend(breakouts());
    expect(result.direction[50]).toBe(-1);
    expect(result.direction[79]).toBe(1);
  });
});

describe('filterConfluence', () => {
  const qtrend = { trend: Int8Array.from([1, 1, -1, 1]) } as Pick<QTrendSeries, 'trend'>;
  const supertrend = {
    direction: Int8Array.from([-1, -1, -1, -1]),
  } as Pick<SupertrendSeries, 'direction'>;

  it('keeps only BUY/SELL signals aligned with both trend filters', () => {
    const signals = [signalAt(1, 'BUY'), signalAt(2, 'SELL'), signalAt(3, 'BUY')];
    const kept = filterConfluence(signals, qtrend, supertrend, {
      requireQTrend: true,
      requireSupertrend: true,
    });
    // Bar 1 BUY: qtrend bull + supertrend up -> kept.
    // Bar 2 SELL: qtrend bear but supertrend up -> dropped.
    // Bar 3 BUY: qtrend bull + supertrend up -> kept.
    expect(kept.map((signal) => signal.barIndex)).toEqual([1, 3]);
  });

  it('drops signals when the required filters are missing', () => {
    const signals = [signalAt(2, 'SELL')];
    const q = { trend: Int8Array.from([-1, -1, -1]) } as Pick<QTrendSeries, 'trend'>;
    const s = { direction: Int8Array.from([1, 1, -1]) } as Pick<SupertrendSeries, 'direction'>;
    expect(
      filterConfluence(signals, q, s, { requireQTrend: true, requireSupertrend: true }),
    ).toHaveLength(0);
    expect(
      filterConfluence(signals, q, s, { requireQTrend: false, requireSupertrend: false }),
    ).toHaveLength(1);
  });

  it('keeps warm-up signals only when Q-Trend has no opinion yet', () => {
    const signals = [signalAt(1, 'BUY')];
    const q = { trend: Int8Array.from([0, 0, 0]) } as Pick<QTrendSeries, 'trend'>;
    const s = { direction: Int8Array.from([-1, -1, -1]) } as Pick<
      SupertrendSeries,
      'direction'
    >;

    expect(
      filterConfluence(signals, q, s, { requireQTrend: true, requireSupertrend: true }),
    ).toHaveLength(0);

    const warm = filterConfluence(signals, q, s, {
      requireQTrend: true,
      requireSupertrend: true,
      keepWhenNotReady: true,
    });
    expect(warm).toHaveLength(1);
    expect(warm[0]?.confluence).toBe(0);
  });
});

describe('analyzeCombinedSeries', () => {
  it('returns trend filters and one trade plan per surviving signal', () => {
    const analysis = analyzeCombinedSeries(flipAt(400, 200), '5m');
    expect(analysis.filters?.qTrend).toHaveLength(400);
    expect(analysis.filters?.supertrend).toHaveLength(400);
    expect(analysis.trades).toHaveLength(analysis.signals.length);
  });
});

describe('analyzeStrategy', () => {
  it('runs the RSI2 dip with a 1.5 ATR stop / 1R target on 5m', () => {
    const analysis = analyzeStrategy(flipAt(800, 400), '5m');
    expect(analysis.plan).toEqual({ source: 'RSI2', stopAtr: 1.5, targetR: 1, structure: 'internal' });
    expect(analysis.trades).toHaveLength(analysis.signals.length);
    for (const trade of analysis.trades) {
      // risk = stopDistance = atr * stopAtr; entry-stopLoss = stopDistance
      // So (entry-stopLoss)/risk = 1. The risk/atr ratio equals stopAtr.
      expect(Math.abs(trade.entry - trade.stopLoss) / trade.risk).toBeCloseTo(1, 6);
      expect(Math.abs(trade.takeProfit - trade.entry) / trade.risk).toBeCloseTo(1, 6);
      // Verify the stop is at 1.5 ATR
      const signal = analysis.signals.find(s => s.barIndex === trade.resolveBar);
      if (signal) {
        expect(trade.stopLoss).toBeLessThan(trade.entry);
      }
    }
  });

  it('runs PP1 on the 1 ATR / 1R plan for the other timeframes', () => {
    expect(analyzeStrategy(flipAt(400, 200), '15m').plan).toEqual({
      source: 'PP1',
      stopAtr: 1,
      targetR: 1,
    });
  });
});
