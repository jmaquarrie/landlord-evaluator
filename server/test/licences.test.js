// Selective licences: added by postcode and ward, alerted, costed and renewed like a certificate.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { syncLicences } from '../src/domain/licences.js';
import { dueItems } from '../src/domain/attention.js';
import { forecastFor } from '../src/domain/cashflow.js';
import { runChasers } from '../src/domain/chasers.js';
import { calendarEvents } from '../src/domain/calendar.js';
import { planFor } from '../src/domain/captures.js';
import { FULL_ACCESS } from '../src/domain/access.js';

let db;
let app;
let entity;
let asked = [];
const WARDS = { FY11AA: 'Claremont', FY39AA: 'Marton', FY41AA: 'Waterloo' };
const fetchImpl = async (url) => {
  const pc = String(url).split('/').pop();
  asked.push(pc);
  if (!WARDS[pc]) throw new Error('offline');
  return Response.json({ result: { admin_ward: WARDS[pc], admin_district: 'Blackpool', country: 'England' } });
};
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const home = async (name, postcode, more = {}) => (await call('POST', '/api/properties', { entity_id: entity.id, name, postcode, nation: 'england', acquired_on: '2024-01-01', ...more })).body;
const licences = async (p) => (await call('GET', `/api/compliance?property_id=${p.id}`)).body.filter((c) => c.rule_key === 'selective_licence');
const let_ = (p) => call('POST', '/api/tenancies', { property_id: p.id, rent: 600, start_on: '2025-01-01', status: 'current' });
const iso = (n = 0) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const NEAR = { id: 'near', kind: 'selective_licensing', label: 'Sampletown', match: 'AB1', fee: 600, years: 5 };
let blackpool;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, fetchImpl, agent: { notify: null } });
  entity = (await call('POST', '/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company', cash_balance: 5000 })).body;
  blackpool = (await call('GET', '/api/config/settings')).body.area_rules[0];
  // Kept open-ended here, so the dates in these tests don't depend on the day they run.
  await call('PUT', '/api/config/settings/area_rules', { value: [{ ...blackpool, until: undefined }, NEAR] });
});
afterAll(async () => { await app.close(); await db.close(); });

