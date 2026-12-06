import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartWorkspace } from './components/ChartWorkspace';
import { ReplayControls, type ReplaySpeed } from './components/ReplayControls';
import { AlertPanel, SignalFeed, ZonePanel } from './components/SignalRail';
import { StatusBar } from './components/StatusBar';
import { TopBar } from './components/TopBar';
import { MarketWorkerClient, fetchDatasetCatalog } from './data/marketClient';
import type { AnalysisPhase, AnalysisSnapshot, DatasetMeta } from './data/protocol';
import {
  lowerBoundSignalBar,
  upperBoundSignalBar,
} from './data/protocol';
import {
  DEFAULT_ENGINE_OPTIONS,
  TIMEFRAME_SECONDS,
  TIMEFRAMES,
  type EngineOptions,
  type Timeframe,
} from './engine/types';
import {
  notificationPermission,
  playSignalChime,
  requestNotificationPermission,
  showSignalNotification,
  unlockAudio,
} from './lib/alerts';
import { clamp, formatPrice, formatStamp } from './lib/format';

const STORAGE_NOTIFICATIONS = 'xau.notifications';
const STORAGE_CHIME = 'xau.chime';

function readStoredBool(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function storeBool(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Storage can be disabled; alert choices simply won't persist.
  }
}

function findBarAtOrBefore(times: Float64Array, target: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((times[mid] ?? 0) <= target) low = mid + 1;
    else high = mid;
  }
  return clamp(low > 0 ? low - 1 : 0, 0, Math.max(0, times.length - 1));
}

function optionsEqual(a: EngineOptions, b: EngineOptions): boolean {
  return (
    a.fastLength === b.fastLength &&
    a.slowLength === b.slowLength &&
    a.signalLength === b.signalLength &&
    a.zeroBreakConfirmBars === b.zeroBreakConfirmBars &&
    a.firstPerZoneOnly === b.firstPerZoneOnly
  );
}

function LoadingPane({ label }: { label: string }) {
  return (
    <div className="grid h-full place-items-center bg-canvas">
      <div className="text-center">
        <p className="section-label">XAU/USD · Provisional Point 1</p>
        <p className="mt-2 text-label text-muted">{label}</p>
        <div className="mx-auto mt-4 h-px w-40 bg-hairline">
          <div className="skeleton-pulse h-px w-1/2 bg-gold" />
        </div>
      </div>
    </div>
  );
}

