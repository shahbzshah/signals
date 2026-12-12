import { describe, expect, it } from 'vitest';
import { loadCandles } from '../../tests/helpers/candles';
import { analyzeStrategy } from './confluence';
import { computeInternalStructure } from './marketStructure';
import { computeTradeStats } from './tradeStats';

// The 5m gold fixture is the ground-truth 5m series (resample.test.ts proves
// the 1m→5m resample reproduces it), so this matches the live 5m path.
describe('5m live plan with internal structure — gold-5m-1y.json', () => {
  const series = loadCandles('gold-5m-1y.json');
  const analysis = analyzeStrategy(series, '5m');
  const structure = computeInternalStructure(series);

  it('uses the RSI2 entry with the internal structure filter', () => {
    expect(analysis.plan).toEqual({ source: 'RSI2', stopAtr: 1.5, targetR: 1, structure: 'internal' });
  });

  it('keeps 119 signals, each agreeing with the structure at its bar', () => {
    expect(analysis.signals).toHaveLength(119);
    for (const signal of analysis.signals) {
      expect(structure[signal.barIndex]).toBe(signal.action === 'BUY' ? 1 : -1);
    }
  });

  it('reproduces the research result: 61% wins, about +0.23R per trade', () => {
    const stats = computeTradeStats(analysis.trades, 1);
    expect(stats.winRate).toBeCloseTo(0.613, 2);
    expect(stats.expectancyR).toBeCloseTo(0.23, 2);
  });
});
