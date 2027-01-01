import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VIEW, countViews, deleteView, inView, saveView, savedViews, viewCounts, viewHref, viewNamed, watchViews } from './contactViews.js';

describe('views of Contacts', () => {
  beforeEach(() => {
    const kept = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
  });
  it('saves, replaces and deletes a view, and tells the bar', () => {
    const told = vi.fn();
    const stop = watchViews(told);
    saveView({ ...DEFAULT_VIEW, name: 'Blackpool & Fylde', sort: 'kind' });
    saveView({ ...DEFAULT_VIEW, name: 'Blackpool & Fylde', sort: 'phone' });
    expect(savedViews()).toHaveLength(1);
    expect(viewNamed('Blackpool & Fylde').sort).toBe('phone');
    deleteView('Blackpool & Fylde');
    expect(viewNamed('Blackpool & Fylde')).toBe(DEFAULT_VIEW);
    expect(told).toHaveBeenCalledTimes(3);
    stop();
  });
  it('gives each view an address that finds it again', () => {
    expect(viewHref('All')).toBe('#/contacts');
    expect(new URLSearchParams(viewHref('A & B').split('?')[1]).get('view')).toBe('A & B');
  });
  it('counts who is in the standard ones', () => {
    countViews([{ kind: 'Broker', core_team: true }, { kind: 'Tradesperson' }, { kind: 'Tenant' }]);
    expect(viewCounts()).toEqual({ All: 3, 'Core team': 1, Tenants: 1, Trades: 1, Professionals: 1, 'Estate agents': 0 });
    expect(inView({ kind: 'Broker' }, viewNamed('Professionals'))).toBe(true);
  });
  it('survives a broken save', () => {
    localStorage.setItem('property-os:contact-views', '{oops');
    expect(savedViews()).toEqual([]);
  });
});
