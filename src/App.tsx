import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { ChartWorkspace } from './components/ChartWorkspace';
import { AlertPanel, SignalFeed, ZonePanel } from './components/SignalRail';
import { StatusBar } from './components/StatusBar';
import { TopBar } from './components/TopBar';
import { MarketWorkerClient, feedSymbol, fetchLiveStatus } from './data/marketClient';
import type { AnalysisPhase, AnalysisSnapshot, LiveStatus, LiveStatusWithStream, PairId } from './data/protocol';
import { pairLabel, readStoredPair, upperBoundSignalBar } from './data/protocol';
import {
  DEFAULT_ENGINE_OPTIONS,
  type Candle,
  type EngineOptions,
  type Timeframe,
} from './engine/types';
import {
  inAndroidApp,
  notificationPermission,
  playSignalChime,
  requestNotificationPermission,
  showSignalNotification,
  unlockAudio,
} from './lib/alerts';
import { clamp, formatPrice, formatStamp } from './lib/format';

const STORAGE_NOTIFICATIONS = 'xau.notifications';
const STORAGE_CHIME = 'xau.chime';
const STORAGE_PANEL_WIDTH = 'xau.panelWidth';
const STORAGE_PAIR = 'xau.pair';
const STORAGE_STATS_SINCE = 'xau.statsSince';
const PANEL_WIDTH_DEFAULT = 348;
const PANEL_WIDTH_MIN = 220;
const PANEL_WIDTH_MAX = 720;
const PANEL_DRAG_STEP = 16;
const LIVE_BAR_FLUSH_MS = 500;
// The server pushes a status heartbeat every 10 s and ticker ticks ~1 s, so
// 20 s without any stream event means the connection is dead — even if the
// socket never errored (a half-open EventSource in a backgrounded WebView
// just sits there, chart frozen, while the 15 s status poll still says
// LIVE). The watchdog below forces a reconnect in that case.
const STREAM_STALL_MS = 20000;
const LOAD_RETRY_MS = 2000;
const LOAD_RETRY_LIMIT = 45;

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

function readStoredPanelWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_PANEL_WIDTH);
    const value = raw === null ? Number.NaN : Number.parseInt(raw, 10);
    return Number.isFinite(value)
      ? clamp(value, PANEL_WIDTH_MIN, PANEL_WIDTH_MAX)
      : PANEL_WIDTH_DEFAULT;
  } catch {
    return PANEL_WIDTH_DEFAULT;
  }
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

function viewKey(timeframe: Timeframe, options: EngineOptions): string {
  return [
    timeframe,
    options.fastLength,
    options.slowLength,
    options.signalLength,
    options.zeroBreakConfirmBars,
    options.firstPerZoneOnly ? 1 : 0,
  ].join('/');
}

