import { describe, expect, it } from 'vitest';
import { computeTradeStats, MIN_RESOLVED_SAMPLE } from './tradeStats';
import type { TradePlan, TradeOutcome } from './types';

function plan(outcome: TradeOutcome): TradePlan {
  return {
    entry: 100,
    stopLoss: 98,
    takeProfit: 104,
    risk: 2,
    outcome,
    resolveBar: outcome === 'OPEN' ? -1 : 0,
    resultR: outcome === 'WIN' ? 2 : outcome === 'LOSS' ? -1 : 0,
  };
}

function plans(wins: number, losses: number, opens: number): TradePlan[] {
  const list: TradePlan[] = [];
  for (let index = 0; index < wins; index += 1) list.push(plan('WIN'));
  for (let index = 0; index < losses; index += 1) list.push(plan('LOSS'));
  for (let index = 0; index < opens; index += 1) list.push(plan('OPEN'));
  return list;
}

describe('computeTradeStats', () => {
  it('counts outcomes and folds open trades out of the ratios', () => {
    const stats = computeTradeStats(plans(5, 3, 2));
    expect(stats.wins).toBe(5);
    expect(stats.losses).toBe(3);
    expect(stats.open).toBe(2);
    expect(stats.resolved).toBe(8);
    // 2R / −1R payoff: win rate over resolved only.
    expect(stats.winRate).toBeCloseTo(5 / 8, 9);
    // (2·wins − losses) / resolved.
    expect(stats.expectancyR).toBeCloseTo((2 * 5 - 3) / 8, 9);
    // (2·wins) / losses.
    expect(stats.profitFactor).toBeCloseTo((2 * 5) / 3, 9);
    expect(stats.sufficientSample).toBe(false);
  });

  it('is all zeros with no sample when nothing has resolved', () => {
    const stats = computeTradeStats(plans(0, 0, 4));
    expect(stats.wins).toBe(0);
    expect(stats.losses).toBe(0);
    expect(stats.open).toBe(4);
    expect(stats.resolved).toBe(0);
    expect(stats.winRate).toBe(0);
    expect(stats.expectancyR).toBe(0);
    expect(stats.profitFactor).toBe(0);
    expect(stats.sufficientSample).toBe(false);
  });

  it('returns a zeroed stats object for an empty list', () => {
    const stats = computeTradeStats([]);
    expect(stats).toEqual({
      wins: 0,
      losses: 0,
      open: 0,
      resolved: 0,
      winRate: 0,
      expectancyR: 0,
      netExpectancyR: 0,
      costPct: 0.0005,
      profitFactor: 0,
      hasUnboundedProfitFactor: false,
      sufficientSample: false,
    });
  });

  it('reports a full-loss sample as 0% win rate and −1R expectancy', () => {
    const stats = computeTradeStats(plans(0, 3, 0));
    expect(stats.resolved).toBe(3);
    expect(stats.winRate).toBe(0);
    expect(stats.expectancyR).toBeCloseTo(-1, 9);
    // No wins, so no gross profit: profit factor floors at 0.
    expect(stats.profitFactor).toBe(0);
    expect(stats.sufficientSample).toBe(false);
  });

  it('reports a full-win sample with 0 losses as 100% win rate', () => {
    const stats = computeTradeStats(plans(4, 0, 0));
    expect(stats.resolved).toBe(4);
    expect(stats.winRate).toBe(1);
    expect(stats.expectancyR).toBeCloseTo(2, 9);
    // No losses to divide by: gross profit is unbounded, flagged for the UI.
    expect(stats.profitFactor).toBe(0);
    expect(stats.hasUnboundedProfitFactor).toBe(true);
    expect(stats.sufficientSample).toBe(false);
  });

  it('uses the plan payoff for expectancy and profit factor', () => {
    const stats = computeTradeStats(plans(5, 5, 0), 1);
    expect(stats.expectancyR).toBeCloseTo(0, 9);
    expect(stats.profitFactor).toBeCloseTo(1, 9);
  });

  it('charges round-trip cost per trade in the net expectancy', () => {
    // Fixture plans: entry 100, risk 2. At 0.05% round trip the cost is
    // 100*0.0005/2 = 0.025R per trade, so net trails gross by exactly that.
    const stats = computeTradeStats(plans(5, 3, 2));
    expect(stats.netExpectancyR).toBeCloseTo(stats.expectancyR - 0.025, 9);
    expect(computeTradeStats(plans(5, 3, 2), 2, 0).netExpectancyR).toBeCloseTo(
      stats.expectancyR,
      9,
    );
  });

  it('treats a 20-resolved sample as sufficient but 19 as not', () => {
    expect(computeTradeStats(plans(13, 7, 0)).sufficientSample).toBe(true);
    expect(computeTradeStats(plans(12, 7, 0)).sufficientSample).toBe(false);
    expect(MIN_RESOLVED_SAMPLE).toBe(20);
  });

  it('ignores open trades when judging a sufficient sample', () => {
    // 20 resolved plus a pile of still-open trades is still a real sample.
    expect(computeTradeStats(plans(13, 7, 500)).sufficientSample).toBe(true);
  });
});
