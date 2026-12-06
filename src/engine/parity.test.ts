import { describe, expect, it } from 'vitest';
import { loadCandles, loadReference, type ReferenceSignal } from '../../tests/helpers/candles';
import { analyzeSeries } from './provisional';
import type { ProvisionalSignal } from './types';

function expectParity(actual: ProvisionalSignal[], expected: ReferenceSignal[]) {
  expect(actual).toHaveLength(expected.length);

  for (let index = 0; index < expected.length; index += 1) {
    const reference = expected[index];
    const signal = actual[index];
    if (!reference || !signal) throw new Error(`Missing signal at ${index}`);

    expect(signal.time, `time at ${index}`).toBe(reference.time);
    expect(signal.action, `action at ${index}`).toBe(reference.action);
    expect(signal.lineColor, `lineColor at ${index}`).toBe(reference.lineColor);
    expect(Math.abs(signal.price - reference.price), `price at ${index}`).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(signal.macd - reference.macd), `macd at ${index}`).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(signal.signal - reference.signal), `signal at ${index}`).toBeLessThanOrEqual(
      1e-9,
    );
  }
}

describe('Python parity — gold-5m-1y.json', () => {
  const series = loadCandles('gold-5m-1y.json');
  const reference = loadReference('5m');

  it('matches every default PROVISIONAL_POINT_1 event', () => {
    const analysis = analyzeSeries(series, '5m');
    expectParity(analysis.signals, reference.signals);
  });

  it('matches every first-per-zone event', () => {
    const analysis = analyzeSeries(series, '5m', { firstPerZoneOnly: true });
    expectParity(analysis.signals, reference.firstPerZoneSignals);
  });
});

describe('Python parity — gold-1m-1y.json', () => {
  const series = loadCandles('gold-1m-1y.json');
  const reference = loadReference('1m');

  it('matches every default PROVISIONAL_POINT_1 event', () => {
    const analysis = analyzeSeries(series, '1m');
    expectParity(analysis.signals, reference.signals);
  });

  it('matches every first-per-zone event', () => {
    const analysis = analyzeSeries(series, '1m', { firstPerZoneOnly: true });
    expectParity(analysis.signals, reference.firstPerZoneSignals);
  });
});
