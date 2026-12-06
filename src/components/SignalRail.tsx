import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SignalTable } from '../data/protocol';
import type { Timeframe, ZoneSeries } from '../engine/types';
import {
  formatInteger,
  formatMacd,
  formatPrice,
  formatShortDate,
  formatStamp,
  formatTime,
  zoneName,
  zoneShort,
} from '../lib/format';
import { BellIcon, VolumeIcon } from './Icons';

const ROW_HEIGHT = 56;
const OVERSCAN = 6;

interface SignalFeedProps {
  signals: SignalTable;
  timeframe: Timeframe;
  replayActive: boolean;
  revealedCount: number;
  /** Bar the playhead (or the last bar, when replay is off) has reached. */
  asOfBar: number;
  onSelectSignal: (barIndex: number) => void;
}

/**
 * A trade only counts as resolved once the playhead has passed its resolve
 * bar — during replay a trade whose TP/SL hit lies ahead still shows OPEN.
 */
function tradeStatus(
  signals: SignalTable,
  signalIndex: number,
  asOfBar: number,
): { label: string; tone: 'bull' | 'bear' | 'faint' } {
  const resolveBar = signals.resolveBar[signalIndex] ?? -1;
  if (resolveBar === -1 || resolveBar > asOfBar) return { label: 'OPEN', tone: 'faint' };
  return (signals.outcome[signalIndex] ?? 0) === 1
    ? { label: 'WIN +2.0R', tone: 'bull' }
    : { label: 'LOSS −1.0R', tone: 'bear' };
}

const STATUS_TONE: Record<'bull' | 'bear' | 'faint', string> = {
  bull: 'text-bull',
  bear: 'text-bear',
  faint: 'text-faint',
};

