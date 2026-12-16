import { STRATEGY_BY_TIMEFRAME } from '../engine/confluence';
import { computeTradeStats } from '../engine/tradeStats';
import type {
  AnalysisResult,
  CandleSeries,
  ProvisionalSignal,
  Timeframe,
  TradePlan,
} from '../engine/types';
import type { AnalysisSnapshot, SignalTable } from '../data/protocol';

/**
 * Keep only signals confirmed by a closed candle whose stored fields match the
 * bar they claim. A signal on the forming bar is provisional and can vanish,
 * and a field mismatch means the row would describe a bar that never existed —
 * both are dropped rather than displayed.
 */
export function confirmSignals(
  analysis: AnalysisResult,
  series: CandleSeries,
): { signals: ProvisionalSignal[]; trades: (TradePlan | undefined)[]; dropped: number } {
  const signals: ProvisionalSignal[] = [];
  const trades: (TradePlan | undefined)[] = [];
  let dropped = 0;
  const barCount = Math.min(series.length, analysis.bars);

  for (let index = 0; index < analysis.signals.length; index += 1) {
    const signal = analysis.signals[index];
    const trade = analysis.trades[index];
    const bar = signal?.barIndex ?? -1;
    const barTime = series.time[bar] ?? Number.NaN;
    const barClose = series.close[bar] ?? Number.NaN;

    const closed = bar >= 0 && bar <= barCount - 2;
    const timeOk = Number.isFinite(barTime) && Math.abs((signal?.time ?? Number.NaN) - barTime) <= 0.5;
    const priceOk =
      Number.isFinite(barClose) &&
      Number.isFinite(signal?.price) &&
      Math.abs((signal?.price ?? Number.NaN) - barClose) <= Math.max(1e-9, Math.abs(barClose) * 1e-9);
    const tradeOk =
      trade === undefined ||
      (Number.isFinite(trade.stopLoss) &&
        Number.isFinite(trade.takeProfit) &&
        Number.isFinite(trade.risk) &&
        trade.risk > 0 &&
        (signal?.action === 'BUY'
          ? trade.stopLoss < signal.price && trade.takeProfit > signal.price
          : trade.stopLoss > (signal?.price ?? 0) && trade.takeProfit < (signal?.price ?? 0)) &&
        (trade.resolveBar === -1 || trade.resolveBar > bar) &&
        (trade.outcome === 'OPEN' ? trade.resolveBar === -1 : trade.resolveBar >= 0));

    if (!signal || !closed || !timeOk || !priceOk || !tradeOk) {
      dropped += 1;
      continue;
    }
    signals.push(signal);
    // Keep the column index aligned with the signal even without a plan.
    trades.push(trade);
  }

  return { signals, trades, dropped };
}

/**
 * Copy an analysis into the column-wise snapshot the main thread consumes.
 * Split out of the worker so the mapping is unit-testable: one swapped
 * column would otherwise ship silently (the chart still draws, wrong).
 */
export function buildSignalTable(
  analysisSignals: readonly ProvisionalSignal[],
  analysisTrades: readonly (TradePlan | undefined)[],
): SignalTable {
  const count = analysisSignals.length;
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
    confluence: new Uint8Array(count),
  };

  for (let index = 0; index < count; index += 1) {
    const signal = analysisSignals[index];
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
    const trade = analysisTrades[index];
    if (!trade) continue;
    table.stopLoss[index] = trade.stopLoss;
    table.takeProfit[index] = trade.takeProfit;
    table.risk[index] = trade.risk;
    table.resolveBar[index] = trade.resolveBar;
    table.outcome[index] =
      trade.outcome === 'WIN' ? 1 : trade.outcome === 'LOSS' ? -1 : 0;
    table.confluence[index] = signal.confluence ?? 0;
  }

  return table;
}

export function buildSnapshot(
  timeframe: Timeframe,
  series: CandleSeries,
  analysis: AnalysisResult,
  compute: { fetch: number; resample: number },
  sourceBars: number,
  /**
   * Epoch seconds. Signals before this are cleared from the feed, the
   * chart markers and the win/loss record — the "start fresh" reset.
   * The engine still analyzes the full series; only the record is cut.
   */
  statsSince = 0,
): AnalysisSnapshot {
  const startedAt = performance.now();
  const plan = analysis.plan ?? STRATEGY_BY_TIMEFRAME[timeframe];
  const confirmed = confirmSignals(analysis, series);
  const keptSignals: ProvisionalSignal[] = [];
  const keptTrades: (TradePlan | undefined)[] = [];
  for (let index = 0; index < confirmed.signals.length; index += 1) {
    const signal = confirmed.signals[index];
    if (!signal || signal.time < statsSince) continue;
    keptSignals.push(signal);
    keptTrades.push(confirmed.trades[index]);
  }
  const signals = buildSignalTable(keptSignals, keptTrades);
  const stats = computeTradeStats(
    keptTrades.filter((trade): trade is TradePlan => trade !== undefined),
    plan.targetR,
  );

  const snapshot: AnalysisSnapshot = {
    source: 'live',
    timeframe,
    options: analysis.options,
    plan,
    bars: analysis.bars,
    sourceBars,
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
    filters: {
      qTrend: (analysis.filters?.qTrend ?? new Int8Array(analysis.bars)).slice(),
      supertrend: (analysis.filters?.supertrend ?? new Int8Array(analysis.bars)).slice(),
    },
    signals,
    stats,
    timing: {
      fetch: compute.fetch,
      resample: compute.resample,
      macd: analysis.timingMs.macd,
      state: analysis.timingMs.state,
      total: analysis.timingMs.macd + analysis.timingMs.state,
    },
  };

  // Snapshot assembly time is folded into the total so the status bar reflects
  // everything the worker did for this request without a second timer field.
  snapshot.timing.total += performance.now() - startedAt;
  return snapshot;
}
