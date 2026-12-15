// Listing intake, rent comparables, digest, follow-ups, which entity should buy, and sync safety.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { parseAlertEmail } from '../src/domain/listings.js';

let db;
let app;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  const type = res.headers['content-type'] || '';
  return { status: res.statusCode, body: type.includes('json') ? JSON.parse(res.body) : res.body };
};

const SALE_HTML = `
<table><tr><td><a href="https://www.rightmove.co.uk/properties/150000001?utm_source=alert">3 bedroom terraced house for sale</a></td></tr>
<tr><td>12 Sample Street, Sampletown AB1 2CD</td></tr><tr><td>&pound;95,000</td></tr><tr><td>Reduced on 10/12/2026. In need of modernisation, no chain.</td></tr>
<tr><td><a href="https://www.rightmove.co.uk/properties/150000002">2 bedroom flat for sale</a></td></tr>
<tr><td>Flat 4, 7 Example Road, Sampletown AB1 3EF</td></tr><tr><td>&pound;250,000</td></tr><tr><td>Above shop</td></tr></table>`;
const RENT_TEXT = [1, 2, 3, 4].map((i) => `3 bed terraced house to rent\n${i} Comp Lane, Sampletown AB1 2XY\n£${800 + i * 25} pcm\nhttps://www.zoopla.co.uk/to-rent/details/7000000${i}/\n`).join('\n')
  + '\n2 bed flat\n9 Other Way AB1 2ZZ\n£150 pw\nhttps://www.onthemarket.com/details/9900001/';

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
  await call('PUT', '/api/state', { deals: [], buyBox: { maxPrice: 160000, minYield: 0.08, areas: ['AB1 2'], maxLeftIn: 10000, minCashflow: 100 } });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('alert email reader', () => {
  it('finds each listing with its address, price, beds, type and signals', () => {
    const l = parseAlertEmail({ html: SALE_HTML });
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ portal: 'rightmove', listingId: '150000001', url: 'https://www.rightmove.co.uk/properties/150000001', postcode: 'AB1 2CD', price: 95000, beds: 3, propertyType: 'terraced', reduced: true });
    expect(l[0].address).toBe('12 Sample Street, Sampletown AB1 2CD');
    expect(l[0].signals).toEqual(expect.arrayContaining(['modernisation', 'no-chain', 'price-cut']));
    expect(l[1]).toMatchObject({ listingId: '150000002', price: 250000, beds: 2, propertyType: 'flat' });
    expect(l[1].signals).toContain('above-commercial');
  });

  it('reads rents in pcm and pw', () => {
    const r = parseAlertEmail({ text: RENT_TEXT }, { kind: 'rent' });
    expect(r).toHaveLength(5);
    expect(r[0]).toMatchObject({ portal: 'zoopla', listingId: '70000001', rentMonthly: 825, beds: 3, postcode: 'AB1 2XY' });
    expect(r[4]).toMatchObject({ portal: 'onthemarket', rentMonthly: 650, beds: 2 });
  });
});

