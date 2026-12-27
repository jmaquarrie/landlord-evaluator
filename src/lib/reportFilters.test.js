import { expect, it } from 'vitest';
import { cleanFilter, dateChoice } from './reportFilters.js';
import { REPORTS } from './todayCards.js';

it('keeps only the filters a report can use (F-455)', () => {
  expect(cleanFilter('finance:months', { period: '2026Q1', months: 24, entity: '' })).toEqual({ period: '2026Q1' });
  expect(cleanFilter('dashboard:cashflow', { period: '2026', months: '24', entity: 'e1' })).toEqual({ months: 24, entity: 'e1' });
  expect(cleanFilter('dashboard:freeagent', { period: '2026Q1' })).toBeNull();
  expect(cleanFilter('finance:networth', { period: '2026' })).toBeNull();
  expect(Object.keys(REPORTS).filter((id) => !dateChoice(id))).toEqual(['finance:performance', 'finance:cashflow', 'finance:networth', 'dashboard:pipeline']);
});
