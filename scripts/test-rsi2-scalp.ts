import { readFileSync } from 'node:fs';
import path from 'node:path';
import { computeQTrend, type QTrendSeries } from '../src/engine/qtrend';
import { computeRsi } from '../src/engine/rsi';
import { resampleSeries } from '../src/engine/resample';
import { computeSupertrend, type SupertrendSeries } from '../src/engine/supertrend';
import { buildTradePlans } from '../src/engine/tradePlan';
import { computeTradeStats } from '../src/engine/tradeStats';
import type { CandleSeries, ProvisionalSignal, SignalAction, Timeframe } from '../src/engine/types';
import { TIMEFRAME_SECONDS } from '../src/engine/types';

/**
 * Scalping grid for the wired 5m RSI2 feed: entry threshold × stop × target,
 * on 1m and 5m. Answers whether a tighter (0.5R) target or the 3/97 variant
 * beats the shipped 1.5 ATR / 1R plan.
 *
 * Run with: npx tsx scripts/test-rsi2-scalp.ts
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

function toSignals(series: CandleSeries, entries: { bar: number; action: SignalAction }[]) {
  return entries.map(
    (e): ProvisionalSignal => ({
      action: e.action,
      event: 'PROVISIONAL_POINT_1',
      lineColor: e.action === 'BUY' ? 'GREEN' : 'RED',
      time: series.time[e.bar] ?? 0,
      barIndex: e.bar,
      price: series.close[e.bar] ?? 0,
      macd: 0,
      signal: 0,
      zone: 'UNKNOWN',
      extremeTime: 0,
      extremeMacd: 0,
    }),
  );
}

function rsi2Entries(
  series: CandleSeries,
  qtrend: QTrendSeries,
  supertrend: SupertrendSeries,
  low: number,
  high: number,
  requireSt: boolean,
) {
  const value = computeRsi(series.close, 2);
  const entries: { bar: number; action: SignalAction }[] = [];
  for (let bar = 1; bar < series.length; bar += 1) {
    const level = value[bar] ?? 50;
    const qt = qtrend.trend[bar] ?? 0;
    const stOk = !requireSt || (supertrend.direction[bar] ?? 0) === (qt === 1 ? -1 : 1);
    if (level < low && qt === 1 && stOk) entries.push({ bar, action: 'BUY' });
    else if (level > high && qt === -1 && stOk) entries.push({ bar, action: 'SELL' });
  }
  return entries;
}

function grid(oneMinute: CandleSeries, timeframe: Timeframe) {
  const series =
    timeframe === '1m' ? oneMinute : resampleSeries(oneMinute, TIMEFRAME_SECONDS[timeframe]);
  const qtrend = computeQTrend(series);
  const supertrend = computeSupertrend(series);
  const sets: Record<string, { bar: number; action: SignalAction }[]> = {
    '5/95+QT+ST': rsi2Entries(series, qtrend, supertrend, 5, 95, true),
    '3/97+QT+ST': rsi2Entries(series, qtrend, supertrend, 3, 97, true),
    '10/90+QT': rsi2Entries(series, qtrend, supertrend, 10, 90, false),
    '15/85+QT': rsi2Entries(series, qtrend, supertrend, 15, 85, false),
  };
  console.log(`\n=== ${timeframe} · ${series.length} bars ===`);
  for (const [name, entries] of Object.entries(sets)) {
    for (const stopAtr of [1, 1.5]) {
      for (const targetR of [0.5, 1, 2]) {
        const stats = computeTradeStats(
          buildTradePlans(series, toSignals(series, entries), 14, stopAtr, targetR),
          targetR,
        );
        const win =
          stats.resolved > 0 ? `${(stats.winRate * 100).toFixed(1)}%` : '   —';
        console.log(
          `${(name + ` · ${stopAtr}ATR · ${targetR}R`).padEnd(24)} n=${String(entries.length).padStart(5)} win=${win.padStart(6)} exp=${stats.expectancyR.toFixed(2).padStart(6)} pf=${stats.profitFactor.toFixed(2)}`,
        );
      }
    }
  }
}

const oneMinute = loadCandles('gold-1m-1y.json');
console.log(`fixture: ${oneMinute.length} 1m bars, 2025-11-02 → 2026-10-30 UTC`);
for (const tf of ['1m', '5m'] as const) grid(oneMinute, tf);