describe('intake, digest and sync', () => {
  it('creates leads once, records price drops, and scores them in the digest', async () => {
    const browser = await call('GET', '/api/state');
    const pulledAt = browser.body.serverTime;

    const first = await call('POST', '/api/intake/listings', { email: { subject: 'New properties', html: SALE_HTML } });
    expect(first.body).toMatchObject({ found: 2, created: 2, priceChanged: 0 });
    const again = await call('POST', '/api/intake/listings', { email: { html: SALE_HTML } });
    expect(again.body).toMatchObject({ created: 0, unchanged: 2 });
    const cut = await call('POST', '/api/intake/listings', { listings: [{ portal: 'rightmove', listingId: '150000001', price: 89950 }] });
    expect(cut.body).toMatchObject({ priceChanged: 1 });
    expect(cut.body.deals[0]).toMatchObject({ change: 'reduced', was: 95000, price: 89950 });
    expect((await call('POST', '/api/intake/listings', { listings: 'x' })).status).toBe(400);

    const rents = await call('POST', '/api/intake/rents', { email: { text: RENT_TEXT } });
    expect(rents.body).toMatchObject({ found: 5, saved: 5 });
    const est = await call('GET', '/api/rent-estimate?postcode=AB1%202CD&beds=3');
    expect(est.body).toMatchObject({ sector: 'AB1 2', count: 4, median: 863 });

    const d = await call('GET', '/api/digest?all=true');
    expect(d.body.items).toHaveLength(2);
    const top = d.body.items[0];
    expect(top).toMatchObject({ address: '12 Sample Street, Sampletown AB1 2CD', why: 'new', mode: 'quick', price: 89950, rent: 863 });
    expect(top.score).toBeGreaterThan(d.body.items[1].score);
    expect(top.reasons.map((r) => r.text).join(' | ')).toMatch(/11\.5% gross yield/);
    const txt = await call('GET', '/api/digest.txt?all=true&base=https://os.example');
    expect(txt.body).toMatch(/https:\/\/os\.example\/#\/deal\//);

    // The browser, which pulled before the intake, saves its (empty) deal list: intake deals survive.
    const put = await call('PUT', `/api/state?pulledAt=${encodeURIComponent(pulledAt)}`, { deals: [] });
    expect(put.body).toMatchObject({ deleted: 0, kept: 2 });
    expect(put.body.newDeals).toHaveLength(2);
    // After it has seen them, deleting in the browser deletes on the server.
    const seen = put.body.serverTime;
    const del = await call('PUT', `/api/state?pulledAt=${encodeURIComponent(seen)}`, { deals: [put.body.newDeals[0]] });
    expect(del.body).toMatchObject({ deleted: 1, kept: 0 });
  });
});

describe('contacts and entities', () => {
  it('lists follow-ups from the timeline and the cadence for the contact kind', async () => {
    const c = (await call('POST', '/api/contacts', { name: 'Sample Estates', kind: 'Estate agent' })).body;
    const n = (await call('POST', '/api/contacts', { name: 'Sample Broker', kind: 'Broker', follow_up_days: 400 })).body;
    await call('POST', '/api/contact-activities', { contact_id: c.id, kind: 'call', summary: 'Asked for off-market leads', happened_at: '2026-01-01T10:00:00Z' });
    await call('POST', '/api/contact-activities', { contact_id: n.id, kind: 'email', summary: 'Rates update', happened_at: '2026-01-01T10:00:00Z' });
    const f = await call('GET', '/api/follow-ups');
    expect(f.body.map((x) => x.name)).toEqual(['Sample Estates']);
    expect(f.body[0]).toMatchObject({ due: '2026-01-15', every: 14, overdue: true });
    const tl = await call('GET', `/api/contact-activities?contact_id=${c.id}`);
    expect(tl.body[0].summary).toBe('Asked for off-market leads');
  });

  it('compares buying in each entity', async () => {
    const a = (await call('POST', '/api/people', { name: 'Person A', other_income: 60000 })).body;
    const b = (await call('POST', '/api/people', { name: 'Person B', other_income: 12000 })).body;
    const joint = (await call('POST', '/api/entities', { name: 'Joint A and B', kind: 'joint' })).body;
    const co = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
    for (const [e, p, s, k] of [[joint, a, 0.05, 'beneficial'], [joint, b, 0.95, 'beneficial'], [co, a, 0.5, 'shareholding'], [co, b, 0.5, 'shareholding']]) {
      await call('POST', '/api/entity-shares', { entity_id: e.id, person_id: p.id, share: s, kind: k, effective_from: '2020-01-01' });
    }
    const deal = { id: 'deal-x', address: '3 Test Row', postcode: 'AB1 2CD', askingPrice: 90000, purchasePrice: 90000, refurbCost: 20000, arv: 140000, rent: 900, stage: 'Lead', nation: 'england', tenure: 'freehold', monthsToRefi: 6, offers: [], refurbItems: [], signals: [] };
    await call('POST', '/api/import', { deals: [deal] });
    const r = await call('GET', '/api/deals/deal-x/which-entity');
    expect(r.status).toBe(200);
    const names = r.body.entities.map((e) => e.name);
    expect(names).toEqual(['Company B Ltd', 'Joint A and B']);
    const [c, j] = r.body.entities;
    expect(c.company).toBe(true);
    expect(j.owners).toEqual([{ name: 'Person A', share: 0.05 }, { name: 'Person B', share: 0.95 }]);
    expect(c.yearOneTax).not.toBe(j.yearOneTax);
    expect(r.body.bestOnCashflow).toBeTruthy();
  });
});

describe('browser extension capture', () => {
  it('saves a reviewed listing with its extra fields and finds it again', async () => {
    const listing = {
      portal: 'rightmove', listingId: '160000009', url: 'https://www.rightmove.co.uk/properties/160000009#/?channel=RES_BUY',
      address: '7 Example Road, Sampletown', postcode: 'ab3 4cd', price: 120000, beds: 2, propertyType: 'flat',
      tenure: 'leasehold', leaseYears: 99, floorArea: 58, epc: 'd', nation: 'wales', agent: 'Sample Estates',
      description: 'Needs modernisation, no onward chain', notes: 'Looked good from the street',
    };
    const before = await call('GET', '/api/intake/listings/match?portal=rightmove&listingId=160000009');
    expect(before.body.deal).toBeNull();
    const r = await call('POST', '/api/intake/listings', { via: 'extension', listings: [listing] });
    expect(r.body).toMatchObject({ created: 1 });
    const id = r.body.deals[0].id;
    const deal = (await call('GET', `/api/deals/${id}`)).body;
    expect(deal.data).toMatchObject({ source: 'rightmove', postcode: 'AB3 4CD', tenure: 'leasehold', leaseYears: 99, floorArea: 58, epc: 'D', nation: 'wales', notes: 'Looked good from the street', askingPrice: 120000 });
    expect(deal.data.signals).toEqual(expect.arrayContaining(['modernisation', 'no-chain']));

    const byKey = await call('GET', '/api/intake/listings/match?portal=rightmove&listingId=160000009');
    expect(byKey.body.deal).toMatchObject({ id, askingPrice: 120000 });
    const byUrl = await call('GET', `/api/intake/listings/match?url=${encodeURIComponent('https://www.rightmove.co.uk/properties/160000009')}`);
    expect(byUrl.body.deal?.id).toBe(id);
    const again = await call('POST', '/api/intake/listings', { via: 'extension', listings: [listing] });
    expect(again.body.deals[0]).toMatchObject({ id, change: 'unchanged' });

    const generic = await call('POST', '/api/intake/listings', { via: 'extension', listings: [{ url: 'https://agent.example/p/1', address: '3 Sample Close', postcode: 'AB5 6EF', price: 90000, description: 'Cash buyers only' }] });
    const g = (await call('GET', `/api/deals/${generic.body.deals[0].id}`)).body;
    expect(g.data).toMatchObject({ source: 'extension', tenure: 'freehold', nation: 'england' });
    expect(g.data.notes).toContain('From the agent page');
  });
});
