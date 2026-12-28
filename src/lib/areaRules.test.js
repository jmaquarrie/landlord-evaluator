import { describe, expect, it } from 'vitest';
import { areaFlags, licenceCost, licenceEnds, licencePrice, needsWard } from './areaRules.js';

const area = { id: 'a1', kind: 'selective_licensing', label: 'Sampletown', match: 'AB1, AB2 3', wards: 'North, St John’s & Park', fee: 700, years: 5, from: '2025-04-01', until: '2030-03-31' };
const on = '2026-12-28';

describe('licensing areas', () => {
  it('takes several postcodes, and wards narrow them', () => {
    expect(areaFlags('AB1 2CD', [area], on, 'North')).toHaveLength(1);
    expect(areaFlags('AB2 3XY', [area], on, 'St Johns and Park Ward')).toHaveLength(1);
    expect(areaFlags('AB2 3XY', [area], on, "St John's & Park")).toHaveLength(1);
    expect(areaFlags('AB1 2CD', [area], on, 'South')).toEqual([]);
    expect(areaFlags('AB10 2CD', [area], on, 'North')).toEqual([]);
    expect(areaFlags('AB2 4XY', [area], on, 'North')).toEqual([]);
    expect(areaFlags('AB1 2CD', [area], '2030-04-01', 'North')).toEqual([]);
  });
  it('says it is unsure when the ward is not known, and only asks for one when it matters', () => {
    expect(areaFlags('AB1 2CD', [area], on)[0].unsure).toBe(true);
    expect(needsWard('AB1 2CD', [area])).toBe(true);
    expect(needsWard('ZZ1 2CD', [area])).toBe(false);
    expect(needsWard('AB1 2CD', [{ ...area, wards: '' }])).toBe(false);
  });
  it('ends a licence after its years, or with the scheme if that is sooner', () => {
    expect(licenceEnds('2027-01-10', area)).toBe('2030-03-31');
    expect(licenceEnds('2025-01-10', area)).toBe('2030-01-10');
    expect(licenceEnds('2027-01-10', { ...area, until: undefined })).toBe('2032-01-10');
    expect(licenceEnds('2027-01-10', { years: 3 })).toBe('2030-01-10');
  });
  it('says the price in words', () => {
    expect(licencePrice(area)).toBe('£700 for up to 5 years');
    expect(licencePrice({ years: 1 })).toBe('Up to 1 year');
    expect(licencePrice(area, 500)).toBe('£500 for up to 5 years');
  });
  it('costs a licence over the time it covers', () => {
    const missing = licenceCost({ area_id: 'a1', status: 'missing' }, [area], on);
    expect(missing).toMatchObject({ fee: 700, next: 700, payOn: on });
    expect(missing.perYear).toBeCloseTo(700 / 3.255, 0); // to the end of the scheme, not five years
    const open = { ...area, until: undefined };
    expect(licenceCost({ area_id: 'a1', status: 'ok', last_done: '2025-01-10', next_due: '2030-01-10', cost: 500 }, [open], on)).toMatchObject({ fee: 500, perYear: 100, next: 700, payOn: '2030-01-10' });
    expect(licenceCost({ area_id: 'a1', status: 'ok', last_done: '2026-01-10', next_due: '2030-03-31' }, [area], on).payOn).toBeNull();
    expect(licenceCost({ area_id: 'a1', status: 'ok' }, [area], on).payOn).toBeNull();
    expect(licenceCost({ area_id: 'a1', status: 'not_needed' }, [area], on)).toBeNull();
    expect(licenceCost({ area_id: 'gone', status: 'missing' }, [area], on)).toBeNull();
  });
});
