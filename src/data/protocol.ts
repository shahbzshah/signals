import type { EngineOptions, Timeframe, ZoneSeries } from '../engine/types';

export interface DatasetMeta {
  id: string;
  label: string;
  bars: number;
  timeframeSeconds: number;
  first: number;
  last: number;
  priceLow: number;
  priceHigh: number;
  bytes: number;
  default: boolean;
}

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
  /** 1 = WIN, -1 = LOSS, 0 = OPEN (or not yet resolved at the playhead). */
  outcome: Int8Array;
}

export interface AnalysisTiming {
  fetch: number;
  resample: number;
  macd: number;
  state: number;
  total: number;
}

export interface AnalysisSnapshot {
  datasetId: string;
  timeframe: Timeframe;
  options: EngineOptions;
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
  signals: SignalTable;
  timing: AnalysisTiming;
}

export type AnalysisPhase = 'fetch' | 'resample' | 'analyze' | 'snapshot';

export type WorkerRequest = {
  type: 'analyze';
  requestId: number;
  datasetId: string;
  timeframe: Timeframe;
  sourceSeconds: number;
  options: EngineOptions;
};

export type WorkerResponse =
  | { type: 'progress'; requestId: number; phase: AnalysisPhase }
  | { type: 'analysis'; requestId: number; snapshot: AnalysisSnapshot }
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
