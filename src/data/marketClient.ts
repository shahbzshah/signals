import type { EngineOptions, Timeframe } from '../engine/types';
import type {
  AnalysisPhase,
  AnalysisSnapshot,
  DatasetMeta,
  WorkerRequest,
  WorkerResponse,
} from './protocol';

export interface AnalyzeParams {
  datasetId: string;
  timeframe: Timeframe;
  sourceSeconds: number;
  options: EngineOptions;
}

interface PendingRequest {
  resolve: (snapshot: AnalysisSnapshot) => void;
  reject: (error: Error) => void;
  onProgress?: (phase: AnalysisPhase) => void;
}

export class MarketWorkerClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, PendingRequest>();
  private nextRequestId = 1;
  private disposed = false;

  constructor() {
    this.worker = new Worker(new URL('../workers/market.worker.ts', import.meta.url), {
      type: 'module',
      name: 'market-engine',
    });
    this.worker.addEventListener('message', this.handleMessage);
    this.worker.addEventListener('error', this.handleWorkerError);
  }

  private handleMessage = (event: MessageEvent<WorkerResponse>) => {
    const response = event.data;
    const pending = this.pending.get(response.requestId);
    if (!pending) return;

    if (response.type === 'progress') {
      pending.onProgress?.(response.phase);
      return;
    }

    this.pending.delete(response.requestId);
    if (response.type === 'analysis') {
      pending.resolve(response.snapshot);
    } else {
      pending.reject(new Error(response.message));
    }
  };

  private handleWorkerError = (event: ErrorEvent) => {
    const error = new Error(event.message || 'Market worker crashed');
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  };

  analyze(params: AnalyzeParams, onProgress?: (phase: AnalysisPhase) => void): Promise<AnalysisSnapshot> {
    if (this.disposed) return Promise.reject(new Error('Market worker has been disposed'));

    const requestId = this.nextRequestId++;
    const request: WorkerRequest = {
      type: 'analyze',
      requestId,
      datasetId: params.datasetId,
      timeframe: params.timeframe,
      sourceSeconds: params.sourceSeconds,
      options: params.options,
    };

    return new Promise<AnalysisSnapshot>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject, onProgress });
      this.worker.postMessage(request);
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.removeEventListener('message', this.handleMessage);
    this.worker.removeEventListener('error', this.handleWorkerError);
    for (const pending of this.pending.values()) {
      pending.reject(new Error('Market worker terminated'));
    }
    this.pending.clear();
    this.worker.terminate();
  }
}

export async function fetchDatasetCatalog(): Promise<DatasetMeta[]> {
  const response = await fetch('/api/datasets');
  if (!response.ok) throw new Error(`Dataset catalog failed to load (${response.status})`);
  return (await response.json()) as DatasetMeta[];
}
