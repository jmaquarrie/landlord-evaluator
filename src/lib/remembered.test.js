import { beforeEach, expect, it, vi } from 'vitest';
import { keep, readKept } from './remembered.js';

beforeEach(() => vi.unstubAllGlobals());

it('remembers a value for the next visit', () => {
  const box = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)), removeItem: (k) => box.delete(k) });
  expect(readKept('tasks:view', 'list')).toBe('list');
  keep('tasks:view', 'board');
  expect(readKept('tasks:view', 'list')).toBe('board');
  expect([...box.keys()]).toEqual(['nectar:kept:tasks:view']);
});

it('still works on this page when the browser will not store anything', () => {
  const refuse = () => { throw new Error('blocked'); };
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
  keep('card:Rent', false);
  expect(readKept('card:Rent', true)).toBe(false);
});
