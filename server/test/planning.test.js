// Goals and pace, sell vs hold, area rules, calendar feed, deal stages.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { areaFlags } from '../../src/lib/areaRules.js';
import { dealStages } from '../../src/lib/defaults.js';
import { toIcs } from '../src/domain/calendar.js';

const TOKEN = 'tok';
let db;
let app;
let co;
let p;
const call = async (method, url, payload, auth = true) => {
  const res = await app.inject({ method, url, payload, headers: auth ? { authorization: `Bearer ${TOKEN}` } : {} });
  const json = (res.headers['content-type'] || '').includes('json');
  return { status: res.statusCode, body: json ? JSON.parse(res.body) : res.body, headers: res.headers };
};
const iso = (d) => d.toISOString().slice(0, 10);
const inDays = (n) => iso(new Date(Date.now() + n * 86400000));

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, apiToken: TOKEN, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, agent: { notify: null } });
  const a = (await call('POST', '/api/people', { name: 'Person A', other_income: 60000 })).body;
  const b = (await call('POST', '/api/people', { name: 'Person B', other_income: 10000 })).body;
  const joint = (await call('POST', '/api/entities', { name: 'Joint A and B', kind: 'joint' })).body;
  co = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company', cash_balance: 20000 })).body;
  await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: a.id, share: 0.05, kind: 'beneficial', effective_from: '2020-01-01' });
  await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: b.id, share: 0.95, kind: 'beneficial', effective_from: '2020-01-01' });
  p = (await call('POST', '/api/properties', { entity_id: joint.id, name: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2015-01-01', purchase_price: 100000, purchase_costs: 3000 })).body;
  await call('POST', '/api/valuations', { property_id: p.id, valued_on: '2026-06-01', amount: 180000 });
  await call('POST', '/api/tenancies', { property_id: p.id, rent: 900, start_on: '2024-01-01', status: 'current', fixed_term_end: inDays(50) });
  await call('POST', '/api/loans', { entity_id: joint.id, property_id: p.id, lender: 'Sample Bank', balance: 75000, rate: 4.5, fixed_until: inDays(200), erc: '2%' });
  await call('POST', '/api/compliance', { property_id: p.id, rule_key: 'gas_safety', next_due: inDays(20) });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('goals', () => {
  it('works out progress, the value expected today, and whether you are on pace', async () => {
    const start = inDays(-100);
    await call('POST', '/api/goals', { label: 'Five properties', metric: 'properties', target: 5, start_value: 0, start_on: start, target_on: inDays(100) });
    await call('POST', '/api/goals', { label: 'Equity £200k', metric: 'equity', target: 200000, start_value: 50000, start_on: start, target_on: inDays(265) });
    await call('POST', '/api/goals', { label: 'LTV under 50%', metric: 'ltv', target: 40, start_value: 45, start_on: start, target_on: inDays(100) });
    expect((await call('POST', '/api/goals', { label: 'x', metric: 'happiness', target: 1, target_on: inDays(5) })).status).toBe(400);
    const g = (await call('GET', '/api/goals/progress')).body;
    const props = g.find((x) => x.label === 'Five properties');
    expect(props).toMatchObject({ current: 1, expected: 2.5, progress: 20, onPace: false, done: false });
    const eq = g.find((x) => x.label === 'Equity £200k');
    expect(eq.current).toBe(125000); // 180k − 75k + 20k company cash
    expect(eq.onPace).toBe(true); // expected 50k + 150k * 100/365 ≈ 91k
    expect(eq.projected).toBeTruthy();
    const ltv = g.find((x) => x.label === 'LTV under 50%');
    expect(ltv.current).toBe(41.7);
    expect(ltv.onPace).toBe(true);
  });
});

describe('sell vs hold', () => {
  it('compares selling now with holding, after tax and the early repayment charge', async () => {
    const r = (await call('GET', `/api/properties/${p.id}/sell-vs-hold?years=10`)).body;
    expect(r.company).toBe(false);
    expect(r.now).toMatchObject({ value: 180000, baseCost: 103000, debt: 75000, sellingCosts: 2700, erc: 1500 });
    expect(r.now.gain).toBe(74300);
    expect(r.now.tax).toBeGreaterThan(10000);
    expect(r.now.cash).toBe(Math.round(180000 * 0.985 - 75000 - r.now.tax - 1500));
    expect(r.hold.rows).toHaveLength(10);
    expect(r.hold.rows[0].rent).toBe(10800);
    expect(['sell', 'hold']).toContain(r.better);
    const missing = (await call('GET', `/api/properties/${(await call('POST', '/api/properties', { entity_id: co.id, name: 'Empty' })).body.id}/sell-vs-hold`)).body;
    expect(missing.missing.length).toBeGreaterThan(0);
  });

  it('exempts the time the owners lived there, less so the longer it is kept', async () => {
    const url = `/api/properties/${p.id}/sell-vs-hold?years=10`;
    const before = (await call('GET', url)).body;
    const worth = async () => (await call('GET', '/api/reports/net-worth')).body.entities.flatMap((e) => e.properties).find((x) => x.property_id === p.id);
    expect(await worth()).toMatchObject({ exemptGain: 0, taxableGain: 77000, residence: null });
    expect((await call('POST', '/api/lived-in-periods', { property_id: p.id, moved_in: '2022-01-01', moved_out: '2021-01-01' })).status).toBe(400);
    const stay = (await call('POST', '/api/lived-in-periods', { property_id: p.id, moved_in: '2000-01-01', moved_out: inDays(-300) })).body;
    const x = await worth();
    expect(x.exemptGain).toBeGreaterThan(0);
    expect(x.exemptGain + x.taxableGain).toBeCloseTo(77000, 1);
    const after = (await call('GET', url)).body;
    expect(after.now.tax).toBeLessThan(before.now.tax);
    expect(after.now.gain).toBe(before.now.gain);
    expect(after.hold.exempt / after.hold.gain).toBeLessThan(after.now.exempt / after.now.gain);
    expect(after.notes.join(' ')).toMatch(/lived there/);
    await call('DELETE', `/api/lived-in-periods/${stay.id}`);
    expect((await call('GET', url)).body.now).toEqual(before.now);
  });
});

describe('licensing and Article 4', () => {
  it('matches a district without matching a longer one, and sectors and dates', () => {
    const rules = [
      { match: 'AB1', kind: 'selective_licensing', label: 'Sampletown selective licensing' },
      { match: 'AB1 2', kind: 'article4', label: 'HMO Article 4' },
      { match: 'AB1 3', kind: 'other', label: 'Ended', until: '2020-01-01' },
    ];
    expect(areaFlags('AB1 2CD', rules).map((r) => r.kind)).toEqual(['selective_licensing', 'article4']);
    expect(areaFlags('AB10 1XY', rules)).toEqual([]);
    expect(areaFlags('ab1 3ef', rules).map((r) => r.kind)).toEqual(['selective_licensing']);
  });
  it('serves flags from the setting', async () => {
    await call('PUT', '/api/config/settings/area_rules', { value: [{ match: 'AB1 2', kind: 'article4', label: 'HMO Article 4' }] });
    expect((await call('GET', '/api/area-flags?postcode=AB1%202CD')).body[0]).toMatchObject({ kind: 'article4', tone: 'danger' });
  });
});

describe('calendar feed', () => {
  it('serves an iCalendar file at a secret address, and a new address cuts off the old one', async () => {
    const link = (await call('GET', '/api/calendar/link')).body;
    expect(link.events).toBe(2);
    const feedPath = new URL(link.url).pathname;
    const ics = await call('GET', feedPath, undefined, false);
    expect(ics.status).toBe(200);
    expect(ics.headers['content-type']).toMatch(/text\/calendar/);
    expect(ics.body).toMatch(/BEGIN:VCALENDAR\r\n/);
    expect(ics.body).toMatch(/SUMMARY:Gas safety certificate due · 12 Sample Street/);
    expect(ics.body).toMatch(/SUMMARY:Fixed rate ends · Sample Bank · 12 Sample Street/);
    // Fixed terms no longer apply in England.
    expect(ics.body).not.toMatch(/Fixed term ends/);
    expect((await call('GET', '/api/calendar/feed/wrong.ics', undefined, false)).status).toBe(404);
    await call('POST', '/api/calendar/rotate');
    expect((await call('GET', feedPath, undefined, false)).status).toBe(404);
  });
  it('escapes text and folds long lines', () => {
    const out = toIcs([{ uid: 'x', date: '2027-03-03', title: `A, B; C ${'long '.repeat(30)}` }], { now: new Date('2026-12-14T00:00:00Z') });
    expect(out).toMatch(/SUMMARY:A\\, B\\; C/);
    expect(out).toMatch(/DTSTART;VALUE=DATE:20270303\r\nDTEND;VALUE=DATE:20270304/);
    expect(out.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});

describe('deal stages', () => {
  it('keeps Lead first and Dropped last around your own stages', () => {
    expect(dealStages({})).toEqual(['Lead', 'Viewed', 'Offered', 'Accepted', 'Refurb', 'Refinanced', 'Dropped']);
    expect(dealStages({ stages: ['Called agent', 'Viewed', 'Lead', 'Offered', 'Dropped'] })).toEqual(['Lead', 'Called agent', 'Viewed', 'Offered', 'Dropped']);
  });
});
