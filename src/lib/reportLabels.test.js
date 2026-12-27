import { describe, expect, it } from 'vitest';
import { groupLabel, withTotals } from './reportLabels.js';

describe('custom report labels and totals', () => {
  it('reads dates and stored words as people write them', () => {
    expect(groupLabel('2026-12', 'date')).toBe('Dec 2026');
    expect(groupLabel('2026-12-07', 'date')).toBe('7 Dec 2026');
    expect(groupLabel('2026-Q4', 'date')).toBe('Q4 2026');
    expect(groupLabel('in_progress', 'select')).toBe('In progress');
    expect(groupLabel('12_Sample', 'text')).toBe('12_Sample');
  });
  it('never adds averages together', () => {
    const r = { mode: 'aggregate', series: [{ key: 'metric_0' }, { key: 'metric_1' }], totals: { metric_0: 93333, metric_1: 3 },
      metrics: [{ agg: 'avg' }, { agg: 'count' }], rows: [{ metric_0: 105000, metric_1: 1 }, { metric_0: 87500, metric_1: 2 }] };
    expect(withTotals(r)).toMatchObject({ name: 'Overall', bottom: { metric_0: 93333, metric_1: 3 } });
  });
  it('adds a split by row and column only when that makes sense', () => {
    const rows = [{ a: 1, b: 2, __total: 3 }, { a: 4, b: 0, __total: 4 }];
    const series = [{ key: 'a' }, { key: 'b' }];
    expect(withTotals({ mode: 'breakdown', series, rows, metrics: [{ agg: 'sum' }] })).toEqual({ across: true, name: 'Total', total: 7, bottom: { a: 5, b: 2 } });
    expect(withTotals({ mode: 'breakdown', series, rows, metrics: [{ agg: 'avg' }] })).toEqual({ across: false, name: 'Overall', total: null, bottom: { a: null, b: null } });
  });
});
