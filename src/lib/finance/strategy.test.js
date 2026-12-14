import { describe, expect, it } from 'vitest';
import { applyStrategy, hmoIncome, saIncome, strategyIncome } from './strategy.js';
import { calcBrr, holdYear } from './deal.js';
import { DEFAULT_ASSUMPTIONS } from '../defaults.js';
import { analyseDeal } from '../analyse.js';
import { DEFAULT_BUY_BOX } from '../defaults.js';

describe('HMO and SA income', () => {
  it('adds room rents and fixed HMO costs', () => {
    const inc = hmoIncome({ rooms: [{ rent: 500 }, { rent: 550 }, { rent: 450 }, { rent: 500 }], billsPerMonth: 400, licencePerYear: 200, fireSafetyPerYear: 300 });
    expect(inc.grossMonthly).toBe(2000);
    expect(inc.averageRoomRent).toBe(500);
    expect(inc.fixedYearly).toBe(400 * 12 + 200 + 300);
    expect(inc.lenderRent).toBe(2000);
  });

  it('turns a nightly rate into monthly income with cleaning as a share', () => {
    const inc = saIncome({ nightlyRate: 100, occupancyPct: 0.6, avgStayNights: 3, cleaningPerStay: 40, platformFeePct: 0.15, managementPct: 0 });
    const nights = (365 / 12) * 0.6;
    expect(inc.grossMonthly).toBeCloseTo(100 * nights, 6);
    expect(inc.cleaningMonthly).toBeCloseTo((nights / 3) * 40, 6);
    expect(inc.managementPct).toBeCloseTo(0.15 + ((nights / 3) * 40) / (100 * nights), 6);
    expect(inc.voidPct).toBe(0);
    expect(inc.lenderRent).toBeNull();
  });

  it('single lets are left alone', () => {
    expect(strategyIncome({ strategy: 'single' })).toBeNull();
    const inputs = { rent: 900, refurbCost: 10000 };
    expect(applyStrategy(inputs, DEFAULT_ASSUMPTIONS, {}).inputs).toBe(inputs);
  });

  it('feeds the engine: SA refinances on the long-let rent unless a lender figure is given', () => {
    const deal = { strategy: 'sa', sa: { nightlyRate: 110, occupancyPct: 0.7, furnishing: 6000 } };
    const inputs = { purchasePrice: 100000, refurbCost: 20000, arv: 150000, rent: 800, monthsToRefi: 6 };
    const s = applyStrategy(inputs, DEFAULT_ASSUMPTIONS, deal);
    expect(s.inputs.refurbCost).toBe(26000);
    expect(s.inputs.refiRent).toBe(800);
    expect(s.A.operating.voidPct).toBe(0);
    const brr = calcBrr(s.inputs, s.A);
    expect(brr.refiRent).toBe(800);
    expect(brr.icrLoan).toBeCloseTo((800 * 12) / (brr.requiredIcr * s.A.refi.icrStressRate), 6);
    const y = holdYear({ monthlyRent: s.inputs.rent, loan: brr.refiLoan, balance: brr.refiLoan, rate: s.A.refi.rate, A: s.A });
    expect(y.gross).toBeCloseTo(s.inputs.rent * 12, 6);
    expect(y.voids).toBe(0);
    const withLender = applyStrategy(inputs, DEFAULT_ASSUMPTIONS, { ...deal, sa: { ...deal.sa, lenderRent: 1500 } });
    expect(withLender.inputs.refiRent).toBe(1500);
  });

  it('analyseDeal uses the HMO income', () => {
    const deal = { purchasePrice: 120000, refurbCost: 30000, arv: 180000, rent: 850, monthsToRefi: 6, strategy: 'hmo',
      hmo: { rooms: [{ rent: 500 }, { rent: 500 }, { rent: 500 }, { rent: 500 }] } };
    const single = analyseDeal({ ...deal, strategy: 'single' }, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX);
    const hmo = analyseDeal(deal, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX);
    expect(hmo.inputs.rent).toBe(2000);
    expect(hmo.strategyIncome.strategy).toBe('hmo');
    expect(hmo.brr.refiLoan).toBeGreaterThanOrEqual(single.brr.refiLoan);
    expect(hmo.monthly).toBeGreaterThan(single.monthly);
  });
});
