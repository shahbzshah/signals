import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import type { SignalTable } from '../data/protocol';

// Wickline crimson palette, same as the chart (tokens.css --color-bull / --color-bear).
const BULL = '#2EBD85';
const BEAR = '#F6465D';

/**
 * Exit dots for trades that closed on a bar in [start, end).
 *
 * A dot sits on the resolve bar — green when the trade hit its target,
 * red when it hit its stop. Only trades resolved at or before `asOfBar`
 * are drawn, so replay never shows an exit ahead of the playhead. A trade
 * entered before the window can still resolve inside it, so the scan runs
 * over every signal with barIndex < end (signals are ordered by barIndex).
 */
export function exitMarkersForWindow(
  signals: SignalTable,
  barTime: ArrayLike<number>,
  start: number,
  end: number,
  asOfBar: number,
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  for (let index = 0; index < signals.count; index += 1) {
    const barIndex = signals.barIndex[index] ?? 0;
    if (barIndex >= end) break;
    const resolveBar = signals.resolveBar[index] ?? -1;
    if (resolveBar === -1 || resolveBar < start || resolveBar >= end) continue;
    if (resolveBar > asOfBar) continue;
    const win = (signals.outcome[index] ?? 0) === 1;
    markers.push({
      time: (barTime[resolveBar] ?? 0) as UTCTimestamp,
      position: 'inBar',
      color: win ? BULL : BEAR,
      shape: 'circle',
      size: 2,
    });
  }
  return markers;
}

/** True when at least one trade closed exactly on `bar`. */
export function hasExitAtBar(signals: SignalTable, bar: number): boolean {
  for (let index = 0; index < signals.count; index += 1) {
    const barIndex = signals.barIndex[index] ?? 0;
    if (barIndex >= bar) break;
    if ((signals.resolveBar[index] ?? -1) === bar) return true;
  }
  return false;
}
