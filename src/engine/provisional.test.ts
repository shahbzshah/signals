import { describe, expect, it } from 'vitest';
import { runStateMachine } from './provisional';

function run(macd: number[], signal: number[], firstPerZoneOnly = false) {
  const time = macd.map((_, index) => 1_700_000_000 + index * 300);
  const close = macd.map(() => 4_000);
  return runStateMachine({ time, close, macd, signal }, { firstPerZoneOnly });
}

describe('Provisional Point 1 state machine', () => {
  it('emits BUY only on a new lower green extreme below zero', () => {
    const result = run(
      [-3, -2.5, -1.5, -2.3, -1.9],
      [-2, -2, -2, -2, -2],
    );

    expect(result.signals.map((signal) => signal.action)).toEqual(['BUY', 'BUY']);
    expect(result.signals[0]?.macd).toBe(-1.5);
    expect(result.signals[1]?.macd).toBe(-1.9);
    expect(result.signals[1]?.extremeMacd).toBe(-1.9);
    expect(result.signals[0]?.zone).toBe('BELOW_ZERO');
  });

  it('suppresses the second signal in a zone when firstPerZoneOnly is enabled', () => {
    const macd = [-3, -2.5, -1.5, -2.3, -1.9];
    const signal = [-2, -2, -2, -2, -2];

    expect(run(macd, signal).signals).toHaveLength(2);
    expect(run(macd, signal, true).signals).toHaveLength(1);
  });

  it('emits SELL only on a new higher red extreme above zero', () => {
    const result = run(
      [3, 2.5, 1.5, 2.3, 1.9],
      [2, 2, 2, 2, 2],
    );

    expect(result.signals.map((signal) => signal.action)).toEqual(['SELL', 'SELL']);
    expect(result.signals[0]?.macd).toBe(1.5);
    expect(result.signals[1]?.macd).toBe(1.9);
    expect(result.signals[0]?.zone).toBe('ABOVE_ZERO');
  });

  it('does not track green crosses above zero or red crosses below zero', () => {
    const result = run(
      [3, 2.5, 1.5, 2.3, 1.9],
      [2, 2, 2, 2, 2],
    );

    const buys = result.signals.filter((signal) => signal.action === 'BUY');
    expect(buys).toHaveLength(0);
  });

  it('waits for the eighth consecutive opposite bar before confirming a zero-line break', () => {
    const macd = [-3, -3, 1, 1, 1, 1, 1, 1, 1, 1];
    const signal = macd.map(() => -100);
    const result = run(macd, signal);

    expect(result.zone.confirmedSide[1]).toBe(-1);
    expect(result.zone.confirmedSide[8]).toBe(-1);
    expect(result.zone.pendingSide[8]).toBe(1);
    expect(result.zone.pendingBars[8]).toBe(7);

    expect(result.zone.confirmedSide[9]).toBe(1);
    expect(result.zone.pendingBars[9]).toBe(0);
    expect(result.zone.pendingSide[9]).toBe(0);
  });

  it('discards a pending breakout when price returns to the confirmed side', () => {
    const macd = [-3, -3, 1, 1, -3];
    const signal = macd.map(() => -100);
    const result = run(macd, signal);

    expect(result.zone.confirmedSide[2]).toBe(-1);
    expect(result.zone.pendingBars[3]).toBe(2);
    expect(result.zone.confirmedSide[4]).toBe(-1);
    expect(result.zone.pendingBars[4]).toBe(0);
    expect(result.zone.pendingSide[4]).toBe(0);
  });

  it('promotes buffered crossings into the newly confirmed zone', () => {
    const macd = [-3, -3, 6, 1.5, 3, 3, 3, 3, 3, 3];
    const signal = [5, 5, 5, 2, 2, 2, 2, 2, 2, 2];
    const result = run(macd, signal);

    expect(result.zone.confirmedSide[9]).toBe(1);
    expect(result.zone.extremeValue[9]).toBe(1.5);
    expect(result.zone.extremeTime[9]).toBe(1_700_000_000 + 3 * 300);
  });
});
