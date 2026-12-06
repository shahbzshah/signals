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

export interface AnalysisResult {
  timeframe: Timeframe;
  options: EngineOptions;
  bars: number;
  macd: Float64Array;
  signal: Float64Array;
  signals: ProvisionalSignal[];
  zone: ZoneSeries;
  timingMs: {
    macd: number;
    state: number;
    total: number;
  };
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
