import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeScalpCandidates,
  qualifyScalpProfile,
  simulateScalp,
  summarizeScalp,
  wilsonInterval,
  type FoldResult,
  type ScalpCandidate,
  type ScalpSimSettings,
} from './scalping';
import type { CandleSeries } from './types';

function series(rows: { open: number; high: number; low: number; close: number }[]): CandleSeries {
  const count = rows.length;
  const time = new Float64Array(count);
  const open = new Float64Array(count);
  const high = new Float64Array(count);
  const low = new Float64Array(count);
  const close = new Float64Array(count);
  const volume = new Float64Array(count);
  rows.forEach((row, index) => {
    time[index] = 1_700_000_000 + index * 60;
    open[index] = row.open;
    high[index] = row.high;
    low[index] = row.low;
    close[index] = row.close;
    volume[index] = 1;
  });
  return { length: count, time, open, high, low, close, volume };
}

/** Synthetic data cannot satisfy the 5m trend stack, so causality is proven on the real fixture. */
const FIXTURE = path.join(process.cwd(), 'gold-1m-1y.json');
const hasFixture = existsSync(FIXTURE);

function loadFixture(limit: number): CandleSeries {
  const rows = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
    epoch: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
  const count = Math.min(limit, rows.length);
  const time = new Float64Array(count);
  const open = new Float64Array(count);
  const high = new Float64Array(count);
  const low = new Float64Array(count);
  const close = new Float64Array(count);
  const volume = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    const row = rows[index]!;
    time[index] = row.epoch;
    open[index] = row.open;
    high[index] = row.high;
    low[index] = row.low;
    close[index] = row.close;
    volume[index] = row.volume;
  }
  return { length: count, time, open, high, low, close, volume };
}

const candidate = (barIndex: number, side: 1 | -1 = 1, atr = 1): ScalpCandidate => ({
  barIndex,
  side,
  price: 100,
  atr,
});

const settings = (overrides: Partial<ScalpSimSettings> = {}): ScalpSimSettings => ({
  stopAtr: 1,
  targetR: 1,
  exit: { kind: 'bracket' },
  costPct: 0,
  ...overrides,
});

describe.skipIf(!hasFixture)('computeScalpCandidates (gold fixture)', () => {
  const full = loadFixture(120_000);
  const prefix = {
    ...full,
    length: 80_000,
    time: full.time.subarray(0, 80_000),
    open: full.open.subarray(0, 80_000),
    high: full.high.subarray(0, 80_000),
    low: full.low.subarray(0, 80_000),
    close: full.close.subarray(0, 80_000),
    volume: full.volume.subarray(0, 80_000),
  };

  it('never looks past the signal bar (prefix causality)', () => {
    const fullEntries = computeScalpCandidates(full).filter((entry) => entry.barIndex < 80_000);
    const prefixEntries = computeScalpCandidates(prefix);
    expect(prefixEntries.length).toBeGreaterThan(0);
    expect(prefixEntries.map((entry) => entry.barIndex)).toEqual(
      fullEntries.map((entry) => entry.barIndex),
    );
  });

  it('produces well-formed entries on both sides', () => {
    const entries = computeScalpCandidates(full);
    expect(entries.length).toBeGreaterThan(50);
    expect(entries.some((entry) => entry.side === 1)).toBe(true);
    expect(entries.some((entry) => entry.side === -1)).toBe(true);
    for (const entry of entries) {
      expect(Number.isFinite(entry.atr)).toBe(true);
      expect(entry.atr).toBeGreaterThan(0);
      expect(entry.price).toBeGreaterThan(0);
    }
  });
});

describe('computeScalpCandidates (edge cases)', () => {
  it('returns nothing without enough data', () => {
    expect(computeScalpCandidates(series([]))).toEqual([]);
    expect(
      computeScalpCandidates(
        series([
          { open: 100, high: 101, low: 99, close: 100 },
          { open: 100, high: 101, low: 99, close: 100 },
          { open: 100, high: 101, low: 99, close: 100 },
        ]),
      ),
    ).toEqual([]);
  });
});