function SignalFeedImpl({
  signals,
  timeframe,
  replayActive,
  revealedCount,
  asOfBar,
  onSelectSignal,
}: SignalFeedProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(360);
  const count = replayActive ? Math.max(0, Math.min(revealedCount, signals.count)) : signals.count;

  // Win/loss tally over revealed trades, resolved only up to the playhead.
  let wins = 0;
  let losses = 0;
  for (let index = 0; index < count; index += 1) {
    const resolveBar = signals.resolveBar[index] ?? -1;
    if (resolveBar === -1 || resolveBar > asOfBar) continue;
    if ((signals.outcome[index] ?? 0) === 1) wins += 1;
    else if ((signals.outcome[index] ?? 0) === -1) losses += 1;
  }
  const openCount = count - wins - losses;

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => setViewport(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setScrollTop(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [timeframe, replayActive]);

  const startVisual = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endVisual = Math.min(
    count,
    Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN,
  );

  const rows: { visual: number; signalIndex: number }[] = [];
  for (let visual = startVisual; visual < endVisual; visual += 1) {
    rows.push({ visual, signalIndex: count - 1 - visual });
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Signal feed">
      <div className="flex items-baseline justify-between px-3 pt-3">
        <div className="flex items-baseline gap-2">
          <span className="section-label">Signal feed</span>
          <span className="numeric text-micro text-faint">PP1</span>
        </div>
        <span className="numeric text-micro text-muted">
          {replayActive ? `${formatInteger(count)} / ` : ''}
          {formatInteger(signals.count)}
        </span>
      </div>

      {count > 0 && (
        <div className="flex items-baseline gap-2 px-3 pt-1">
          <span className="numeric text-micro text-bull">W {formatInteger(wins)}</span>
          <span className="numeric text-micro text-bear">L {formatInteger(losses)}</span>
          <span className="numeric text-micro text-faint">Open {formatInteger(openCount)}</span>
          <span className="ml-auto text-micro text-faint">2R / −1R</span>
        </div>
      )}

      <div className="mt-2 grid grid-cols-[78px_38px_minmax(0,1fr)_minmax(0,1fr)_30px] gap-x-2 border-y border-hairline bg-canvas/40 px-3 py-1.5">
        <span className="section-label">Time</span>
        <span className="section-label">Side</span>
        <span className="section-label text-right">Price</span>
        <span className="section-label text-right">MACD</span>
        <span className="section-label text-right">Zone</span>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {count === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-label text-muted">
              {replayActive ? 'No signals revealed yet.' : 'No signals in this dataset.'}
            </p>
            <p className="mt-1 text-micro text-faint">
              {replayActive
                ? 'Play or step the replay; the feed only shows closed candles.'
                : 'Adjust the timeframe or engine parameters.'}
            </p>
          </div>
        ) : (
          <div className="relative" style={{ height: count * ROW_HEIGHT }}>
            {rows.map(({ visual, signalIndex }) => {
              const buy = signals.action[signalIndex] === 1;
              const time = signals.time[signalIndex] ?? 0;
              const zone = signals.zone[signalIndex] ?? 0;
              const macd = signals.macd[signalIndex] ?? 0;
              const price = signals.price[signalIndex] ?? 0;
              const stopLoss = signals.stopLoss[signalIndex] ?? 0;
              const takeProfit = signals.takeProfit[signalIndex] ?? 0;
              const status = tradeStatus(signals, signalIndex, asOfBar);
              return (
                <button
                  key={`${signals.barIndex[signalIndex] ?? 0}-${signalIndex}`}
                  type="button"
                  className="signal-row absolute inset-x-0 block px-3 py-1 text-left"
                  style={{ top: visual * ROW_HEIGHT, height: ROW_HEIGHT }}
                  onClick={() => onSelectSignal(signals.barIndex[signalIndex] ?? 0)}
                  title={`${formatStamp(time, true)} · ${buy ? 'BUY' : 'SELL'} · ${formatPrice(price)} · MACD ${formatMacd(macd)} · extreme ${formatStamp(
                    signals.extremeTime[signalIndex] ?? time,
                  )} · ${zoneName(zone)} · SL ${formatPrice(stopLoss)} · TP ${formatPrice(takeProfit)} · ${status.label}`}
                >
                  <span className="grid h-8 grid-cols-[78px_38px_minmax(0,1fr)_minmax(0,1fr)_30px] items-center gap-x-2">
                    <span className="numeric text-micro text-muted">
                      <span className="text-faint">{formatShortDate(time)}</span> {formatTime(time)}
                    </span>
                    <span className={`numeric text-micro font-medium ${buy ? 'text-bull' : 'text-bear'}`}>
                      {buy ? 'BUY' : 'SELL'}
                    </span>
                    <span className="numeric text-right text-micro text-ink">{formatPrice(price)}</span>
                    <span className="numeric text-right text-micro text-muted">{formatMacd(macd)}</span>
                    <span className="numeric text-right text-micro text-faint">{zoneShort(zone)}</span>
                  </span>
                  <span className="mt-0.5 flex items-baseline gap-2 text-micro">
                    <span className="numeric text-muted">
                      SL <span className="text-ink">{formatPrice(stopLoss)}</span>
                    </span>
                    <span className="numeric text-muted">
                      TP <span className="text-ink">{formatPrice(takeProfit)}</span>
                    </span>
                    <span className={`numeric font-medium ${STATUS_TONE[status.tone]}`}>
                      {status.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-hairline px-3 py-1.5">
        <span className="text-micro text-faint">
          Entry = signal close · SL 1× ATR(14) · TP 2R · first touch wins
        </span>
      </div>
    </section>
  );
}

export const SignalFeed = memo(SignalFeedImpl);

interface AlertPanelProps {
  notifications: NotificationPermission | 'unsupported';
  notificationsEnabled: boolean;
  chimeEnabled: boolean;
  onToggleNotifications: () => void;
  onToggleChime: () => void;
}

function permissionLabel(permission: NotificationPermission | 'unsupported', enabled: boolean): string {
  if (permission === 'unsupported') return 'N/A';
  if (permission === 'denied') return 'Blocked';
  if (permission === 'granted') return enabled ? 'On' : 'Off';
  return enabled ? 'On' : 'Ask';
}

export function AlertPanelImpl({
  notifications,
  notificationsEnabled,
  chimeEnabled,
  onToggleNotifications,
  onToggleChime,
}: AlertPanelProps) {
  const notificationsDisabled = notifications === 'unsupported' || notifications === 'denied';

  return (
    <section className="border-t border-hairline px-3 py-3" aria-label="Signal alerts">
      <div className="flex items-center justify-between">
        <span className="section-label">Alerts</span>
        <span className="text-micro text-faint">Replay events only</span>
      </div>

      <div className="mt-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-label text-muted">
            <BellIcon className="size-3 text-faint" />
            Browser notifications
          </div>
          <div className="flex items-center gap-2">
            <span className="numeric text-micro text-faint">
              {permissionLabel(notifications, notificationsEnabled)}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={notificationsEnabled}
              aria-label="Browser notifications"
              className="switch"
              onClick={onToggleNotifications}
              disabled={notificationsDisabled}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-label text-muted">
            <VolumeIcon className="size-3 text-faint" />
            Synth chime
          </div>
          <div className="flex items-center gap-2">
            <span className="numeric text-micro text-faint">Web Audio</span>
            <button
              type="button"
              role="switch"
              aria-checked={chimeEnabled}
              aria-label="Synth chime"
              className="switch"
              onClick={onToggleChime}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

export const AlertPanel = memo(AlertPanelImpl);

interface ZonePanelProps {
  zone: ZoneSeries;
  barIndex: number;
  barTime: number;
  zeroConfirmBars: number;
}

export function ZonePanel({ zone, barIndex, barTime, zeroConfirmBars }: ZonePanelProps) {
  const confirmed = zone.confirmedSide[barIndex] ?? 0;
  const pendingSide = zone.pendingSide[barIndex] ?? 0;
  const pendingBars = zone.pendingBars[barIndex] ?? 0;
  const extremeValue = zone.extremeValue[barIndex] ?? Number.NaN;
  const extremeTime = zone.extremeTime[barIndex] ?? Number.NaN;
  const hasExtreme = Number.isFinite(extremeValue) && Number.isFinite(extremeTime);

  return (
    <section className="border-t border-hairline px-3 py-3" aria-label="Zone state">
      <div className="flex items-center justify-between gap-2">
        <span className="section-label">Zone state</span>
        <span className="numeric text-micro text-faint">{formatStamp(barTime)}</span>
      </div>

      <dl className="mt-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-label text-muted">Confirmed zero side</dt>
          <dd className="numeric text-label text-ink">{zoneName(confirmed)}</dd>
        </div>

        <div className="flex items-center justify-between gap-2">
          <dt className="text-label text-muted">
            Pending bars <span className="text-faint">/ {zeroConfirmBars}</span>
          </dt>
          <dd className="flex items-center gap-2">
            {pendingSide !== 0 && pendingBars > 0 && (
              <span className="flex items-center gap-0.5" aria-hidden="true">
                {Array.from({ length: Math.min(zeroConfirmBars, 10) }, (_, index) => (
                  <span
                    key={index}
                    className="h-2 w-1"
                    style={{
                      backgroundColor:
                        index < pendingBars
                          ? 'var(--color-gold)'
                          : 'var(--color-hairline-strong)',
                    }}
                  />
                ))}
              </span>
            )}
            <span className={`numeric text-label ${pendingBars > 0 ? 'text-gold' : 'text-faint'}`}>
              {pendingBars > 0 ? pendingBars : '—'}
            </span>
          </dd>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-hairline pt-2">
          <dt className="text-label text-muted">Zone extreme</dt>
          <dd className="flex items-baseline justify-end gap-2 text-label">
            {hasExtreme ? (
              <>
                <span className="numeric text-ink">{formatMacd(extremeValue)}</span>
                <span className="numeric text-micro text-faint">{formatTime(extremeTime)} UTC</span>
              </>
            ) : (
              <span className="numeric text-faint">—</span>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
