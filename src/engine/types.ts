export const TIMEFRAME_SECONDS = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3_600,
  '4h': 14_400,
  '1D': 86_400,
} as const;

export type Timeframe = keyof typeof TIMEFRAME_SECONDS;

export const TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D'];

export interface CandleSeries {
  length: number;
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface EngineOptions {
  fastLength: number;
  slowLength: number;
  signalLength: number;
  zeroBreakConfirmBars: number;
  firstPerZoneOnly: boolean;
}

export const DEFAULT_ENGINE_OPTIONS: Readonly<EngineOptions> = Object.freeze({
  fastLength: 12,
  slowLength: 26,
  signalLength: 9,
  zeroBreakConfirmBars: 7,
  firstPerZoneOnly: false,
});

export type ZoneSide = -1 | 0 | 1;
export type ZoneLabel = 'ABOVE_ZERO' | 'BELOW_ZERO' | 'UNKNOWN';
export type SignalAction = 'BUY' | 'SELL';

export interface ProvisionalSignal {
  action: SignalAction;
  event: 'PROVISIONAL_POINT_1';
  lineColor: 'GREEN' | 'RED';
  /** Candle open time in UTC seconds. */
  time: number;
  barIndex: number;
  price: number;
  macd: number;
  signal: number;
  zone: ZoneLabel;
  /** Time and MACD value of the tracked zone extreme, for the chart dot. */
  extremeTime: number;
  extremeMacd: number;
  /**
   * 1 when both slower trend filters agreed at this bar, 0 when the signal
   * survived only because a filter had no opinion yet (live warm-up).
   */
  confluence?: 0 | 1;
}

export type TradeOutcome = 'WIN' | 'LOSS' | 'OPEN';

/**
 * The trade plan attached to a signal when it fires.
 *
 * Entry is the signal bar close. Stop/target distances are plan-dependent
 * (see `StrategyPlan`): live plans use 1R targets (1 ATR stop for PP1,
 * 1.5 ATR for the 5m RSI2 stream); the defaults in `tradePlan.ts` (1 ATR /
 * 2R) are the research baseline. Outcome is decided by first touch of stop
 * or target on later bars; a bar touching both counts as a loss.
 * `resolveBar` is the first bar after the signal where the trade closed,
 * or -1 while still open.
 */
export interface TradePlan {
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** Entry-to-stop distance in price (1R). */
  risk: number;
  outcome: TradeOutcome;
  resolveBar: number;
  /** +2 on WIN, -1 on LOSS, 0 while OPEN. */
  resultR: number;
}

export interface ZoneSnapshot {
  confirmedSide: ZoneSide;
  pendingSide: ZoneSide;
  pendingBars: number;
  extremeValue: number | null;
  extremeTime: number | null;
}

export interface ZoneSeries {
  confirmedSide: Int8Array;
  pendingSide: Int8Array;
  pendingBars: Uint8Array;
  extremeValue: Float64Array;
  extremeTime: Float64Array;
}

/** Which entry stream a timeframe runs. */
export type SignalSource = 'PP1' | 'PHILAKONE' | 'RSI2';

/** Entry stream plus the payoff its trade plans use. */
export interface StrategyPlan {
  source: SignalSource;
  /** Stop distance in ATR(14) multiples (1R). */
  stopAtr: number;
  /** Target distance in R multiples. */
  targetR: number;
  /** Keep only entries that agree with the internal market-structure trend at the signal bar. */
  structure?: 'internal';
}

export interface AnalysisResult {
  timeframe: Timeframe;
  options: EngineOptions;
  bars: number;
  macd: Float64Array;
  signal: Float64Array;
  signals: ProvisionalSignal[];
  /** Set by the strategy path; raw analyzeSeries leaves it undefined. */
  plan?: StrategyPlan;
  /** One trade plan per signal, in the same order as `signals`. */
  trades: TradePlan[];
  zone: ZoneSeries;
  /** Q-Trend state (1/-1/0) and Supertrend direction (-1 up / 1 down) per bar. */
  filters?: TrendFilterSeries;
  timingMs: {
    macd: number;
    state: number;
    total: number;
  };
}

export interface TrendFilterSeries {
  qTrend: Int8Array;
  supertrend: Int8Array;
}

export interface MacdSeries {
  macd: Float64Array;
  signal: Float64Array;
}

export interface StateMachineInput {
  time: ArrayLike<number>;
  close: ArrayLike<number>;
  macd: ArrayLike<number>;
  signal: ArrayLike<number>;
}

export interface StateMachineResult {
  signals: ProvisionalSignal[];
  zone: ZoneSeries;
}
