import { describe, expect, it } from 'vitest';
import { blockersOf, daysMoved, movedDates, waitingOn } from './taskChain.js';
import { DEFAULT_ASSUMPTIONS, mergeAssumptions, monthsForMode } from './defaults.js';
import { calcBrr } from './finance/deal.js';
import { allColumns, shownColumns } from '../os/portfolioColumns.js';

describe('tasks that wait for others (F-488)', () => {
  const tasks = [
    { id: 'a', name: 'Strip out', due_on: '2027-03-01' },
    { id: 'b', name: 'Rewire', depends_on: ['a'], start_on: '2027-03-02', due_on: '2027-03-10' },
    { id: 'c', name: 'Plaster', depends_on: ['b'], due_on: '2027-03-20' },
    { id: 'd', name: 'Skip', depends_on: ['a'], due_on: '2027-03-05', done_at: '2027-03-04' },
    { id: 'e', name: 'Paint', depends_on: ['c'] },
    { id: 'f', name: 'Garden', due_on: '2027-03-30' },
  ];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  it('names what blocks a task', () => {
    expect(blockersOf(byId.get('b'), byId).map((t) => t.name)).toEqual(['Strip out']);
    expect(blockersOf({ depends_on: ['d', 'gone'] }, byId)).toEqual([]);
    expect(blockersOf(byId.get('d'), byId)).toEqual([]);
  });
  it('finds open, dated tasks down the chain and moves them by the same days', () => {
    expect(waitingOn('a', tasks).map((t) => t.id)).toEqual(['b', 'c']);
    expect(waitingOn('x', [{ id: 'x', depends_on: ['y'], due_on: '2027-01-01' }, { id: 'y', depends_on: ['x'], due_on: '2027-01-01' }]).map((t) => t.id)).toEqual(['y']);
    expect(daysMoved({ due_on: '2027-03-01' }, { due_on: '2027-04-01' })).toBe(31);
    expect(daysMoved({ due_on: null }, { due_on: '2027-04-01' })).toBe(0);
    expect(movedDates(byId.get('b'), 31)).toEqual({ start_on: '2027-04-02', due_on: '2027-04-10' });
    expect(movedDates(byId.get('c'), -1)).toEqual({ due_on: '2027-03-19' });
  });
});

describe('remortgage months (F-486)', () => {
  const A = DEFAULT_ASSUMPTIONS;
  const base = { purchasePrice: 90000, refurbCost: 20000, arv: 150000, rent: 850, monthlyRent: 850, purchaseMode: 'remortgage' };
  it('starts at 24 for a remortgage and 6 for a bridge, and keeps a chosen number', () => {
    expect([monthsForMode('remortgage', 6, A), monthsForMode('remortgage', 0, A), monthsForMode('refinance', 24, A), monthsForMode('remortgage', 9, A), monthsForMode('refinance', 9, A)]).toEqual([24, 24, 6, 9, 9]);
  });
  it('charges empty costs only until it is let', () => {
    const short = calcBrr({ ...base, monthsToRefi: 6 }, A);
    const long = calcBrr({ ...base, monthsToRefi: 24 }, A);
    expect([short.emptyMonths, short.letMonths, long.emptyMonths, long.letMonths]).toEqual([6, 0, 6, 18]);
    expect([long.holding, long.bridgeInterest]).toEqual([short.holding, short.bridgeInterest]);
    expect(short.letShortfall).toBe(0);
    const low = calcBrr({ ...base, rent: 100, monthlyRent: 100, monthsToRefi: 24 }, A);
    expect(low.letShortfall).toBeGreaterThan(0);
    expect(calcBrr({ ...base, monthsToRefi: 24 }, mergeAssumptions(A, { refurb: { lettingMonths: 24 } })).holding).toBe(A.refurb.holdingPerMonth * 24);
  });
});

it('shows the new Portfolio columns unless someone chose their own (F-476 to F-480)', () => {
  const keys = (saved) => shownColumns(saved, allColumns([])).map((c) => c.key);
  expect(keys(null)).toEqual(expect.arrayContaining(['purchased_year', 'rent', 'profit_month', 'equity']));
  expect(keys({ columns: ['status'] })).toEqual(['status']);
});
