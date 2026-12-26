import { describe, expect, it } from 'vitest';
import { offerAfterRepairs, analyseDeal } from './analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX } from './defaults.js';
import { answerCost, fixCost, repairEstimate, startingCost, viewingBudget } from './viewing.js';

const roof = { key: 'roof', section: 'Outside', label: 'Roof', job: 'roof' };
const walls = { key: 'walls', section: 'Outside', label: 'Walls' };
const loft = { key: 'loft', section: 'Services', label: 'Loft', job: 'insulation' };
const list = [roof, walls, loft];

describe('repair costs from a viewing', () => {
  it('uses the item cost, then the section cost, then a starting estimate', () => {
    const costs = { items: { roof: { 1: 0, 3: 9000 } }, sections: { Outside: { 1: 300, 2: 1200 } } };
    expect(fixCost(roof, 3, costs)).toEqual({ cost: 9000, from: 'item' });
    expect(fixCost(roof, 1, costs)).toEqual({ cost: 0, from: 'item' }); // nothing is a real answer
    expect(fixCost(roof, 2, costs)).toEqual({ cost: 1200, from: 'section' });
    expect(fixCost(loft, 3, costs)).toEqual({ cost: startingCost(loft, 3), from: 'start' });
    expect(fixCost(walls, 3, costs)).toEqual({ cost: null, from: null });
  });

  it('puts a figure typed on the viewing first, until it is cleared', () => {
    const costs = { sections: { Outside: { 2: 1200 } } };
    expect(answerCost(roof, { size: 2, cost: 800 }, costs)).toEqual({ cost: 800, from: 'viewing' });
    expect(answerCost(roof, { size: 2, cost: 0 }, costs).cost).toBe(0);
    expect(answerCost(roof, { size: 2, cost: null }, costs)).toEqual({ cost: 1200, from: 'section' });
    expect(repairEstimate({ roof: { value: 'issue', size: 3, cost: 800 } }, list, costs)).toMatchObject({ total: 800, starting: false });
  });

  it('adds up only what needs work and names what it left out', () => {
    const answers = { roof: { value: 'issue', size: 3 }, walls: { value: 'issue' }, loft: { value: 'unknown', size: 3 } };
    const est = repairEstimate(answers, list, { items: { roof: { 3: 9000 } } });
    expect(est).toMatchObject({ total: 9000, unpriced: ['Walls'], unsure: ['Loft'], starting: false });
    expect(est.lines.map((l) => l.size)).toEqual([3, 2]);
  });
});

describe('max offer after repairs', () => {
  const deal = { askingPrice: 100000, purchasePrice: 100000, refurbCost: 5000, arv: 160000, rent: 950, monthsToRefi: 6, purchaseMode: 'refinance' };
  it('puts the repairs in place of the refurb cost, so bigger repairs mean a lower offer', () => {
    const x = offerAfterRepairs(deal, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, 25000);
    expect(x.before).toBe(analyseDeal(deal, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX).maxOffer);
    expect(x.after).toBe(analyseDeal({ ...deal, refurbCost: 25000 }, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX).maxOffer);
    expect(x.after).toBeLessThan(x.before - 15000);
    expect(x.assumed).toBe(false);
  });
  it('says when it had to assume a remortgage, and what is missing', () => {
    const kept = offerAfterRepairs({ ...deal, purchaseMode: 'mortgage', monthsToRefi: 0 }, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, 25000);
    expect(kept.assumed).toBe(true);
    expect(kept.after).toBeGreaterThan(0);
    expect(offerAfterRepairs({ ...deal, arv: 0 }, DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, 1)).toMatchObject({ missing: ['arv'], after: null });
  });
});

it('keeps planned work, excludes included repairs and replaces only named allowances', () => {
  const deal = {refurbCost:20000};
  const answers = {roof:{value:'issue',cost:5000},walls:{value:'issue',cost:3000,budgetMode:'included'}};
  const calculate = d => viewingBudget(d,repairEstimate(answers,list,{}),answers);
  const first = calculate(deal);
  expect(first.total).toBe(25000);
  expect(calculate(first.patch).total).toBe(25000);
  answers.roof.cost = 6000;
  expect(calculate(first.patch).total).toBe(26000);
  answers.roof.budgetMode='replace';
  expect(calculate(deal).problems).toHaveLength(1);
  answers.roof.allowance=2000;
  expect(calculate(deal).total).toBe(24000);
  answers.roof.allowance=21000;
  expect(calculate(deal).problems).toHaveLength(1);
});
