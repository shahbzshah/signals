import { computeInternalStructure } from './marketStructure';
import { ema } from './philakone';
import { computeQTrend } from './qtrend';
import { resampleSeries } from './resample';
import { computeRsi } from './rsi';
import { computeSupertrend } from './supertrend';
import { computeAtr } from './tradePlan';
import type { CandleSeries } from './types';

/**
 * Scalping research model: 5m regime context, closed-1m pullback entries,
 * and a conservative 1m fill simulator. Research only — the app does not
 * route orders from this module.
 */

export const CONTEXT_SECONDS = 300;

export interface ScalpEntrySettings {
  /** RSI(2) by default; the sweep may test other periods. */
  rsiPeriod: number;
  oversold: number;
  overbought: number;
  /** 5m trend filter. */
  emaTrend: number;
  /** 5m ATR used for stop sizing at the context bar. */
  atrPeriod: number;
}

export const DEFAULT_SCALP_ENTRY: Readonly<ScalpEntrySettings> = Object.freeze({
  rsiPeriod: 2,
  oversold: 5,
  overbought: 95,
  emaTrend: 50,
  atrPeriod: 14,
});

export type ScalpExit =
  | { kind: 'bracket' }
  | { kind: 'time'; bars: number }
  | { kind: 'breakeven'; triggerR: number };

export interface ScalpCandidate {
  /** Closed 1m signal bar; fill happens at the next 1m open. */
  barIndex: number;
  side: 1 | -1;
  price: number;
  /** Completed 5m ATR at the context bar. */
  atr: number;
}

export interface ScalpCandidateOptions extends Partial<ScalpEntrySettings> {
  /** Restrict eligible 5m context bars. */
  contextFilter?: (barIndex: number) => boolean;
}

/**
 * Causal 5m regime map: trend filters, structure and EMA must agree, and the
 * context bar must be fully closed before the 1m signal bar.
 */
export function computeScalpCandidates(
  minutes: CandleSeries,
  optionsInput?: ScalpCandidateOptions,
): ScalpCandidate[] {
  const options = { ...DEFAULT_SCALP_ENTRY, ...optionsInput };
  if (minutes.length < 3) return [];

  const context = resampleSeries(minutes, CONTEXT_SECONDS);
  if (context.length < 3) return [];

  const qtrend = computeQTrend(context);
  const supertrend = computeSupertrend(context);
  const structure = computeInternalStructure(context);
  const emaTrend = ema(context.close, options.emaTrend);
  const atr5 = computeAtr(context.high, context.low, context.close, options.atrPeriod);
  const rsi = computeRsi(minutes.close, options.rsiPeriod);

  // Bucket start -> completed context index (the bucket one step back).
  const contextByTime = new Map<number, number>();
  for (let index = 0; index < context.length; index += 1) {
    contextByTime.set(context.time[index] ?? 0, index);
  }

  const candidates: ScalpCandidate[] = [];
  for (let bar = 2; bar < minutes.length; bar += 1) {
    const time = minutes.time[bar] ?? 0;
    const bucketStart = Math.floor(time / CONTEXT_SECONDS) * CONTEXT_SECONDS;
    const contextIndex = contextByTime.get(bucketStart - CONTEXT_SECONDS);
    if (contextIndex === undefined) continue;
    if (options.contextFilter && !options.contextFilter(contextIndex)) continue;

    const atr = atr5[contextIndex] ?? Number.NaN;
    if (!Number.isFinite(atr) || atr <= 0) continue;

    const qState = qtrend.trend[contextIndex] ?? 0;
    const superState = supertrend.direction[contextIndex] ?? 0;
    const structureState = structure[contextIndex] ?? 0;
    const contextClose = context.close[contextIndex] ?? Number.NaN;
    const trendLine = emaTrend[contextIndex] ?? Number.NaN;
    if (!Number.isFinite(contextClose) || !Number.isFinite(trendLine)) continue;

    const bull =
      qState === 1 && superState === -1 && structureState === 1 && contextClose > trendLine;
    const bear =
      qState === -1 && superState === 1 && structureState === -1 && contextClose < trendLine;
    if (!bull && !bear) continue;

    const rsiPrev = rsi[bar - 1] ?? Number.NaN;
    const rsiNow = rsi[bar] ?? Number.NaN;
    if (!Number.isFinite(rsiPrev) || !Number.isFinite(rsiNow)) continue;

    const low = minutes.low[bar] ?? Number.NaN;
    const lowPrev = minutes.low[bar - 1] ?? Number.NaN;
    const high = minutes.high[bar] ?? Number.NaN;
    const highPrev = minutes.high[bar - 1] ?? Number.NaN;
    const close = minutes.close[bar] ?? Number.NaN;
    if (![low, lowPrev, high, highPrev, close].every(Number.isFinite)) continue;

    const resetUp = rsiPrev < options.oversold && rsiNow >= options.oversold;
    const resetDown = rsiPrev > options.overbought && rsiNow <= options.overbought;

    if (bull && resetUp && low > lowPrev && close > highPrev) {
      candidates.push({ barIndex: bar, side: 1, price: close, atr });
    } else if (bear && resetDown && high < highPrev && close < lowPrev) {
      candidates.push({ barIndex: bar, side: -1, price: close, atr });
    }
  }

  return candidates;
}

