import { beforeEach, describe, expect, it } from 'vitest';
import { rememberSequence, sequenceNeighbors } from './recordSequence.js';

const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

describe('recordSequence', () => {
  beforeEach(() => store.clear());

  it('returns prev and next neighbors for middle, first, and last records', () => {
    rememberSequence('contact', ['a', 'b', 'c']);
    expect(sequenceNeighbors('contact', 'a')).toEqual({ prevId: null, nextId: 'b', index: 0, total: 3 });
    expect(sequenceNeighbors('contact', 'b')).toEqual({ prevId: 'a', nextId: 'c', index: 1, total: 3 });
    expect(sequenceNeighbors('contact', 'c')).toEqual({ prevId: 'b', nextId: null, index: 2, total: 3 });
  });

  it('returns empty neighbors when sequence or id is missing', () => {
    expect(sequenceNeighbors('property', 'x')).toEqual({ prevId: null, nextId: null, index: -1, total: 0 });
    rememberSequence('property', ['p1', 'p2']);
    expect(sequenceNeighbors('property', 'missing')).toEqual({ prevId: null, nextId: null, index: -1, total: 2 });
  });
});
