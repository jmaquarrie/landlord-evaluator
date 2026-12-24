import { expect, it } from 'vitest';
import { coverage, isPeriod, periodChoices, wantedMonths } from './packPeriods.js';

it('counts back whole months and tax years over the year end (F-512, F-513)', () => {
  expect(wantedMonths(3, '2027-01-02')).toEqual(['2026-12', '2026-11', '2026-10']);
  expect(periodChoices('month', '2027-01-31').slice(0, 2)).toEqual(['2027-01', '2026-12']);
  expect(periodChoices('tax_year', '2027-04-05').slice(0, 2)).toEqual(['2027/28', '2026/27']);
  expect(periodChoices('tax_year', '2027-04-06')[0]).toBe('2028/29');
  expect(['2026-11', '2026-13', '2026/27'].map((p) => isPeriod('month', p))).toEqual([true, false, false]);
  expect(['2026/27', '2026/28', '2099/00'].map((p) => isPeriod('tax_year', p))).toEqual([true, false, true]);
});

it('needs the months themselves, not a number of files', () => {
  const need = { period: 'month', need: 3, wanted: ['2026-11', '2026-10', '2026-09'] };
  expect(coverage(need, [{ periods: ['2026-11', '2026-10'] }, { periods: ['2026-10'] }, {}])).toEqual({ have: 2, missing: ['2026-09'] });
  expect(coverage({ period: 'tax_year', need: 2 }, [{ periods: ['2025/26'] }, { periods: ['2025/26'] }]).have).toBe(1);
});