export interface ScalpSimSettings {
  stopAtr: number;
  targetR: number;
  exit: ScalpExit;
  /** Round-trip cost as a fraction of notional (0.0001 = 0.01%). */
  costPct: number;
  /** Optional UTC session gate on the signal bar. */
  session?: (epochSeconds: number) => boolean;
}

export interface ScalpTrade {
  entryBar: number;
  exitBar: number;
  side: 1 | -1;
  entry: number;
  stop: number;
  target: number;
  outcome: 'WIN' | 'LOSS' | 'BE' | 'TIME';
  grossR: number;
  netR: number;
  bars: number;
}

export interface ScalpStats {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  resolved: number;
  winRate: number;
  grossExpR: number;
  netExpR: number;
  profitFactor: number;
  maxDrawdownR: number;
  /** 95% Wilson interval for the win rate. */
  wilsonLow: number;
  wilsonHigh: number;
}

/**
 * Walk one position at a time. Fill at the next 1m open; a bar touching both
 * stop and target counts as a loss. `endBar` (exclusive) bounds a test slice;
 * trades still open at the edge are dropped rather than resolved with future
 * bars.
 */
export function simulateScalp(
  minutes: CandleSeries,
  candidates: readonly ScalpCandidate[],
  settings: ScalpSimSettings,
  endBar = minutes.length,
): ScalpTrade[] {
  const trades: ScalpTrade[] = [];
  const limit = Math.min(endBar, minutes.length);
  let nextFreeBar = 0;

  for (const candidate of candidates) {
    const signalBar = candidate.barIndex;
    if (signalBar < nextFreeBar) continue;
    if (settings.session && !settings.session(minutes.time[signalBar] ?? 0)) continue;

    const entryBar = signalBar + 1;
    if (entryBar >= limit) continue;
    const entry = minutes.open[entryBar] ?? Number.NaN;
    if (!Number.isFinite(entry) || entry <= 0) continue;

    const distance = candidate.atr * settings.stopAtr;
    if (!Number.isFinite(distance) || distance <= 0) continue;

    const side = candidate.side;
    const stop0 = side === 1 ? entry - distance : entry + distance;
    const target = side === 1 ? entry + distance * settings.targetR : entry - distance * settings.targetR;
    const costPct = settings.costPct;
    const netOf = (gross: number) => gross - (entry * costPct) / distance;

    let stop = stop0;
    let armed = false;
    let exitBar = -1;
    let outcome: ScalpTrade['outcome'] | null = null;
    let grossR = 0;

    for (let bar = entryBar; bar < limit; bar += 1) {
      const low = minutes.low[bar] ?? Number.NaN;
      const high = minutes.high[bar] ?? Number.NaN;
      if (!Number.isFinite(low) || !Number.isFinite(high)) continue;

      // Adverse-first inside any bar that touches both levels.
      const stopHit = side === 1 ? low <= stop : high >= stop;
      if (stopHit) {
        exitBar = bar;
        grossR = stop === entry ? 0 : -1;
        outcome = stop === entry ? 'BE' : 'LOSS';
        break;
      }

      if (settings.exit.kind === 'time') {
        if (bar - entryBar + 1 >= settings.exit.bars) {
          const close = minutes.close[bar] ?? entry;
          exitBar = bar;
          grossR = ((close - entry) * side) / distance;
          outcome = grossR > 0 ? 'WIN' : grossR < 0 ? 'LOSS' : 'BE';
          break;
        }
        continue;
      }

      const targetHit = side === 1 ? high >= target : low <= target;
      if (targetHit) {
        exitBar = bar;
        grossR = settings.targetR;
        outcome = 'WIN';
        break;
      }

      if (settings.exit.kind === 'breakeven' && !armed) {
        const favourable = side === 1 ? high - entry : entry - low;
        if (favourable >= distance * settings.exit.triggerR) {
          armed = true;
          stop = entry;
        }
      }
    }

    if (outcome === null || exitBar < 0) {
      // Still open at the slice edge: stop scanning, it may still resolve.
      break;
    }

    trades.push({
      entryBar,
      exitBar,
      side,
      entry,
      stop: stop0,
      target,
      outcome,
      grossR,
      netR: netOf(grossR),
      bars: exitBar - entryBar + 1,
    });
    nextFreeBar = exitBar + 1;
  }

  return trades;
}

