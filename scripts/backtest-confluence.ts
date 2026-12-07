import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyzeSeries } from '../src/engine/provisional';
import { analyzeCombinedSeries } from '../src/engine/confluence';
import { resampleSeries } from '../src/engine/resample';
import { computeTradeStats } from '../src/engine/tradeStats';
import type { CandleSeries, Timeframe } from '../src/engine/types';
import { TIMEFRAME_SECONDS } from '../src/engine/types';

/**
 * Win-rate check for the Q-Trend + Supertrend filter over the 1m fixture.
 * Run with: npx tsx scripts/backtest-confluence.ts
 *
 * Payoff is the app's fixed plan: entry at signal close, stop 1 ATR(14),
 * target 2R. Breakeven win rate is 33.3%.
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

function slice(series: CandleSeries, start: number): CandleSeries {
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

function line(label: string, signals: { length: number }, trades: Parameters<typeof computeTradeStats>[0]) {
  const stats = computeTradeStats(trades);
  const win = stats.resolved > 0 ? `${(stats.winRate * 100).toFixed(1)}%` : '—';
  console.log(
    `${label.padEnd(28)} n=${String(signals.length).padStart(5)} res=${String(
      stats.resolved,
    ).padStart(5)} win=${win.padStart(6)} expR=${stats.expectancyR.toFixed(2)}`,
  );
}

const oneMinute = loadCandles('gold-1m-1y.json');

for (const timeframe of ['5m', '15m', '1h'] as Timeframe[]) {
  const full = resampleSeries(oneMinute, TIMEFRAME_SECONDS[timeframe]);
  console.log(`\n=== ${timeframe} · full year (${full.length} bars) ===`);
  const raw = analyzeSeries(full, timeframe);
  const combined = analyzeCombinedSeries(full, timeframe);
  line('MACD PP1 raw', raw.signals, raw.trades);
  line('PP1 + Q-Trend/ST', combined.signals, combined.trades);

  // The live feed seeds ~5,000 1m bars; this is the startup window per TF.
  const live = slice(full, Math.max(0, full.length - Math.min(1000, full.length)));
  console.log(`--- ${timeframe} last ${live.length} bars (live-start proxy) ---`);
  const liveRaw = analyzeSeries(live, timeframe);
  const liveCombined = analyzeCombinedSeries(live, timeframe);
  line('MACD PP1 raw', liveRaw.signals, liveRaw.trades);
  line('PP1 + Q-Trend/ST', liveCombined.signals, liveCombined.trades);
}
