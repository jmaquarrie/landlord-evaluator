// Tenancies and company admin dates.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { liveOn, monthlyRent, rentChecks } from '../src/domain/tenancies.js';

let db;
let app;
const chCalls = [];

const call = async (method, url, payload, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  const fetchImpl = async (url, init) => {
    chCalls.push({ url, auth: init.headers.authorization });
    if (url.endsWith('/99999999')) return { ok: false, status: 404, json: async () => ({}) };
    return {
      ok: true, status: 200,
      json: async () => ({ company_name: 'SAMPLE PROPERTY LTD', company_status: 'active', accounts: { next_due: '2027-09-30' }, confirmation_statement: { next_due: '2027-03-14' } }),
    };
  };
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), companiesHouseKey: 'test-key', fetchImpl });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('tenancy maths', () => {
  it('turns any rent frequency into a monthly figure', () => {
    expect(monthlyRent({ rent: 1200, rent_frequency: 'monthly' })).toBe(1200);
    expect(monthlyRent({ rent: 300, rent_frequency: 'weekly' })).toBe(1300);
    expect(monthlyRent({ rent: 12000, rent_frequency: 'annual' })).toBe(1000);
    expect(monthlyRent({ rent: null })).toBeNull();
  });

  it('knows which tenancies are live on a date', () => {
    const t = [{ id: 'a', start_on: '2025-01-01', status: 'current' }, { id: 'b', start_on: '2027-01-01', status: 'upcoming' }, { id: 'c', status: 'ended' }];
    expect(liveOn(t, '2026-06-01').map((x) => x.id)).toEqual(['a']);
  });

  it('only checks rent on statements covering about a month', () => {
    const base = { rentByProperty: {}, tenancies: [{ property_id: 'p', rent: 900, rent_frequency: 'monthly', status: 'current' }], propertyNames: { p: 'P' }, agentPropertyIds: ['p'] };
    expect(rentChecks({ ...base, statement: { period_start: '2026-11-01', period_end: '2026-11-30' } })[0].code).toBe('rent_missing');
    expect(rentChecks({ ...base, statement: { period_start: '2026-10-01', period_end: '2026-12-31' } })).toEqual([]);
  });
});

describe('tenancies API', () => {
  it('stores a tenancy on a property, with tenants and deposit', async () => {
    const e = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint' })).body;
    const p = (await call('POST', '/api/properties', { entity_id: e.id, name: '12 Sample Street', acquired_on: '2020-01-01' })).body;
    const t = await call('POST', '/api/tenancies', {
      property_id: p.id, tenants: ['Tenant One', 'Tenant Two'], start_on: '2026-10-01', fixed_term_end: '2027-09-30',
      rent: 950, deposit: 1096, deposit_scheme: 'DPS (custodial)',
    });
    expect(t.status).toBe(201);
    expect(t.body.tenants).toEqual(['Tenant One', 'Tenant Two']);
    const list = await call('GET', `/api/tenancies?property_id=${p.id}`);
    expect(list.body).toHaveLength(1);
    const bad = await call('POST', '/api/tenancies', { property_id: p.id, rent_frequency: 'fortnightly' });
    expect(bad.status).toBe(400);
  });
});

describe('Companies House', () => {
  it('fills in filing dates for a company', async () => {
    const co = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company', company_number: '01234567' })).body;
    const res = await call('POST', `/api/entities/${co.id}/companies-house`);
    expect(res.status).toBe(200);
    expect(res.body.entity).toMatchObject({ accounts_due: '2027-09-30', confirmation_due: '2027-03-14', company_status: 'active' });
    expect(chCalls[0].url).toBe('https://api.company-information.service.gov.uk/company/01234567');
    expect(chCalls[0].auth).toBe(`Basic ${Buffer.from('test-key:').toString('base64')}`);
  });

  it('explains a missing number or an unknown company', async () => {
    const noNumber = (await call('POST', '/api/entities', { name: 'C', kind: 'ltd_company' })).body;
    expect((await call('POST', `/api/entities/${noNumber.id}/companies-house`)).status).toBe(400);
    const unknown = (await call('POST', '/api/entities', { name: 'D', kind: 'ltd_company', company_number: '99999999' })).body;
    const res = await call('POST', `/api/entities/${unknown.id}/companies-house`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no company/);
  });

  it('refreshes every company at once for a scheduled job', async () => {
    const res = await call('POST', '/api/companies-house/refresh');
    expect(res.body.filter((r) => r.ok)).toHaveLength(1);
    expect(res.body.filter((r) => !r.ok)).toHaveLength(1);
  });
});
