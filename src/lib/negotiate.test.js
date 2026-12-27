import { describe, expect, it } from 'vitest';
import { analyseDeal } from './analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX } from './defaults.js';
import { agreePatch, askPatch, atPrice, forgetPatch, gapBetween, limitPatch, offerPatch, offerStatusPatch, pricePoints, priceRange, saidSoFar, snapPrice } from './negotiate.js';

const deal = { id: 'd', stage: 'Viewed', askingPrice: 100000, purchasePrice: 92000, refurbCost: 20000, arv: 150000, rent: 795, monthsToRefi: 6, purchaseMode: 'refinance', nation: 'england', offers: [] };
const analyse = (d) => analyseDeal(d, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX);
const target = DEFAULT_BUY_BOX.maxLeftIn;
const at = (time) => new Date(`2026-12-27T${time}:00Z`);

describe('the deal at another price', () => {
  it('matches the deal page at that price', () => {
    const page = analyse({ ...deal, purchasePrice: 97000 });
    const now = atPrice(analyse(deal), 97000, target);
    expect(now.leftIn).toBeCloseTo(page.brr.moneyLeftIn, 6);
    expect(now.cashIn).toBeCloseTo(page.brr.cashIn, 6);
    expect(now.monthly).toBeCloseTo(page.monthly, 6);
  });

  it('needs no fixes up to the max offer, and does just above it', () => {
    const a = analyse(deal);
    expect(a.maxOffer).toBeGreaterThan(0);
    expect(atPrice(a, a.maxOffer, target).fixes).toBe(null);
    expect(atPrice(a, a.maxOffer + 1000, target).fixes).not.toBe(null);
  });

  it('gives fixes that each work alone, with nothing to spare beyond the rounding', () => {
    const a = analyse(deal);
    const price = a.maxOffer + 5000;
    const { fixes } = atPrice(a, price, target);
    const left = (patch) => analyse({ ...deal, purchasePrice: price, ...patch }).brr.moneyLeftIn;
    expect(left({ refurbCost: deal.refurbCost - fixes.worksDown })).toBeLessThanOrEqual(target);
    expect(left({ refurbCost: deal.refurbCost - fixes.worksDown + 100 })).toBeGreaterThan(target);
    expect(left({}) - fixes.leaveIn).toBeLessThanOrEqual(target);
    if (fixes.valueUp != null) {
      expect(left({ arv: deal.arv + fixes.valueUp })).toBeLessThanOrEqual(target);
      expect(left({ arv: deal.arv + fixes.valueUp - 500 })).toBeGreaterThan(target);
    }
  });

  it('leaves out a fix that cannot do it alone', () => {
    // The rent caps the loan, so a higher value brings no more money back.
    const capped = { ...deal, rent: 400 };
    expect(atPrice(analyse(capped), 100000, target).fixes.valueUp).toBe(null);
    expect(atPrice(analyse({ ...deal, refurbCost: 1000 }), 200000, target).fixes.worksDown).toBe(null);
  });

  it('has no target when the first mortgage is kept', () => {
    expect(atPrice(analyse({ ...deal, purchaseMode: 'mortgage' }), 100000, target)).toMatchObject({ keepsMortgage: true, fixes: null });
  });
});

describe('who said what', () => {
  it('follows a haggle from first offer to a price agreed', () => {
    let d = { ...deal, ...limitPatch(deal, 95000, at('09:00')) };
    d = { ...d, ...offerPatch(d, 88000, {}, at('10:00')) };
    expect(d.stage).toBe('Offered');
    d = { ...d, ...askPatch(d, 97000, at('10:01')) };
    expect(d.offers[0].status).toBe('countered');
    expect(pricePoints(d).map((p) => [p.id, p.amount])).toEqual([['yours', 88000], ['halfway', 92500], ['limit', 95000], ['theirs', 97000], ['asking', 100000]]);
    expect(saidSoFar(d).map((x) => [x.by, x.amount])).toEqual([['them', 97000], ['you', 88000]]);
    d = { ...d, ...agreePatch(d, 93000, {}, at('10:02')) };
    expect(d).toMatchObject({ stage: 'Accepted', purchasePrice: 93000 });
    expect(d.offers.map((o) => [o.amount, o.status])).toEqual([[93000, 'accepted'], [88000, 'countered']]);
  });

  it('accepts your latest offer without noting it twice', () => {
    const d = { ...deal, ...offerPatch(deal, 90000, {}, at('10:00')) };
    expect(agreePatch(d, 90000, {}).offers).toHaveLength(1);
  });

  it('takes back a slip, and your offer is waiting again', () => {
    let d = { ...deal, ...offerPatch(deal, 88000, {}, at('10:00')) };
    d = { ...d, ...askPatch(d, 970000, at('10:01')) };
    d = { ...d, ...forgetPatch(d, saidSoFar(d)[0]) };
    expect(d.negotiation.asks).toEqual([]);
    expect(d.offers[0].status).toBe('pending');
    expect(forgetPatch(d, saidSoFar(d)[0]).offers).toEqual([]);
  });

  it('remembers the first limit when it creeps up', () => {
    const d = { ...deal, ...limitPatch(deal, 90000) };
    expect(limitPatch(d, 95000).negotiation).toMatchObject({ limit: 95000, firstLimit: 90000 });
  });

  it('never moves a deal back, or to a stage you do not have', () => {
    expect(offerPatch({ ...deal, stage: 'Accepted' }, 90000, {}).stage).toBe('Accepted');
    expect(offerPatch({ ...deal, stage: 'Dropped' }, 90000, {}).stage).toBe('Dropped');
    expect(offerPatch({ ...deal, stage: 'Viewing' }, 90000, { stages: ['Interested', 'Viewing', 'Accepted'] }).stage).toBe('Viewing');
    expect(offerPatch({ ...deal, stage: 'Viewing' }, 90000, { stages: ['Interested', 'Viewing', 'Offered'] }).stage).toBe('Offered');
  });

  it('leaves the price alone once the purchase has begun', () => {
    const d = { ...deal, projectId: 'p', offers: [{ id: 'o', amount: 80000, status: 'pending' }] };
    expect(offerStatusPatch(d, 'o', 'accepted', {})).toEqual({ offers: [{ id: 'o', amount: 80000, status: 'accepted' }] });
  });

  it('says how far apart you are once both have named a price', () => {
    expect(gapBetween({ ...deal, offers: [{ amount: 84000 }] })).toBe(null);
    expect(gapBetween({ ...deal, offers: [{ amount: 84000 }], negotiation: { asks: [{ amount: 92000 }] } })).toBe(8000);
  });

  it('lands on an odd asking price, and leaves other prices alone', () => {
    const odd = { ...deal, askingPrice: 99950 };
    expect(snapPrice(odd, 100000)).toBe(99950);
    expect(snapPrice(odd, 101000)).toBe(101000);
  });

  it('keeps every price inside the slider', () => {
    const { min, max } = priceRange({ ...deal, negotiation: { limit: 70000, asks: [{ amount: 120000 }] } });
    expect(min).toBeLessThan(70000);
    expect(max).toBeGreaterThan(120000);
  });
});
