import { expect, it } from 'vitest';
import { withMeasure } from './reportMeasure.js';
import { defaultPeriod } from './financePeriods.js';
import { inOrder } from './todayCards.js';

it('puts a field on the Y-axis, and back to counting on a second press', () => {
  const rent = { key: 'rent', type: 'currency' };
  const on = withMeasure({ metrics: [{ field: 'id', agg: 'count' }] }, rent);
  expect(on.metrics[0]).toMatchObject({ field: 'rent', agg: 'sum' });
  expect(withMeasure(on, rent).metrics[0]).toMatchObject({ field: 'id', agg: 'count' });
  expect(withMeasure({}, { key: 'stage', type: 'select' }).metrics[0].agg).toBe('count');
});
it('works out saved default dates from today', () => {
  expect(defaultPeriod('years:0', '2026-12-26')).toMatchObject({ from: '2026-04-06' });
  expect(defaultPeriod('years:1', '2026-12-26')).toMatchObject({ from: '2025-04-06', to: '2026-04-05' });
  expect(defaultPeriod('months:1', '2026-12-26')).toMatchObject({ from: '2026-11-01' });
  expect(defaultPeriod('whenever', '2026-12-26')).toBeNull();
});
it('orders the headline figures, with new ones at the end', () => {
  expect(inOrder(['a', 'b', 'c'], ['c', 'a'], (x) => x)).toEqual(['c', 'a', 'b']);
});
