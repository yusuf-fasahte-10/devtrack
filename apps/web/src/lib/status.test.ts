import { describe, expect, it } from 'vitest';
import { formatUptime } from './status';

describe('formatUptime', () => {
  it('formats seconds, minutes, hours and days', () => {
    expect(formatUptime(0)).toBe('0s');
    expect(formatUptime(59)).toBe('59s');
    expect(formatUptime(60)).toBe('1m 0s');
    expect(formatUptime(3_661)).toBe('1h 1m');
    expect(formatUptime(90_000)).toBe('1d 1h');
  });

  it('never shows negative durations', () => {
    expect(formatUptime(-5)).toBe('0s');
  });
});
