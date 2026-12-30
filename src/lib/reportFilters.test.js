import { expect, it } from 'vitest';
import { addRule, changeRule, cleanFilter, dateChoice } from './reportFilters.js';
import { REPORTS } from './todayCards.js';

it('keeps only the filters a report can use (F-455)', () => {
  expect(cleanFilter('finance:months', { period: '2026Q1', months: 24, entity: '' })).toEqual({ period: '2026Q1' });
  expect(cleanFilter('dashboard:cashflow', { period: '2026', months: '24', entity: 'e1' })).toEqual({ months: 24, entity: 'e1' });
  expect(cleanFilter('dashboard:freeagent', { period: '2026Q1' })).toBeNull();
  expect(cleanFilter('finance:performance', { period: '2026' })).toBeNull();
  expect(Object.keys(REPORTS).filter((id) => !dateChoice(id))).toEqual(['finance:projects', 'dashboard:pipeline']);
});

it('a custom report’s “only where” lines start with a rule that fits the field', () => {
  const book = { fields: [{ key: 'id', type: 'text' }, { key: 'price', type: 'currency' }, { key: 'due', type: 'date' }], operators: { text: [{ id: 'contains' }], currency: [{ id: 'gt' }], date: [{ id: 'before' }] } };
  const one = addRule(undefined, book);
  expect(one).toEqual([{ field: 'price', op: 'gt', value: '', valueTo: '' }]);
  const typed = changeRule(one, 0, { value: '5' }, book);
  expect(typed[0]).toMatchObject({ op: 'gt', value: '5' });
  expect(changeRule(typed, 0, { field: 'due' }, book)).toEqual([{ field: 'due', op: 'before', value: '', valueTo: '' }]);
  expect(one[0].value).toBe('');
});

import { netSeries } from './reportFilters.js';

it('keeps only supported net axes and accumulates in chart order without rounding', () => {
  const rows = [{income: 500, costs: 100}, {income: 200, costs: 250}];
  expect(netSeries(rows, 'income', 'costs', 'cumulative').map((r) => r.netAxis)).toEqual([400, 350]);
  expect(netSeries(rows, 'income', 'costs', 'line').map((r) => r.netAxis)).toEqual([400, -50]);
  expect(cleanFilter('finance:months', { netAxis: 'bar' })).toEqual({ netAxis: 'bar' });
  expect(cleanFilter('finance:months', { netAxis: 'no' })).toBeNull();
});
