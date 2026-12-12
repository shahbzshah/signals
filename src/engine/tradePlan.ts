import type { CandleSeries, ProvisionalSignal, TradeOutcome, TradePlan } from './types';

/** ATR lookback for the trade-plan stop. */
export const TRADE_ATR_PERIOD = 14;
/** Stop distance in ATRs (risk = 1R). */
export const TRADE_STOP_ATR = 1;
/** Target distance in R multiples (TP = 2R). */
export const TRADE_TARGET_R = 2;

/**
 * Wilder's ATR. `atr[i]` is NaN until `period` true ranges exist: the first
 * value (index `period - 1`) is the mean of the first `period` true ranges,
 * then it smooths with `(prev * (period - 1) + tr) / period`.
 */
export function computeAtr(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  period = TRADE_ATR_PERIOD,
): Float64Array {
  const bars = high.length;
  const atr = new Float64Array(bars).fill(Number.NaN);
  if (bars === 0 || period < 1) return atr;

  let prevClose = close[0] ?? 0;
  let sum = 0;
  for (let index = 0; index < bars; index += 1) {
    const h = high[index] ?? 0;
    const l = low[index] ?? 0;
    const tr =
      index === 0
        ? h - l
        : Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
    prevClose = close[index] ?? 0;
    sum += tr;
    if (index === period - 1) {
      atr[index] = sum / period;
    } else if (index >= period) {
      atr[index] = ((atr[index - 1] ?? 0) * (period - 1) + tr) / period;
    }
  }
  return atr;
}

/**
 * Attach a trade plan to every signal and check it forward like a bot would.
 *
 * Entry is the signal bar close. Distances come from the caller's plan
 * (defaults here: 1 ATR stop / 2R target, the research baseline; live plans
 * pass their own stopAtr/targetR). Each trade becomes live on the bar after its signal
 * and closes on the first bar whose range touches the stop or the target;
 * the stop is checked first, so a bar touching both counts as a loss.
 * A trade that never touches either stays OPEN with `resolveBar` -1.
 *
 * The scan is a single forward pass over the bars with a list of currently
 * open trades, so it stays cheap even on the full 353k-bar series.
 */
export function buildTradePlans(
  series: CandleSeries,
  signals: ProvisionalSignal[],
  atrPeriod = TRADE_ATR_PERIOD,
  stopAtr = TRADE_STOP_ATR,
  targetR = TRADE_TARGET_R,
): TradePlan[] {
  const bars = series.length;
  const atr = computeAtr(series.high, series.low, series.close, atrPeriod);

  const plans: TradePlan[] = signals.map((signal) => {
    const bar = signal.barIndex;
    const entry = signal.price;
    let risk = atr[bar] ?? Number.NaN;
    if (!Number.isFinite(risk) || risk <= 0) {
      risk = (series.high[bar] ?? 0) - (series.low[bar] ?? 0);
    }
    if (!Number.isFinite(risk) || risk <= 0) risk = 0.01;
    const stopDistance = risk * stopAtr;
    const buy = signal.action === 'BUY';
    return {
      entry,
      stopLoss: buy ? entry - stopDistance : entry + stopDistance,
      takeProfit: buy ? entry + stopDistance * targetR : entry - stopDistance * targetR,
      risk: stopDistance,
      outcome: 'OPEN' as TradeOutcome,
      resolveBar: -1,
      resultR: 0,
    };
  });

  const open: number[] = [];
  let next = 0;
  for (let bar = 1; bar < bars; bar += 1) {
    while (next < signals.length && (signals[next]?.barIndex ?? bars) < bar) {
      open.push(next);
      next += 1;
    }
    if (open.length === 0) continue;
    const high = series.high[bar] ?? 0;
    const low = series.low[bar] ?? 0;
    for (let slot = open.length - 1; slot >= 0; slot -= 1) {
      const tradeIndex = open[slot] ?? -1;
      const plan = plans[tradeIndex];
      const signal = signals[tradeIndex];
      if (!plan || !signal) continue;
      const buy = signal.action === 'BUY';
      const stopHit = buy ? low <= plan.stopLoss : high >= plan.stopLoss;
      const targetHit = buy ? high >= plan.takeProfit : low <= plan.takeProfit;
      if (stopHit) {
        plan.outcome = 'LOSS';
        plan.resolveBar = bar;
        plan.resultR = -1;
      } else if (targetHit) {
        plan.outcome = 'WIN';
        plan.resolveBar = bar;
        plan.resultR = targetR;
      } else {
        continue;
      }
      // Swap-remove: order of the open list does not matter.
      open[slot] = open[open.length - 1] ?? -1;
      open.pop();
    }
  }

  return plans;
}
