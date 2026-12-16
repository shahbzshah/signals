import type {
  Candle,
  EngineOptions,
  StrategyPlan,
  Timeframe,
  TrendFilterSeries,
  ZoneSeries,
} from '../engine/types';
import type { TradeStats } from '../engine/tradeStats';

/** Tradeable pairs. `feed` is the server's ?symbol= key. */
export type PairId = 'gold' | 'btc' | 'ndx';

export const PAIRS: readonly { id: PairId; label: string; feed: string }[] = [
  { id: 'gold', label: 'XAU/USD', feed: 'gold' },
  { id: 'btc', label: 'BTC/USD', feed: 'btc' },
  { id: 'ndx', label: 'NAS100', feed: 'ndx' },
];

export function pairLabel(pair: PairId): string {
  return PAIRS.find((p) => p.id === pair)?.label ?? 'XAU/USD';
}

export function readStoredPair(): PairId {
  try {
    const value = globalThis.localStorage?.getItem('xau.pair');
    return value === 'btc' || value === 'ndx' ? value : 'gold';
  } catch {
    return 'gold';
  }
}

export interface LiveStatus {
  connected: boolean;
  /** 'deriv' | 'gold-api' | null (not seeded yet). */
  source: string | null;
  sourceLabel: string | null;
  symbol: string;
  candles: number;
  lastTick: number | null;
  lastTickAgeMs: number | null;
  serverTime: number;
  /** Outlier ticks held/rejected by the server guard, when it reports them. */
  rejectedTicks?: number;
  endpoint: string | null;
  connectAttempts: number;
  lastError: string | null;
}

/** LiveStatus plus the browser's view of the SSE stream itself. */
export type LiveStatusWithStream = LiveStatus & { streamOpen: boolean };

/**
 * Signals stored column-wise so the main thread never builds thousands of
 * objects just to render a virtualized feed or windowed chart markers.
 */
export interface SignalTable {
  count: number;
  time: Float64Array;
  barIndex: Uint32Array;
  price: Float64Array;
  macd: Float64Array;
  signal: Float64Array;
  /** 1 = BUY, 0 = SELL. */
  action: Uint8Array;
  /** -1 = below zero, 0 = unknown, 1 = above zero. */
  zone: Int8Array;
  extremeTime: Float64Array;
  extremeMacd: Float64Array;
  /** Trade plan the bot attaches when the signal fires (entry = price). */
  stopLoss: Float64Array;
  takeProfit: Float64Array;
  /** Entry-to-stop distance in price (1R). */
  risk: Float64Array;
  /** First bar after the signal where TP or SL was touched, or -1. */
  resolveBar: Int32Array;
  /** 1 = WIN, -1 = LOSS, 0 = OPEN (or not yet resolved at the live edge). */
  outcome: Int8Array;
  /** 1 = Q-Trend and Supertrend agreed at the signal bar, 0 = warm-up pass. */
  confluence: Uint8Array;
}

export interface AnalysisTiming {
  fetch: number;
  resample: number;
  macd: number;
  state: number;
  total: number;
}

export interface AnalysisSnapshot {
  /** Always 'live': the only source is the Deriv feed now. */
  source: string;
  timeframe: Timeframe;
  options: EngineOptions;
  /** Entry stream and payoff the active timeframe runs. */
  plan: StrategyPlan;
  bars: number;
  sourceBars: number;
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  macd: Float64Array;
  signal: Float64Array;
  zone: ZoneSeries;
  /** Q-Trend / Supertrend state per bar, for the rail's filter readout. */
  filters: TrendFilterSeries;
  signals: SignalTable;
  /** Per-trade outcome stats, computed once per analysis in the worker. */
  stats: TradeStats;
  timing: AnalysisTiming;
}

export type AnalysisPhase = 'fetch' | 'resample' | 'analyze' | 'snapshot';

export type WorkerRequest =
  | {
      type: 'load';
      requestId: number;
      timeframe: Timeframe;
      options: EngineOptions;
      pair?: PairId;
      /** Epoch seconds: signals before this are cleared from feed/stats. */
      statsSince?: number;
    }
  | {
      type: 'analyze';
      requestId: number;
      timeframe: Timeframe;
      options: EngineOptions;
      statsSince?: number;
    }
  | { type: 'liveBar'; requestId: number; bar: Candle };

export type WorkerResponse =
  | { type: 'progress'; requestId: number; phase: AnalysisPhase }
  | { type: 'analysis'; requestId: number; snapshot: AnalysisSnapshot }
  | { type: 'live'; snapshot: AnalysisSnapshot }
  | { type: 'error'; requestId: number; message: string };

/** Lower bound: first signal index whose barIndex is >= target. */
export function lowerBoundSignalBar(signals: SignalTable, target: number): number {
  let low = 0;
  let high = signals.count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((signals.barIndex[mid] ?? 0) < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Upper bound: first signal index whose barIndex is > target. */
export function upperBoundSignalBar(signals: SignalTable, target: number): number {
  let low = 0;
  let high = signals.count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((signals.barIndex[mid] ?? 0) <= target) low = mid + 1;
    else high = mid;
  }
  return low;
}
