import { TRADE_TARGET_R } from './tradePlan';
import type { TradePlan } from './types';

/**
 * Number of resolved trades before the rail treats the ratios as a real
 * sample. Below this the metrics are still shown but dimmed, since a handful
 * of 2R / −1R outcomes says almost nothing.
 */
export const MIN_RESOLVED_SAMPLE = 20;

export interface TradeStats {
  wins: number;
  losses: number;
  /** Trades still live at the edge. */
  open: number;
  /** Resolved trades: the denominator for every ratio below. */
  resolved: number;
  /**
   * Wins over resolved trades only, 0..1. Open trades never enter the
   * denominator — counting them would understate the result the bot has
   * already seen. 0 when nothing has resolved.
   */
  winRate: number;
  /** Average R per resolved trade: (R·wins − losses) / resolved. */
  expectancyR: number;
  /**
   * Gross profit over gross loss: (R·wins) / losses. 0 when there are no
   * losses (profit is unbounded in that case — see `hasUnboundedProfitFactor`)
   * or no wins (profit is 0).
   */
  profitFactor: number;
  /** True when wins > 0 and losses === 0: the ratio is +∞, render "∞". */
  hasUnboundedProfitFactor: boolean;
  /** Resolved sample large enough to read without dimming. */
  sufficientSample: boolean;
}

/**
 * Fold the engine's per-trade outcomes into the small set of stats the rail
 * header shows. Runs once per live bar in the worker, so the main thread never
 * re-tallies the whole series on every render.
 *
 * All ratios are over resolved trades only — open trades are excluded from the
 * denominator. `targetR` is the payoff the trades were built with (default
 * 2R, breakeven 33.3%).
 */
export function computeTradeStats(
  trades: readonly TradePlan[],
  targetR = TRADE_TARGET_R,
): TradeStats {
  let wins = 0;
  let losses = 0;
  let open = 0;
  for (const trade of trades) {
    if (trade.outcome === 'WIN') wins += 1;
    else if (trade.outcome === 'LOSS') losses += 1;
    else open += 1;
  }

  const resolved = wins + losses;
  const winRate = resolved > 0 ? wins / resolved : 0;
  const expectancyR = resolved > 0 ? (targetR * wins - losses) / resolved : 0;
  const hasUnboundedProfitFactor = wins > 0 && losses === 0;
  const profitFactor = losses > 0 ? (targetR * wins) / losses : 0;

  return {
    wins,
    losses,
    open,
    resolved,
    winRate,
    expectancyR,
    profitFactor,
    hasUnboundedProfitFactor,
    sufficientSample: resolved >= MIN_RESOLVED_SAMPLE,
  };
}
