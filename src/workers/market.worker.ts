import {
  TIMEFRAME_SECONDS,
  type AnalysisResult,
  type CandleSeries,
  type EngineOptions,
} from '../engine/types';
import { analyzeSeries } from '../engine/provisional';
import { resampleSeries } from '../engine/resample';
import type {
  AnalysisPhase,
  AnalysisSnapshot,
  SignalTable,
  WorkerRequest,
  WorkerResponse,
} from '../data/protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;

const HEADER_BYTES = 16;
const FIELD_COUNT = 6;
const ANALYSIS_CACHE_LIMIT = 6;

interface DatasetEntry {
  series: CandleSeries;
}

interface AnalysisEntry {
  series: CandleSeries;
  analysis: AnalysisResult;
  compute: {
    fetch: number;
    resample: number;
    macd: number;
    state: number;
  };
}

const datasets = new Map<string, DatasetEntry>();
const resampled = new Map<string, { series: CandleSeries; elapsedMs: number }>();
const analyses = new Map<string, AnalysisEntry>();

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

async function getDataset(
  datasetId: string,
  requestId: number,
): Promise<{ entry: DatasetEntry; fetchMs: number }> {
  const cached = datasets.get(datasetId);
  if (cached) return { entry: cached, fetchMs: 0 };

  progress(requestId, 'fetch');
  const startedAt = performance.now();
  const response = await fetch(`/api/datasets/${encodeURIComponent(datasetId)}/binary`, {
    cache: 'force-cache',
  });
  if (!response.ok) {
    throw new Error(`Dataset ${datasetId} failed to load (${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  const entry: DatasetEntry = { series: parseBinary(buffer) };
  datasets.set(datasetId, entry);
  return { entry, fetchMs: performance.now() - startedAt };
}

function getSeries(
  datasetId: string,
  sourceSeconds: number,
  bucketSeconds: number,
  requestId: number,
): { series: CandleSeries; resampleMs: number } {
  const dataset = datasets.get(datasetId);
  if (!dataset) throw new Error(`Dataset ${datasetId} is not loaded`);

  if (bucketSeconds === sourceSeconds) {
    return { series: dataset.series, resampleMs: 0 };
  }

  const key = `${datasetId}:${bucketSeconds}`;
  const cached = resampled.get(key);
  if (cached) return { series: cached.series, resampleMs: 0 };

  progress(requestId, 'resample');
  const startedAt = performance.now();
  const series = resampleSeries(dataset.series, bucketSeconds);
  const elapsedMs = performance.now() - startedAt;
  resampled.set(key, { series, elapsedMs });
  return { series, resampleMs: elapsedMs };
}

function optionsSignature(options: EngineOptions): string {
  return [
    options.fastLength,
    options.slowLength,
    options.signalLength,
    options.zeroBreakConfirmBars,
    options.firstPerZoneOnly ? 1 : 0,
  ].join('/');
}

function getAnalysis(
  datasetId: string,
  timeframe: keyof typeof TIMEFRAME_SECONDS,
  series: CandleSeries,
  options: EngineOptions,
  requestId: number,
  compute: { fetch: number; resample: number },
): AnalysisEntry {
  const key = `${datasetId}:${timeframe}:${optionsSignature(options)}`;
  const cached = analyses.get(key);
  if (cached) {
    // Refresh LRU position without re-running the engine.
    analyses.delete(key);
    analyses.set(key, cached);
    return { ...cached, compute: { ...cached.compute, fetch: compute.fetch } };
  }

  progress(requestId, 'analyze');
  const analysis = analyzeSeries(series, timeframe, options);
  const entry: AnalysisEntry = {
    series,
    analysis,
    compute: {
      fetch: compute.fetch,
      resample: compute.resample,
      macd: analysis.timingMs.macd,
      state: analysis.timingMs.state,
    },
  };

  analyses.set(key, entry);
  while (analyses.size > ANALYSIS_CACHE_LIMIT) {
    const oldest = analyses.keys().next().value;
    if (oldest === undefined) break;
    analyses.delete(oldest);
  }
  return entry;
}

function buildSignalTable(analysis: AnalysisResult): SignalTable {
  const count = analysis.signals.length;
  const table: SignalTable = {
    count,
    time: new Float64Array(count),
    barIndex: new Uint32Array(count),
    price: new Float64Array(count),
    macd: new Float64Array(count),
    signal: new Float64Array(count),
    action: new Uint8Array(count),
    zone: new Int8Array(count),
    extremeTime: new Float64Array(count),
    extremeMacd: new Float64Array(count),
    stopLoss: new Float64Array(count),
    takeProfit: new Float64Array(count),
    risk: new Float64Array(count),
    resolveBar: new Int32Array(count).fill(-1),
    outcome: new Int8Array(count),
  };

  for (let index = 0; index < count; index += 1) {
    const signal = analysis.signals[index];
    if (!signal) continue;
    table.time[index] = signal.time;
    table.barIndex[index] = signal.barIndex;
    table.price[index] = signal.price;
    table.macd[index] = signal.macd;
    table.signal[index] = signal.signal;
    table.action[index] = signal.action === 'BUY' ? 1 : 0;
    table.zone[index] = signal.zone === 'ABOVE_ZERO' ? 1 : signal.zone === 'BELOW_ZERO' ? -1 : 0;
    table.extremeTime[index] = signal.extremeTime;
    table.extremeMacd[index] = signal.extremeMacd;
    const trade = analysis.trades[index];
    if (!trade) continue;
    table.stopLoss[index] = trade.stopLoss;
    table.takeProfit[index] = trade.takeProfit;
    table.risk[index] = trade.risk;
    table.resolveBar[index] = trade.resolveBar;
    table.outcome[index] =
      trade.outcome === 'WIN' ? 1 : trade.outcome === 'LOSS' ? -1 : 0;
  }

  return table;
}

function buildSnapshot(
  datasetId: string,
  timeframe: keyof typeof TIMEFRAME_SECONDS,
  series: CandleSeries,
  entry: AnalysisEntry,
): AnalysisSnapshot {
  const startedAt = performance.now();
  const { analysis } = entry;
  const signals = buildSignalTable(analysis);

  const snapshot: AnalysisSnapshot = {
    datasetId,
    timeframe,
    options: analysis.options,
    bars: analysis.bars,
    sourceBars: datasets.get(datasetId)?.series.length ?? series.length,
    time: series.time.slice(),
    open: series.open.slice(),
    high: series.high.slice(),
    low: series.low.slice(),
    close: series.close.slice(),
    volume: series.volume.slice(),
    macd: analysis.macd.slice(),
    signal: analysis.signal.slice(),
    zone: {
      confirmedSide: analysis.zone.confirmedSide.slice(),
      pendingSide: analysis.zone.pendingSide.slice(),
      pendingBars: analysis.zone.pendingBars.slice(),
      extremeValue: analysis.zone.extremeValue.slice(),
      extremeTime: analysis.zone.extremeTime.slice(),
    },
    signals,
    timing: {
      fetch: entry.compute.fetch,
      resample: entry.compute.resample,
      macd: entry.compute.macd,
      state: entry.compute.state,
      total: entry.compute.macd + entry.compute.state,
    },
  };

  // Snapshot assembly time is folded into the total so the status bar reflects
  // everything the worker did for this request without a second timer field.
  snapshot.timing.total += performance.now() - startedAt;
  return snapshot;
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
  ];
  return list;
}

async function handleAnalyze(request: WorkerRequest) {
  const { requestId, datasetId, timeframe, sourceSeconds, options } = request;
  const bucketSeconds = TIMEFRAME_SECONDS[timeframe];

  const { entry: dataset, fetchMs } = await getDataset(datasetId, requestId);
  if (dataset.series.length === 0) throw new Error(`Dataset ${datasetId} is empty`);

  const { series, resampleMs } = getSeries(datasetId, sourceSeconds, bucketSeconds, requestId);
  const analysisEntry = getAnalysis(datasetId, timeframe, series, options, requestId, {
    fetch: fetchMs,
    resample: resampleMs,
  });

  progress(requestId, 'snapshot');
  const snapshot = buildSnapshot(datasetId, timeframe, series, analysisEntry);
  post({ type: 'analysis', requestId, snapshot }, transferables(snapshot));
}

scope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request || request.type !== 'analyze') return;

  handleAnalyze(request).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'error', requestId: request.requestId, message });
  });
});
