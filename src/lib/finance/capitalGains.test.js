import { describe, expect, it } from 'vitest';
import { exemptShare, gainExempt, personalGainsTax } from './capitalGains.js';
import { DEFAULTS, simulate } from './planner.js';

const cfg = { cgtBasicPercent: 18, cgtHigherPercent: 24, cgtAllowanceGbp: 3000 };

describe('time a home was lived in', () => {
  it('matches the GOV.UK example: 15 years, 7.5 lived in and 7.5 let is 55% exempt', () => {
    const share = exemptShare({ ownedFrom: '2005-01-01', soldOn: '2020-01-01', stays: [{ from: '2005-01-01', to: '2012-07-01' }] });
    expect(share).toBeCloseTo(0.55, 2);
    expect(120000 * share).toBeCloseTo(66000, -3);
  });
  it('gives nothing for the final months if nobody lived there, and all of it to someone who never left', () => {
    expect(exemptShare({ ownedFrom: '2017-06-01', soldOn: '2026-12-29' })).toBe(0);
    expect(exemptShare({ ownedFrom: '2017-06-01', soldOn: '2026-12-29', stays: [{ from: '2010-01-01', to: null }] })).toBe(1);
    expect(exemptShare({ ownedFrom: null, soldOn: '2026-12-29', stays: [{ from: '2010-01-01', to: null }] })).toBe(0);
  });
  it('counts overlapping stays and the final months once, and ignores time before buying or after selling', () => {
    const one = exemptShare({ ownedFrom: '2020-01-01', soldOn: '2024-01-01', stays: [{ from: '2020-01-01', to: '2023-08-01' }] });
    expect(one).toBe(1);
    const two = exemptShare({ ownedFrom: '2020-01-01', soldOn: '2030-01-01', stays: [{ from: '2019-01-01', to: '2021-01-01' }, { from: '2020-06-01', to: '2022-01-01' }, { from: '2031-01-01', to: null }] });
    expect(two).toBeCloseTo(2.75 / 10, 2);
  });
  it('shrinks the longer it is kept and let', () => {
    const on = (soldOn) => exemptShare({ ownedFrom: '2017-06-01', soldOn, stays: [{ from: '2017-06-01', to: '2022-06-01' }] });
    expect(on('2027-06-01')).toBeCloseTo(0.575, 2);
    expect(on('2037-06-01')).toBeCloseTo(0.2875, 2);
  });
});

describe('tax for each owner', () => {
  const residence = { ownedFrom: '2016-01-01', finalMonths: 9, owners: [{ person_id: 'a', share: 0.5, stays: [{ from: '2016-01-01', to: '2020-01-01' }] }, { person_id: 'b', share: 0.5, stays: [] }] };
  const owners = [{ person_id: 'a', share: 0.5, otherIncome: 60000 }, { person_id: 'b', share: 0.5, otherIncome: 60000 }];
  it('exempts only the owner who lived there, then takes an allowance each', () => {
    expect(gainExempt(residence, '2026-01-01')).toBeCloseTo(0.2375, 2);
    const r = personalGainsTax(100000, owners, cfg, residence, '2026-01-01');
    expect(r.exempt).toBeCloseTo(23750, -2);
    expect(r.tax).toBeCloseTo(((50000 - r.exempt - 3000) + 47000) * 0.24, 5);
  });
  it('is unchanged when nobody lived there, and nothing on a loss', () => {
    expect(personalGainsTax(100000, owners, cfg, null, '2026-01-01')).toEqual({ tax: 94000 * 0.24, exempt: 0 });
    expect(personalGainsTax(-5, owners, cfg, residence, '2026-01-01')).toEqual({ tax: 0, exempt: 0 });
  });
});

describe('in the strategy planner', () => {
  it('takes less tax off the sale of a former home, never for a company', () => {
    const home = { id: 'h1', name: '12 Sample Street', company: false, value: 300000, rent: 0, loan: 0, cost: 200000, sell: 6 };
    const residence = { ownedFrom: '2017-01-01', finalMonths: 9, owners: [{ person_id: null, share: 1, stays: [{ from: '2017-01-01', to: '2022-01-01' }] }] };
    const sale = (more) => simulate({ ...DEFAULTS, homes: [{ ...home, ...more }] }, 'pay', 12).events.find((e) => e.type === 'sell');
    const [plain, lived, co] = [sale({}), sale({ residence }), sale({ residence, company: true })];
    expect(lived.exempt).toBeGreaterThan(0);
    expect(plain.tax - lived.tax).toBeCloseTo(lived.exempt * DEFAULTS.gainsPersonal, 5);
    expect(co.exempt).toBe(0);
  });
});
