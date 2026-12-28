import { describe, expect, it } from 'vitest';
import { MAX_PINNED, pinIcon, pinnedFor, togglePin } from './pinned.js';

describe('pinned pages', () => {
  it('pins at the end, and pressing again takes it off', () => {
    const one = togglePin([], { path: '/property/a1', label: ' 12 Sample Street ' });
    expect(one).toEqual([{ path: '/property/a1', label: '12 Sample Street' }]);
    expect(togglePin(one, { path: '/property/a1', label: 'x' })).toEqual([]);
  });
  it('leaves out anything odd, repeated or not open to this person', () => {
    const saved = [{ path: '/deals', label: 'Deals' }, { path: '/deals', label: 'Again' }, { path: 'javascript:x', label: 'No' }, { path: '/finance', label: 'Finance' }, null, { path: '/lists' }];
    expect(pinnedFor(saved, (p) => p !== '/finance')).toEqual([{ path: '/deals', label: 'Deals' }]);
    expect(pinnedFor('odd')).toEqual([]);
    expect(pinnedFor(Array.from({ length: 30 }, (_, i) => ({ path: `/deal/${i}`, label: 'x' })))).toHaveLength(MAX_PINNED);
    expect(pinIcon('/property/a1')).toBe('home');
  });
});
