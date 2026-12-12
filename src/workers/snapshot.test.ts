import { describe, expect, it } from 'vitest';
import { buildSignalTable, buildSnapshot, confirmSignals } from './snapshot';
import { DEFAULT_ENGINE_OPTIONS, type AnalysisResult, type CandleSeries } from '../engine/types';

/** 5 bars, so index 4 is still forming and only 0..3 are closed. */
function fakeSeries(): CandleSeries {
  return {
    length: 5,
    time: new Float64Array([0, 60, 120, 180, 240]),
    open: new Float64Array([99, 100, 101, 102, 103]),
    high: new Float64Array([101, 102, 103, 104, 105]),
    low: new Float64Array([98, 99, 100, 101, 102]),
    close: new Float64Array([100, 101, 102, 103, 104]),
    volume: new Float64Array([1, 2, 3, 4, 5]),
  };
}

function fakeAnalysis(): AnalysisResult {
  const bars = 5;
  return {
    timeframe: '5m',
    options: DEFAULT_ENGINE_OPTIONS,
    bars,
    macd: new Float64Array([0, 1, 2, 3, 4]),
    signal: new Float64Array([0, 0.5, 1.5, 2.5, 3.5]),
    signals: [
      {
        action: 'BUY',
        event: 'PROVISIONAL_POINT_1',
        lineColor: 'GREEN',
        time: 60,
        barIndex: 1,
        price: 101,
        macd: 1,
        signal: 0.5,
        zone: 'BELOW_ZERO',
        extremeTime: 60,
        extremeMacd: -2,
        confluence: 1,
      },
      {
        action: 'SELL',
        event: 'PROVISIONAL_POINT_1',
        lineColor: 'RED',
        time: 120,
        barIndex: 2,
        price: 102,
        macd: 2,
        signal: 1.5,
        zone: 'ABOVE_ZERO',
        extremeTime: 120,
        extremeMacd: 3,
      },
    ],
    trades: [
      {
        entry: 101,
        stopLoss: 98,
        takeProfit: 104,
        risk: 3,
        outcome: 'WIN',
        resolveBar: 2,
        resultR: 1,
      },
      {
        entry: 102,
        stopLoss: 105,
        takeProfit: 96,
        risk: 3,
        outcome: 'OPEN',
        resolveBar: -1,
        resultR: 0,
      },
    ],
    zone: {
      confirmedSide: new Int8Array(bars),
      pendingSide: new Int8Array(bars),
      pendingBars: new Uint8Array(bars),
      extremeValue: new Float64Array(bars),
      extremeTime: new Float64Array(bars),
    },
    timingMs: { macd: 1, state: 2, total: 3 },
  };
}

describe('confirmSignals', () => {
  it('keeps signals confirmed on a closed bar with matching fields', () => {
    const result = confirmSignals(fakeAnalysis(), fakeSeries());
    expect(result.signals).toHaveLength(2);
    expect(result.dropped).toBe(0);
  });

  it('drops a signal that is still on the forming bar', () => {
    const analysis = fakeAnalysis();
    analysis.signals[1] = { ...analysis.signals[1]!, barIndex: 4, time: 240, price: 104 };
    analysis.trades[1] = { ...analysis.trades[1]!, entry: 104 };
    const result = confirmSignals(analysis, fakeSeries());
    expect(result.signals).toHaveLength(1);
    expect(result.signals[0]?.barIndex).toBe(1);
    expect(result.dropped).toBe(1);
  });

  it('drops a signal whose price does not match its bar', () => {
    const analysis = fakeAnalysis();
    analysis.signals[0] = { ...analysis.signals[0]!, price: 105 };
    analysis.trades[0] = {
      entry: 105,
      stopLoss: 102,
      takeProfit: 108,
      risk: 3,
      outcome: 'WIN',
      resolveBar: 2,
      resultR: 1,
    };
    const result = confirmSignals(analysis, fakeSeries());
    expect(result.signals).toHaveLength(1);
    expect(result.dropped).toBe(1);
  });

  it('drops a signal whose timestamp does not match its bar', () => {
    const analysis = fakeAnalysis();
    analysis.signals[0] = { ...analysis.signals[0]!, time: 999 };
    expect(confirmSignals(analysis, fakeSeries()).signals).toHaveLength(1);
  });

  it('drops a trade plan with the stop on the wrong side', () => {
    const analysis = fakeAnalysis();
    analysis.trades[0] = { ...analysis.trades[0]!, stopLoss: 104, takeProfit: 98 };
    expect(confirmSignals(analysis, fakeSeries()).signals).toHaveLength(1);
  });

  it('drops a signal whose outcome contradicts its resolve bar', () => {
    const analysis = fakeAnalysis();
    analysis.trades[0] = { ...analysis.trades[0]!, outcome: 'OPEN', resolveBar: 2 };
    expect(confirmSignals(analysis, fakeSeries()).signals).toHaveLength(1);
  });
});

describe('buildSignalTable', () => {
  it('copies every column to its own field', () => {
    const analysis = fakeAnalysis();
    const table = buildSignalTable(analysis.signals, analysis.trades);
    expect(table.count).toBe(2);
    expect(table.action[0]).toBe(1);
    expect(table.action[1]).toBe(0);
    expect(table.zone[0]).toBe(-1);
    expect(table.zone[1]).toBe(1);
    expect(table.time[0]).toBe(60);
    expect(table.barIndex[1]).toBe(2);
    expect(table.extremeTime[0]).toBe(60);
    expect(table.extremeMacd[0]).toBe(-2);
    expect(table.stopLoss[0]).toBe(98);
    expect(table.takeProfit[0]).toBe(104);
    expect(table.risk[0]).toBe(3);
    expect(table.resolveBar[0]).toBe(2);
    expect(table.outcome[0]).toBe(1);
    expect(table.confluence[0]).toBe(1);
    expect(table.confluence[1]).toBe(0);
  });
});

describe('buildSnapshot', () => {
  it('carries only confirmed signals into the table and stats', () => {
    const analysis = fakeAnalysis();
    analysis.signals[1] = { ...analysis.signals[1]!, barIndex: 4, time: 240, price: 104 };
    analysis.trades[1] = { ...analysis.trades[1]!, entry: 104 };

    const snapshot = buildSnapshot('5m', fakeSeries(), analysis, { fetch: 4, resample: 5 }, 42);
    expect(snapshot.plan.source).toBe('RSI2');
    expect(snapshot.sourceBars).toBe(42);
    expect(snapshot.bars).toBe(5);
    expect(snapshot.signals.count).toBe(1);
    expect(snapshot.stats.wins).toBe(1);
    expect(snapshot.stats.open).toBe(0);
    expect(snapshot.timing.fetch).toBe(4);
    expect(snapshot.filters.qTrend).toHaveLength(5);
  });
});
