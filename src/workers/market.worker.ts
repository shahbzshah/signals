import {
  TIMEFRAME_SECONDS,
  type Candle,
  type CandleSeries,
  type EngineOptions,
} from '../engine/types';
import { analyzeStrategy } from '../engine/confluence';
import { applyLiveBar, candlesToSeries } from '../engine/liveSeries';
import { resampleSeries } from '../engine/resample';
import { buildSnapshot } from './snapshot';
import type {
  AnalysisPhase,
  AnalysisSnapshot,
  WorkerRequest,
  WorkerResponse,
} from '../data/protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;

const HEADER_BYTES = 16;
const FIELD_COUNT = 6;

interface View {
  timeframe: keyof typeof TIMEFRAME_SECONDS;
  options: EngineOptions;
  /** Epoch seconds: signals before this are cleared from feed/stats. */
  statsSince?: number;
}

let liveCandles: Candle[] | null = null;
let currentView: View | null = null;

function post(response: WorkerResponse, transfer?: Transferable[]) {
  scope.postMessage(response, transfer ?? []);
}

function progress(requestId: number, phase: AnalysisPhase) {
  post({ type: 'progress', requestId, phase });
}

function parseBinary(buffer: ArrayBuffer): CandleSeries {
  if (buffer.byteLength < HEADER_BYTES) {
    throw new Error('Dataset binary is shorter than its header');
  }

  const header = new Uint8Array(buffer, 0, 4);
  const magic = String.fromCharCode(header[0] ?? 0, header[1] ?? 0, header[2] ?? 0, header[3] ?? 0);
  if (magic !== 'XAU1') throw new Error(`Unexpected dataset magic: ${magic}`);

  const view = new DataView(buffer);
  const version = view.getUint32(4, true);
  if (version !== 1) throw new Error(`Unsupported dataset version: ${version}`);

  const count = view.getUint32(8, true);
  const stride = count * 8;
  const expected = HEADER_BYTES + stride * FIELD_COUNT;
  if (buffer.byteLength !== expected) {
    throw new Error(`Dataset byte length ${buffer.byteLength} does not match ${expected}`);
  }

  const at = (index: number) => HEADER_BYTES + stride * index;
  return {
    length: count,
    time: new Float64Array(buffer, at(0), count),
    open: new Float64Array(buffer, at(1), count),
    high: new Float64Array(buffer, at(2), count),
    low: new Float64Array(buffer, at(3), count),
    close: new Float64Array(buffer, at(4), count),
    volume: new Float64Array(buffer, at(5), count),
  };
}

function seriesToCandles(series: CandleSeries): Candle[] {
  const candles: Candle[] = [];
  for (let index = 0; index < series.length; index += 1) {
    candles.push({
      time: series.time[index] ?? 0,
      open: series.open[index] ?? 0,
      high: series.high[index] ?? 0,
      low: series.low[index] ?? 0,
      close: series.close[index] ?? 0,
      volume: series.volume[index] ?? 0,
    });
  }
  return candles;
}

function transferables(snapshot: AnalysisSnapshot): Transferable[] {
  const list: Transferable[] = [
    snapshot.time.buffer,
    snapshot.open.buffer,
    snapshot.high.buffer,
    snapshot.low.buffer,
    snapshot.close.buffer,
    snapshot.volume.buffer,
    snapshot.macd.buffer,
    snapshot.signal.buffer,
    snapshot.zone.confirmedSide.buffer,
    snapshot.zone.pendingSide.buffer,
    snapshot.zone.pendingBars.buffer,
    snapshot.zone.extremeValue.buffer,
    snapshot.zone.extremeTime.buffer,
    snapshot.filters.qTrend.buffer,
    snapshot.filters.supertrend.buffer,
    snapshot.signals.time.buffer,
    snapshot.signals.barIndex.buffer,
    snapshot.signals.price.buffer,
    snapshot.signals.macd.buffer,
    snapshot.signals.signal.buffer,
    snapshot.signals.action.buffer,
    snapshot.signals.zone.buffer,
    snapshot.signals.extremeTime.buffer,
    snapshot.signals.extremeMacd.buffer,
    snapshot.signals.stopLoss.buffer,
    snapshot.signals.takeProfit.buffer,
    snapshot.signals.risk.buffer,
    snapshot.signals.resolveBar.buffer,
    snapshot.signals.outcome.buffer,
    snapshot.signals.confluence.buffer,
  ];
  return list;
}

/**
 * Re-run the engine over the current live series for the requested view.
 * The live series grows every minute, so nothing is cached: a full pass
 * over ~5k bars is a few milliseconds.
 */
function analyzeCurrent(
  view: View,
  requestId: number,
  compute: { fetch: number },
): AnalysisSnapshot {
  if (!liveCandles || liveCandles.length === 0) {
    throw new Error('Live series is not loaded');
  }
  const bucketSeconds = TIMEFRAME_SECONDS[view.timeframe];
  const base = candlesToSeries(liveCandles);

  progress(requestId, 'resample');
  const resampleStartedAt = performance.now();
  const series = bucketSeconds === 60 ? base : resampleSeries(base, bucketSeconds);
  const resampleMs = performance.now() - resampleStartedAt;

  progress(requestId, 'analyze');
  const analysis = analyzeStrategy(series, view.timeframe, view.options);

  progress(requestId, 'snapshot');
  return buildSnapshot(view.timeframe, series, analysis, {
    fetch: compute.fetch,
    resample: resampleMs,
  }, liveCandles.length, view.statsSince ?? 0);
}

async function handleLoad(request: Extract<WorkerRequest, { type: 'load' }>) {
  const { requestId, timeframe, options, statsSince } = request;
  currentView = { timeframe, options, statsSince };

  progress(requestId, 'fetch');
  const startedAt = performance.now();
  const pair = request.pair ?? 'gold';
  const response = await fetch(`/api/live/snapshot?symbol=${pair}`, { cache: 'no-store' });
  if (response.status === 503) {
    throw new Error('Live feed not ready yet (503)');
  }
  if (!response.ok) {
    throw new Error(`Live snapshot failed to load (${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  const fetchMs = performance.now() - startedAt;
  liveCandles = seriesToCandles(parseBinary(buffer));
  if (liveCandles.length === 0) throw new Error('Live snapshot is empty');

  const snapshot = analyzeCurrent(currentView, requestId, { fetch: fetchMs });
  post({ type: 'analysis', requestId, snapshot }, transferables(snapshot));
}

function handleAnalyze(request: Extract<WorkerRequest, { type: 'analyze' }>) {
  const { requestId, timeframe, options, statsSince } = request;
  currentView = { timeframe, options, statsSince };
  const snapshot = analyzeCurrent(currentView, requestId, { fetch: 0 });
  post({ type: 'analysis', requestId, snapshot }, transferables(snapshot));
}

function handleLiveBar(request: Extract<WorkerRequest, { type: 'liveBar' }>) {
  if (!liveCandles || !currentView) return;
  const applied = applyLiveBar(liveCandles, request.bar);
  if (applied === 'ignored') return;
  const snapshot = analyzeCurrent(currentView, request.requestId, { fetch: 0 });
  post({ type: 'live', snapshot }, transferables(snapshot));
}

scope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request) return;

  const run = async () => {
    if (request.type === 'load') await handleLoad(request);
    else if (request.type === 'analyze') handleAnalyze(request);
    else if (request.type === 'liveBar') handleLiveBar(request);
  };

  run().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'error', requestId: request.requestId, message });
  });
});
