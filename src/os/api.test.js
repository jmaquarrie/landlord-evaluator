import { afterEach, expect, it, vi } from 'vitest';
import { request } from './api.js';

const cfg = { url: 'same-origin', token: 'example' };
const read = (query, auth = cfg) => request('GET', '/api/properties', undefined, { query, cfg: auth });
afterEach(() => vi.unstubAllGlobals());

it('shares concurrent equivalent reads without sharing mutable results or crossing accounts', async () => {
  const fetch = vi.fn(async () => Response.json({ labels: [] }));
  vi.stubGlobal('fetch', fetch);
  const query = { sort: 'name', limit: 10 };
  const [first, second] = await Promise.all([
    read(query), read({ limit: 10, sort: 'name' }), read(query, { ...cfg, token: 'another' }),
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
  first.labels.push('new');
  expect(second.labels).toEqual([]);
  await read(query);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('a late pre-write response cannot evict a newer in-flight read', async () => {
  const pending = [];
  const fetch = vi.fn((_, options) => options.method === 'GET'
    ? new Promise(resolve => pending.push(resolve)) : Promise.resolve(Response.json({})));
  vi.stubGlobal('fetch', fetch);
  const old = read();
  await request('PUT', '/api/config/settings/example', {}, { cfg });
  const fresh = read();
  pending[0](Response.json('before'));
  await old;
  const shared = read();
  expect(pending).toHaveLength(2);
  pending[1](Response.json('after'));
  expect(await Promise.all([fresh, shared])).toEqual(['after', 'after']);
});
