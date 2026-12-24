import { expect, it } from 'vitest';
import { rentByProperty } from './fields.js';
import { DEFAULT_COLUMNS, allColumns, mapsLink, shownColumns } from './portfolioColumns.js';

it('shows the chosen columns in order and drops deleted fields (F-447)', () => {
  const all = allColumns([{ key: 'keys', label: 'Keys held' }, { key: 'old', label: 'Old', archived: true }]);
  const keys = (saved) => shownColumns(saved, all).map((c) => c.key);
  expect(keys(null)).toEqual(DEFAULT_COLUMNS);
  expect(keys({ columns: ['custom.keys', 'custom.old', 'rent', 'gone'] })).toEqual(['custom.keys', 'rent']);
  expect(keys({ columns: [] })).toEqual([]);
  expect(new Set(all.map((c) => c.key)).size).toBe(all.length);
});

it('opens maps by address, or by postcode when that is all there is (F-448)', () => {
  expect(mapsLink({ name: 'Flat', address: '12 Sample Street', postcode: 'ZZ1 1ZZ' })).toContain('12%20Sample%20Street%2C%20ZZ1%201ZZ');
  expect(mapsLink({ name: '12 Sample Street', postcode: 'ZZ1 1ZZ' })).toContain('ZZ1');
  expect(mapsLink({ name: '12 Sample Street' })).toBeNull();
});

it('adds up the rent of tenancies running today', () => {
  const t = (over) => ({ property_id: 'p1', rent: 100, rent_frequency: 'monthly', status: 'current', start_on: '2026-01-01', ...over });
  expect(rentByProperty([t(), t({ rent: 1200, rent_frequency: 'annual' }), t({ status: 'ended' }), t({ start_on: '2027-01-01' }), t({ ended_on: '2026-02-01' }), t({ status: 'upcoming', start_on: null }), t({ property_id: 'p2', rent: null })], '2026-06-15')).toEqual({ p1: 200 });
});