function LoadingPane({ label, symbolLabel }: { label: string; symbolLabel: string }) {
  return (
    <div className="grid h-full place-items-center bg-canvas">
      <div className="text-center">
        <p className="section-label">{symbolLabel} · Provisional Point 1</p>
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
  const [pair, setPair] = useState<PairId>(() => readStoredPair());
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [options, setOptions] = useState<EngineOptions>(DEFAULT_ENGINE_OPTIONS);
  const [snapshot, setSnapshot] = useState<AnalysisSnapshot | null>(null);
  const [liveStatus, setLiveStatus] = useState<LiveStatusWithStream | null>(null);
  const [liveReady, setLiveReady] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<AnalysisPhase | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisAttempt, setAnalysisAttempt] = useState(0);
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const [streamGeneration, setStreamGeneration] = useState(0);
  const [liveSeq, setLiveSeq] = useState(0);

  const [focusBar, setFocusBar] = useState<number | null>(null);
  const [focusToken, setFocusToken] = useState(0);

  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    notificationPermission(),
  );
  // In the Android app notifications are the point of the install, so they
  // default ON until the user turns them off; on the web they stay opt-in.
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_NOTIFICATIONS);
      if (stored !== null) return stored === '1';
    } catch {
      // Storage can be disabled; fall through to the platform default.
    }
    return inAndroidApp();
  });
  const [chimeEnabled, setChimeEnabled] = useState(() => readStoredBool(STORAGE_CHIME));
  // The win/loss record starts at statsSince (epoch seconds); anything
  // before it is cleared from the feed, markers and stats. First run of
  // this version stamps "now", so the old record is wiped on open; the
  // feed's Reset button re-stamps it for the next fresh start.
  const [statsSince, setStatsSince] = useState<number>(() => {
    try {
      const stored = Number(window.localStorage.getItem(STORAGE_STATS_SINCE));
      if (Number.isFinite(stored) && stored > 0) return stored;
    } catch {
      // Storage can be disabled; the record then resets every load.
    }
    const now = Math.floor(Date.now() / 1000);
    try {
      window.localStorage.setItem(STORAGE_STATS_SINCE, String(now));
    } catch {
      // See above.
    }
    return now;
  });

  const [panelWidth, setPanelWidth] = useState(readStoredPanelWidth);
  const [panelDragging, setPanelDragging] = useState(false);

  const clientRef = useRef<MarketWorkerClient | null>(null);
  const loadSeqRef = useRef(0);
  const analyzeSeqRef = useRef(0);
  const timeframeRef = useRef(timeframe);
  const pairRef = useRef(pair);
  const optionsRef = useRef(options);
  const statsSinceRef = useRef(statsSince);
  const alertedRef = useRef({ key: '', closedCount: 0 });
  const pendingBarRef = useRef<Candle | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const lastStreamEventAtRef = useRef<number>(Date.now());
  const forceResyncRef = useRef(false);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const panelWidthRef = useRef(panelWidth);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  timeframeRef.current = timeframe;
  pairRef.current = pair;
  optionsRef.current = options;
  statsSinceRef.current = statsSince;

  // Draggable chart/panel divider: the panel width is clamped so the chart
  // always keeps at least 200px, and the choice persists across reloads.
  const clampPanelWidth = useCallback((width: number) => {
    const containerWidth = splitRef.current?.clientWidth ?? 0;
    const max =
      containerWidth > 0
        ? Math.max(160, Math.min(PANEL_WIDTH_MAX, containerWidth - 200))
        : PANEL_WIDTH_MAX;
    const min = Math.min(PANEL_WIDTH_MIN, max);
    return clamp(width, min, max);
  }, []);

  const applyPanelWidth = useCallback(
    (width: number) => {
      const next = clampPanelWidth(width);
      panelWidthRef.current = next;
      setPanelWidth(next);
    },
    [clampPanelWidth],
  );

  const persistPanelWidth = useCallback(() => {
    try {
      window.localStorage.setItem(STORAGE_PANEL_WIDTH, String(panelWidthRef.current));
    } catch {
      // Storage can be disabled; the width simply won't persist.
    }
  }, []);

  const handleDividerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = { startX: event.clientX, startWidth: panelWidthRef.current };
      setPanelDragging(true);
    },
    [],
  );

  const handleDividerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      applyPanelWidth(drag.startWidth + (drag.startX - event.clientX));
    },
    [applyPanelWidth],
  );

  const handleDividerPointerUp = useCallback(() => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setPanelDragging(false);
    persistPanelWidth();
  }, [persistPanelWidth]);

  const handleDividerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        applyPanelWidth(panelWidthRef.current + PANEL_DRAG_STEP);
        persistPanelWidth();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        applyPanelWidth(panelWidthRef.current - PANEL_DRAG_STEP);
        persistPanelWidth();
      }
    },
    [applyPanelWidth, persistPanelWidth],
  );

  const resetPanelWidth = useCallback(() => {
    applyPanelWidth(PANEL_WIDTH_DEFAULT);
    persistPanelWidth();
  }, [applyPanelWidth, persistPanelWidth]);

  // One worker for the whole session; every analysis and resample stays off
  // the main thread. Tick-driven snapshots arrive via onLiveSnapshot.
  useEffect(() => {
    const client = new MarketWorkerClient();
    client.onLiveSnapshot = (next) => {
      setSnapshot(next);
      setLiveSeq((seq) => seq + 1);
    };
    clientRef.current = client;
    return () => {
      client.dispose();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, []);

  // Initial live load: the server answers 503 until the live feed has
  // seeded its history, so retry briefly instead of failing the page.
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;
    let cancelled = false;
    let timer: number | null = null;
    let attempts = 0;
    setLoading(true);
    setLiveError(null);
    setPhase('fetch');

    const tryLoad = () => {
      if (cancelled) return;
      const requestId = ++loadSeqRef.current;
      client
        .loadLive(
          { timeframe: timeframeRef.current, options: optionsRef.current, pair: pairRef.current, statsSince: statsSinceRef.current },
          (nextPhase) => {
            if (requestId === loadSeqRef.current && !cancelled) setPhase(nextPhase);
          },
        )
        .then((next) => {
          if (cancelled || requestId !== loadSeqRef.current) return;
          setSnapshot(next);
          setLiveReady(true);
          setLoading(false);
          setPhase(null);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes('not ready') && attempts < LOAD_RETRY_LIMIT) {
            attempts += 1;
            timer = window.setTimeout(tryLoad, LOAD_RETRY_MS);
            return;
          }
          setLiveError(message);
          setLoading(false);
          setPhase(null);
        });
    };

    tryLoad();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [reloadAttempt, pair]);

  // Timeframe / parameter changes re-run the engine over the loaded series.
  useEffect(() => {
    if (!liveReady) return;
    const client = clientRef.current;
    if (!client) return;
    const requestId = ++analyzeSeqRef.current;
    setLoading(true);
    setAnalysisError(null);
    setPhase(null);

    client
      .analyze(
        { timeframe, options, pair: pairRef.current, statsSince },
        (nextPhase) => {
          if (requestId === analyzeSeqRef.current) setPhase(nextPhase);
        },
      )
      .then((next) => {
        if (requestId !== analyzeSeqRef.current) return;
        setSnapshot(next);
        setLoading(false);
        setPhase(null);
      })
      .catch((error: unknown) => {
        if (requestId !== analyzeSeqRef.current) return;
        setAnalysisError(error instanceof Error ? error.message : String(error));
        setLoading(false);
        setPhase(null);
      });
  }, [timeframe, options, liveReady, analysisAttempt, statsSince]);

  // Push one live bar into the worker. Forming-bar ticks are throttled to
  // one flush per interval; a closed candle goes through immediately.
  const flushLiveBar = useCallback(() => {
    const client = clientRef.current;
    const bar = pendingBarRef.current;
    pendingBarRef.current = null;
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (client && bar) client.postLiveBar(bar);
  }, []);

  const queueLiveBar = useCallback(
    (bar: Candle, immediate: boolean) => {
      pendingBarRef.current = bar;
      if (immediate) {
        flushLiveBar();
        return;
      }
      if (flushTimerRef.current === null) {
        flushTimerRef.current = window.setTimeout(flushLiveBar, LIVE_BAR_FLUSH_MS);
      }
    },
    [flushLiveBar],
  );

  // Live stream: ticks and closed candles from the server, plus a status
  // heartbeat. EventSource reconnects on its own; a reconnect re-fetches
  // the snapshot so the series resyncs instead of trusting the gap.
  useEffect(() => {
    if (!liveReady) return;
    const source = new EventSource(`/api/live/stream?symbol=${feedSymbol(pairRef.current)}`);
    let resyncOnOpen = false;
    lastStreamEventAtRef.current = Date.now();

    const parseBar = (event: MessageEvent): Candle | null => {
      try {
        return JSON.parse(event.data) as Candle;
      } catch {
        return null;
      }
    };

    source.addEventListener('tick', (event: MessageEvent) => {
      lastStreamEventAtRef.current = Date.now();
      const bar = parseBar(event);
      if (bar) queueLiveBar(bar, false);
    });
    source.addEventListener('candle', (event: MessageEvent) => {
      lastStreamEventAtRef.current = Date.now();
      const bar = parseBar(event);
      if (bar) queueLiveBar(bar, true);
    });
    // Server swapped sources (Deriv takeover): resync the snapshot.
    source.addEventListener('reset', () => {
      setReloadAttempt((attempt) => attempt + 1);
    });
    source.addEventListener('status', (event: MessageEvent) => {
      lastStreamEventAtRef.current = Date.now();
      try {
        const next = JSON.parse(event.data) as LiveStatus;
        setLiveStatus({ ...next, streamOpen: true });
      } catch {
        // A malformed heartbeat is ignored; the next one follows shortly.
      }
    });
    source.onerror = () => {
      resyncOnOpen = true;
      setLiveStatus((current) => (current ? { ...current, streamOpen: false } : current));
    };
    source.onopen = () => {
      lastStreamEventAtRef.current = Date.now();
      if (resyncOnOpen || forceResyncRef.current) {
        resyncOnOpen = false;
        forceResyncRef.current = false;
        setReloadAttempt((attempt) => attempt + 1);
      }
    };

    return () => {
      source.close();
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, [liveReady, queueLiveBar, streamGeneration, pair]);

  // Stream watchdog: a half-open EventSource fires no error and no events,
  // so the chart can freeze while the status poll still reports LIVE. If
  // nothing arrives for STREAM_STALL_MS, drop the stream and open a fresh
  // one (the open resyncs the snapshot, healing any missed minutes).
  useEffect(() => {
    if (!liveReady) return;
    const timer = window.setInterval(() => {
      if (Date.now() - lastStreamEventAtRef.current > STREAM_STALL_MS) {
        lastStreamEventAtRef.current = Date.now();
        forceResyncRef.current = true;
        setStreamGeneration((generation) => generation + 1);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [liveReady]);

  // Feed status poll: a safety net for the status line if the stream drops.
  useEffect(() => {
    if (!liveReady) return;
    const timer = window.setInterval(() => {
      fetchLiveStatus(pairRef.current)
        .then((next) => {
          setLiveStatus((current) => ({ ...next, streamOpen: current?.streamOpen ?? false }));
        })
        .catch(() => {
          // The stream heartbeat is the primary source; a failed poll is silent.
        });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [liveReady, pair]);

  useEffect(() => {
    if (notificationsEnabled && permission !== 'granted') {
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
          symbol: pairLabel(pairRef.current),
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

  // Alerts fire only for signals on closed bars: a signal on the forming
  // bar is provisional and can vanish if the MACD moves back. A view change
  // resets the watermark without firing for history.
  useEffect(() => {
    if (!snapshot) return;
    // statsSince is part of the key: after a reset the signal table
    // restarts from zero, and the watermark must restart with it or
    // the first new signals would never alert.
    const key = `${viewKey(snapshot.timeframe, snapshot.options)}/${statsSince}`;
    const closedCount = upperBoundSignalBar(snapshot.signals, snapshot.bars - 2);
    const previous = alertedRef.current;
    if (previous.key !== key) {
      alertedRef.current = { key, closedCount };
      return;
    }
    if (closedCount > previous.closedCount) {
      for (let index = previous.closedCount; index < closedCount; index += 1) {
        fireSignalAlert(index);
      }
      alertedRef.current = { key, closedCount };
    }
  }, [snapshot, fireSignalAlert, statsSince]);

  const handleTimeframeChange = useCallback((next: Timeframe) => {
    setTimeframe(next);
  }, []);

  // Fresh start: clear the win/loss record from this moment. The
  // analyze effect (keyed on statsSince) re-runs the worker, which
  // drops every earlier signal from the feed, markers and stats.
  const handleResetStats = useCallback(() => {
    const now = Math.floor(Date.now() / 1000);
    try {
      window.localStorage.setItem(STORAGE_STATS_SINCE, String(now));
    } catch {
      // Storage can be disabled; the reset then lasts this session.
    }
    setStatsSince(now);
  }, []);

  // Pair switch: drop the old pair's series/stream everywhere, then the
  // load effect (keyed on `pair`) reseeds from the new feed.
  const handlePairChange = useCallback((next: PairId) => {
    if (next === pairRef.current) return;
    try {
      window.localStorage.setItem(STORAGE_PAIR, next);
    } catch {
      // Storage can be disabled; the choice simply won't persist.
    }
    alertedRef.current = { key: '', closedCount: 0 };
    setFocusBar(null);
    setLiveStatus(null);
    setSnapshot(null);
    setLiveReady(false);
    setPair(next);
  }, []);

  const handleApplyOptions = useCallback((next: EngineOptions) => {
    setOptions((current) => (optionsEqual(current, next) ? current : next));
  }, []);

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
      setFocusBar(barIndex);
      setFocusToken((token) => token + 1);
    },
    [snapshot],
  );

  const activeBar = snapshot ? snapshot.bars - 1 : 0;
  const activeTime = snapshot?.time[activeBar] ?? 0;
  const snapshotKey = snapshot ? `${viewKey(snapshot.timeframe, snapshot.options)}/${pair}` : '';

  const chart = snapshot ? (
    <ChartWorkspace
      data={snapshot}
      snapshotKey={snapshotKey}
      liveSeq={liveSeq}
      focusToken={focusToken}
      focusBar={focusBar}
      liveStatus={liveStatus}
      pairLabel={pairLabel(pair)}
    />
  ) : liveError || analysisError ? (
    <ErrorPane
      title={liveError ? 'Live feed unavailable' : 'Indicator engine error'}
      message={liveError ?? analysisError ?? 'Unknown error'}
      onRetry={() => {
        if (liveError) {
          setReloadAttempt((attempt) => attempt + 1);
        } else {
          setAnalysisAttempt((attempt) => attempt + 1);
        }
      }}
    />
  ) : (
    <LoadingPane label="Connecting to the live feed…" symbolLabel={pairLabel(pair)} />
  );

  return (
    <div className="app-shell grid h-full grid-rows-[44px_minmax(0,1fr)_24px] bg-canvas">
      <TopBar
        pair={pair}
        onPairChange={handlePairChange}
        timeframe={timeframe}
        options={options}
        liveStatus={liveStatus}
        loading={loading}
        onTimeframeChange={handleTimeframeChange}
        onApplyOptions={handleApplyOptions}
      />

      <div
        ref={splitRef}
        className="app-split grid min-h-0"
        style={{ '--panel-width': `${panelWidth}px` } as React.CSSProperties}
      >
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

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize signal panel"
          aria-valuenow={panelWidth}
          aria-valuemin={PANEL_WIDTH_MIN}
          aria-valuemax={PANEL_WIDTH_MAX}
          tabIndex={0}
          title="Drag to resize the panel — double-tap to reset"
          onPointerDown={handleDividerPointerDown}
          onPointerMove={handleDividerPointerMove}
          onPointerUp={handleDividerPointerUp}
          onPointerCancel={handleDividerPointerUp}
          onDoubleClick={resetPanelWidth}
          onKeyDown={handleDividerKeyDown}
          className={`panel-separator group relative z-20 w-3 cursor-col-resize touch-none select-none outline-none ${
            panelDragging ? 'bg-gold/15' : 'hover:bg-gold/10 focus-visible:bg-gold/10'
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute left-1/2 top-0 h-full w-px -translate-x-1/2 ${
              panelDragging ? 'bg-gold' : 'bg-hairline group-hover:bg-gold/60 group-focus-visible:bg-gold/60'
            }`}
          />
          <span
            aria-hidden="true"
            className={`absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col gap-1 ${
              panelDragging ? 'opacity-100' : 'opacity-60 group-hover:opacity-100 group-focus-visible:opacity-100'
            }`}
          >
            <span className="h-1 w-1 rounded-full bg-muted" />
            <span className="h-1 w-1 rounded-full bg-muted" />
            <span className="h-1 w-1 rounded-full bg-muted" />
          </span>
        </div>

        <aside className="app-panel flex min-h-0 flex-col bg-panel">
          {snapshot ? (
            <SignalFeed
              signals={snapshot.signals}
              stats={snapshot.stats}
              timeframe={snapshot.timeframe}
              plan={snapshot.plan}
              asOfBar={activeBar}
              statsSince={statsSince}
              onResetStats={handleResetStats}
              onSelectSignal={handleSelectSignal}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-baseline justify-between px-3 pt-3">
                <span className="section-label">Signal feed</span>
                <span className="numeric text-micro text-faint">—</span>
              </div>
              <div className="mt-2 border-y border-hairline px-3 py-1.5">
                <span className="section-label">Awaiting live feed</span>
              </div>
              <div className="flex flex-1 items-center justify-center px-6 text-center">
                <p className="text-label text-faint">
                  Live candles will be scanned for Provisional Point 1 events as they arrive.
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
              filters={snapshot.filters}
              barIndex={activeBar}
              barTime={activeTime}
              zeroConfirmBars={snapshot.options.zeroBreakConfirmBars}
            />
          )}
        </aside>
      </div>

      <StatusBar snapshot={snapshot} liveStatus={liveStatus} loading={loading} phase={phase} />
    </div>
  );
}
