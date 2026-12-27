import { describe, expect, it } from 'vitest';
import { distanceMiles, evaluateListing, listingAge, listingAgeLabel, marketAge, postcodeOf, propertyKind, summariseRules } from './research.js';
const rules = {
  propertyType: { values: ['terraced', 'caravan'] },
  distance: { max: 2 },
  askingPrice: { max: 100000 },
  beds: { min: 2, max: 3 },
  baths: { min: 1 },
  daysOnMarket: { min: 0, max: 10 },
  epc: { values: ['A', 'B', 'C'] },
};
const listing = {
  propertyType: 'terraced',
  distance: 2,
  askingPrice: 100000,
  beds: 2,
  baths: 1,
  daysOnMarket: 0,
  epc: 'C',
};
describe('deal research criteria', () => {
  it('accepts inclusive boundaries, zero days, free choices and exact quantities', () => {
    expect(evaluateListing(rules, listing).ok).toBe(true);
    expect(evaluateListing({ beds: { min: 0, max: 0 }, epc: { values: [] } }, { beds: 0 }).ok).toBe(true);
    expect(summariseRules(rules)).toContain('Asking price ≤ £100,000');
  });
  it.each(Object.keys(rules))('only ignores unknown %s when chosen for this rule', (key) => {
    const unknown = { ...listing, [key]: null };
    expect(evaluateListing(rules, unknown).missing).toEqual([key]);
    const configured = { ...rules, [key]: { ...rules[key], allowMissing: true } };
    expect(evaluateListing(configured, unknown)).toEqual({ ok: true, missing: [], ignored: [key], failed: [] });
    const outside = {
      propertyType: 'flat',
      distance: 2.0001,
      askingPrice: 100001,
      beds: 1,
      baths: 0,
      daysOnMarket: 11,
      epc: 'F',
    };
    expect(evaluateListing(configured, { ...listing, [key]: outside[key] }).failed).toEqual([key]);
  });
  it('measures miles between postcode centres and rejects invalid data', () => {
    expect(distanceMiles({ lat: 53, lon: -2 }, { lat: 53, lon: -2 })).toBe(0);
    expect(distanceMiles({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(69.0934, 3);
    expect(distanceMiles({ lat: 53, lon: null }, { lat: 53, lon: 1 })).toBeNull();
    expect(postcodeOf('sw1a1aa')).toBe('SW1A 1AA');
    expect(postcodeOf('FY5')).toBeNull();
  });
  it('uses calendar dates rather than the first discovery date', () => {
    expect(marketAge('2024-02-29', '2024-03-02')).toBe(2);
    expect(marketAge('2025-02-29', '2025-03-02')).toBeNull();
    expect(marketAge('2027-01-01', '2026-12-31')).toBeNull();
  });
  it('preserves meaningful property distinctions', () => {
    expect(
      [
        'end of terrace house',
        'semi detached house',
        'Detached bungalow',
        'static caravan',
        'detached house',
        'apartment',
        'park home',
      ].map(propertyKind),
    ).toEqual(['terraced', 'semi-detached', 'bungalow', 'caravan', 'detached', 'flat', 'park home']);
  });
});

describe('how old a listing is (F-581)', () => {
  const on = '2026-12-27';
  const say = (listing, found = {}) => listingAgeLabel(listingAge(listing, found, on));
  it('counts from the day it was listed', () => {
    expect(say({ listedOn: '2026-12-15' })).toBe('Listed 12 days ago');
    expect(say({ listedOn: '2026-12-27' })).toBe('Listed today');
    expect(say({ listedOn: '2026-12-26' })).toBe('Listed 1 day ago');
  });
  it('adds the days since the site was last read', () => {
    expect(say({ daysOnMarket: 30 }, { last: '2026-12-25T09:00:00Z' })).toBe('Listed 32 days ago');
  });
  it('falls back to when research found it', () => {
    expect(say({}, { first: '2026-12-20T09:00:00Z' })).toBe('Listed over 7 days ago');
    expect(say({}, { first: '2026-12-27T09:00:00Z' })).toBe('Found today');
    expect(say({})).toBe('Listing date unknown');
  });
});