describe('selective licences', () => {
  it('starts with Blackpool at five years', () => {
    expect(blackpool).toMatchObject({ kind: 'selective_licensing', fee: 772, years: 5, until: '2030-03-31' });
  });

  it('adds the check to a home in a licensed ward, and to no other', async () => {
    const inside = await home('1 Inner Street', 'FY1 1AA');
    const outside = await home('2 Outer Street', 'FY3 9AA');
    asked = [];
    const elsewhere = await home('3 Far Street', 'ZZ1 1AA');
    expect(asked).toEqual([]); // no lookup for a postcode with no licensing area
    expect(await licences(inside)).toMatchObject([{ status: 'missing', area_id: blackpool.id }]);
    expect(await licences(outside)).toEqual([]);
    expect(await licences(elsewhere)).toEqual([]);
    expect(await licences(await home('4 Holiday Street', 'FY4 1AA', { strategy: 'sa' }))).toEqual([]);
  });

  it('says it may apply when the ward can’t be looked up, and adds nothing', async () => {
    const p = await home('5 Unknown Street', 'FY2 2ZZ');
    expect(await licences(p)).toEqual([]);
    expect((await call('GET', '/api/area-flags?postcode=FY2%202ZZ')).body[0]).toMatchObject({ unsure: true, fee: 772 });
    expect((await syncLicences(db, { propertyId: p.id, fetchImpl })).unsure).toBe(1);
  });

  it('follows a corrected postcode, but keeps a check somebody has filled in', async () => {
    const p = await home('6 Moving Street', 'AB1 1AA');
    expect(await licences(p)).toHaveLength(1);
    await call('PATCH', `/api/properties/${p.id}`, { postcode: 'ZZ1 1AA' });
    expect(await licences(p)).toEqual([]);
    await call('PATCH', `/api/properties/${p.id}`, { postcode: 'AB1 1AA' });
    const [c] = await licences(p);
    await call('PATCH', `/api/compliance/${c.id}`, { reference: 'SL123' });
    await call('PATCH', `/api/properties/${p.id}`, { postcode: 'ZZ1 1AA' });
    expect(await licences(p)).toHaveLength(1);
    await call('DELETE', `/api/properties/${p.id}`);
  });

  it('alerts, chases, costs and renews it', async () => {
    const agent = (await call('POST', '/api/contacts', { name: 'Sam Agent', kind: 'Letting agent', email: 'sam@agent.example' })).body;
    const p = await home('7 Let Street', 'AB1 2BB', { letting_agent_id: agent.id });
    const [c] = await licences(p);
    const alert = async (on) => (await dueItems(db, { access: FULL_ACCESS, propertyId: p.id, ...(on && { now: Date.parse(`${on}T12:00:00Z`) }) })).find((i) => i.record_id === c.id);
    expect(await alert()).toMatchObject({ alert: false, detail: 'Empty: needed before the next let' });
    await let_(p);
    expect(await alert()).toMatchObject({ alert: true, tone: 'danger', detail: 'Licence needed: £600 for up to 5 years' });
    expect((await runChasers(db, { dryRun: true })).drafted.some((d) => d.summary.includes('Selective licence'))).toBe(true);
    const fees = async () => (await forecastFor(db, entity.id, { from: iso() })).base.rows.map((r) => r.licence);
    const before = await fees();
    expect(before.slice(1).every((n) => n === 0)).toBe(true);

    // Granted: five years on, and the fee is no longer due.
    const saved = (await call('PATCH', `/api/compliance/${c.id}`, { last_done: '2026-06-10', cost: 400 })).body;
    expect(saved).toMatchObject({ status: 'ok', next_due: '2031-06-10' });
    expect((await fees())[0]).toBe(before[0] - 600);
    expect((await calendarEvents(db)).find((e) => e.uid === `compliance-${c.id}`)).toMatchObject({ date: '2031-06-10', title: 'Selective licence due · 7 Let Street' });
    expect(await alert('2031-03-01')).toBeUndefined();
    expect(await alert('2031-05-20')).toMatchObject({ alert: true, detail: 'Licence runs out: £600 to renew' });

    // With an end to the scheme, a scanned licence stops there and nobody promises a renewal.
    await call('PUT', '/api/config/settings/area_rules', { value: [blackpool, { ...NEAR, until: '2030-03-31' }] });
    const plan = await planFor(db, { kind: 'certificate', property_id: p.id, rule_key: 'selective_licence', fields: { issued_on: '2026-07-01' } });
    expect(plan.change.changes.find((x) => x.field === 'next_due').to).toBe('2030-03-31');
    await call('PATCH', `/api/compliance/${c.id}`, { last_done: '2026-07-01' });
    expect(await alert('2030-03-20')).toMatchObject({ detail: 'The council’s scheme ends: check if there will be a new one' });
    // Once it has ended, the check stays on the property to ask about the next one.
    await syncLicences(db, { propertyId: p.id, fetchImpl, on: '2030-05-01' });
    expect(await alert('2030-05-01')).toMatchObject({ tone: 'danger' });
  });

  it('gives a new area an id and checks every home when the areas are saved', async () => {
    const p = await home('8 New Street', 'CD5 1AA');
    expect(await licences(p)).toEqual([]);
    const { value } = (await call('PUT', '/api/config/settings/area_rules', { value: [blackpool, NEAR, { kind: 'selective_licensing', match: 'CD5', fee: 900, years: 3 }] })).body;
    expect(value[2].id).toBeTruthy();
    const [c] = await licences(p);
    expect(c.area_id).toBe(value[2].id);
    expect((await call('PATCH', `/api/compliance/${c.id}`, { last_done: '2026-01-01' })).body.next_due).toBe('2029-01-01');
    // Marked not needed is an answer, so it isn't added again.
    await call('PATCH', `/api/compliance/${c.id}`, { status: 'not_needed' });
    expect((await syncLicences(db, { fetchImpl })).added).toBe(0);
  });
});
