import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyzeStrategy } from '../src/engine/confluence';
import { computePhilakone, ema } from '../src/engine/philakone';
import { computeQTrend, type QTrendSeries } from '../src/engine/qtrend';
import { computeRsi, computeRsiPullback } from '../src/engine/rsi';
import { resampleSeries } from '../src/engine/resample';
import { computeSupertrend, type SupertrendSeries } from '../src/engine/supertrend';
import { buildTradePlans } from '../src/engine/tradePlan';
import { computeTradeStats } from '../src/engine/tradeStats';
import type { CandleSeries, ProvisionalSignal, SignalAction, Timeframe } from '../src/engine/types';
import { TIMEFRAME_SECONDS } from '../src/engine/types';

/**
 * Strategy search on the full-year 1m fixture. Every entry is taken at the
 * signal bar close and forward-tested with the app's bracket (stop 1 ATR,
 * first touch wins). Two payoffs are reported per strategy: 1R (high win rate,
 * 50% breakeven) and 2R (lower win rate, 33% breakeven), because win rate
 * alone flatters tight targets.
 *
 * Run with: npx tsx scripts/research-strategies.ts
 */

interface Entry {
  barIndex: number;
  action: SignalAction;
  price: number;
}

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

function toSignals(series: CandleSeries, entries: Entry[]): ProvisionalSignal[] {
  return entries.map((entry) => ({
    action: entry.action,
    event: 'PROVISIONAL_POINT_1',
    lineColor: entry.action === 'BUY' ? 'GREEN' : 'RED',
    time: series.time[entry.barIndex] ?? 0,
    barIndex: entry.barIndex,
    price: entry.price,
    macd: 0,
    signal: 0,
    zone: 'UNKNOWN',
    extremeTime: 0,
    extremeMacd: 0,
  }));
}

function aligned(qtrend: QTrendSeries, supertrend: SupertrendSeries, bar: number, action: SignalAction) {
  return (
    (qtrend.trend[bar] ?? 0) === (action === 'BUY' ? 1 : -1) &&
    (supertrend.direction[bar] ?? 0) === (action === 'BUY' ? -1 : 1)
  );
}

function philakoneEntries(series: CandleSeries, qtrend: QTrendSeries, supertrend: SupertrendSeries) {
  return computePhilakone(series)
    .signals.filter((signal) => aligned(qtrend, supertrend, signal.barIndex, signal.action))
    .map((signal) => ({
      barIndex: signal.barIndex,
      action: signal.action,
      price: signal.price,
    }));
}

function qtrendFlipEntries(series: CandleSeries, qtrend: QTrendSeries, supertrend: SupertrendSeries) {
  const entries: Entry[] = [];
  for (let bar = 1; bar < series.length; bar += 1) {
    if ((qtrend.buy[bar] ?? 0) === 1 || (qtrend.strongBuy[bar] ?? 0) === 1) {
      if (aligned(qtrend, supertrend, bar, 'BUY'))
        entries.push({ barIndex: bar, action: 'BUY', price: series.close[bar] ?? 0 });
    } else if ((qtrend.sell[bar] ?? 0) === 1 || (qtrend.strongSell[bar] ?? 0) === 1) {
      if (aligned(qtrend, supertrend, bar, 'SELL'))
        entries.push({ barIndex: bar, action: 'SELL', price: series.close[bar] ?? 0 });
    }
  }
  return entries;
}

function supertrendFlipEntries(
  series: CandleSeries,
  qtrend: QTrendSeries,
  supertrend: SupertrendSeries,
) {
  const entries: Entry[] = [];
  for (let bar = 1; bar < series.length; bar += 1) {
    const direction = supertrend.direction[bar] ?? 0;
    const previous = supertrend.direction[bar - 1] ?? 0;
    if (direction === 0 || direction === previous) continue;
    const action: SignalAction = direction === -1 ? 'BUY' : 'SELL';
    if (aligned(qtrend, supertrend, bar, action))
      entries.push({ barIndex: bar, action, price: series.close[bar] ?? 0 });
  }
  return entries;
}

function donchianEntries(series: CandleSeries, qtrend: QTrendSeries, lookback: number) {
  const entries: Entry[] = [];
  for (let bar = lookback; bar < series.length; bar += 1) {
    let high = -Number.MAX_VALUE;
    let low = Number.MAX_VALUE;
    for (let index = bar - lookback; index < bar; index += 1) {
      high = Math.max(high, series.high[index] ?? 0);
      low = Math.min(low, series.low[index] ?? 0);
    }
    const close = series.close[bar] ?? 0;
    if (close > high && (qtrend.trend[bar] ?? 0) === 1)
      entries.push({ barIndex: bar, action: 'BUY', price: close });
    else if (close < low && (qtrend.trend[bar] ?? 0) === -1)
      entries.push({ barIndex: bar, action: 'SELL', price: close });
  }
  return entries;
}

function emaCrossEntries(series: CandleSeries) {
  const close = series.close;
  const fast = ema(close, 8);
  const slow = ema(close, 21);
  const trend = ema(close, 55);
  const entries: Entry[] = [];
  for (let bar = 1; bar < series.length; bar += 1) {
    const up = (fast[bar] ?? 0) > (slow[bar] ?? 0) && (fast[bar - 1] ?? 0) <= (slow[bar - 1] ?? 0);
    const down =
      (fast[bar] ?? 0) < (slow[bar] ?? 0) && (fast[bar - 1] ?? 0) >= (slow[bar - 1] ?? 0);
    if (up && (slow[bar] ?? 0) > (trend[bar] ?? 0))
      entries.push({ barIndex: bar, action: 'BUY', price: close[bar] ?? 0 });
    else if (down && (slow[bar] ?? 0) < (trend[bar] ?? 0))
      entries.push({ barIndex: bar, action: 'SELL', price: close[bar] ?? 0 });
  }
  return entries;
}

