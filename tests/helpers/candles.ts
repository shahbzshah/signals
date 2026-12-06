import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CandleSeries, Timeframe } from '../../src/engine/types';

const root = process.cwd();
const cache = new Map<string, CandleSeries>();

export interface ReferenceSignal {
  time: number;
  action: 'BUY' | 'SELL';
  lineColor: 'GREEN' | 'RED';
  price: number;
  macd: number;
  signal: number;
}

export interface ReferenceFixture {
  dataset: string;
  sourceFile: string;
  timeframe: Timeframe;
  bars: number;
  generatedBy: string;
  options: {
    fastLength: number;
    slowLength: number;
    signalLength: number;
    zeroBreakConfirmBars: number;
  };
  signals: ReferenceSignal[];
  firstPerZoneSignals: ReferenceSignal[];
}

interface RawCandle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function loadCandles(filename: string): CandleSeries {
  const cached = cache.get(filename);
  if (cached) return cached;

  const rows = JSON.parse(readFileSync(path.join(root, filename), 'utf8')) as RawCandle[];
  const length = rows.length;
  const series: CandleSeries = {
    length,
    time: new Float64Array(length),
    open: new Float64Array(length),
    high: new Float64Array(length),
    low: new Float64Array(length),
    close: new Float64Array(length),
    volume: new Float64Array(length),
  };

  for (let index = 0; index < length; index += 1) {
    const row = rows[index];
    if (!row) throw new Error(`Missing candle at ${index}`);
    series.time[index] = row.epoch;
    series.open[index] = row.open;
    series.high[index] = row.high;
    series.low[index] = row.low;
    series.close[index] = row.close;
    series.volume[index] = row.volume;
  }

  cache.set(filename, series);
  return series;
}

export function loadReference(timeframe: '5m' | '1m'): ReferenceFixture {
  const fixturePath = path.join(
    root,
    'src',
    'engine',
    '__fixtures__',
    `reference-${timeframe}.json`,
  );
  return JSON.parse(readFileSync(fixturePath, 'utf8')) as ReferenceFixture;
}
