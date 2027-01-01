import { it, expect } from 'vitest';
import { balances, outlook, investmentRoom } from './overview.js';

it('reconstructs month ends from signed changes within the covered months', () => {
  expect(
    balances(
      900,
      [
        { month: '2027-01', amount: -100 },
        { month: '2026-12', amount: 250 },
      ],
      '2027-01',
      '2026-11-15',
    ),
  ).toEqual([
    { month: '2026-11', actual: 750 },
    { month: '2026-12', actual: 1000 },
    { month: '2027-01', actual: 900 },
  ]);
  expect(balances(200, [], '2027-01', null)).toEqual([]);
});
it('combines monthly cash before testing reserve breaches and leaves unknown cash out', () => {
  const e = {
    cashKnown: true,
    reserveTarget: 100,
    startCash: 150,
    base: { rows: [{ month: '2027-02-01', cash: 120 }] },
    stressed: { rows: [{ month: '2027-02-01', cash: 50 }] },
  };
  expect(outlook([e, e], [], false)).toMatchObject({ cash: 300, reserve: 200, low: 240 });
  expect(outlook([e, e], [], true).shortfall).toEqual({ month: '2027-02', forecast: 100 });
  expect(outlook([{ ...e, cashKnown: false }], [], false)).toBeNull();
});
it('uses cash after commitments, excludes equity release and avoids guessing incomplete figures', () => {
  expect(investmentRoom([{ availableToday: 35200, release: 20000 }], 5200, 2000)).toBe(28000);
  expect(investmentRoom([{ availableToday: null }], 0, 0)).toBeNull();
  expect(investmentRoom([{ availableToday: 100 }], 0, -50)).toBeNull();
});
