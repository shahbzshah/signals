import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyzeCombinedSeries } from '../src/engine/confluence';
import { computePhilakone, type PhilakoneOptions, type PhilakoneSeries } from '../src/engine/philakone';
import { analyzeSeries } from '../src/engine/provisional';
import { computeQTrend } from '../src/engine/qtrend';
import { resampleSeries } from '../src/engine/resample';
import { computeSupertrend } from '../src/engine/supertrend';
import { buildTradePlans } from '../src/engine/tradePlan';
import { computeTradeStats } from '../src/engine/tradeStats';
import type { CandleSeries, ProvisionalSignal, Timeframe } from '../src/engine/types';
import { TIMEFRAME_SECONDS } from '../src/engine/types';

/**
 * Two questions:
 * 1. Does adding the Philakone gates to PP1/MACD help, and does PP1 help the
 *    Philakone crosses?
 * 2. Can the published dollar-per-trade claims be reproduced on our fixture?
 *
 * Run with: npx tsx scripts/validate-philakone.ts
 */

function loadCandles(filename: string): CandleSeries {
  const rows = JSON.parse(readFileSync(path.join(process.cwd(), filename), 'utf8')) as {
    epoch: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
  const length = rows.length;
  const series: CandleSeries = {
    length,
    time: new Float64Array(length),
    open: new Float64Array(length),
    high: new Float64Array(length),
    low: new Float64Array(length),
    close: new Float64Array(length),
    volume: new Float64Array(length),
  };
  rows.forEach((row, index) => {
    series.time[index] = row.epoch;
    series.open[index] = row.open;
    series.high[index] = row.high;
    series.low[index] = row.low;
    series.close[index] = row.close;
    series.volume[index] = row.volume;
  });
  return series;
}

function sliceWindow(series: CandleSeries, startSeconds: number, endSeconds: number): CandleSeries {
  let start = 0;
  let end = series.length;
  while (start < end && (series.time[start] ?? 0) < startSeconds) start += 1;
  while (end > start && (series.time[end - 1] ?? 0) >= endSeconds) end -= 1;
  const length = end - start;
  return {
    length,
    time: series.time.subarray(start, end),
    open: series.open.subarray(start, end),
    high: series.high.subarray(start, end),
    low: series.low.subarray(start, end),
    close: series.close.subarray(start, end),
    volume: series.volume.subarray(start, end),
  };
}

const RAW: Partial<PhilakoneOptions> = {
  maxDistanceFrom55: Number.POSITIVE_INFINITY,
  minSeparation813: 0,
};
const DIST: Partial<PhilakoneOptions> = { maxDistanceFrom55: 20, minSeparation813: 0 };
const FULL: Partial<PhilakoneOptions> = { maxDistanceFrom55: 20, minSeparation813: 0.75 };

function asTrades(series: CandleSeries, entries: { barIndex: number; action: 'BUY' | 'SELL'; price: number }[]) {
  const signals: ProvisionalSignal[] = entries.map((entry) => ({
    action: entry.action,
    event: 'PROVISIONAL_POINT_1',
    lineColor: entry.action === 'BUY' ? 'GREEN' : 'RED',
    time: series.time[entry.barIndex] ?? 0,
    barIndex: entry.barIndex,
    price: entry.price,
    macd: 0,
    signal: 0,
    zone: 'ABOVE_ZERO',
    extremeTime: 0,
    extremeMacd: 0,
  }));
  return buildTradePlans(series, signals);
}

function row(label: string, trades: ReturnType<typeof asTrades>) {
  const stats = computeTradeStats(trades);
  const win = stats.resolved > 0 ? `${(stats.winRate * 100).toFixed(1)}%` : '—';
  const pf = stats.hasUnboundedProfitFactor ? '∞' : stats.profitFactor.toFixed(2);
  console.log(
    `${label.padEnd(34)} n=${String(trades.length).padStart(4)} win=${win.padStart(6)} expR=${stats.expectancyR
      .toFixed(2)
      .padStart(6)} pf=${pf.padStart(5)}`,
  );
}

// Price-state gates at an arbitrary bar, mirroring the Pine conditions.
function gatesAt(phil: PhilakoneSeries, series: CandleSeries, bar: number, action: 'BUY' | 'SELL') {
  const buy = action === 'BUY';
  const ma8 = phil.ma8[bar] ?? 0;
  const ma13 = phil.ma13[bar] ?? 0;
  const ma21 = phil.ma21[bar] ?? 0;
  const ma55 = phil.ma55[bar] ?? 0;
  const close = series.close[bar] ?? 0;
  const alignment = buy ? ma8 > ma13 && ma21 > ma55 : ma8 < ma13 && ma21 < ma55;
  const stacked = buy ? ma8 > ma13 && ma13 > ma21 && ma21 > ma55 : ma8 < ma13 && ma13 < ma21 && ma21 < ma55;
  const near = Math.abs(close - ma55) <= 20;
  const separated = Math.abs(ma8 - ma13) >= 0.75;
  const side = buy ? close > ma55 : close < ma55;
  return { alignment, stacked, near, separated, side };
}

function regimeStates(phil: PhilakoneSeries, bars: number): Int8Array {
  const state = new Int8Array(bars);
  let current: 1 | -1 | 0 = 0;
  let next = 0;
  for (let bar = 0; bar < bars; bar += 1) {
    while (next < phil.signals.length && (phil.signals[next]?.barIndex ?? bars) <= bar) {
      current = phil.signals[next]?.action === 'BUY' ? 1 : -1;
      next += 1;
    }
    state[bar] = current;
  }
  return state;
}

const oneMinute = loadCandles('gold-1m-1y.json');
const start = Date.UTC(2026, 1, 24) / 1000;
const end = Date.UTC(2026, 9, 31) / 1000;
const fifteenFull = resampleSeries(oneMinute, TIMEFRAME_SECONDS['15m']);
const window = sliceWindow(fifteenFull, start, end);
console.log(
  `matching window: ${window.length} 15m bars, ${new Date((window.time[0] ?? 0) * 1000).toISOString().slice(0, 10)} → ${new Date(
    (window.time[window.length - 1] ?? 0) * 1000,
  )
    .toISOString()
    .slice(0, 10)} (published test was 24 Feb – 10 Nov)`,
);

const philRaw = computePhilakone(window, RAW);
const philDist = computePhilakone(window, DIST);
const philFull = computePhilakone(window, FULL);
const rawSignals = analyzeSeries(window, '15m').signals;
const regime = regimeStates(philFull, window.length);
const qtrend = computeQTrend(window);
const supertrend = computeSupertrend(window);
const alignedWithApp = (bar: number, action: 'BUY' | 'SELL') =>
  (qtrend.trend[bar] ?? 0) === (action === 'BUY' ? 1 : -1) &&
  (supertrend.direction[bar] ?? 0) === (action === 'BUY' ? -1 : 1);
const triangleWithin = (bar: number, action: 'BUY' | 'SELL') =>
  philFull.signals.some(
    (signal) => signal.action === action && Math.abs(signal.barIndex - bar) <= 1,
  );

console.log('\n=== signal counts vs their claims ===');
console.log(`raw crosses:        ours ${philRaw.signals.length}   / their 278`);
console.log(`+ $20:              ours ${philDist.signals.length}   / their 213`);
console.log(`+ $20 + $0.75:      ours ${philFull.signals.length}   / their 190`);
console.log(`PP1 raw (15m):      ours ${rawSignals.length}`);

console.log('\n=== combine Philakone with PP1 (1 ATR / 2R plan) ===');
row('PP1 raw', asTrades(window, rawSignals.map((s) => ({ barIndex: s.barIndex, action: s.action, price: s.price }))));
const pp1Variants: [string, (signal: ProvisionalSignal) => boolean][] = [
  ['PP1 + 8/13 & 21/55', (s) => gatesAt(philFull, window, s.barIndex, s.action).alignment],
  ['PP1 + stacked 8>13>21>55', (s) => gatesAt(philFull, window, s.barIndex, s.action).stacked],
  ['PP1 + aligned + near55', (s) => {
    const g = gatesAt(philFull, window, s.barIndex, s.action);
    return g.alignment && g.near;
  }],
  ['PP1 + aligned + near + sep', (s) => {
    const g = gatesAt(philFull, window, s.barIndex, s.action);
    return g.alignment && g.near && g.separated;
  }],
  ['PP1 + aligned + side of 55', (s) => {
    const g = gatesAt(philFull, window, s.barIndex, s.action);
    return g.alignment && g.side;
  }],
  ['PP1 + Philakone regime', (s) => (regime[s.barIndex] ?? 0) === (s.action === 'BUY' ? 1 : -1)],
  ['PP1 + Philakone regime + QT/ST', (s) =>
    (regime[s.barIndex] ?? 0) === (s.action === 'BUY' ? 1 : -1) &&
    alignedWithApp(s.barIndex, s.action)],
  ['PP1 + triangle within ±1 bar', (s) => triangleWithin(s.barIndex, s.action)],
];
for (const [label, keep] of pp1Variants) {
  row(
    label,
    asTrades(
      window,
      rawSignals.filter(keep).map((s) => ({ barIndex: s.barIndex, action: s.action, price: s.price })),
    ),
  );
}
const appCombined = analyzeCombinedSeries(window, '15m');
row('PP1 + QTrend + Supertrend (app)', appCombined.trades);

console.log('\n=== combine Philakone crosses with MACD and the app trend filter ===');
const macd = analyzeSeries(window, '15m');
for (const [name, phil] of [
  ['raw', philRaw],
  ['+ $20', philDist],
  ['+ $20 + $0.75', philFull],
] as const) {
  const base = phil.signals.map((s) => ({ barIndex: s.barIndex, action: s.action, price: s.price }));
  row(`${name} crosses`, asTrades(window, base));
  row(
    `${name} + MACD>signal side`,
    asTrades(
      window,
      base.filter((entry) => {
        const bar = entry.barIndex;
        const value = macd.macd[bar] ?? 0;
        const line = macd.signal[bar] ?? 0;
        return entry.action === 'BUY' ? value > line : value < line;
      }),
    ),
  );
  row(
    `${name} + MACD zero side`,
    asTrades(
      window,
      base.filter((entry) => {
        const value = macd.macd[entry.barIndex] ?? 0;
        return entry.action === 'BUY' ? value > 0 : value < 0;
      }),
    ),
  );
  row(
    `${name} + QTrend/ST aligned`,
    asTrades(
      window,
      base.filter((entry) => alignedWithApp(entry.barIndex, entry.action)),
    ),
  );
}
row(
  '+ $20 + $0.75 + all three',
  asTrades(
    window,
    philFull.signals
      .filter((entry) => {
        const value = macd.macd[entry.barIndex] ?? 0;
        const line = macd.signal[entry.barIndex] ?? 0;
        const macdOk = entry.action === 'BUY' ? value > line : value < line;
        return macdOk && alignedWithApp(entry.barIndex, entry.action);
      })
      .map((s) => ({ barIndex: s.barIndex, action: s.action, price: s.price })),
  ),
);

// ---------------------------------------------------------------------------
// Swing exit: hold each triangle until the next opposite triangle (the
// simplest reading of a cross-to-cross swing strategy, and the one that would
// make the published win-rate and $/trade internally consistent).
// ---------------------------------------------------------------------------

interface FlipResult {
  triangles: number;
  trades: number;
  wins: number;
  winRate: number;
  avg: number;
  total: number;
}

function flipExit(signals: { barIndex: number; action: 'BUY' | 'SELL'; price: number }[]): FlipResult {
  let direction: 0 | 1 | -1 = 0;
  let entry = 0;
  let trades = 0;
  let wins = 0;
  let total = 0;
  for (const signal of signals) {
    const next = signal.action === 'BUY' ? 1 : -1;
    if (direction === 0) {
      direction = next;
      entry = signal.price;
      continue;
    }
    if (next === direction) continue; // same-direction duplicate, still in
    const pnl = (signal.price - entry) * direction;
    trades += 1;
    total += pnl;
    if (pnl > 0) wins += 1;
    entry = signal.price;
    direction = next;
  }
  return {
    triangles: signals.length,
    trades,
    wins,
    winRate: trades ? wins / trades : 0,
    avg: trades ? total / trades : 0,
    total,
  };
}

console.log('\n=== swing exit: hold until the opposite triangle ===');
for (const [name, phil, claimWin, claimAvg, claimTotal] of [
  ['raw', philRaw, NaN, NaN, NaN],
  ['+ $20', philDist, 0.36, 7.42, NaN],
  ['+ $20 + $0.75', philFull, 0.411, 9.74, 1421.96],
] as const) {
  const result = flipExit(phil.signals);
  console.log(
    `${name.padEnd(15)} triangles=${String(result.triangles).padStart(3)} flips=${String(
      result.trades,
    ).padStart(3)} win=${(result.winRate * 100).toFixed(1).padStart(5)}% avg=$${result.avg
      .toFixed(2)
      .padStart(6)} total=$${result.total.toFixed(0).padStart(6)}${
      Number.isNaN(claimWin)
        ? ''
        : `   claim: ${(claimWin * 100).toFixed(1)}% / $${claimAvg}${Number.isNaN(claimTotal) ? '' : ` / $${claimTotal}`}`
    }`,
  );
}

// ---------------------------------------------------------------------------
// Dollar exits: no ATR, fixed $ stop / $ target, horizon in bars, first touch.
// ---------------------------------------------------------------------------

interface DollarResult {
  count: number;
  wins: number;
  losses: number;
  open: number;
  resolved: number;
  winRate: number;
  avg: number;
  total: number;
}

/**
 * Fixed $ stop / $ target, first touch wins, stop checked first. Trades that
 * touch neither by the horizon stay OPEN and are excluded from the ratios,
 * matching how the published claim's $/trade is reported (and the app's rail).
 */
function dollarExit(
  series: CandleSeries,
  signals: { barIndex: number; action: 'BUY' | 'SELL'; price: number }[],
  stopDollars: number,
  targetDollars: number,
  horizon: number,
): DollarResult {
  let wins = 0;
  let losses = 0;
  let open = 0;
  for (const signal of signals) {
    const buy = signal.action === 'BUY';
    const entry = signal.price;
    const stop = buy ? entry - stopDollars : entry + stopDollars;
    const target = buy ? entry + targetDollars : entry - targetDollars;
    const last = Math.min(series.length - 1, signal.barIndex + horizon);
    let resolved: 'win' | 'loss' | null = null;
    for (let bar = signal.barIndex + 1; bar <= last; bar += 1) {
      const high = series.high[bar] ?? 0;
      const low = series.low[bar] ?? 0;
      const stopHit = buy ? low <= stop : high >= stop;
      const targetHit = buy ? high >= target : low <= target;
      if (stopHit) {
        resolved = 'loss';
        break;
      }
      if (targetHit) {
        resolved = 'win';
        break;
      }
    }
    if (resolved === 'win') wins += 1;
    else if (resolved === 'loss') losses += 1;
    else open += 1;
  }
  const resolved = wins + losses;
  const total = wins * targetDollars - losses * stopDollars;
  return {
    count: signals.length,
    wins,
    losses,
    open,
    resolved,
    winRate: resolved ? wins / resolved : 0,
    avg: resolved ? total / resolved : 0,
    total,
  };
}

console.log('\n=== dollar-exit grid on the matching window (open trades excluded) ===');
for (const [name, phil] of [
  ['+ $20', philDist],
  ['+ $20 + $0.75', philFull],
] as const) {
  console.log(`\n${name} (n=${phil.signals.length})`);
  for (const horizon of [16, 24, 48]) {
    for (const [stop, target] of [
      [9, 9],
      [9, 18],
      [9, 27],
      [9, 36.5],
      [8, 32],
      [10, 20],
      [6, 24],
    ] as const) {
      const result = dollarExit(window, phil.signals, stop, target, horizon);
      console.log(
        `  ${String((horizon * 15) / 60).padStart(2)}h  $${stop}/$${target}: win=${(result.winRate * 100)
          .toFixed(1)
          .padStart(5)}% res=${String(result.resolved).padStart(3)} open=${String(result.open).padStart(
          2,
        )} avg=$${result.avg.toFixed(2).padStart(7)} total=$${result.total.toFixed(0).padStart(6)}`,
      );
    }
  }
}

console.log('\n=== best grid match to the published claims ===');
interface Match {
  stop: number;
  target: number;
  horizon: number;
  result: DollarResult;
  error: number;
}
for (const [name, phil, claimWin, claimAvg] of [
  ['+ $20', philDist, 0.36, 7.42],
  ['+ $20 + $0.75', philFull, 0.411, 9.74],
] as const) {
  const matches: Match[] = [];
  for (const horizon of [8, 12, 16, 24, 32, 48, 64]) {
    for (const stop of [4, 5, 6, 7, 8, 9, 10, 12, 15, 20]) {
      for (const target of [5, 7.5, 10, 12, 15, 18, 20, 25, 30, 36.5, 40]) {
        const result = dollarExit(window, phil.signals, stop, target, horizon);
        const error = ((result.winRate - claimWin) * 100) ** 2 + (result.avg - claimAvg) ** 2;
        matches.push({ stop, target, horizon, result, error });
      }
    }
  }
  matches.sort((a, b) => a.error - b.error);
  console.log(`\n${name}: claimed ${(claimWin * 100).toFixed(1)}% / $${claimAvg}/trade`);
  for (const match of matches.slice(0, 6)) {
    console.log(
      `  ${match.horizon} bars  $${match.stop} stop / $${match.target} target: win=${(
        match.result.winRate * 100
      ).toFixed(1)}% res=${match.result.resolved}/${match.result.count} avg=$${match.result.avg.toFixed(
        2,
      )} total=$${match.result.total.toFixed(0)}`,
    );
  }
}

// Average excursion: does the implied ~$36 win / ~$9 loss match the price path?
console.log('\n=== excursion over 24 bars ===');
for (const [name, phil] of [
  ['raw', philRaw],
  ['+ $20', philDist],
  ['+ $20 + $0.75', philFull],
] as const) {
  let favorable = 0;
  let adverse = 0;
  let count = 0;
  for (const signal of phil.signals) {
    const buy = signal.action === 'BUY';
    const entry = signal.price;
    let mfe = 0;
    let mae = 0;
    const last = Math.min(window.length - 1, signal.barIndex + 24);
    for (let bar = signal.barIndex + 1; bar <= last; bar += 1) {
      const high = window.high[bar] ?? entry;
      const low = window.low[bar] ?? entry;
      mfe = Math.max(mfe, buy ? high - entry : entry - low);
      mae = Math.max(mae, buy ? entry - low : high - entry);
    }
    favorable += mfe;
    adverse += mae;
    count += 1;
  }
  console.log(
    `${name.padEnd(15)} n=${String(count).padStart(3)} avg MFE=$${(favorable / count).toFixed(2)} avg MAE=$${(adverse / count).toFixed(2)}`,
  );
}

// ---------------------------------------------------------------------------
// Trailing exit: fixed initial $ stop, no target, trail the extreme. This is
// the other plausible way to get a ~4:1 avg win / avg loss with ~41% wins.
// ---------------------------------------------------------------------------

interface TrailResult {
  count: number;
  resolved: number;
  open: number;
  wins: number;
  winRate: number;
  avg: number;
  total: number;
}

function trailingExit(
  series: CandleSeries,
  signals: { barIndex: number; action: 'BUY' | 'SELL'; price: number }[],
  stopDollars: number,
  trailDollars: number,
  horizon: number,
): TrailResult {
  let resolved = 0;
  let open = 0;
  let wins = 0;
  let total = 0;
  for (const signal of signals) {
    const buy = signal.action === 'BUY';
    const entry = signal.price;
    let stop = buy ? entry - stopDollars : entry + stopDollars;
    const last = Math.min(series.length - 1, signal.barIndex + horizon);
    let result: number | null = null;
    for (let bar = signal.barIndex + 1; bar <= last; bar += 1) {
      const high = series.high[bar] ?? entry;
      const low = series.low[bar] ?? entry;
      // Prior-bar stop first, then trail on this bar's extreme.
      if (buy ? low <= stop : high >= stop) {
        result = (stop - entry) * (buy ? 1 : -1);
        break;
      }
      stop = buy ? Math.max(stop, high - trailDollars) : Math.min(stop, low + trailDollars);
    }
    if (result === null) {
      open += 1;
      continue;
    }
    resolved += 1;
    total += result;
    if (result > 0) wins += 1;
  }
  return {
    count: signals.length,
    resolved,
    open,
    wins,
    winRate: resolved ? wins / resolved : 0,
    avg: resolved ? total / resolved : 0,
    total,
  };
}

console.log('\n=== trailing exit (no target) ===');
for (const [name, phil] of [
  ['+ $20', philDist],
  ['+ $20 + $0.75', philFull],
] as const) {
  console.log(`\n${name} (n=${phil.signals.length})`);
  for (const horizon of [24, 48, 64]) {
    for (const [stop, trail] of [
      [9, 9],
      [9, 12],
      [9, 15],
      [12, 12],
      [15, 15],
    ] as const) {
      const result = trailingExit(window, phil.signals, stop, trail, horizon);
      console.log(
        `  ${String((horizon * 15) / 60).padStart(2)}h  $${stop} stop / $${trail} trail: win=${(
          result.winRate * 100
        ).toFixed(1).padStart(5)}% res=${String(result.resolved).padStart(3)} avg=$${result.avg
          .toFixed(2)
          .padStart(7)} total=$${result.total.toFixed(0).padStart(6)}`,
      );
    }
  }
}