function rsiPullbackEntries(
  series: CandleSeries,
  qtrend: QTrendSeries,
  low = 10,
  high = 90,
) {
  const value = computeRsi(series.close, 2);
  const entries: Entry[] = [];
  for (let bar = 1; bar < series.length; bar += 1) {
    const level = value[bar] ?? 50;
    if (level < low && (qtrend.trend[bar] ?? 0) === 1)
      entries.push({ barIndex: bar, action: 'BUY', price: series.close[bar] ?? 0 });
    else if (level > high && (qtrend.trend[bar] ?? 0) === -1)
      entries.push({ barIndex: bar, action: 'SELL', price: series.close[bar] ?? 0 });
  }
  return entries;
}

function row(
  label: string,
  series: CandleSeries,
  entries: Entry[],
) {
  const one = computeTradeStats(
    buildTradePlans(series, toSignals(series, entries), 14, 1, 1),
    1,
  );
  const two = computeTradeStats(
    buildTradePlans(series, toSignals(series, entries), 14, 1, 2),
    2,
  );
  const fmt = (value: number, digits: number) => value.toFixed(digits).padStart(7);
  const win = (stats: typeof one) =>
    stats.resolved > 0 ? `${(stats.winRate * 100).toFixed(1)}%`.padStart(6) : '     —';
  console.log(
    `${label.padEnd(28)} n=${String(entries.length).padStart(5)} | 1R win ${win(
      one,
    )} exp ${fmt(one.expectancyR, 2)} pf ${fmt(one.profitFactor, 2)} | 2R win ${win(
      two,
    )} exp ${fmt(two.expectancyR, 2)} pf ${fmt(two.profitFactor, 2)}`,
  );
}

function evaluateTimeframe(oneMinute: CandleSeries, timeframe: Timeframe) {
  const series =
    timeframe === '1m'
      ? oneMinute
      : resampleSeries(oneMinute, TIMEFRAME_SECONDS[timeframe]);
  const qtrend = computeQTrend(series);
  const supertrend = computeSupertrend(series);
  const wired = analyzeStrategy(series, timeframe);
  const wiredStats = computeTradeStats(wired.trades, wired.plan?.targetR ?? 2);

  console.log(
    `\n=== ${timeframe} · ${series.length} bars · wired feed = ${wired.plan?.source} ${wired.plan?.stopAtr} ATR / ${wired.plan?.targetR}R ===`,
  );
  console.log(
    `wired: n=${String(wired.trades.length).padStart(5)} win=${(
      wiredStats.winRate * 100
    ).toFixed(1)}% exp=${wiredStats.expectancyR.toFixed(2)} pf=${wiredStats.profitFactor.toFixed(
      2,
    )} resolved=${wiredStats.resolved}`,
  );
  console.log('');

  const phil = philakoneEntries(series, qtrend, supertrend);
  const rsi14 = computeRsi(series.close, 14);
  const ema200 = ema(series.close, 200);
  row('Philakone + QT/ST', series, phil);
  row(
    'Philakone + RSI14 side',
    series,
    phil.filter((entry) =>
      entry.action === 'BUY'
        ? (rsi14[entry.barIndex] ?? 50) > 50
        : (rsi14[entry.barIndex] ?? 50) < 50,
    ),
  );
  row(
    'Philakone + 200EMA side',
    series,
    phil.filter((entry) =>
      entry.action === 'BUY'
        ? entry.price > (ema200[entry.barIndex] ?? 0)
        : entry.price < (ema200[entry.barIndex] ?? 0),
    ),
  );
  row('QTrend flip + ST', series, qtrendFlipEntries(series, qtrend, supertrend));
  row('Supertrend flip + QT', series, supertrendFlipEntries(series, qtrend, supertrend));
  row('Donchian 20 + QT', series, donchianEntries(series, qtrend, 20));
  row('Donchian 50 + QT', series, donchianEntries(series, qtrend, 50));
  row('EMA 8/21 + 55 trend', series, emaCrossEntries(series));
  const rsi5 = rsiPullbackEntries(series, qtrend, 5, 95);
  row('RSI2 5/95 + QT', series, rsi5);
  row(
    'RSI2 5/95 + QT+ST',
    series,
    rsi5.filter((entry) => aligned(qtrend, supertrend, entry.barIndex, entry.action)),
  );
  row(
    'RSI2 5/95 + 200EMA',
    series,
    rsi5.filter((entry) =>
      entry.action === 'BUY'
        ? entry.price > (ema200[entry.barIndex] ?? 0)
        : entry.price < (ema200[entry.barIndex] ?? 0),
    ),
  );
  row('RSI2 3/97 + QT', series, rsiPullbackEntries(series, qtrend, 3, 97));
  row('RSI2 10/90 + QT', series, rsiPullbackEntries(series, qtrend));
  row('RSI2 15/85 + QT', series, rsiPullbackEntries(series, qtrend, 15, 85));
}

const oneMinute = loadCandles('gold-1m-1y.json');
console.log(`fixture: ${oneMinute.length} 1m bars, 2025-11-02 → 2026-10-30 UTC`);
for (const timeframe of ['1m', '5m', '15m'] as const)
  evaluateTimeframe(oneMinute, timeframe);
