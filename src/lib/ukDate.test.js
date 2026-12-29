import { describe, expect, it } from 'vitest';
import { ukToday } from './ukDate.js';

describe('ukToday', () => {
  it('returns the same date in winter GMT', () => {
    expect(ukToday(new Date('2026-01-15T00:30:00Z'))).toBe('2026-01-15');
  });

  it('rolls over at UK midnight during British Summer Time', () => {
    expect(ukToday(new Date('2026-07-15T22:59:59Z'))).toBe('2026-07-15');
    expect(ukToday(new Date('2026-07-15T23:30:00Z'))).toBe('2026-07-16');
  });
});