export function summarizeScalp(trades: readonly ScalpTrade[]): ScalpStats {
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossSum = 0;
  let netSum = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let peak = 0;
  let equity = 0;
  let maxDrawdown = 0;

  for (const trade of trades) {
    grossSum += trade.grossR;
    netSum += trade.netR;
    if (trade.outcome === 'WIN') {
      wins += 1;
      if (trade.grossR > 0) grossWin += trade.grossR;
    } else if (trade.outcome === 'LOSS') {
      losses += 1;
      if (trade.grossR < 0) grossLoss += -trade.grossR;
    } else {
      breakeven += 1;
    }
    equity += trade.netR;
    if (equity > peak) peak = equity;
    const drawdown = peak - equity;
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;
  }

  const resolved = wins + losses + breakeven;
  const winRate = resolved > 0 ? wins / resolved : 0;
  const interval = wilsonInterval(wins, resolved);

  return {
    trades: trades.length,
    wins,
    losses,
    breakeven,
    resolved,
    winRate,
    grossExpR: resolved > 0 ? grossSum / resolved : 0,
    netExpR: resolved > 0 ? netSum / resolved : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    maxDrawdownR: maxDrawdown,
    wilsonLow: interval[0],
    wilsonHigh: interval[1],
  };
}

/** 95% Wilson score interval for a proportion. */
export function wilsonInterval(wins: number, total: number, z = 1.96): [number, number] {
  if (total <= 0) return [0, 0];
  const p = wins / total;
  const denom = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return [
    Math.max(0, (centre - spread) / denom),
    Math.min(1, (centre + spread) / denom),
  ];
}

export interface FoldResult {
  label: string;
  settingsKey: string;
  trades: number;
  wins: number;
  resolved: number;
  winRate: number;
  netExpR: number;
  profitFactor: number;
  /** 95% Wilson interval for the win rate, when computed. */
  wilsonLow?: number;
  wilsonHigh?: number;
}

export interface QualificationOptions {
  minWinRate: number;
  minTradesPerFold: number;
  minCombinedTrades: number;
  minCombinedProfitFactor: number;
}

export const DEFAULT_QUALIFICATION: Readonly<QualificationOptions> = Object.freeze({
  minWinRate: 0.75,
  minTradesPerFold: 30,
  minCombinedTrades: 300,
  minCombinedProfitFactor: 1.2,
});

export interface Qualification {
  qualified: boolean;
  reason: string;
}

/**
 * A profile qualifies only when the same settings were selected in every fold,
 * each out-of-sample fold clears the win-rate/net edge, and the combined
 * out-of-sample sample is large enough.
 */
export function qualifyScalpProfile(
  folds: readonly FoldResult[],
  combined: FoldResult,
  options: QualificationOptions = DEFAULT_QUALIFICATION,
): Qualification {
  if (folds.length < 2) return { qualified: false, reason: 'need at least two folds' };
  const keys = new Set(folds.map((fold) => fold.settingsKey));
  if (keys.size !== 1) return { qualified: false, reason: 'settings differ between folds' };

  for (const fold of folds) {
    if (fold.trades < options.minTradesPerFold) {
      return { qualified: false, reason: `${fold.label}: sample below ${options.minTradesPerFold}` };
    }
    if (fold.winRate < options.minWinRate) {
      return {
        qualified: false,
        reason: `${fold.label}: win rate ${(fold.winRate * 100).toFixed(1)}% below ${(options.minWinRate * 100).toFixed(0)}%`,
      };
    }
    if (fold.netExpR <= 0) {
      return { qualified: false, reason: `${fold.label}: net expectancy is not positive` };
    }
  }

  if (combined.trades < options.minCombinedTrades) {
    return {
      qualified: false,
      reason: `combined sample ${combined.trades} below ${options.minCombinedTrades}`,
    };
  }
  if (combined.profitFactor < options.minCombinedProfitFactor) {
    return {
      qualified: false,
      reason: `combined profit factor ${combined.profitFactor.toFixed(2)} below ${options.minCombinedProfitFactor}`,
    };
  }
  return { qualified: true, reason: 'all out-of-sample gates passed' };
}
