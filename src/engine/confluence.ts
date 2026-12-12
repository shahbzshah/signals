import { computePhilakone } from './philakone';
import { computeRsiPullback } from './rsi';
import { analyzeSeries } from './provisional';
import { computeQTrend } from './qtrend';
import type { QTrendSeries } from './qtrend';
import { buildTradePlans, TRADE_ATR_PERIOD } from './tradePlan';
import { computeSupertrend } from './supertrend';
import type { SupertrendSeries } from './supertrend';
import { computeInternalStructure } from './marketStructure';
import type {
  AnalysisResult,
  CandleSeries,
  EngineOptions,
  ProvisionalSignal,
  StrategyPlan,
  Timeframe,
} from './types';

export interface ConfluenceOptions {
  /** Keep a BUY only in a Q-Trend uptrend, a SELL only in a downtrend. */
  requireQTrend: boolean;
  /** Keep a BUY only while Supertrend points up, a SELL while it points down. */
  requireSupertrend: boolean;
  /**
   * Live warm-up: Q-Trend has no opinion until its first flip, which can be
   * hundreds of bars in. Keep those signals instead of showing an empty feed;
   * they are marked confluence 0.
   */
  keepWhenNotReady: boolean;
}

export const DEFAULT_CONFLUENCE_OPTIONS: Readonly<ConfluenceOptions> = Object.freeze({
  requireQTrend: true,
  requireSupertrend: true,
  keepWhenNotReady: false,
});

/**
 * Keep only MACD Provisional Point 1 signals that agree with the slower trend
 * filters at the signal bar: a BUY needs both trends up, a SELL both down.
 *
 * Q-Trend's `trend` is 0 before its first flip, so with `keepWhenNotReady`
 * those early signals pass unfiltered ("warm-up") rather than disappearing.
 */
export function filterConfluence(
  signals: readonly ProvisionalSignal[],
  qtrend: Pick<QTrendSeries, 'trend'>,
  supertrend: Pick<SupertrendSeries, 'direction'>,
  optionsInput?: Partial<ConfluenceOptions>,
): ProvisionalSignal[] {
  const options = { ...DEFAULT_CONFLUENCE_OPTIONS, ...optionsInput };
  const kept: ProvisionalSignal[] = [];

  for (const signal of signals) {
    const bar = signal.barIndex;
    const wanted = signal.action === 'BUY' ? 1 : -1;
    const qState = qtrend.trend[bar] ?? 0;
    const superState = supertrend.direction[bar] ?? 0;

    const qReady = qState !== 0;
    const qPass =
      !options.requireQTrend ||
      (qReady ? qState === wanted : options.keepWhenNotReady);
    if (!qPass) continue;

    // Supertrend has a direction from its first bar; it needs no warm-up escape.
    const superPass = !options.requireSupertrend || superState === -wanted;
    if (!superPass) continue;

    const aligned = qState === wanted && superState === -wanted;
    kept.push(aligned ? { ...signal, confluence: 1 } : { ...signal, confluence: 0 });
  }

  return kept;
}

/**
 * Per-timeframe strategy, chosen on the full-year 1m fixture. 5m runs an
 * RSI(2) 5/95 dip/spike filtered by Q-Trend + Supertrend, then internal market
 * structure, with a 1.5 ATR stop / 1R target: 61.3% wins, +0.23R, PF 1.59 (119 of 176
 * signals kept on the gold fixture). Without the structure filter: 58.5%, +0.17R, PF 1.41.
 * The 3/97 threshold is better per-trade (69.6% wins, +0.39R, PF 2.29) but only
 * 46 signals in-sample. Everything else keeps the MACD PP1 feed on the 1 ATR / 1R plan
 * (a 1R target wins ~50% by construction; analyzeCombinedSeries keeps the 2R research baseline).
 */
export const STRATEGY_BY_TIMEFRAME: Readonly<Record<Timeframe, StrategyPlan>> = Object.freeze({
  '1m': { source: 'PP1', stopAtr: 1, targetR: 1 },
  '5m': { source: 'RSI2', stopAtr: 1.5, targetR: 1, structure: 'internal' },
  '15m': { source: 'PP1', stopAtr: 1, targetR: 1 },
  '1h': { source: 'PP1', stopAtr: 1, targetR: 1 },
  '4h': { source: 'PP1', stopAtr: 1, targetR: 1 },
  '1D': { source: 'PP1', stopAtr: 1, targetR: 1 },
});

