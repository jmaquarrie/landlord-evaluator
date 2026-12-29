import { describe, expect, it } from 'vitest';
import { DEFAULTS, METRIC, ROUTES, band, bestTake, compare, derive, options, risks, simulate, single } from './planner.js';

const AREAS = { AA1: { name: 'AA1 Sample', price: 110000, rent: 700 }, AA2: { name: 'AA2 Other', price: 55000, rent: 500 } };
const home = (more) => ({ id: 'h1', name: '12 Sample Street', company: true, value: 300000, rent: 1400, loan: 115000, rate: 0.052, after: 0.072, fix: 2, refi: 2, letFrom: 1, empty: true, cost: 235000, ...more });
const A = (more) => ({ ...DEFAULTS, cash: 10000, monthly: 500, areas: AREAS, house: { area: 'AA1', beds0: 2, beds: 2, level: 'std' }, homes: [home()], ...more });

describe('planner', () => {
  it('services each mortgage independently before releasing cash', () => {
    const components = [{ loan: 100000, rate: 0.06, pay: 800 }, { loan: 100000, rate: 0.06, pay: 0 }];
    const input = A({ homes: [home({ loan: 200000, rent: 2000, costs: 0.3, empty: false, letFrom: 0, components })],
      cash: 0, monthly: 0, empty: 0, rentGrowth: 0, taxOn: false, shock: 0 });
    const r = simulate(input, 'save', 1);
    expect(r.end.debt).toBe(199700);
    expect(r.end.cash).toBeCloseTo(100);
  });
  it('explains every pound of growth, on every route, goal, risk and with tax, sales and repayment loans', () => {
    const cases = [{}, { taxOn: true }, { homes: [home({ sell: 4, company: false })] }, { homes: [home({ pay: 900 })], debts: [{ balance: 9000, rate: 0.08 }], overheads: 40 }, { extras: [{ month: 5, amount: 20000 }, { month: 9, amount: -4000 }] }, { homes: [] }];
    for (const more of cases) for (const risk of ['careful', 'balanced', 'bold']) for (const route of Object.keys(ROUTES)) {
      const r = simulate(A({ risk, ...more }), route);
      const { start, ...rest } = r.parts;
      expect(start + Object.values(rest).reduce((t, x) => t + x, 0)).toBeCloseTo(r.end.net, 2);
    }
  });
  it('buys only with the cash above what is kept back, and never closer together than the gap', () => {
    const r = simulate(A(), 'buy');
    expect(r.buys.length).toBeGreaterThan(2);
    expect(r.lowest).toBeGreaterThanOrEqual(DEFAULTS.reserve - 1);
    for (let i = 1; i < r.buys.length; i++) expect(r.buys[i].m - r.buys[i - 1].m).toBeGreaterThanOrEqual(12);
  });
  it('borrows no more than the rent covers, more cover being needed outside a company', () => {
    const refi = (company) => simulate(A({ homes: [home({ company, newLoan: 999999 })] }), 'buy').events.find((e) => e.id === 'refi-h1');
    expect(refi(true).loan).toBeLessThanOrEqual(300000 * 1.01 * 0.75);
    expect(refi(false).loan).toBeLessThan(refi(true).loan);
    expect(refi(false).loan * 0.055 * 1.45).toBeLessThanOrEqual(1400 * 12 * 1.01);
  });
  it('refinances by itself only as far as the rent would still cover if rates rose', () => {
    const refi = simulate(A(), 'buy').events.find((e) => e.id === 'refi-h1');
    expect(refi.loan).toBeLessThan(refi.most);
    expect((refi.loan * (DEFAULTS.rate + 0.02)) / 12).toBeLessThanOrEqual(1400 * 1.01 * 0.7);
  });
  it('moves to the later rate when a fix ends and nothing is done', () => {
    const profit = (refi) => simulate(A({ homes: [home({ refi, letFrom: 0, empty: false })] }), 'fund').out[6].income;
    expect(profit(null)).toBeLessThan(profit(2));
  });
  it('scales a house from the typical one by area, bedrooms and works', () => {
    const typical = derive(A());
    expect(typical).toMatchObject({ price: 85000, refurb: 15000, after: 115000, rent: 700 });
    expect(derive(A(), { area: 'AA2' }).after).toBe(57500);
    const bigger = derive(A(), { beds0: 2, beds: 3 });
    expect(bigger.refurb).toBe(27000);
    expect(bigger.after).toBeGreaterThan(typical.after);
    expect(derive(A(), { area: 'ZZ9', beds: 2 }).area).toBe('AA1');
  });
  it('honours what is typed on one house, and the date it is pinned to', () => {
    const r = simulate(A({ cash: 60000, steps: { 0: { month: 6, price: 70000, refurb: 9000, after: 100000, rent: 650 } } }), 'save');
    expect(r.buys[0]).toMatchObject({ m: 6, price: 70000, refurb: 9000, pinned: true });
    expect(r.buys[0].rent).toBeCloseTo(650);
  });
  it('ranks every kind of house, safe ones first, and the best is no worse than the rest', () => {
    const list = options(A(), 'buy');
    expect(list.length).toBe(30);
    const safe = list.filter((o) => o.safe);
    expect(list.slice(0, safe.length)).toEqual(safe);
    expect(safe[0].d).toBe(Math.max(...safe.map((o) => o.d)));
  });
  it('has a best case above and a worst case below, and risks that all hurt', () => {
    const now = simulate(A(), 'buy').end.net; const { best, worst } = band(A(), 'buy');
    expect(worst.end.net).toBeLessThan(now); expect(best.end.net).toBeGreaterThan(now);
    expect(risks(A(), 'buy').map((r) => r.name)).toContain('12 Sample Street let six months later');
    expect(risks(A(), 'buy').every((r) => r.d < 0)).toBe(true);
  });
  it('takes only as much borrowing as helps, so refinancing is never worse than leaving the loans alone', () => {
    for (const goal of Object.keys(METRIC)) {
      const a = A({ goal, cash: 40000, monthly: 1000, homes: [home({ value: 95000, rent: 795, loan: 48000, letFrom: 0, empty: false, fix: 7, refi: 7 })] });
      const take = bestTake(a); const end = (t) => simulate({ ...a, take: t }, 'buy').end[METRIC[goal]];
      expect(end(take)).toBeGreaterThanOrEqual(Math.max(end(0), end(1)));
    }
  });
  it('picks the route that does most for the goal, and leaves out paying down with no loan', () => {
    for (const goal of Object.keys(METRIC)) { const c = compare(A({ goal })); for (const r of Object.values(c.all)) expect(c.all[c.best].end[METRIC[goal]]).toBeGreaterThanOrEqual(r.end[METRIC[goal]]); }
    expect(Object.keys(compare(A({ homes: [] })).all)).toEqual(['buy', 'save', 'fund']);
  });
  it('sets one house on its own, with less left in after refinancing than it took', () => {
    const h = single(A(), { area: 'AA1', beds0: 2, beds: 2, level: 'std' });
    expect(h.left).toBeLessThan(85000 * 0.3 + 20000);
    expect(h.profit).toBeLessThan(700);
  });
});
