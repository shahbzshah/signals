import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyzeCombinedSeries } from '../src/engine/confluence';
import { computePhilakone, type PhilakoneOptions } from '../src/engine/philakone';
import { analyzeSeries } from '../src/engine/provisional';
import { computeQTrend } from '../src/engine/qtrend';
import { resampleSeries } from '../src/engine/resample';
import { computeSupertrend } from '../src/engine/supertrend';
import { buildTradePlans, computeAtr } from '../src/engine/tradePlan';import { computeTradeStats } from '../src/engine/tradeStats';
import type { CandleSeries, ProvisionalSignal, Timeframe } from '../src/engine/types';
import { TIMEFRAME_SECONDS } from '../src/engine/types';

/**
 * Scalp check: Philakone and its combinations on 1m and 5m, under the app's
 * fixed plan (entry at signal close, stop 1 ATR(14), target 2R) and a
 * stop/target sensitivity grid. Breakeven is 33.3% at 2R.
 *
 * Run with: npx tsx scripts/backtest-scalp.ts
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

function asSignals(
  series: CandleSeries,
  entries: { barIndex: number; action: 'BUY' | 'SELL'; price: number }[],
): ProvisionalSignal[] {
  return entries.map((entry) => ({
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
}

function line(label: string, trades: ReturnType<typeof buildTradePlans>) {
  const stats = computeTradeStats(trades);
  const win = stats.resolved > 0 ? `${(stats.winRate * 100).toFixed(1)}%` : '—';
  const pf = stats.hasUnboundedProfitFactor ? '∞' : stats.profitFactor.toFixed(2);
  console.log(
    `${label.padEnd(30)} n=${String(trades.length).padStart(5)} res=${String(stats.resolved).padStart(
      5,
    )} win=${win.padStart(6)} expR=${stats.expectancyR.toFixed(2).padStart(6)} pf=${pf.padStart(5)}`,
  );
}

function evaluate(series: CandleSeries, timeframe: Timeframe) {
  const philRaw = computePhilakone(series, RAW);
  const philDist = computePhilakone(series, DIST);
  const philFull = computePhilakone(series, FULL);
  const qtrend = computeQTrend(series);
  const supertrend = computeSupertrend(series);
  const pp1 = analyzeSeries(series, timeframe);
  const app = analyzeCombinedSeries(series, timeframe);
  const aligned = (bar: number, action: 'BUY' | 'SELL') =>
    (qtrend.trend[bar] ?? 0) === (action === 'BUY' ? 1 : -1) &&
    (supertrend.direction[bar] ?? 0) === (action === 'BUY' ? -1 : 1);
  const macdSide = (bar: number, action: 'BUY' | 'SELL') => {
    const value = pp1.macd[bar] ?? 0;
    const signal = pp1.signal[bar] ?? 0;
    return action === 'BUY' ? value > signal : value < signal;
  };
  const trades = (signals: typeof philRaw.signals) =>
    buildTradePlans(series, asSignals(series, signals));

  line('Philakone raw', trades(philRaw.signals));
  line('Philakone + $20', trades(philDist.signals));
  line('Philakone + $20 + $0.75', trades(philFull.signals));
  line(
    'Philakone raw + QT/ST',
    trades(philRaw.signals.filter((s) => aligned(s.barIndex, s.action))),
  );
  line(
    'Philakone $20 + QT/ST',
    trades(philDist.signals.filter((s) => aligned(s.barIndex, s.action))),
  );
  line(
    'Philakone full + QT/ST',
    trades(philFull.signals.filter((s) => aligned(s.barIndex, s.action))),
  );
  line(
    'Philakone full + QT/ST + MACD',
    trades(
      philFull.signals.filter(
        (s) => aligned(s.barIndex, s.action) && macdSide(s.barIndex, s.action),
      ),
    ),
  );
  line('PP1 raw', pp1.trades);
  line('PP1 + QT/ST (current feed)', app.trades);
  return { philFull, qtrend, supertrend, pp1 };
}

const oneMinute = loadCandles('gold-1m-1y.json');
console.log(`fixture: ${oneMinute.length} 1m bars, 2025-11-02 → 2026-10-30 UTC`);

const fiveMinute = resampleSeries(oneMinute, TIMEFRAME_SECONDS['5m']);
console.log(`\n=== 1m · full year (${oneMinute.length} bars) ===`);
const oneFull = evaluate(oneMinute, '1m');
console.log(`\n=== 5m · full year (${fiveMinute.length} bars) ===`);
const fiveFull = evaluate(fiveMinute, '5m');

// The live feed seeds 5,000 1m bars (1,000 5m bars).
console.log('\n=== 1m · app live-start proxy (5,000 bars) ===');
evaluate(sliceLast(oneMinute, 5_000), '1m');
console.log('\n=== 5m · app live-start proxy (1,000 bars) ===');
evaluate(sliceLast(fiveMinute, 1_000), '5m');

// Scalp stop/target sensitivity for the best combined stream.
function grid(
  label: string,
  series: CandleSeries,
  timeframe: Timeframe,
  entries: { barIndex: number; action: 'BUY' | 'SELL'; price: number }[],
) {
  console.log(`\n--- ${label} · stop ATR × target R ---`);
  for (const stopAtr of [0.5, 1, 1.5]) {
    for (const targetR of [1, 1.5, 2, 3]) {
      const stats = computeTradeStats(
        buildTradePlans(series, asSignals(series, entries), 14, stopAtr, targetR),
      );
      const breakeven = 1 / (1 + targetR);
      // computeTradeStats assumes the app's 2R payoff, so recompute for this grid.
      const expR = (targetR + 1) * stats.winRate - 1;
      console.log(
        `  stop ${stopAtr.toFixed(1)} ATR / target ${targetR}R: n=${String(
          stats.resolved,
        ).padStart(5)} win=${(stats.winRate * 100).toFixed(1).padStart(5)}% (BE ${(
          breakeven * 100
        ).toFixed(0)}%) expR=${expR.toFixed(2).padStart(6)}`,
      );
    }
  }
}

const onePhil = computePhilakone(oneMinute, FULL);
const oneAligned = onePhil.signals.filter((s) => {
  const value = oneFull.qtrend.trend[s.barIndex] ?? 0;
  const direction = oneFull.supertrend.direction[s.barIndex] ?? 0;
  return (
    value === (s.action === 'BUY' ? 1 : -1) && direction === (s.action === 'BUY' ? -1 : 1)
  );
});
grid('1m Philakone full + QT/ST', oneMinute, '1m', oneAligned);

const fivePhil = computePhilakone(fiveMinute, FULL);
const fiveAligned = fivePhil.signals.filter((s) => {
  const value = fiveFull.qtrend.trend[s.barIndex] ?? 0;
  const direction = fiveFull.supertrend.direction[s.barIndex] ?? 0;
  return (
    value === (s.action === 'BUY' ? 1 : -1) && direction === (s.action === 'BUY' ? -1 : 1)
  );
});
grid('5m Philakone full + QT/ST', fiveMinute, '5m', fiveAligned);

// Cost check: a scalp target is only useful if it clears the broker spread.
function atrCost(series: CandleSeries, label: string) {
  const atr = computeAtr(series.high, series.low, series.close, 14);
  const values = Array.from(atr)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)] ?? 0;
  for (const spread of [0.2, 0.3, 0.5]) {
    console.log(
      `${label} median ATR14=$${median.toFixed(2)} · 1R=$${median.toFixed(
        2,
      )} · 2R=$${(2 * median).toFixed(2)} · $${spread.toFixed(2)} spread = ${(
        (spread / median) *
        100
      ).toFixed(0)}% of 1R`,
    );
  }
}
console.log('\n=== spread cost against the scalp stop ===');
atrCost(oneMinute, '1m');
atrCost(fiveMinute, '5m');
atrCost(resampleSeries(oneMinute, TIMEFRAME_SECONDS['15m']), '15m');
