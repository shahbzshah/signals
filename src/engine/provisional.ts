import { computeMacdSeries } from './macd';
import { buildTradePlans } from './tradePlan';
import {
  DEFAULT_ENGINE_OPTIONS,
  type AnalysisResult,
  type CandleSeries,
  type EngineOptions,
  type ProvisionalSignal,
  type StateMachineInput,
  type StateMachineResult,
  type Timeframe,
  type ZoneLabel,
  type ZoneSeries,
  type ZoneSide,
} from './types';

export function normalizeEngineOptions(options?: Partial<EngineOptions>): EngineOptions {
  return {
    fastLength: Math.max(1, Math.floor(options?.fastLength ?? DEFAULT_ENGINE_OPTIONS.fastLength)),
    slowLength: Math.max(1, Math.floor(options?.slowLength ?? DEFAULT_ENGINE_OPTIONS.slowLength)),
    signalLength: Math.max(
      1,
      Math.floor(options?.signalLength ?? DEFAULT_ENGINE_OPTIONS.signalLength),
    ),
    zeroBreakConfirmBars: Math.max(
      0,
      Math.floor(
        options?.zeroBreakConfirmBars ?? DEFAULT_ENGINE_OPTIONS.zeroBreakConfirmBars,
      ),
    ),
    firstPerZoneOnly: options?.firstPerZoneOnly ?? DEFAULT_ENGINE_OPTIONS.firstPerZoneOnly,
  };
}

function zoneLabel(side: ZoneSide): ZoneLabel {
  if (side === 1) return 'ABOVE_ZERO';
  if (side === -1) return 'BELOW_ZERO';
  return 'UNKNOWN';
}

/**
 * Faithful port of the Python `ProvisionalPoint1Engine` state machine.
 *
 * The Python implementation keeps full lists of zone crossings and rescans them
 * for the extreme. The lists are never read for anything except the extreme, so
 * this port maintains the first-occurrence extreme incrementally instead. That
 * is behaviorally identical (strict < / > keeps the earliest tie) and keeps the
 * full 353k-bar pass under the PRD performance budget.
 *
 * Do not "simplify" the duplicated tracking of crossings that happen while a
 * zero-line breakout is still pending: the reference appends them to the old
 * zone immediately and promotes them again on confirmation. Re-appending equal
 * values cannot change the first-occurrence extreme, but the sequence is kept
 * identical so signal parity stays auditable.
 */
