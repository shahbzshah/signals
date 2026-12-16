import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SignalTable } from '../data/protocol';
import type { StrategyPlan, Timeframe, TrendFilterSeries, ZoneSeries } from '../engine/types';
import { MIN_RESOLVED_SAMPLE } from '../engine/tradeStats';
import type { TradeStats } from '../engine/tradeStats';
import {
  formatInteger,
  formatMacd,
  formatPercent,
  formatPrice,
  formatShortDate,
  formatSignedR,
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
  /** Worker-computed outcome stats for the active view. */
  stats: TradeStats;
  timeframe: Timeframe;
  plan: StrategyPlan;
  /** The live edge: trades resolve as soon as price touches TP/SL. */
  asOfBar: number;
  /** Epoch seconds the win/loss record starts from (fresh-start reset). */
  statsSince: number;
  onResetStats: () => void;
  onSelectSignal: (barIndex: number) => void;
}

/**
 * A trade only counts as resolved once the live edge has passed its resolve
 * bar — a trade whose TP/SL hit lies ahead still shows OPEN.
 */
function tradeStatus(
  signals: SignalTable,
  signalIndex: number,
  asOfBar: number,
  targetR: number,
): { label: string; tone: 'bull' | 'bear' | 'faint' } {
  const resolveBar = signals.resolveBar[signalIndex] ?? -1;
  if (resolveBar === -1 || resolveBar > asOfBar) return { label: 'OPEN', tone: 'faint' };
  return (signals.outcome[signalIndex] ?? 0) === 1
    ? { label: `WIN +${targetR.toFixed(1)}R`, tone: 'bull' }
    : { label: 'LOSS −1.0R', tone: 'bear' };
}

const STATUS_TONE: Record<'bull' | 'bear' | 'faint', string> = {
  bull: 'text-bull',
  bear: 'text-bear',
  faint: 'text-faint',
};

const SOURCE_LABEL: Record<StrategyPlan['source'], { short: string; title: string }> = {
  PP1: {
    short: 'PP1 · QT+ST',
    title:
      'MACD Provisional Point 1, kept only when Q-Trend and Supertrend agree at the signal bar. Early warm-up bars pass unfiltered.',
  },
  PHILAKONE: {
    short: '55 EMA · QT+ST',
    title:
      'Philakone 21/55 EMA cross, kept only when price is within $20 of the 55 EMA, the 8/13 pair is at least $0.75 apart, and Q-Trend + Supertrend agree at the signal bar.',
  },
  RSI2: {
    short: 'RSI2 · QT+ST',
    title:
      'RSI(2) below 5 (buy) or above 95 (sell), kept only when Q-Trend and Supertrend agree at the signal bar.',
  },
};

/** One-line sample size note under the stats; flags thin samples explicitly. */
function sampleNote(stats: TradeStats, statsSince: number): string {
  const base = `Sample of ${formatInteger(stats.resolved)} resolved trade${
    stats.resolved === 1 ? '' : 's'
  } since the record was cleared ${formatStamp(statsSince)}`;
  return stats.sufficientSample ? base : `${base} — below the ${MIN_RESOLVED_SAMPLE}-trade minimum; treat as indicative`;
}

