import { memo } from 'react';
import type { AnalysisPhase, AnalysisSnapshot, LiveStatusWithStream } from '../data/protocol';
import { formatInteger } from '../lib/format';

const PHASE_LABEL: Record<AnalysisPhase, string> = {
  fetch: 'fetching live snapshot',
  resample: 'resampling OHLCV',
  analyze: 'computing indicators',
  snapshot: 'packing window',
};

interface StatusBarProps {
  snapshot: AnalysisSnapshot | null;
  liveStatus: LiveStatusWithStream | null;
  loading: boolean;
  phase: AnalysisPhase | null;
}

function formatTickAge(liveStatus: LiveStatusWithStream | null): string {
  if (!liveStatus || liveStatus.lastTickAgeMs === null) return 'no ticks yet';
  const seconds = Math.floor(liveStatus.lastTickAgeMs / 1000);
  if (seconds < 5) return 'tick just now';
  if (seconds < 60) return `last tick ${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `last tick ${minutes}m ago`;
  return `last tick ${Math.floor(minutes / 60)}h ago`;
}

function StatusBarImpl({ snapshot, liveStatus, loading, phase }: StatusBarProps) {
  // Liveness is the connection itself (see TopBar): the server drops
  // `connected` after 3 consecutive failed polls, and the GoldAPI source only
  // moves its price every ~30–60 s, so tick age alone must not flip the badge.
  const liveNow =
    liveStatus !== null && liveStatus.connected && liveStatus.streamOpen;
  const feedKnown = liveStatus !== null && liveStatus.connected;

  return (
    <footer className="statusbar flex h-6 items-center gap-2 overflow-hidden border-t border-hairline bg-canvas px-3">
      <span className="numeric text-micro text-faint">UTC</span>
      <span className="text-faint" aria-hidden="true">
        ·
      </span>
      {snapshot ? (
        <>
          <span className="numeric text-micro text-muted">
            {liveStatus?.sourceLabel ?? 'Live'} · {formatInteger(snapshot.bars)} bars ·{' '}
            {formatInteger(snapshot.signals.count)} signals
          </span>
          <span className="status-timing text-faint" aria-hidden="true">
            ·
          </span>
          <span className="status-timing numeric text-micro text-faint">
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
        <span className="numeric text-micro text-muted">connecting to the live feed</span>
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

      <span
        className={`ml-auto numeric text-micro ${liveNow ? 'text-bull' : feedKnown ? 'text-gold' : 'text-faint'}`}
      >
        {liveNow ? 'LIVE' : feedKnown ? 'PAUSED' : 'CONNECTING'} · {formatTickAge(liveStatus)}
        {(liveStatus?.rejectedTicks ?? 0) > 0 && (
          <span title="Ticks held as outliers (>3% jump) until a second print agreed">
            {' '}
            · {liveStatus?.rejectedTicks} bad ticks rejected
          </span>
        )}
      </span>
    </footer>
  );
}

export const StatusBar = memo(StatusBarImpl);