interface RawEntry {
  barIndex: number;
  action: 'BUY' | 'SELL';
  price: number;
}

/**
 * Turn a non-MACD entry stream into the app's signal shape. MACD and zone
 * fields are copied from the same bar so the rail's columns and tooltips stay
 * meaningful; they are not part of the entry rule.
 */
function toProvisional(
  series: CandleSeries,
  base: AnalysisResult,
  entries: RawEntry[],
): ProvisionalSignal[] {
  return entries.map((entry) => {
    const bar = entry.barIndex;
    const side = base.zone.confirmedSide[bar] ?? 0;
    return {
      action: entry.action,
      event: 'PROVISIONAL_POINT_1',
      lineColor: entry.action === 'BUY' ? 'GREEN' : 'RED',
      time: series.time[bar] ?? 0,
      barIndex: bar,
      price: entry.price,
      macd: base.macd[bar] ?? 0,
      signal: base.signal[bar] ?? 0,
      zone: side === 1 ? 'ABOVE_ZERO' : side === -1 ? 'BELOW_ZERO' : 'UNKNOWN',
      extremeTime: base.zone.extremeTime[bar] ?? Number.NaN,
      extremeMacd: base.zone.extremeValue[bar] ?? Number.NaN,
    };
  });
}

function analyzeWithPlan(
  series: CandleSeries,
  timeframe: Timeframe,
  plan: StrategyPlan,
  optionsInput?: Partial<EngineOptions>,
): AnalysisResult {
  const base = analyzeSeries(series, timeframe, optionsInput);
  const filterStartedAt = performance.now();

  const qtrend = computeQTrend(series);
  const supertrend = computeSupertrend(series);
  const raw =
    plan.source === 'PHILAKONE'
      ? toProvisional(series, base, computePhilakone(series).signals)
      : plan.source === 'RSI2'
        ? toProvisional(series, base, computeRsiPullback(series))
        : base.signals;
  // Non-MACD streams are only kept when both filters actually agree; PP1 keeps
  // its live warm-up escape so the feed is never empty before Q-Trend's first flip.
  const structure = plan.structure === 'internal' ? computeInternalStructure(series) : null;
  const signals = filterConfluence(raw, qtrend, supertrend, {
    keepWhenNotReady: plan.source === 'PP1',
  }).filter(
    (signal) => structure === null || structure[signal.barIndex] === (signal.action === 'BUY' ? 1 : -1),
  );
  const filterFinishedAt = performance.now();

  const trades = buildTradePlans(
    series,
    signals,
    TRADE_ATR_PERIOD,
    plan.stopAtr,
    plan.targetR,
  );

  return {
    ...base,
    signals,
    trades,
    plan,
    filters: { qTrend: qtrend.trend, supertrend: supertrend.direction },
    timingMs: {
      ...base.timingMs,
      state: base.timingMs.state + (filterFinishedAt - filterStartedAt),
      total: base.timingMs.total + (filterFinishedAt - filterStartedAt),
    },
  };
}

/**
 * The live engine path: raw Provisional Point 1 events, then the Q-Trend and
 * Supertrend regime filter, then trade plans over the surviving signals.
 * `analyzeSeries` is left untouched so the Python parity fixtures still cover
 * the exact MACD state machine.
 */
export function analyzeCombinedSeries(
  series: CandleSeries,
  timeframe: Timeframe,
  optionsInput?: Partial<EngineOptions>,
): AnalysisResult {
  return analyzeWithPlan(
    series,
    timeframe,
    { source: 'PP1', stopAtr: 1, targetR: 2 },
    optionsInput,
  );
}

/** The live feed: one strategy per timeframe (see STRATEGY_BY_TIMEFRAME). */
export function analyzeStrategy(
  series: CandleSeries,
  timeframe: Timeframe,
  optionsInput?: Partial<EngineOptions>,
): AnalysisResult {
  return analyzeWithPlan(series, timeframe, STRATEGY_BY_TIMEFRAME[timeframe], optionsInput);
}
