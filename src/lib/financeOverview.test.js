import { expect, it } from 'vitest';
import { hiddenReports, toggleReport } from './financeOverview.js';

it('shows everything until something is hidden, and keeps off what the dashboard had switched off', () => {
  expect(hiddenReports(undefined)).toEqual([]);
  expect(hiddenReports({ widgets: ['kpis', 'freeagent_pnl'] })).toEqual(['cashflow']); // Overview always had the others
  expect(hiddenReports({ widgets: ['kpis'], hidden: [] })).toEqual([]);
});

it('hides a report and brings it back, leaving the rest of the setting alone', () => {
  const off = toggleReport({ widgets: ['cashflow'], other: 1 }, 'vacancies');
  expect(off).toEqual({ widgets: ['cashflow'], other: 1, hidden: ['freeagent_pnl', 'vacancies'] });
  expect(toggleReport(off, 'vacancies').hidden).toEqual(['freeagent_pnl']);
});
