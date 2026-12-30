import { expect, it } from 'vitest';
import { calculateMonthlyPayment } from '../../src/lib/finance/amortisation.js';
import { monthlyPayment } from '../../src/lib/finance/deal.js';
import { rentSummary } from '../../src/lib/statistics.js';
import { loanPayment } from '../src/domain/cashflow.js';

it.each([[0, 400], [5, 701.51]])('agrees across underwriting, loan schedules and cashflow at %s percent', (rate, expected) => {
  const balance = 120000;
  const loan = { balance, rate, term_end: '2051-01-01', repayment_type: 'repayment' };
  expect(monthlyPayment(balance, rate / 100, 25)).toBeCloseTo(expected, 2);
  expect(calculateMonthlyPayment(balance, rate, 300, 'repayment')).toBe(expected);
  expect(loanPayment(loan, '2026-01-01')).toBe(expected);
});

it('keeps empty rents unknown and rounds even-sized sets once without changing their order', () => {
  expect(rentSummary([])).toEqual({ count: 0, low: null, high: null, median: null });
  const values = [802, 701];
  expect(rentSummary(values)).toEqual({ count: 2, low: 701, high: 802, median: 752 });
  expect(values).toEqual([802, 701]);
});
