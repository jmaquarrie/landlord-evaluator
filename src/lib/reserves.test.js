import { describe, expect, it } from 'vitest';
import { homeReserve, ownerReserve, reservesProblem } from './reserves.js';

const home = { id: 'a', name: '12 Sample Street', value: 200000 };
describe('reserves', () => {
  it('holds back 5% of the value until told otherwise', () => {
    for (const s of [undefined, {}, { perEntityGbp: 10000 }, { basis: 'percent', percent: null }]) expect(homeReserve(s, home)).toBe(10000);
    expect(homeReserve({ percent: 3 }, home)).toBe(6000);
    expect(homeReserve({ basis: 'gbp', gbp: 4000 }, home)).toBe(4000);
  });
  it('lets one home have its own share or figure, zero included', () => {
    expect(homeReserve({ homes: { a: { basis: 'gbp', gbp: 2500 } } }, home)).toBe(2500);
    expect(homeReserve({ homes: { a: { basis: 'gbp', gbp: 0 } } }, home)).toBe(0);
    expect(homeReserve({ basis: 'gbp', gbp: 1, homes: { a: { basis: 'percent', percent: 10 } } }, home)).toBe(20000);
    expect(homeReserve({ homes: { a: { basis: 'gbp', gbp: null } } }, home)).toBe(10000);
  });
  it('adds up an owner and names homes it cannot work out', () => {
    expect(ownerReserve({}, [home, { id: 'b', name: '7 Example Road', value: null }])).toEqual({ reserve: 10000, unknown: ['7 Example Road'] });
    expect(ownerReserve({ basis: 'gbp', gbp: 3000 }, [{ id: 'b', name: 'B', value: null }])).toEqual({ reserve: 3000, unknown: [] });
    expect(ownerReserve({ perEntityGbp: 8000 }, [])).toEqual({ reserve: 8000, unknown: [] });
  });
  it('turns down figures that make no sense', () => {
    expect(reservesProblem({ percent: 5, homes: { a: { basis: 'gbp', gbp: 0 } } })).toBeNull();
    for (const s of [null, [], { percent: 101 }, { gbp: -1 }, { basis: 'x' }, { homes: [] }, { homes: { a: { percent: 'lots' } } }]) expect(reservesProblem(s)).toBeTruthy();
  });
});
