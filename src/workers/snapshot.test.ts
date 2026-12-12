import { describe, expect, it } from 'vitest';
import { buildSignalTable, buildSnapshot } from './snapshot';
import { DEFAULT_ENGINE_OPTIONS, type AnalysisResult, type CandleSeries } from '../engine/types';

function fakeAnalysis(): AnalysisResult {
  const bars = 3;
  return {
    timeframe: '5m',
    options: DEFAULT_ENGINE_OPTIONS,
    bars,
    macd: new Float64Array([0, 1, 2]),
    signal: new Float64Array([0, 0.5, 1.5]),
    signals: [
      {
        action: 'BUY',
        event: 'PROVISIONAL_POINT_1',
        lineColor: 'GREEN',
        time: 120,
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
        time: 180,
        barIndex: 2,
        price: 99,
        macd: 2,
        signal: 1.5,
        zone: 'ABOVE_ZERO',
        extremeTime: 180,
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
        entry: 99,
        stopLoss: 102,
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

function fakeSeries(): CandleSeries {
  return {
    length: 3,
    time: new Float64Array([0, 60, 120]),
    open: new Float64Array([100, 100, 101]),
    high: new Float64Array([101, 102, 103]),
    low: new Float64Array([99, 99, 100]),
    close: new Float64Array([100, 101, 102]),
    volume: new Float64Array([1, 2, 3]),
  };
}

describe('buildSignalTable', () => {
  it('copies every column to its own field', () => {
    const table = buildSignalTable(fakeAnalysis());
    expect(table.count).toBe(2);
    expect(table.action[0]).toBe(1);
    expect(table.action[1]).toBe(0);
    expect(table.zone[0]).toBe(-1);
    expect(table.zone[1]).toBe(1);
    expect(table.time[0]).toBe(120);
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
  it('falls back to the timeframe plan and carries series and stats through', () => {
    const snapshot = buildSnapshot('5m', fakeSeries(), fakeAnalysis(), { fetch: 4, resample: 5 }, 42);
    expect(snapshot.plan.source).toBe('RSI2');
    expect(snapshot.sourceBars).toBe(42);
    expect(snapshot.bars).toBe(3);
    expect(snapshot.close[1]).toBe(101);
    expect(snapshot.stats.wins).toBe(1);
    expect(snapshot.stats.open).toBe(1);
    expect(snapshot.timing.fetch).toBe(4);
    expect(snapshot.timing.resample).toBe(5);
    expect(snapshot.filters.qTrend).toHaveLength(3);
  });
});
