import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS as A, DEFAULT_BUY_BOX as box, nextMilestone } from './defaults.js';
import { canModel, earliestStart, projectReleases, scenario, simulate } from './investor.js';
import { analyseDeal } from './analyse.js';
import { changesSince, applyChanges } from '../state/changes.js';

const deal = {
  id: 'a',
  stage: 'Accepted',
  address: 'Sample',
  purchasePrice: 90000,
  rent: 1050,
  refurbCost: 16000,
  arv: 160000,
  monthsToRefi: 6,
};
const rows = (net = 0) =>
  Array.from({ length: 12 }, (_, i) => ({
    month: '2027-' + String(i + 1).padStart(2, '0') + '-01',
    cash: 110000 + net * (i + 1),
  }));
const f = {
  entity_id: 'buyer',
  startCash: 110000,
  available: 100000,
  base: { rows: rows() },
  stressed: { rows: rows(-200) },
};
const proposal = (id) => ({
  id,
  brr: { months: 6, cashIn: 60000, released: 50000 },
  monthly: 120,
  beforeTax: 175,
  vacant: -500,
});
const a = proposal('a'),
  b = proposal('b');

describe('buyer-specific planning', () => {
  it('allows an accepted purchase independent of inactive filters and never reuses a commitment', () => {
    const settings = { inactiveFrom: 'Offered', acceptedStage: 'Accepted' };
    expect(canModel(deal, settings, 'buyer')).toBe(true);
    for (const patch of [
      { stage: 'Dropped' },
      { buyerId: 'other' },
      { projectId: 'p' },
      { propertyId: 'h' },
      { sample: true },
    ])
      expect(canModel({ ...deal, ...patch }, settings, 'buyer')).toBe(false);
    expect(nextMilestone({ stage: 'Offered' }, settings, 'accepted')).toBe('Accepted');
    expect(nextMilestone({ stage: 'Refinanced' }, settings, 'completion')).toBe('Refinanced');
    expect(nextMilestone(deal, { completionStage: '' }, 'completion')).toBe('Accepted');
  });
  it('runs the deal maths once for the chosen buyer and keeps a complete loss in the stress case', () => {
    const plain = analyseDeal(deal, A, box);
    const base = scenario(deal, A, box);
    expect(base.brr).toEqual(plain.brr);
    expect(base.monthly).toBeCloseTo(plain.y1.net / 12);
    expect(base.beforeTax).toBeCloseTo(plain.y1.preTax / 12);
    const stress = scenario(deal, A, box, { delay: 2, works: 10, value: 100, rate: 1 });
    expect(stress.missing).toEqual([]);
    expect(stress.brr.refiLoan).toBe(0);
    expect(stress.brr.released).toBe(-stress.brr.bridge - stress.brr.refiFees);
    expect(stress.brr.months).toBe(8);
    expect(stress.brr.works).toBeCloseTo(base.brr.works * 1.1);
    expect(stress.A.refi.rate).toBeCloseTo(A.refi.rate + 0.01);
    expect(simulate(f, [stress]).low).toBeLessThan(0);
    expect(scenario({ ...deal, arv: 0 }, A, box).missing).toContain('arv');
  });
  it('applies furnishing and works increases once for an HMO', () => {
    const hmo = { ...deal, strategy: 'hmo', hmo: { rooms: [{ rent: 600 }, { rent: 650 }], furnishing: 3000 } };
    const s = scenario(hmo, A, box, { works: 20 });
    expect(s.inputs.rent).toBe(1250);
    expect(s.inputs.refurbCost).toBe(19000 * 1.2);
  });
  it('checks both starts against reserves and finds the first feasible month', () => {
    const together = simulate(f, [a, b]);
    expect(together).toMatchObject({
      opening: -20000,
      low: -20000,
      firstShort: 'now',
      monthly: 240,
      monthlyPreTax: 350,
    });
    expect(earliestStart(f, [a, b], b)).toMatchObject({ offset: 6, month: '2027-06-01', low: 30000 });
    const staged = simulate(f, [a, b], {}, { starts: { b: 6 } });
    expect(staged).toMatchObject({
      now: 60000,
      upfront: 120000,
      opening: 40000,
      lowAt: '2027-06-01',
      firstShort: null,
    });
    expect(staged.months[4].returned).toBe(0);
    expect(staged.months[5]).toMatchObject({
      cost: 60000,
      reserved: 120000,
      returned: 50000,
      income: 0,
      headroom: 30000,
    });
    expect(staged.months[11]).toMatchObject({ returned: 100000, income: 1050, headroom: 81050 });
  });
  it('charges void costs after refinance and uses pre-tax figures for bank movements', () => {
    const s = simulate(f, [a], { portfolio: true, void: 2 });
    expect(s.months[5].income).toBe(0);
    expect(s.months[6].income).toBe(-500);
    expect(s.months[8]).toMatchObject({ income: -825, existing: -1800, headroom: 87375 });
    expect(simulate({ ...f, available: null }, [a]).low).toBeNull();
    expect(earliestStart({ ...f, available: null }, [], a)).toEqual({ reason: 'unknown' });
    expect(earliestStart(f, [], { ...a, brr: { ...a.brr, months: 13 } })).toEqual({ reason: 'outside' });
  });
  it('keeps scheduled proceeds optional, dated, buyer-specific and counted only once', () => {
    const p = {
      id: 'p',
      entity_id: 'buyer',
      name: 'Example',
      active: true,
      refi_due: '2027-05-14',
      plan: { released: 40000 },
    };
    const releases = projectReleases(
      [
        p,
        { ...p, refinanced: true },
        { ...p, entity_id: 'other' },
        { ...p, active: false },
        { ...p, refi_due: '2026-10-10' },
      ],
      f,
    );
    expect(releases).toHaveLength(1);
    expect(simulate(f, []).months[4].headroom).toBe(100000);
    const s = simulate(f, [], {}, { releases });
    expect(s.months[3].headroom).toBe(100000);
    expect(s.months[4].headroom).toBe(140000);
    expect(s.months[11].headroom).toBe(140000);
  });
});

it('replays edits made during a save without replacing server links or reverting fresh prices', () => {
  const initial = { deals: [deal], settings: { cashPot: 1000 } };
  const typing = { ...initial, deals: [{ ...deal, notes: 'Vendor called' }] };
  const remote = { ...initial, deals: [{ ...deal, projectId: 'p', askingPrice: 95000 }] };
  expect(applyChanges(remote, changesSince(initial, typing)).deals[0]).toMatchObject({
    projectId: 'p',
    askingPrice: 95000,
    notes: 'Vendor called',
  });
});
