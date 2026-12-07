import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyzeCombinedSeries } from '../src/engine/confluence';
import { computePhilakone, type PhilakoneOptions } from '../src/engine/philakone';
import { resampleSeries } from '../src/engine/resample';
import { buildTradePlans } from '../src/engine/tradePlan';
import { computeTradeStats } from '../src/engine/tradeStats';
import type { CandleSeries, ProvisionalSignal, Timeframe } from '../src/engine/types';
import { TIMEFRAME_SECONDS } from '../src/engine/types';

/**
 * Backtest the Philakone 55 EMA strategy against the app's fixed plan:
 * entry at signal close, stop 1 ATR(14), target 2R, first touch wins.
 * The 2R / −1R payoff breaks even at 33.3%.
 *
 * Run with: npx tsx scripts/backtest-philakone.ts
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

function sliceLast(series: CandleSeries, count: number): CandleSeries {
  const start = Math.max(0, series.length - count);
  const length = series.length - start;
  return {
    length,
    time: series.time.subarray(start),
    open: series.open.subarray(start),
    high: series.high.subarray(start),
    low: series.low.subarray(start),
    close: series.close.subarray(start),
    volume: series.volume.subarray(start),
  };
}

const RAW: Partial<PhilakoneOptions> = {
  maxDistanceFrom55: Number.POSITIVE_INFINITY,
  minSeparation813: 0,
};
const DIST: Partial<PhilakoneOptions> = { maxDistanceFrom55: 20, minSeparation813: 0 };
const FULL: Partial<PhilakoneOptions> = { maxDistanceFrom55: 20, minSeparation813: 0.75 };

function tradesFor(series: CandleSeries, options: Partial<PhilakoneOptions>) {
  const result = computePhilakone(series, options);
  const signals: ProvisionalSignal[] = result.signals.map((signal) => ({
    action: signal.action,
    event: 'PROVISIONAL_POINT_1',
    lineColor: signal.action === 'BUY' ? 'GREEN' : 'RED',
    time: series.time[signal.barIndex] ?? 0,
    barIndex: signal.barIndex,
    price: signal.price,
    macd: 0,
    signal: 0,
    zone: 'ABOVE_ZERO',
    extremeTime: 0,
    extremeMacd: 0,
  }));
  return buildTradePlans(series, signals);
}

function line(label: string, trades: ReturnType<typeof tradesFor>) {
  const stats = computeTradeStats(trades);
  const win = stats.resolved > 0 ? `${(stats.winRate * 100).toFixed(1)}%` : '—';
  const pf = stats.hasUnboundedProfitFactor ? '∞' : stats.profitFactor.toFixed(2);
  console.log(
    `${label.padEnd(26)} n=${String(trades.length).padStart(5)} res=${String(
      stats.resolved,
    ).padStart(5)} win=${win.padStart(6)} expR=${stats.expectancyR.toFixed(2).padStart(6)} pf=${pf.padStart(5)} open=${stats.open}`,
  );
}

const oneMinute = loadCandles('gold-1m-1y.json');
console.log(`fixture: ${oneMinute.length} 1m bars, 2025-11-02 → 2026-10-30 UTC`);

for (const timeframe of ['5m', '15m', '1h'] as Timeframe[]) {
  const full = resampleSeries(oneMinute, TIMEFRAME_SECONDS[timeframe]);
  console.log(`\n=== ${timeframe} · full year (${full.length} bars) ===`);
  line('21/55 raw', tradesFor(full, RAW));
  line('+ $20 from 55', tradesFor(full, DIST));
  line('+ $20 + $0.75 8/13', tradesFor(full, FULL));
  const combined = analyzeCombinedSeries(full, timeframe);
  line('app: PP1 + QT/ST', combined.trades);

  // The live feed seeds 5,000 1m bars: 1,000 5m / 333 15m / 83 1h bars.
  const liveBars = Math.floor(5000 / (TIMEFRAME_SECONDS[timeframe] / 60));
  const live = sliceLast(full, liveBars);
  console.log(`--- ${timeframe} live-start proxy (${live.length} bars) ---`);
  line('21/55 raw', tradesFor(live, RAW));
  line('+ $20 from 55', tradesFor(live, DIST));
  line('+ $20 + $0.75 8/13', tradesFor(live, FULL));
  const liveCombined = analyzeCombinedSeries(live, timeframe);
  line('app: PP1 + QT/ST', liveCombined.trades);
}

// Is the $0.75 separation a plateau or a tuned spike? 15m full year.
const fifteen = resampleSeries(oneMinute, TIMEFRAME_SECONDS['15m']);
console.log('\n=== 15m · separation sweep (with $20 gate) ===');
for (const separation of [0, 0.25, 0.5, 0.6, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0]) {
  line(`sep $${separation.toFixed(2)}`, tradesFor(fifteen, {
    maxDistanceFrom55: 20,
    minSeparation813: separation,
  }));
}

// Same sweep with no distance gate, to see each gate on its own.
console.log('\n=== 15m · $20 gate on/off, separation sweep ($, no distance gate) ===');
for (const separation of [0, 0.5, 0.75, 1.0, 1.5]) {
  line(`noDist sep $${separation.toFixed(2)}`, tradesFor(fifteen, {
    maxDistanceFrom55: Number.POSITIVE_INFINITY,
    minSeparation813: separation,
  }));
}

// Time exit, no ATR stop: is there directional edge after the entry?
function forward(series: CandleSeries, options: Partial<PhilakoneOptions>, horizon: number) {
  const { signals } = computePhilakone(series, options);
  let wins = 0;
  let resolved = 0;
  let sumDollars = 0;
  for (const signal of signals) {
    const end = signal.barIndex + horizon;
    if (end >= series.length) continue;
    const move = ((series.close[end] ?? 0) - signal.price) * (signal.action === 'BUY' ? 1 : -1);
    resolved += 1;
    sumDollars += move;
    if (move > 0) wins += 1;
  }
  return { resolved, winRate: resolved ? wins / resolved : 0, avgDollars: resolved ? sumDollars / resolved : 0 };
}

console.log('\n=== 15m · time exit (no stop), close-to-close ===');
for (const [label, options] of [
  ['raw', RAW],
  ['+ $20', DIST],
  ['+ $20 + $0.75', FULL],
] as const) {
  for (const horizon of [4, 8, 16, 24]) {
    const result = forward(fifteen, options, horizon);
    console.log(
      `${label.padEnd(14)} ${String((horizon * 15) / 60).padStart(2)}h: n=${String(
        result.resolved,
      ).padStart(3)} win=${(result.winRate * 100).toFixed(1).padStart(5)}% avg=$${result.avgDollars
        .toFixed(2)
        .padStart(6)}`,
    );
  }
}