function ErrorPane({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="grid h-full place-items-center bg-canvas px-6">
      <div className="max-w-md border border-hairline bg-panel p-5">
        <p className="section-label text-bear">{title}</p>
        <p className="mt-2 text-label text-muted">{message}</p>
        <button type="button" className="desk-button mt-4" onClick={onRetry}>
          Retry
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [datasets, setDatasets] = useState<DatasetMeta[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [datasetId, setDatasetId] = useState('gold-5m-1y');
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [options, setOptions] = useState<EngineOptions>(DEFAULT_ENGINE_OPTIONS);
  const [snapshot, setSnapshot] = useState<AnalysisSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<AnalysisPhase | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisAttempt, setAnalysisAttempt] = useState(0);

  const [replayActive, setReplayActive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [cursor, setCursor] = useState(0);

  const [focusBar, setFocusBar] = useState<number | null>(null);
  const [focusToken, setFocusToken] = useState(0);

  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    notificationPermission(),
  );
  const [notificationsEnabled, setNotificationsEnabled] = useState(() =>
    readStoredBool(STORAGE_NOTIFICATIONS),
  );
  const [chimeEnabled, setChimeEnabled] = useState(() => readStoredBool(STORAGE_CHIME));

  const clientRef = useRef<MarketWorkerClient | null>(null);
  const requestSeqRef = useRef(0);
  const cursorRef = useRef(0);
  const previousCursorRef = useRef(0);
  const cursorKeyRef = useRef('');

  cursorRef.current = cursor;

  const sourceMeta = datasets.find((dataset) => dataset.id === datasetId) ?? null;

  // Dataset catalog.
  useEffect(() => {
    let cancelled = false;
    setCatalogError(null);
    fetchDatasetCatalog()
      .then((list) => {
        if (cancelled) return;
        setDatasets(list);
        setDatasetId((current) =>
          list.some((item) => item.id === current)
            ? current
            : (list.find((item) => item.default)?.id ?? list[0]?.id ?? current),
        );
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setCatalogError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [catalogAttempt]);

  // One worker for the whole session; every analysis and resample stays off
  // the main thread.
  useEffect(() => {
    const client = new MarketWorkerClient();
    clientRef.current = client;
    return () => {
      client.dispose();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, []);

  // Analysis request for the current source / timeframe / parameters.
  useEffect(() => {
    const client = clientRef.current;
    if (!client || !sourceMeta) return;
    const requestId = ++requestSeqRef.current;
    setLoading(true);
    setAnalysisError(null);
    setPhase(null);

    client
      .analyze(
        {
          datasetId,
          timeframe,
          sourceSeconds: sourceMeta.timeframeSeconds,
          options,
        },
        (nextPhase) => {
          if (requestId === requestSeqRef.current) setPhase(nextPhase);
        },
      )
      .then((next) => {
        if (requestId !== requestSeqRef.current) return;

        // A new source or timeframe starts a fresh replay position near the
        // end of history. Parameter-only recomputes keep the current cursor.
        const key = `${next.datasetId}:${next.timeframe}`;
        let nextCursor = clamp(cursorRef.current, 0, next.bars - 1);
        if (cursorKeyRef.current !== key) {
          cursorKeyRef.current = key;
          nextCursor = Math.max(0, Math.floor(next.bars * 0.9));
        }
        setPlaying(false);
        cursorRef.current = nextCursor;
        previousCursorRef.current = nextCursor;
        setCursor(nextCursor);

        setSnapshot(next);
        setLoading(false);
        setPhase(null);
      })
      .catch((error: unknown) => {
        if (requestId !== requestSeqRef.current) return;
        setAnalysisError(error instanceof Error ? error.message : String(error));
        setLoading(false);
        setPhase(null);
      });
  }, [datasetId, timeframe, options, sourceMeta, analysisAttempt]);

  // Replay clock: speeds are candles per second, batched by animation frame.
  // At 100x, paint at 20 Hz instead of every frame; each batch reveals several
  // candles, which keeps the chart and rail work per second bounded.
  useEffect(() => {
    if (!replayActive || !playing || !snapshot) return;

    let frame = 0;
    let last = performance.now();
    let lastCommit = last;
    let carry = 0;
    const commitIntervalMs = speed >= 100 ? 100 : 0;

    const tick = (now: number) => {
      const elapsed = clamp(now - last, 0, 1000);
      last = now;
      carry += (elapsed * speed) / 1000;
      const steps = Math.floor(carry);
      const ready = commitIntervalMs === 0 || now - lastCommit >= commitIntervalMs;

      if (steps > 0 && ready) {
        // Cap the batch so a delayed frame cannot trigger a full window
        // rebuild on the chart. Leftover carry is consumed next frame.
        const advance = Math.min(steps, 16);
        carry -= advance;
        lastCommit = now;
        const current = cursorRef.current;
        const next = Math.min(current + advance, snapshot.bars - 1);
        if (next !== current) {
          cursorRef.current = next;
          setCursor(next);
        }
        if (next >= snapshot.bars - 1) {
          setPlaying(false);
          return;
        }
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [replayActive, playing, speed, snapshot]);

  useEffect(() => {
    if (
      notificationsEnabled &&
      permission !== 'granted'
    ) {
      setNotificationsEnabled(false);
    }
  }, [notificationsEnabled, permission]);

  useEffect(() => {
    storeBool(STORAGE_NOTIFICATIONS, notificationsEnabled);
  }, [notificationsEnabled]);

  useEffect(() => {
    storeBool(STORAGE_CHIME, chimeEnabled);
  }, [chimeEnabled]);

  useEffect(() => {
    const refresh = () => setPermission(notificationPermission());
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const fireSignalAlert = useCallback(
    (signalIndex: number) => {
      if (!snapshot) return;
      const signals = snapshot.signals;
      const action = signals.action[signalIndex] === 1 ? 'BUY' : 'SELL';
      const time = signals.time[signalIndex] ?? 0;
      const price = signals.price[signalIndex] ?? 0;
      const stopLoss = signals.stopLoss[signalIndex] ?? Number.NaN;
      const takeProfit = signals.takeProfit[signalIndex] ?? Number.NaN;

      if (chimeEnabled) playSignalChime(action);
      if (notificationsEnabled) {
        showSignalNotification({
          action,
          timeframe,
          price: formatPrice(price),
          time: formatStamp(time, true),
          trade:
            Number.isFinite(stopLoss) && Number.isFinite(takeProfit)
              ? `SL ${formatPrice(stopLoss)} · TP ${formatPrice(takeProfit)}`
              : undefined,
        });
      }
    },
    [snapshot, chimeEnabled, notificationsEnabled, timeframe],
  );

  // Fire alerts only for bars the replay clock actually advances through.
  useEffect(() => {
    const previous = previousCursorRef.current;
    if (!replayActive || !playing || !snapshot) {
      previousCursorRef.current = cursor;
      return;
    }
    if (cursor <= previous) {
      previousCursorRef.current = cursor;
      return;
    }

    const from = upperBoundSignalBar(snapshot.signals, previous);
    const to = upperBoundSignalBar(snapshot.signals, cursor);
    for (let index = from; index < to; index += 1) fireSignalAlert(index);
    previousCursorRef.current = cursor;
  }, [cursor, replayActive, playing, snapshot, fireSignalAlert]);

  const handleTimeframeChange = useCallback(
    (next: Timeframe) => {
      if (next === timeframe) return;
      const required = TIMEFRAME_SECONDS[next];
      if (sourceMeta && sourceMeta.timeframeSeconds > required) {
        const replacement = datasets.find((dataset) => dataset.timeframeSeconds <= required);
        if (replacement) setDatasetId(replacement.id);
      }
      setTimeframe(next);
    },
    [timeframe, sourceMeta, datasets],
  );

  const handleDatasetChange = useCallback(
    (nextId: string) => {
      if (nextId === datasetId) return;
      const meta = datasets.find((dataset) => dataset.id === nextId);
      setDatasetId(nextId);
      if (meta && TIMEFRAME_SECONDS[timeframe] < meta.timeframeSeconds) {
        const base = TIMEFRAMES.find(
          (item) => TIMEFRAME_SECONDS[item] === meta.timeframeSeconds,
        );
        setTimeframe(base ?? '5m');
      }
    },
    [datasetId, datasets, timeframe],
  );

  const handleApplyOptions = useCallback(
    (next: EngineOptions) => {
      setOptions((current) => (optionsEqual(current, next) ? current : next));
    },
    [],
  );

  const toggleReplay = useCallback(() => {
    if (!snapshot) return;
    setPlaying(false);
    if (replayActive) {
      setReplayActive(false);
      return;
    }

    let start = cursorRef.current;
    if (start <= 0 || start >= snapshot.bars - 2) {
      start = Math.floor(snapshot.bars * 0.9);
    }
    start = clamp(start, 0, snapshot.bars - 1);
    cursorRef.current = start;
    previousCursorRef.current = start;
    setCursor(start);
    setReplayActive(true);
  }, [snapshot, replayActive]);

  // Scrubbing seeks immediately: the old 50 ms debounce let the replay clock
  // keep advancing the controlled slider under the user's finger, so a drag
  // felt stuck. seekToBar pauses playback synchronously, so the thumb follows.
  const seekToBar = useCallback(
    (bar: number) => {
      if (!snapshot) return;
      setPlaying(false);
      const next = clamp(Math.round(bar), 0, snapshot.bars - 1);
      cursorRef.current = next;
      previousCursorRef.current = next;
      setCursor(next);
    },
    [snapshot],
  );

  const jumpToTime = useCallback(
    (utcSeconds: number) => {
      if (!snapshot) return;
      seekToBar(findBarAtOrBefore(snapshot.time, utcSeconds));
    },
    [snapshot, seekToBar],
  );

  const stepForward = useCallback(() => {
    if (!snapshot) return;
    setPlaying(false);
    const next = Math.min(cursorRef.current + 1, snapshot.bars - 1);
    if (next === cursorRef.current) return;
    cursorRef.current = next;
    previousCursorRef.current = next;
    setCursor(next);

    const from = lowerBoundSignalBar(snapshot.signals, next);
    const to = upperBoundSignalBar(snapshot.signals, next);
    for (let index = from; index < to; index += 1) fireSignalAlert(index);
  }, [snapshot, fireSignalAlert]);

  const togglePlay = useCallback(() => {
    if (!snapshot || !replayActive) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    let start = cursorRef.current;
    if (start >= snapshot.bars - 1) start = Math.floor(snapshot.bars * 0.9);
    start = clamp(start, 0, snapshot.bars - 1);
    cursorRef.current = start;
    previousCursorRef.current = start;
    setCursor(start);
    setPlaying(true);
  }, [snapshot, replayActive, playing]);

  const toggleNotifications = useCallback(async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === 'granted') setNotificationsEnabled(true);
  }, [notificationsEnabled]);

  const toggleChime = useCallback(() => {
    unlockAudio();
    setChimeEnabled((value) => !value);
  }, []);

  const handleSelectSignal = useCallback(
    (barIndex: number) => {
      if (!snapshot) return;
      if (replayActive) {
        seekToBar(barIndex);
        setFocusBar(barIndex);
        setFocusToken((token) => token + 1);
        return;
      }
      setPlaying(false);
      setFocusBar(barIndex);
      setFocusToken((token) => token + 1);
    },
    [snapshot, replayActive, seekToBar],
  );

  const activeBar = snapshot
    ? replayActive
      ? clamp(cursor, 0, snapshot.bars - 1)
      : snapshot.bars - 1
    : 0;
  const activeTime = snapshot?.time[activeBar] ?? 0;
  const revealedSignalCount = snapshot
    ? replayActive
      ? upperBoundSignalBar(snapshot.signals, activeBar)
      : snapshot.signals.count
    : 0;

  const chart = snapshot ? (
    <ChartWorkspace
      data={snapshot}
      replayActive={replayActive}
      replayPlaying={playing}
      replayCursor={activeBar}
      focusToken={focusToken}
      focusBar={focusBar}
    />
  ) : analysisError || catalogError ? (
    <ErrorPane
      title={analysisError ? 'Indicator engine error' : 'Market data unavailable'}
      message={analysisError ?? catalogError ?? 'Unknown error'}
      onRetry={() => {
        if (analysisError) setAnalysisAttempt((attempt) => attempt + 1);
        else setCatalogAttempt((attempt) => attempt + 1);
      }}
    />
  ) : (
    <LoadingPane label="Loading local market data and the provisional engine…" />
  );

  return (
    <div className="grid h-full grid-rows-[44px_minmax(0,1fr)_24px] bg-canvas">
      <TopBar
        datasets={datasets}
        datasetId={datasetId}
        timeframe={timeframe}
        options={options}
        replayActive={replayActive}
        replayDisabled={!snapshot}
        loading={loading}
        onDatasetChange={handleDatasetChange}
        onTimeframeChange={handleTimeframeChange}
        onApplyOptions={handleApplyOptions}
        onToggleReplay={toggleReplay}
      />

      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_348px]">
        <main className="relative min-h-0 min-w-0">
          {chart}
          {analysisError && snapshot && (
            <div className="absolute inset-x-0 top-2 z-30 mx-auto flex w-fit items-center gap-3 border border-bear/50 bg-panel px-3 py-2">
              <span className="text-label text-bear">{analysisError}</span>
              <button
                type="button"
                className="desk-button"
                onClick={() => setAnalysisAttempt((attempt) => attempt + 1)}
              >
                Retry
              </button>
            </div>
          )}
        </main>

        <aside className="flex min-h-0 flex-col border-l border-hairline bg-panel">
          {snapshot && replayActive && (
            <ReplayControls
              playing={playing}
              speed={speed}
              cursor={activeBar}
              cursorTime={activeTime}
              bars={snapshot.bars}
              onTogglePlay={togglePlay}
              onStep={stepForward}
              onSpeedChange={setSpeed}
              onSeek={seekToBar}
              onJump={jumpToTime}
            />
          )}

          {snapshot ? (
            <SignalFeed
              signals={snapshot.signals}
              timeframe={snapshot.timeframe}
              replayActive={replayActive}
              revealedCount={revealedSignalCount}
              asOfBar={activeBar}
              onSelectSignal={handleSelectSignal}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-baseline justify-between px-3 pt-3">
                <span className="section-label">Signal feed</span>
                <span className="numeric text-micro text-faint">—</span>
              </div>
              <div className="mt-2 border-y border-hairline px-3 py-1.5">
                <span className="section-label">Awaiting engine</span>
              </div>
              <div className="flex flex-1 items-center justify-center px-6 text-center">
                <p className="text-label text-faint">
                  Closed candles will be scanned for Provisional Point 1 events.
                </p>
              </div>
            </div>
          )}

          <AlertPanel
            notifications={permission}
            notificationsEnabled={notificationsEnabled}
            chimeEnabled={chimeEnabled}
            onToggleNotifications={toggleNotifications}
            onToggleChime={toggleChime}
          />

          {snapshot && (
            <ZonePanel
              zone={snapshot.zone}
              barIndex={activeBar}
              barTime={activeTime}
              zeroConfirmBars={snapshot.options.zeroBreakConfirmBars}
            />
          )}
        </aside>
      </div>

      <StatusBar
        snapshot={snapshot}
        datasetLabel={sourceMeta?.label ?? null}
        loading={loading}
        phase={phase}
        replayActive={replayActive}
        replaySpeed={speed}
      />
    </div>
  );
}