function SignalFeedImpl({
  signals,
  stats,
  timeframe,
  plan,
  asOfBar,
  statsSince,
  onResetStats,
  onSelectSignal,
}: SignalFeedProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(360);
  const count = signals.count;

  // The worker tallies outcomes once per analysis; the main thread just shows it.
  const { wins, losses, open: openCount } = stats;
  const dim = !stats.sufficientSample ? 'opacity-50' : '';
  const breakeven = (100 / (1 + plan.targetR)).toFixed(0);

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
  }, [timeframe]);

  const startVisual = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endVisual = Math.min(
    count,
    Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN,
  );

  const exportCsv = () => {
    const header = 'time_utc,side,price,macd,zone,stop_loss,take_profit,risk,outcome,confluence';
    const lines: string[] = [header];
    for (let index = 0; index < count; index += 1) {
      const buy = signals.action[index] === 1;
      const status = tradeStatus(signals, index, asOfBar, plan.targetR);
      lines.push(
        [
          new Date((signals.time[index] ?? 0) * 1000).toISOString(),
          buy ? 'BUY' : 'SELL',
          formatPrice(signals.price[index] ?? 0),
          formatMacd(signals.macd[index] ?? 0),
          zoneName(signals.zone[index] ?? 0),
          formatPrice(signals.stopLoss[index] ?? 0),
          formatPrice(signals.takeProfit[index] ?? 0),
          formatPrice(signals.risk[index] ?? 0),
          status.label,
          (signals.confluence[index] ?? 0) === 1 ? 'QT+ST' : 'RAW',
        ].join(','),
      );
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `signals-${timeframe}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const rows: { visual: number; signalIndex: number }[] = [];
  for (let visual = startVisual; visual < endVisual; visual += 1) {
    rows.push({ visual, signalIndex: count - 1 - visual });
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Signal feed">
      <div className="flex items-baseline justify-between px-3 pt-3">
        <div className="flex items-baseline gap-2">
          <span className="section-label">Signal feed</span>
          <span
            className="numeric text-micro text-faint"
            title={SOURCE_LABEL[plan.source].title}
          >
            {SOURCE_LABEL[plan.source].short}
          </span>
        </div>
        <span className="flex items-baseline gap-2">
          <button
            type="button"
            onClick={onResetStats}
            aria-label="Clear the win/loss record and start fresh"
            title={`Record cleared ${formatStamp(statsSince)}. Tap to clear it again and start fresh from now.`}
            className="numeric text-micro text-faint transition-colors hover:text-ink"
          >
            Reset
          </button>
          {count > 0 && (
            <button
              type="button"
              onClick={exportCsv}
              aria-label="Export signals as CSV"
              title="Export signals as CSV"
              className="numeric text-micro text-faint transition-colors hover:text-ink"
            >
              CSV
            </button>
          )}
          <span className="numeric text-micro text-muted">{formatInteger(signals.count)}</span>
        </span>
      </div>

      {count === 0 && (
        <div className="px-3 pt-1">
          <span className="text-micro text-faint">
            Fresh record since {formatStamp(statsSince)} — new signals will appear here.
          </span>
        </div>
      )}

      {count > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 pt-1">
          <span className="numeric text-micro text-bull">W {formatInteger(wins)}</span>
          <span className="numeric text-micro text-bear">L {formatInteger(losses)}</span>
          <span className="numeric text-micro text-faint">Open {formatInteger(openCount)}</span>
          <span className="ml-auto flex items-baseline gap-2 text-micro" title={sampleNote(stats, statsSince)}>
            <span
              className={`numeric ${dim}`}
              title={`Win rate = wins over resolved trades (${wins}/${stats.resolved}). With a ${plan.targetR}R / −1R payoff the breakeven is ${breakeven}%.`}
            >
              Win {stats.resolved > 0 ? formatPercent(stats.winRate) : '—'}
            </span>
            <span
              className={`numeric ${dim}`}
              title={`Average R per resolved trade: (${plan.targetR}·${wins} − ${losses}) / ${stats.resolved}. ${plan.targetR}R win, −1R loss.`}
            >
              Exp {stats.resolved > 0 ? formatSignedR(stats.expectancyR) : '—'}
            </span>
            <span
              className={`numeric ${dim}`}
              title={`Net expectancy after an assumed ${(stats.costPct * 100).toFixed(2)}% round-trip cost per trade (fees + spread), charged as entry×cost/risk in R. Win, Exp and PF above are gross, before costs.`}
            >
              Net {stats.resolved > 0 ? formatSignedR(stats.netExpectancyR) : '—'}
            </span>
            <span
              className={`numeric ${dim}`}
              title={
                stats.hasUnboundedProfitFactor
                  ? 'Profit factor = gross win / gross loss. No losses yet, so it is unbounded.'
                  : `Profit factor = gross win / gross loss: (${plan.targetR}·${wins}) / ${losses}. Above 1 is profitable at the ${plan.targetR}R / −1R payoff.`
              }
            >
              PF {
                stats.resolved === 0
                  ? '—'
                  : stats.hasUnboundedProfitFactor
                    ? '∞'
                    : stats.profitFactor.toFixed(1)
              }
            </span>
          </span>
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
        className="signal-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {count === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-label text-muted">No signals in this feed.</p>
            <p className="mt-1 text-micro text-faint">Adjust the timeframe or engine parameters.</p>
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
              const status = tradeStatus(signals, signalIndex, asOfBar, plan.targetR);
              const confluent = (signals.confluence[signalIndex] ?? 0) === 1;
              return (
                <button
                  key={`${signals.barIndex[signalIndex] ?? 0}-${signalIndex}`}
                  type="button"
                  className="signal-row absolute inset-x-0 block px-3 py-1 text-left"
                  style={{ top: visual * ROW_HEIGHT, height: ROW_HEIGHT }}
                  onClick={() => onSelectSignal(signals.barIndex[signalIndex] ?? 0)}
                  title={`${formatStamp(time, true)} · ${buy ? 'BUY' : 'SELL'} · ${formatPrice(price)} · MACD ${formatMacd(macd)} · extreme ${formatStamp(
                    signals.extremeTime[signalIndex] ?? time,
                  )} · ${zoneName(zone)} · SL ${formatPrice(stopLoss)} · TP ${formatPrice(takeProfit)} · ${status.label} · ${confluent ? 'Q-Trend + Supertrend aligned' : 'warm-up (filters not ready)'}`}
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
                    <span
                      className={`numeric font-medium ${confluent ? 'text-gold' : 'text-faint'}`}
                    >
                      {confluent ? 'QT+ST' : 'RAW'}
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
          Entry = signal close · SL {plan.stopAtr}× ATR(14) · TP {plan.targetR}R · first touch wins ·
          Win/Exp/PF gross, Net after assumed cost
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
        <span className="text-micro text-faint">Live signals only</span>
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
  filters: TrendFilterSeries;
  barIndex: number;
  barTime: number;
  zeroConfirmBars: number;
}

export function ZonePanel({
  zone,
  filters,
  barIndex,
  barTime,
  zeroConfirmBars,
}: ZonePanelProps) {
  const confirmed = zone.confirmedSide[barIndex] ?? 0;
  const pendingSide = zone.pendingSide[barIndex] ?? 0;
  const pendingBars = zone.pendingBars[barIndex] ?? 0;
  const extremeValue = zone.extremeValue[barIndex] ?? Number.NaN;
  const extremeTime = zone.extremeTime[barIndex] ?? Number.NaN;
  const hasExtreme = Number.isFinite(extremeValue) && Number.isFinite(extremeTime);
  const qTrend = filters.qTrend[barIndex] ?? 0;
  const supertrend = filters.supertrend[barIndex] ?? 0;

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
          <dt className="text-label text-muted">Q-Trend</dt>
          <dd className={`numeric text-label ${qTrend === 1 ? 'text-bull' : qTrend === -1 ? 'text-bear' : 'text-faint'}`}>
            {qTrend === 1 ? 'BULL' : qTrend === -1 ? 'BEAR' : '—'}
          </dd>
        </div>

        <div className="flex items-center justify-between gap-2">
          <dt className="text-label text-muted">Supertrend</dt>
          <dd className={`numeric text-label ${supertrend === -1 ? 'text-bull' : supertrend === 1 ? 'text-bear' : 'text-faint'}`}>
            {supertrend === -1 ? 'UP' : supertrend === 1 ? 'DOWN' : '—'}
          </dd>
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
