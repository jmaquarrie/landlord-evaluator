import { describe, expect, it } from 'vitest';
import { remindOptions } from './remind.js';
import { toggleSelection } from './selection.js';

describe('remind me later', () => {
  const pick = (now, t) => Object.fromEntries(remindOptions(now, t).map((o) => [o.id, o.at]));
  it('offers later today, tomorrow and Monday at the chosen time', () => {
    const o = pick(new Date(2026, 11, 23, 10, 20), '08:30'); // a Wednesday
    expect(o.today).toEqual(new Date(2026, 11, 23, 13, 0));
    expect(o.tomorrow).toEqual(new Date(2026, 11, 24, 8, 30));
    expect(o.monday).toEqual(new Date(2026, 11, 28, 8, 30));
  });
  it('drops choices that repeat: late evening has no later today, Sunday has no next week', () => {
    expect(pick(new Date(2026, 11, 23, 22, 0)).today).toBeUndefined();
    expect(pick(new Date(2026, 11, 27, 10, 0)).monday).toBeUndefined();
    expect(pick(new Date(2026, 11, 28, 10, 0)).monday).toEqual(new Date(2027, 0, 4, 9, 0));
  });
});

describe('toggleSelection', () => {
  const order = ['a', 'b', 'c', 'd'];
  it('ticks one row, then a run with shift in either direction', () => {
    const one = toggleSelection(new Set(), order, 'c');
    expect([...one]).toEqual(['c']);
    expect([...toggleSelection(one, order, 'a', { shift: true, anchor: 'c' })].sort()).toEqual(['a', 'b', 'c']);
    expect([...toggleSelection(new Set(order), order, 'd', { shift: true, anchor: 'b' })]).toEqual(['a']);
  });
  it('falls back to one row when the anchor is no longer listed', () => {
    expect([...toggleSelection(new Set(), order, 'b', { shift: true, anchor: 'gone' })]).toEqual(['b']);
  });
});
