import { describe, expect, it } from 'vitest';
import { exitMarkersForWindow, hasExitAtBar } from './tradeMarkers';
import type { SignalTable } from '../data/protocol';

function makeTable(rows: { bar: number; resolve: number; outcome: number }[]): SignalTable {
  const count = rows.length;
  const table: SignalTable = {
    count,
    time: new Float64Array(count),
    barIndex: new Uint32Array(count),
    price: new Float64Array(count),
    macd: new Float64Array(count),
    signal: new Float64Array(count),
    action: new Uint8Array(count),
    zone: new Int8Array(count),
    extremeTime: new Float64Array(count),
    extremeMacd: new Float64Array(count),
    stopLoss: new Float64Array(count),
    takeProfit: new Float64Array(count),
    risk: new Float64Array(count),
    resolveBar: new Int32Array(count),
    outcome: new Int8Array(count),
    confluence: new Uint8Array(count),
  };
  rows.forEach((row, index) => {
    table.time[index] = 1_700_000_000 + row.bar * 300;
    table.barIndex[index] = row.bar;
    table.resolveBar[index] = row.resolve;
    table.outcome[index] = row.outcome;
  });
  return table;
}

/** Series time, indexed by bar. */
function barTime(bars: number): Float64Array {
  const time = new Float64Array(bars);
  for (let bar = 0; bar < bars; bar += 1) time[bar] = 1_700_000_000 + bar * 300;
  return time;
}

describe('exitMarkersForWindow', () => {
  // Signals at bars 10 (WIN, resolves 14), 20 (LOSS, resolves 25), 30 (OPEN).
  const table = makeTable([
    { bar: 10, resolve: 14, outcome: 1 },
    { bar: 20, resolve: 25, outcome: -1 },
    { bar: 30, resolve: -1, outcome: 0 },
  ]);

  it('draws one dot per trade resolved inside the window', () => {
    const markers = exitMarkersForWindow(table, barTime(40), 0, 40, 39);
    expect(markers).toHaveLength(2);
    expect(markers[0]?.color).toBe('#1FA971');
    expect(markers[0]?.shape).toBe('circle');
    expect(markers[0]?.position).toBe('inBar');
    expect(markers[0]?.size).toBe(2);
    // The dot sits on the resolve bar's time (bar 14), not the signal bar.
    expect(markers[0]?.time).toBe(1_700_000_000 + 14 * 300);
    expect(markers[1]?.color).toBe('#D94B57');
    expect(markers[1]?.time).toBe(1_700_000_000 + 25 * 300);
  });

  it('hides exits ahead of the playhead', () => {
    const markers = exitMarkersForWindow(table, barTime(40), 0, 40, 20);
    expect(markers).toHaveLength(1);
    expect(markers[0]?.color).toBe('#1FA971');
  });

  it('includes a trade entered before the window that resolves inside it', () => {
    const markers = exitMarkersForWindow(table, barTime(40), 22, 40, 39);
    expect(markers).toHaveLength(1);
    expect(markers[0]?.color).toBe('#D94B57');
  });

  it('draws nothing when no trade resolved in the window', () => {
    expect(exitMarkersForWindow(table, barTime(40), 0, 10, 39)).toHaveLength(0);
  });
});

describe('hasExitAtBar', () => {
  const table = makeTable([
    { bar: 10, resolve: 14, outcome: 1 },
    { bar: 20, resolve: 25, outcome: -1 },
    { bar: 30, resolve: -1, outcome: 0 },
  ]);

  it('finds a resolve bar', () => {
    expect(hasExitAtBar(table, 14)).toBe(true);
    expect(hasExitAtBar(table, 25)).toBe(true);
  });

  it('returns false for bars with no exit', () => {
    expect(hasExitAtBar(table, 15)).toBe(false);
    expect(hasExitAtBar(table, 10)).toBe(false);
  });
});