describe('simulateScalp', () => {
  const base = series([
    { open: 100, high: 100.3, low: 99.8, close: 100 },
    { open: 100, high: 100.2, low: 99.5, close: 100.1 },
    { open: 100.1, high: 101, low: 100, close: 100.9 },
  ]);

  it('fills at the next open and resolves a target hit', () => {
    const trades = simulateScalp(base, [candidate(0)], settings());
    expect(trades).toHaveLength(1);
    expect(trades[0]?.entryBar).toBe(1);
    expect(trades[0]?.outcome).toBe('WIN');
    expect(trades[0]?.grossR).toBeCloseTo(1, 9);
  });

  it('treats a bar touching stop and target as a loss', () => {
    const both = series([
      { open: 100, high: 100.2, low: 99.9, close: 100 },
      { open: 100, high: 102, low: 98, close: 101 },
    ]);
    const trades = simulateScalp(both, [candidate(0)], settings());
    expect(trades[0]?.outcome).toBe('LOSS');
    expect(trades[0]?.grossR).toBe(-1);
  });

  it('exits at the close on a time exit', () => {
    const trades = simulateScalp(base, [candidate(0)], settings({ exit: { kind: 'time', bars: 2 } }));
    expect(trades[0]?.exitBar).toBe(2);
    expect(trades[0]?.outcome).toBe('WIN');
    expect(trades[0]?.grossR).toBeCloseTo(0.9, 9);
  });

  it('moves the stop to entry after the breakeven trigger', () => {
    const be = series([
      { open: 100, high: 100.2, low: 99.9, close: 100 },
      { open: 100, high: 100.4, low: 99.9, close: 100.3 },
      { open: 100.3, high: 100.3, low: 100, close: 100 },
    ]);
    const trades = simulateScalp(be, [candidate(0)], settings({ exit: { kind: 'breakeven', triggerR: 0.3 } }));
    expect(trades[0]?.outcome).toBe('BE');
    expect(trades[0]?.grossR).toBe(0);
  });

  it('charges the round-trip cost in R', () => {
    const trades = simulateScalp(base, [candidate(0)], settings({ costPct: 0.001 }));
    expect(trades[0]?.netR).toBeCloseTo(1 - 0.1, 9);
  });

  it('rejects entries outside the session gate', () => {
    const trades = simulateScalp(base, [candidate(0)], settings({ session: () => false }));
    expect(trades).toEqual([]);
  });

  it('keeps one position at a time', () => {
    const trades = simulateScalp(base, [candidate(0), candidate(2)], settings());
    expect(trades).toHaveLength(1);
  });

  it('drops a trade still open at the slice edge', () => {
    const trades = simulateScalp(base, [candidate(0)], settings(), 2);
    expect(trades).toEqual([]);
  });

  it('sizes the stop from the candidate ATR and side', () => {
    const down = series([
      { open: 100, high: 100.2, low: 99.8, close: 100 },
      { open: 100, high: 100.1, low: 99, close: 99.2 },
      { open: 99.2, high: 99.3, low: 97.9, close: 98 },
    ]);
    const trades = simulateScalp(down, [candidate(0, -1, 2)], settings({ targetR: 1 }));
    expect(trades[0]?.stop).toBe(102);
    expect(trades[0]?.outcome).toBe('WIN');
  });
});

describe('summarizeScalp', () => {
  it('reports win rate, expectancy, profit factor and drawdown', () => {
    const trades = simulateScalp(
      series([
        { open: 100, high: 100.2, low: 99.9, close: 100 },
        { open: 100, high: 101, low: 99.9, close: 100.5 },
        { open: 100.5, high: 101, low: 99.9, close: 100.5 },
        { open: 100.5, high: 101, low: 98.9, close: 99.5 },
      ]),
      [candidate(0), candidate(2)],
      settings(),
    );
    const stats = summarizeScalp(trades);
    expect(stats.wins).toBe(1);
    expect(stats.losses).toBe(1);
    expect(stats.winRate).toBeCloseTo(0.5, 9);
    expect(stats.profitFactor).toBeCloseTo(1, 9);
    expect(stats.maxDrawdownR).toBeCloseTo(1, 9);
  });

  it('gives an empty result for no trades', () => {
    expect(summarizeScalp([])).toMatchObject({ trades: 0, winRate: 0, netExpR: 0, profitFactor: 0 });
  });
});

describe('wilsonInterval', () => {
  it('brackets the observed rate and widens on small samples', () => {
    const small = wilsonInterval(8, 10);
    const large = wilsonInterval(800, 1000);
    expect(small[0]).toBeLessThan(0.8);
    expect(small[1]).toBeGreaterThan(0.8);
    expect(large[1] - large[0]).toBeLessThan(small[1] - small[0]);
    expect(wilsonInterval(0, 0)).toEqual([0, 0]);
  });
});

describe('qualifyScalpProfile', () => {
  const fold = (overrides: Partial<FoldResult> = {}): FoldResult => ({
    label: 'fold',
    settingsKey: 'a',
    trades: 200,
    wins: 160,
    resolved: 200,
    winRate: 0.8,
    netExpR: 0.1,
    profitFactor: 1.6,
    ...overrides,
  });

  it('accepts a stable, profitable, large sample', () => {
    const result = qualifyScalpProfile([fold({ label: 'f1' }), fold({ label: 'f2' })], fold({ trades: 400, wins: 320, resolved: 400 }));
    expect(result.qualified).toBe(true);
  });

  it('rejects settings that change between folds', () => {
    const result = qualifyScalpProfile(
      [fold({ label: 'f1' }), fold({ label: 'f2', settingsKey: 'b' })],
      fold({ trades: 400 }),
    );
    expect(result.qualified).toBe(false);
    expect(result.reason).toContain('settings differ');
  });

  it('rejects a fold below the 75% win gate', () => {
    const result = qualifyScalpProfile(
      [fold({ label: 'f1', winRate: 0.74 }), fold({ label: 'f2' })],
      fold({ trades: 400 }),
    );
    expect(result.qualified).toBe(false);
    expect(result.reason).toContain('win rate');
  });

  it('rejects a negative net expectancy', () => {
    const result = qualifyScalpProfile(
      [fold({ label: 'f1', netExpR: -0.01 }), fold({ label: 'f2' })],
      fold({ trades: 400 }),
    );
    expect(result.qualified).toBe(false);
    expect(result.reason).toContain('net expectancy');
  });

  it('rejects a combined sample that is too small', () => {
    const result = qualifyScalpProfile([fold({ label: 'f1' }), fold({ label: 'f2' })], fold({ trades: 120 }));
    expect(result.qualified).toBe(false);
    expect(result.reason).toContain('combined sample');
  });
});
