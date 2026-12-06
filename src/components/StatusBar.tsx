import { memo } from 'react';
import type { AnalysisSnapshot } from '../data/protocol';
import type { AnalysisPhase } from '../data/protocol';
import { formatInteger } from '../lib/format';

const PHASE_LABEL: Record<AnalysisPhase, string> = {
  fetch: 'fetching dataset',
  resample: 'resampling OHLCV',
  analyze: 'computing indicators',
  snapshot: 'packing window',
};

interface StatusBarProps {
  snapshot: AnalysisSnapshot | null;
  datasetLabel: string | null;
  loading: boolean;
  phase: AnalysisPhase | null;
  replayActive: boolean;
  replaySpeed: number;
}

function StatusBarImpl({
  snapshot,
  datasetLabel,
  loading,
  phase,
  replayActive,
  replaySpeed,
}: StatusBarProps) {
  return (
    <footer className="flex h-6 items-center gap-2 overflow-hidden border-t border-hairline bg-canvas px-3">
      <span className="numeric text-micro text-faint">UTC</span>
      <span className="text-faint" aria-hidden="true">
        ·
      </span>
      {snapshot ? (
        <>
          <span className="numeric text-micro text-muted">
            {datasetLabel ? `${datasetLabel} source` : snapshot.datasetId}
          </span>
          <span className="text-faint" aria-hidden="true">
            ·
          </span>
          <span className="numeric text-micro text-faint">
            {formatInteger(snapshot.bars)} bars · {formatInteger(snapshot.signals.count)} signals
          </span>
          <span className="text-faint" aria-hidden="true">
            ·
          </span>
          <span className="numeric text-micro text-faint">
            engine{' '}
            {(snapshot.timing.macd + snapshot.timing.state).toFixed(0)} ms
            {snapshot.timing.resample > 0
              ? ` · resample ${snapshot.timing.resample.toFixed(0)} ms`
              : ''}
            {snapshot.timing.total - snapshot.timing.macd - snapshot.timing.state > 1
              ? ` · snapshot ${(snapshot.timing.total - snapshot.timing.macd - snapshot.timing.state).toFixed(0)} ms`
              : ''}
          </span>
        </>
      ) : (
        <span className="numeric text-micro text-muted">loading local market data</span>
      )}

      {loading && (
        <>
          <span className="text-faint" aria-hidden="true">
            ·
          </span>
          <span className="numeric text-micro text-gold" aria-live="polite">
            {phase ? PHASE_LABEL[phase] : 'working'}
          </span>
        </>
      )}

      <span className="ml-auto numeric text-micro text-faint">
        {replayActive ? `REPLAY ${replaySpeed}×` : 'PROVISIONAL POINT 1'}
      </span>
    </footer>
  );
}

export const StatusBar = memo(StatusBarImpl);
