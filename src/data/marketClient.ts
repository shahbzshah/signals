import type { Candle, EngineOptions, Timeframe } from '../engine/types';
import type {
  AnalysisPhase,
  AnalysisSnapshot,
  LiveStatus,
  PairId,
  WorkerRequest,
  WorkerResponse,
} from './protocol';
import { PAIRS } from './protocol';

export interface ViewParams {
  timeframe: Timeframe;
  options: EngineOptions;
  pair: PairId;
  /** Epoch seconds: signals before this are cleared from feed/stats. */
  statsSince?: number;
}

export function feedSymbol(pair: PairId): string {
  return PAIRS.find((p) => p.id === pair)?.feed ?? 'gold';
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
  /** Called for every tick-driven snapshot the worker pushes. */
  onLiveSnapshot: ((snapshot: AnalysisSnapshot) => void) | null = null;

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
    if (response.type === 'live') {
      this.onLiveSnapshot?.(response.snapshot);
      return;
    }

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

  private request(
    request: WorkerRequest,
    onProgress?: (phase: AnalysisPhase) => void,
  ): Promise<AnalysisSnapshot> {
    if (this.disposed) return Promise.reject(new Error('Market worker has been disposed'));

    return new Promise<AnalysisSnapshot>((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject, onProgress });
      this.worker.postMessage(request);
    });
  }

  /** Fetch the live snapshot from the server and analyze it for this view. */
  loadLive(params: ViewParams, onProgress?: (phase: AnalysisPhase) => void): Promise<AnalysisSnapshot> {
    return this.request(
      { type: 'load', requestId: this.nextRequestId++, timeframe: params.timeframe, options: params.options, pair: params.pair, statsSince: params.statsSince },
      onProgress,
    );
  }

  /** Re-run the engine over the already-loaded live series. */
  analyze(params: ViewParams, onProgress?: (phase: AnalysisPhase) => void): Promise<AnalysisSnapshot> {
    return this.request(
      { type: 'analyze', requestId: this.nextRequestId++, timeframe: params.timeframe, options: params.options, statsSince: params.statsSince },
      onProgress,
    );
  }

  /** Push one live bar (forming or closed) into the worker. Fire-and-forget:
   * the re-analyzed snapshot arrives via onLiveSnapshot. */
  postLiveBar(bar: Candle) {
    if (this.disposed) return;
    this.worker.postMessage({
      type: 'liveBar',
      requestId: this.nextRequestId++,
      bar,
    } satisfies WorkerRequest);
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

export async function fetchLiveStatus(pair: PairId = 'gold'): Promise<LiveStatus> {
  const response = await fetch(`/api/live/status?symbol=${feedSymbol(pair)}`);
  if (!response.ok) throw new Error(`Live status failed to load (${response.status})`);
  return (await response.json()) as LiveStatus;
}
