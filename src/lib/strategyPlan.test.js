import { describe, expect, it } from 'vitest';
import { band, compare, risks } from './finance/planner.js';
import { applyChanges, areaCode, areasOf, dealSpec, mostToPay, askFacts, newPlan, nextMove, openPlan, plainAnswer, planInput, readSentence, removeArea, when, worthChecking } from './strategyPlan.js';

const records = {
  start: '2027-01', cash: { total: 12000, known: [{ id: 'me', amount: 12000 }], missing: ['Sample Ltd'] }, overheads: 0, debts: [], defaults: { rate: 0.052, growth: 0.03 },
  owners: [{ id: 'me', name: 'Joint', company: false }, { id: 'co', name: 'Sample Ltd', company: true }],
  homes: [{ id: 'a', name: '7 Example Road', area: 'ZZ1', beds: 3, company: false, value: 300000, rent: 1400, empty: true, loan: 115000, rate: 0.052, after: 0.07, fixedUntil: '2027-03-01', cost: 230000 },
    { id: 'b', name: '12 Sample Street', area: 'AA3', beds: 2, company: true, value: 95000, rent: 795, empty: false, loan: 0 }],
  knownAreas: { AA1: { name: 'AA1 Middle', price: 85000, rent: 640 }, AA3: { name: 'AA3 Park', price: 110000, rent: 793 }, BB1: { name: 'BB1 Town', price: 112500, rent: 854 } }, startAreas: ['AA1', 'AA3'],
};
const change = (list, plan = newPlan('2027-01')) => applyChanges(plan, list, records);

describe('the plan over the records', () => {
  it('starts from the records, and says what is yours only once you change it', () => {
    const A = planInput(newPlan('2027-01'), records);
    expect(A).toMatchObject({ cash: 12000, rate: 0.052, until: 2036, company: true, buyer: 'co', rent: 795, rentFrom: '12 Sample Street', typicalArea: 'AA3' });
    expect(A.homes[0]).toMatchObject({ fix: 2, refi: 2, letFrom: 1 });
    expect(A.homes[1]).toMatchObject({ refi: null, letFrom: 0 });
  });
  it('keeps the typical house steady when its area is removed', () => {
    const plan = newPlan('2027-01'); const was = planInput(plan, records);
    expect(removeArea(plan, records, 'AA3')).toEqual({ to: 'AA1', moved: 0 });
    const A = planInput(plan, records);
    expect([A.price, A.base, A.house.area]).toEqual([was.price, was.base, 'AA1']);
    expect(removeArea(plan, records, 'AA1')).toBeNull();
  });
  it('moves its months on when it is opened later, and survives an odd one', () => {
    const p = openPlan({ start: '2027-01', extras: [{ month: 1, amount: 5 }, { month: 6, amount: 9 }], steps: { 0: { month: 4 } }, homes: { a: { refi: -1, sell: 8 } } }, '2027-04');
    expect(p.extras).toEqual([{ month: 3, amount: 9 }]);
    expect(p.steps[0].month).toBe(1);
    expect(p.homes.a.sell).toBe(5);
    for (const bad of [null, 'x', { own: null, steps: [], extras: {}, areas: {}, route: 'no' }]) expect(() => compare(planInput(openPlan(bad, '2027-01'), records))).not.toThrow();
  });
  it('takes “never refinance” as never, even months later', () => {
    const plan = openPlan({ start: '2027-01', homes: { a: { refi: -1 } } }, '2027-02');
    expect(planInput(plan, { ...records, start: '2027-02' }).homes[0].refi).toBeNull();
  });
  it('reads the first half of a postcode', () => {
    expect(['fy3 7aa', 'PR1', 'm14', 'EC1A 1BB', 'hello', '', 'FY'].map(areaCode)).toEqual(['FY3', 'PR1', 'M14', 'EC1A', null, null, null]);
  });
});

describe('suggested changes', () => {
  it('applies what is on the list and leaves out anything else', () => {
    const { plan, done } = change([{ type: 'set', key: 'cash', value: 20000 }, { type: 'set', key: 'cash', value: -5 }, { type: 'set', key: '__proto__', value: 1 }, { type: 'set', key: 'homes', value: [] }, { type: 'extra', month: '2027-06', amount: 20000 },
      { type: 'home', id: 'a', key: 'sell', value: '2027-03' }, { type: 'home', id: 'nope', key: 'rent', value: 5 }, { type: 'house', area: 'aa1', beds0: 2, beds: 3, level: 'full' }, { type: 'house', area: 'AA1', beds: 9 }, { type: 'area', code: 'BB1' }, { type: 'area', code: 'QQ1' }, null, { type: 'delete' }]);
    expect(done).toEqual(['Cash you have: £20,000', 'Add £20,000 in Jun 2027', '7 Example Road, sell: Mar 2027', 'Every house: 2 bed made into 3 in AA1 Middle, full works', 'Look in BB1 Town']);
    expect(plan.own).toEqual({ cash: 20000 });
    expect(Object.keys(areasOf(plan, records))).toEqual(['AA1', 'AA3', 'BB1']);
  });
  it('follows a few sentences with no AI', () => {
    const say = (t) => { const c = readSentence(t, records); return c && change(c).done; };
    expect(say('I’m getting £20,000 in June')).toEqual(['Add £20,000 in Jun 2027']);
    expect(say('I can save £800 a month')).toEqual(['Added each month: £800']);
    expect(say('What if I sell Example Road?')).toEqual(['7 Example Road, sell: Mar 2027']);
    expect(say('What if rates rise 2 points?')).toEqual(['Rates higher by: 2%']);
    expect(say('add BB1')).toEqual(['Look in BB1 Town']);
    expect(say('tell me a joke')).toBeNull();
  });
});

it('uses a deal’s own figures first, then its area, and says nothing when it has neither', () => {
  const A = planInput(newPlan('2027-01'), records);
  expect(dealSpec(A, { id: 'd', price: 90000, beds: 3, area: 'AA3' })).toMatchObject({ beds: 3, price: 90000, deal: 'd' });
  expect(dealSpec(A, { id: 'd', price: 90000, beds: 3, area: 'QQ1' })).toBeNull();
  expect(mostToPay(A, dealSpec(A, { id: 'd', price: 90000, beds: 3, area: 'QQ1', after: 140000, rent: 800, refurb: 20000 }))).toBe(100000);
});

it('says to let an empty home and refinance it before its rate ends', () => {
  const A = planInput(newPlan('2027-01'), records); const move = nextMove(A, compare(A).all.buy);
  expect(move.title).toBe('Let 7 Example Road, then refinance it by 1 March');
  expect(move.tasks[0]).toBe('Find a tenant');
  expect(when('2026-11', 3)).toBe('Feb 2027');
});

it('gives the AI every figure it may quote, and answers the first questions without one', () => {
  const plan = newPlan('2027-01'); const A = planInput(plan, records); const C = compare(A); const R = C.all.buy;
  const got = { C, R, B: band(A, 'buy'), why: risks(A, 'buy'), move: nextMove(A, R), checks: worthChecking(records, plan) };
  const facts = askFacts(A, records, got);
  expect(facts.homesOwned[0]).toMatchObject({ id: 'a', loan: '£115,000', rate: '5.2%', refinance: 'Mar 2027' });
  expect(JSON.stringify(facts)).not.toMatch(/undefined|NaN/);
  expect(facts.toCheck[0]).toContain('Sample Ltd');
  expect(plainAnswer('Why this route?', A, got)).toMatch(/^Refinance and buy leaves you £/);
  expect(plainAnswer('hello', A, got)).toBeNull();
});