export function runStateMachine(
  input: StateMachineInput,
  optionsInput?: Partial<EngineOptions>,
): StateMachineResult {
  const options = normalizeEngineOptions(optionsInput);
  const bars = input.time.length;
  const { time, close, macd, signal } = input;

  const zone: ZoneSeries = {
    confirmedSide: new Int8Array(bars),
    pendingSide: new Int8Array(bars),
    pendingBars: new Uint8Array(bars),
    extremeValue: new Float64Array(bars).fill(Number.NaN),
    extremeTime: new Float64Array(bars).fill(Number.NaN),
  };

  const { confirmedSide, pendingSide, pendingBars, extremeValue, extremeTime } = zone;

  const signals: ProvisionalSignal[] = [];

  let confirmedZeroSide: ZoneSide | null = null;
  let currentPendingSide: ZoneSide = 0;
  let currentPendingBars = 0;

  // Only the active extreme is needed; full crossing lists are never read.
  let greenBestValue = Number.POSITIVE_INFINITY;
  let greenBestTime = Number.NaN;
  let redBestValue = Number.NEGATIVE_INFINITY;
  let redBestTime = Number.NaN;

  // The pending buffer holds at most one cross per pending bar (<= confirmBars).
  // A fixed typed buffer avoids repeated array growth/truncation in the hot loop.
  const pendingCapacity = Math.max(2, options.zeroBreakConfirmBars + 2);
  const pendingCrossValues = new Float64Array(pendingCapacity);
  const pendingCrossTimes = new Float64Array(pendingCapacity);
  const pendingCrossIsGreen = new Uint8Array(pendingCapacity);
  let pendingCrossCount = 0;

  let prevProvGreen1Time: number | null = null;
  let prevProvRed1Time: number | null = null;
  let buySentInZone = false;
  let sellSentInZone = false;

  const confirmBars = options.zeroBreakConfirmBars;
  const firstPerZoneOnly = options.firstPerZoneOnly;

  for (let index = 0; index < bars; index += 1) {
    if (index === 0) {
      confirmedSide[0] = 0;
      pendingSide[0] = 0;
      pendingBars[0] = 0;
      continue;
    }

    const sigCurr = signal[index] ?? Number.NaN;
    const sigPrev = signal[index - 1] ?? Number.NaN;
    if (Number.isNaN(sigCurr) || Number.isNaN(sigPrev)) {
      confirmedSide[index] = confirmedZeroSide ?? 0;
      pendingSide[index] = currentPendingSide;
      pendingBars[index] = currentPendingBars;
      continue;
    }

    const macdCurr = macd[index] ?? 0;
    const macdPrev = macd[index - 1] ?? 0;
    const barTime = time[index] ?? 0;
    const closePrice = close[index] ?? 0;

    const greenCross = macdPrev <= sigPrev && macdCurr > sigCurr;
    const redCross = macdPrev >= sigPrev && macdCurr < sigCurr;
    const macdIsGreen = macdCurr >= sigCurr;

    let zeroUp = false;
    let zeroDown = false;
    const zeroSide: ZoneSide =
      macdCurr > 0 ? 1 : macdCurr < 0 ? -1 : (confirmedZeroSide ?? 0);

    if (confirmedZeroSide === null) {
      confirmedZeroSide = zeroSide;
    } else if (zeroSide === confirmedZeroSide || zeroSide === 0) {
      currentPendingSide = 0;
      currentPendingBars = 0;
      pendingCrossCount = 0;
    } else {
      if (currentPendingSide !== zeroSide) {
        currentPendingSide = zeroSide;
        currentPendingBars = 0;
      }
      currentPendingBars += 1;

      if (currentPendingBars > confirmBars) {
        zeroUp = zeroSide === 1;
        zeroDown = zeroSide === -1;
        confirmedZeroSide = zeroSide;
        currentPendingSide = 0;
        currentPendingBars = 0;
      } else {
        const candidateCross = zeroSide === 1 ? redCross : greenCross;
        if (candidateCross && pendingCrossCount < pendingCapacity) {
          pendingCrossValues[pendingCrossCount] = macdCurr;
          pendingCrossTimes[pendingCrossCount] = barTime;
          pendingCrossIsGreen[pendingCrossCount] = zeroSide === 1 ? 0 : 1;
          pendingCrossCount += 1;
        }
      }
    }

    if (zeroUp) {
      greenBestValue = Number.POSITIVE_INFINITY;
      greenBestTime = Number.NaN;
      prevProvGreen1Time = null;
      buySentInZone = false;

      for (let pendingIndex = 0; pendingIndex < pendingCrossCount; pendingIndex += 1) {
        if (!pendingCrossIsGreen[pendingIndex]) {
          const value = pendingCrossValues[pendingIndex] ?? 0;
          if (value > redBestValue) {
            redBestValue = value;
            redBestTime = pendingCrossTimes[pendingIndex] ?? 0;
          }
        }
      }
      pendingCrossCount = 0;
    }

    if (zeroDown) {
      redBestValue = Number.NEGATIVE_INFINITY;
      redBestTime = Number.NaN;
      prevProvRed1Time = null;
      sellSentInZone = false;

      for (let pendingIndex = 0; pendingIndex < pendingCrossCount; pendingIndex += 1) {
        if (pendingCrossIsGreen[pendingIndex]) {
          const value = pendingCrossValues[pendingIndex] ?? 0;
          if (value < greenBestValue) {
            greenBestValue = value;
            greenBestTime = pendingCrossTimes[pendingIndex] ?? 0;
          }
        }
      }
      pendingCrossCount = 0;
    }

    if (greenCross && macdCurr < 0) {
      if (macdCurr < greenBestValue) {
        greenBestValue = macdCurr;
        greenBestTime = barTime;
      }

      const provBottom1 = prevProvGreen1Time === null || prevProvGreen1Time !== greenBestTime;
      prevProvGreen1Time = greenBestTime;

      if (provBottom1 && macdIsGreen && (!firstPerZoneOnly || !buySentInZone)) {
        buySentInZone = true;
        signals.push({
          action: 'BUY',
          event: 'PROVISIONAL_POINT_1',
          lineColor: 'GREEN',
          time: barTime,
          barIndex: index,
          price: closePrice,
          macd: macdCurr,
          signal: sigCurr,
          zone: zoneLabel(confirmedZeroSide ?? 0),
          extremeTime: greenBestTime,
          extremeMacd: greenBestValue,
        });
      }
    }

    if (redCross && macdCurr > 0) {
      if (macdCurr > redBestValue) {
        redBestValue = macdCurr;
        redBestTime = barTime;
      }

      const provTop1 = prevProvRed1Time === null || prevProvRed1Time !== redBestTime;
      prevProvRed1Time = redBestTime;

      if (provTop1 && !macdIsGreen && (!firstPerZoneOnly || !sellSentInZone)) {
        sellSentInZone = true;
        signals.push({
          action: 'SELL',
          event: 'PROVISIONAL_POINT_1',
          lineColor: 'RED',
          time: barTime,
          barIndex: index,
          price: closePrice,
          macd: macdCurr,
          signal: sigCurr,
          zone: zoneLabel(confirmedZeroSide ?? 0),
          extremeTime: redBestTime,
          extremeMacd: redBestValue,
        });
      }
    }

    const confirmed = confirmedZeroSide ?? 0;
    confirmedSide[index] = confirmed;
    pendingSide[index] = currentPendingSide;
    pendingBars[index] = currentPendingBars;

    if (confirmed === -1 && greenBestValue !== Number.POSITIVE_INFINITY) {
      extremeValue[index] = greenBestValue;
      extremeTime[index] = greenBestTime;
    } else if (confirmed === 1 && redBestValue !== Number.NEGATIVE_INFINITY) {
      extremeValue[index] = redBestValue;
      extremeTime[index] = redBestTime;
    } else {
      extremeValue[index] = Number.NaN;
      extremeTime[index] = Number.NaN;
    }
  }

  return { signals, zone };
}

export function analyzeSeries(
  series: CandleSeries,
  timeframe: Timeframe,
  optionsInput?: Partial<EngineOptions>,
): AnalysisResult {
  const options = normalizeEngineOptions(optionsInput);
  const startedAt = performance.now();

  const { macd, signal } = computeMacdSeries(
    series.close,
    options.fastLength,
    options.slowLength,
    options.signalLength,
  );
  const macdFinishedAt = performance.now();

  const { signals, zone } = runStateMachine(
    {
      time: series.time,
      close: series.close,
      macd,
      signal,
    },
    options,
  );
  const stateFinishedAt = performance.now();

  // Trade plans ride on the finished signals; their time is not counted in
  // timingMs.total, which stays the PRD indicator-pass budget (macd + state).
  const trades = buildTradePlans(series, signals);

  return {
    timeframe,
    options,
    bars: series.length,
    macd,
    signal,
    signals,
    trades,
    zone,
    timingMs: {
      macd: macdFinishedAt - startedAt,
      state: stateFinishedAt - macdFinishedAt,
      total: stateFinishedAt - startedAt,
    },
  };
}
