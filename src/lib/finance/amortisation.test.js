import { describe, expect, it } from 'vitest';
import {
  projectLoan,
  amortisationSchedule,
  calculateMonthlyPayment,
  currentEstimatedBalance,
  ercBreakEven,
  estimateHpiValue,
} from './amortisation.js';

describe('mortgage amortisation engine', () => {
  it('keeps the original repayment term and uses the next effective rate', () => {
    const loan = { balance: 100000, balance_as_of: '2025-01-01', rate: 5, repayment_type: 'repayment', term_months: 120 };
    const p = projectLoan(loan, '2026-01-01');
    expect(p.termMonths).toBe(108);
    expect(p.monthlyPayment).toBe(1060.66);
    expect(p.schedule[0]).toEqual(amortisationSchedule(loan)[12]);
    expect(projectLoan({ ...loan, repayment_type: 'interest_only', rate: 3, revert_rate: 7, fixed_until: '2025-12-31' },
      '2026-01-01')).toMatchObject({ monthlyPayment: 583.33, ratePct: 7 });
  });
  it('computes interest-only and repayment monthly payments including 0% edge case', () => {
    expect(calculateMonthlyPayment(120000, 5, 300, 'interest_only')).toBe(500);
    expect(calculateMonthlyPayment(120000, 5, 300, 'repayment')).toBeCloseTo(701.51, 2);
    expect(calculateMonthlyPayment(120000, 0, 240, 'repayment')).toBe(500);
  });

  it('steps down balance for repayment loans and switches to revert_rate after fixed_until', () => {
    const loan = {
      balance: 150000,
      balance_as_of: '2026-01-01',
      rate: 4.5,
      revert_rate: 7.0,
      fixed_until: '2026-03-31',
      term_months: 300,
      repayment_type: 'repayment',
    };
    const sched = amortisationSchedule(loan, { asOf: '2026-01-01', months: 6 });
    expect(sched).toHaveLength(6);
    expect(sched[0].month).toBe('2026-02');
    expect(sched[0].isRevertRate).toBe(false);
    expect(sched[1].month).toBe('2026-03');
    expect(sched[1].isRevertRate).toBe(false);
    expect(sched[2].month).toBe('2026-04');
    expect(sched[2].isRevertRate).toBe(true);
    expect(sched[2].ratePct).toBe(7.0);
    expect(sched[5].closingBalance).toBeLessThan(150000);
  });

  it('estimates current balance from balance_as_of only for repayment loans', () => {
    const io = currentEstimatedBalance({ balance: 100000, balance_as_of: '2025-01-01', rate: 5, repayment_type: 'interest_only' }, '2026-01-01');
    expect(io).toEqual({ balance: 100000, isEstimate: false, principalPaidSinceAnchor: 0, monthsElapsed: 0 });

    const rep = currentEstimatedBalance({ balance: 150000, balance_as_of: '2025-01-01', rate: 5, term_months: 300, repayment_type: 'repayment' }, '2026-01-01');
    expect(rep.isEstimate).toBe(true);
    expect(rep.monthsElapsed).toBe(12);
    expect(rep.principalPaidSinceAnchor).toBeGreaterThan(1000);
    expect(rep.balance).toBeLessThan(150000);
  });

  it('calculates ERC break-even accurately', () => {
    const out = ercBreakEven({ balance: 200000, currentRatePct: 6, newRatePct: 4.5, ercPercent: 1, refinanceFeeGbp: 999, monthsLeftOnFix: 18 });
    expect(out.ercCost).toBe(2000);
    expect(out.totalSwitchCost).toBe(2999);
    expect(out.monthlySaving).toBe(250);
    expect(out.breakEvenMonths).toBe(12);
    expect(out.worthSwitchingBeforeFixEnd).toBe(true);
  });

  it('indexes valuations using UK HPI series and never invents unavailable numbers', () => {
    const series = [
      { month: '2024-01', index_value: 100 },
      { month: '2025-01', index_value: 105 },
      { month: '2026-01', index_value: 110 },
    ];
    const est = estimateHpiValue({ baseValue: 200000, baseMonth: '2024-03', targetMonth: '2026-02', series });
    expect(est).toMatchObject({ unavailable: false, isEstimate: true, estimatedValue: 220000, changePct: 10, baseMonthUsed: '2024-01', latestMonthUsed: '2026-01' });

    const missing = estimateHpiValue({ baseValue: 200000, baseMonth: '2020-01', targetMonth: '2026-02', series });
    expect(missing.unavailable).toBe(true);
  });
});
