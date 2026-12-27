import { describe, expect, it } from 'vitest';
import { cashOnCash, netYield, npv, returnOnEquity, totalReturn, verdict } from './returns.js';
import { xirr } from './deal.js';

describe('return measures', () => {
  it('are each worked out one way', () => {
    expect(netYield({ rent: 9600, costs: 2600, value: 100000 })).toBeCloseTo(0.07, 9);
    expect(cashOnCash({ cash: 3000, cashIn: 25000 })).toBeCloseTo(0.12, 9);
    expect(returnOnEquity({ income: 3000, equity: 50000 })).toBeCloseTo(0.06, 9);
    expect(totalReturn({ income: 3000, growth: 3000, equity: 50000 })).toBeCloseTo(0.12, 9);
  });
  it('say nothing, not infinity, when there is no money to measure against', () => {
    expect(cashOnCash({ cash: 3000, cashIn: 0 })).toBeNull();
    expect(cashOnCash({ cash: 3000, cashIn: -500 })).toBeNull();
    expect(returnOnEquity({ income: 3000, equity: 0 })).toBeNull();
    expect(netYield({ rent: 9600, costs: 100, value: null })).toBeNull();
  });
  it('gives an NPV of nothing at the IRR, and less at a higher rate', () => {
    const flows = [{ t: 0, amount: -1000 }, { t: 1, amount: 200 }, { t: 2, amount: 1200 }];
    expect(npv(flows, xirr(flows))).toBeCloseTo(0, 6);
    expect(npv(flows, 0.07)).toBeCloseTo(-1000 + 200 / 1.07 + 1200 / 1.07 ** 2, 9);
    expect(npv(flows, 0.5)).toBeLessThan(0);
  });
  it('judges a return by your own bar', () => {
    const rules = { requiredReturnPercent: 7, strongAbovePercent: 3 };
    expect([12, 7, 5, 2, -1, null].map((n) => verdict(n, rules).label)).toEqual(['Strong', 'On track', 'Below par', 'Well below par', 'Losing money', 'Not known yet']);
    expect(verdict(7, { requiredReturnPercent: 9, strongAbovePercent: 3 }).key).toBe('below');
  });
});
