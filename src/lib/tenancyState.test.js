import { describe, expect, it } from 'vitest';
import { tenancyState } from './tenancyState.js';

describe('tenancyState (F-540)', () => {
  it('recognises current and periodic tenancies with ISO timestamps', () => {
    const today = '2026-12-26';
    expect(tenancyState([
      { id: 't1', status: 'periodic', start_on: '2024-01-15T00:00:00.000Z', ended_on: null },
    ], today).current?.id).toBe('t1');

    expect(tenancyState([
      { id: 't2', status: 'current', start_on: '2026-12-26T00:00:00.000Z', ended_on: null },
    ], today).current?.id).toBe('t2');
  });

  it('excludes ended tenancies and finds upcoming ones cleanly', () => {
    const today = '2026-12-26';
    const state = tenancyState([
      { id: 'old', status: 'ended', start_on: '2023-01-01', ended_on: '2025-06-30T00:00:00.000Z' },
      { id: 'future', status: 'current', start_on: '2027-01-10T00:00:00.000Z', ended_on: null },
    ], today);
    expect(state.current).toBeNull();
    expect(state.emptySince).toBe('2025-06-30');
    expect(state.next?.id).toBe('future');
  });
});
