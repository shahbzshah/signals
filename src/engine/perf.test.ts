import { describe, expect, it } from 'vitest';
import { loadCandles } from '../../tests/helpers/candles';
import { analyzeSeries } from './provisional';

describe('indicator performance', () => {
  it('runs the full 353,004-bar pass in under 150 ms', () => {
    const series = loadCandles('gold-1m-1y.json');

    // Warm the JIT on a slice, then take the best of three full passes.
    analyzeSeries(
      {
        ...series,
        length: 20_000,
        time: series.time.subarray(0, 20_000),
        open: series.open.subarray(0, 20_000),
        high: series.high.subarray(0, 20_000),
        low: series.low.subarray(0, 20_000),
        close: series.close.subarray(0, 20_000),
        volume: series.volume.subarray(0, 20_000),
      },
      '1m',
    );

    let best = Number.POSITIVE_INFINITY;
    let signalCount = 0;
    let timing = { macd: 0, state: 0, total: 0 };

    for (let run = 0; run < 3; run += 1) {
      const analysis = analyzeSeries(series, '1m');
      const elapsed = analysis.timingMs.total;
      if (elapsed < best) {
        best = elapsed;
        timing = analysis.timingMs;
      }
      signalCount = analysis.signals.length;
    }

    console.log(
      `[bench] 353,004 bars: best ${best.toFixed(1)} ms ` +
        `(macd ${timing.macd.toFixed(1)} / state ${timing.state.toFixed(1)}), ` +
        `${signalCount} signals`,
    );
    expect(signalCount).toBe(12_356);
    expect(best).toBeLessThan(150);
  });
});
