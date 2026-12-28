import { describe, expect, it } from 'vitest';
import { calculate, calculationsFor } from './columnTotals.js';
import { columnIcon } from './columnIcons.js';

describe('totals along the bottom of a list', () => {
  it('adds up only the figures, so a blank is never a nought', () => {
    const rents = [795, null, 650, undefined];
    expect(calculate('sum', rents)).toBe(1445);
    expect(calculate('average', rents)).toBe(722.5);
    expect([calculate('lowest', rents), calculate('highest', rents)]).toEqual([650, 795]);
    expect([calculate('filled', rents), calculate('empty', rents), calculate('count', rents)]).toEqual([2, 2, 4]);
  });
  it('says nothing when there is nothing to add', () => {
    expect(calculate('sum', [null, ''])).toBe(null);
    expect(calculate('average', [])).toBe(null);
  });
  it('counts different values, and each tag on its own', () => {
    expect(calculate('different', ['a', 'b', 'a', ''])).toBe(2);
    expect(calculate('different', [['x', 'y'], ['y'], []])).toBe(2);
  });
  it('offers sums only where there are figures', () => {
    expect(calculationsFor(['a']).map((c) => c.value)).toEqual(['count', 'filled', 'empty', 'different']);
    expect(calculationsFor(['a', 1]).map((c) => c.value)).toContain('sum');
  });
});

it('a column name picks its picture', () => {
  expect(['Email', 'Rent a month', 'Net yield', 'Last updated', 'Status', 'Company'].map(columnIcon)).toEqual(['mail', 'money', 'percent', 'calendar', 'check', 'folder']);
});
