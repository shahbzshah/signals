import { describe, expect, it } from 'vitest';
import { barRemaining, formatRemaining } from './chartCountdown';

describe('formatRemaining', () => {
  it('formats mm:ss, h:mm:ss and days like Wickline', () => {
    expect(formatRemaining(37)).toBe('00:37');
    expect(formatRemaining(3723)).toBe('1:02:03');
    expect(formatRemaining(90_000)).toBe('1d 1h');
    expect(formatRemaining(-5)).toBe('00:00');
  });
});

describe('barRemaining', () => {
  it('counts down using the exchange-time offset', () => {
    // Bar opened at t=1000 (exchange time), 60s bar, exchange is 208s ahead.
    expect(barRemaining(1000, 60, (1000 - 208 + 40) * 1000, 208)).toBe(20);
  });

  it('hides while the offset is unknown or the bar has rolled', () => {
    expect(barRemaining(1000, 60, 800_000, null)).toBeNull();
    expect(barRemaining(1000, 60, (1000 - 208 + 61) * 1000, 208)).toBeNull();
  });
});
