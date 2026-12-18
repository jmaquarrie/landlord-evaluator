import { describe, it, expect } from 'vitest';
import { groupLocations, mapLocations, stageIcon } from './dealMap.js';

describe('deal map', () => {
  it('uses postcode-only batches, handles failures independently and groups co-located deals', async () => {
    const calls = [];
    const deals = Array.from({ length: 102 }, (_, i) => ({
      id: i,
      postcode: 'AA' + (10 + Math.floor(i / 10)) + ' ' + (i % 10) + 'AB',
      address: 'Private address',
    }));
    deals.push({ ...deals[0], id: 'also' }, { id: 'no-postcode', postcode: '' });
    const { known, failed } = await mapLocations(deals, {
      fetchImpl: async (url, options) => {
        expect(url).toBe('https://api.postcodes.io/postcodes');
        expect(options.body).not.toContain('Private');
        const { postcodes } = JSON.parse(options.body);
        calls.push(postcodes);
        if (calls.length === 2) return new Response('offline', { status: 503 });
        return Response.json({
          result: postcodes.map((query, i) => ({
            query,
            result: i === 1 ? null : { latitude: 53 + i * 0.01, longitude: -2 },
          })),
        });
      },
    });
    expect(calls.map((rows) => rows.length)).toEqual([100, 2]);
    expect(failed).toBe(true);
    const { groups, missing } = groupLocations(
      deals.map((deal) => ({ deal })),
      known,
    );
    expect(groups).toHaveLength(99);
    expect(groups[0].rows.map((r) => r.deal.id)).toEqual([0, 'also']);
    expect(missing.map((r) => r.deal.id)).toEqual([1, 100, 101, 'no-postcode']);
  });
  it('reuses saved centres only until a postcode changes', async () => {
    const point = { postcode: 'AA1 1AA', lat: 53, lon: -2 };
    const fetchImpl = async (_, options) => {
      expect(JSON.parse(options.body)).toEqual({ postcodes: ['BB1 1BB'] });
      return Response.json({ result: [{ query: 'BB1 1BB', result: { latitude: 54, longitude: -1 } }] });
    };
    const { known } = await mapLocations(
      [
        { postcode: 'aa11aa', research: { point } },
        { postcode: 'bb11bb', research: { point } },
      ],
      { fetchImpl },
    );
    expect(known.get('AA1 1AA')).toEqual(point);
    expect(known.get('BB1 1BB').lat).toBe(54);
  });
  it('stops quietly if the user leaves the map during a lookup', async () => {
    const controller = new AbortController();
    const result = await mapLocations([{ postcode: 'AA1 1AA' }], {
      signal: controller.signal,
      fetchImpl: async () => {
        controller.abort();
        throw controller.signal.reason;
      },
    });
    expect(result.failed).toBe(false);
    expect(result.known.size).toBe(0);
  });
  it('preserves both built-in and custom stage identities', () => {
    expect(stageIcon('Accepted')).not.toEqual(stageIcon('Offered'));
    expect(stageIcon('Due diligence')).toEqual(stageIcon('Due diligence'));
    expect(stageIcon('Due diligence')[2]).toBe('D');
    expect(stageIcon('constructor')[2]).toBe('C');
  });
});
