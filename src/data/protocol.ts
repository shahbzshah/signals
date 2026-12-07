import type { Candle, EngineOptions, Timeframe, ZoneSeries } from '../engine/types';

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

export type WorkerRequest =
  | { type: 'load'; requestId: number; timeframe: Timeframe; options: EngineOptions }
  | { type: 'analyze'; requestId: number; timeframe: Timeframe; options: EngineOptions }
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
