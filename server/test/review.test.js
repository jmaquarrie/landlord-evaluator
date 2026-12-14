// Refurb history, project review, incorporation check, vendor outreach.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { jobOf, summariseRefurbHistory, lineItemCostFrom, LINE_ITEMS } from '../../src/lib/refurb.js';
import { dividendTax } from '../../src/lib/finance/tax.js';
import { mergeLetter, parseTargets } from '../src/domain/outreach.js';

const TOKEN = 'tok';
let db;
let app;
let joint;
let prop;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${TOKEN}` } });
  return { status: res.statusCode, body: (res.headers['content-type'] || '').includes('json') ? JSON.parse(res.body) : res.body };
};
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, apiToken: TOKEN, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, agent: { notify: null } });
  const a = (await call('POST', '/api/people', { name: 'Person A', other_income: 60000 })).body;
  const b = (await call('POST', '/api/people', { name: 'Person B', other_income: 10000 })).body;
  joint = (await call('POST', '/api/entities', { name: 'Joint A and B', kind: 'joint' })).body;
  await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: a.id, share: 0.05, kind: 'beneficial', effective_from: '2020-01-01' });
  await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: b.id, share: 0.95, kind: 'beneficial', effective_from: '2020-01-01' });
  prop = (await call('POST', '/api/properties', { entity_id: joint.id, name: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2025-01-10', purchase_price: 100000, purchase_costs: 4000 })).body;
  await call('POST', '/api/valuations', { property_id: prop.id, valued_on: '2025-09-01', amount: 150000 });
  await call('POST', '/api/tenancies', { property_id: prop.id, rent: 850, start_on: '2025-08-01', status: 'current' });
  await call('POST', '/api/loans', { entity_id: joint.id, property_id: prop.id, lender: 'Sample Bank', balance: 110000, rate: 5 });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('refurb history', () => {
  it('ties money lines to line items and sums up past projects', () => {
    expect(jobOf('New kitchen units')).toBe('kitchen');
    expect(jobOf('Electrician - rewire')).toBe('rewire');
    expect(jobOf('Paint and decorating')).toBe('decorate');
    expect(jobOf('Skip hire')).toBe(null);
    const s = summariseRefurbHistory([
      { spend: 30000, floorArea: 75, planned: 25000, jobs: { kitchen: 7000, decorate: 2250 } },
      { spend: 20000, floorArea: 50, planned: 20000, jobs: { kitchen: 5000 } },
      { spend: 0, floorArea: 80, planned: 10000, jobs: {} },
    ]);
    expect(s).toMatchObject({ projects: 2, perM2: 400, overrunPercent: 10 });
    expect(s.jobs.kitchen).toEqual({ value: 6000, count: 2, perM2: false });
    expect(s.jobs.decorate).toEqual({ value: 30, count: 1, perM2: true });
    const decorate = LINE_ITEMS.find((i) => i.id === 'decorate');
    expect(lineItemCostFrom(decorate, 100, 1, s)).toMatchObject({ cost: 3000, own: true });
    expect(lineItemCostFrom(decorate, 100, 1, null).own).toBe(false);
  });

  it('learns from projects with money lines, and reviews a project against its deal', async () => {
    await db.query("INSERT INTO deals (id, stage, data) VALUES ('d1', 'Refurb', $1)", [JSON.stringify({ id: 'd1', address: '12 Sample Street', purchasePrice: 95000, refurbCost: 20000, arv: 140000, rent: 800, monthsToRefi: 6, floorArea: 70 })]);
    const project = (await call('POST', '/api/projects', { entity_id: joint.id, property_id: prop.id, deal_id: 'd1', name: 'Refurb 12 Sample Street' })).body;
    for (const [amount, category, description] of [[-8000, 'Refurbishment', 'Kitchen fit'], [-12000, 'Refurbishment', 'Full rewire and boiler'], [-4000, 'Refurbishment', 'Decorating'], [-1500, 'Legal and professional', 'Solicitor']]) {
      expect((await call('POST', '/api/ledger', { entity_id: joint.id, property_id: prop.id, project_id: project.id, date: '2025-03-01', amount, category, description })).status).toBeLessThan(300);
    }
    await call('POST', '/api/project-budget-lines', { project_id: project.id, category: 'Refurbishment', amount: 20000 });
    const h = (await call('GET', '/api/refurb/history')).body;
    expect(h.projects).toBe(1);
    expect(h.rows[0]).toMatchObject({ spend: 24000, floorArea: 70, planned: 20000, overrunPercent: 20 });
    expect(h.jobs.kitchen.value).toBe(8000);
    expect(h.jobs.rewire.value).toBe(12000);

    await call('PATCH', `/api/projects/${project.id}`, { data: { review: { refinancedOn: '2025-09-10', lessons: 'Get two quotes for electrics' } } });
    const r = (await call('GET', `/api/projects/${project.id}/review`)).body;
    const row = (k) => r.rows.find((x) => x.key === k);
    expect(row('refurbCost')).toMatchObject({ planned: 20000, actual: 24000, diffPercent: 20, better: false });
    expect(row('arv')).toMatchObject({ planned: 140000, actual: 150000, better: true });
    expect(row('rent')).toMatchObject({ planned: 800, actual: 850, better: true });
    expect(row('monthsToRefi').actual).toBe(8);
    expect(r.leftIn).toBe(100000 + 4000 + 24000 - 110000);
    expect(r.points.join(' ')).toMatch(/Refurb ran 20% over plan/);
    expect(r.points.join(' ')).toMatch(/Refurbishment went over budget/);
  });
});

describe('incorporation check', () => {
  it('taxes dividends on top of other income', () => {
    expect(dividendTax(60000, 10000)).toBeCloseTo(9500 * 0.3575, 1);
    expect(dividendTax(20000, 10000)).toBeCloseTo(9500 * 0.1075, 1);
    expect(dividendTax(0, 13000)).toBe(0); // personal allowance 12,570 + £500 allowance
  });

  it('compares personal and company per personal property, with the cost of moving', async () => {
    const r = (await call('GET', '/api/reports/incorporation')).body;
    const p = r.properties.find((x) => x.property_id === prop.id);
    expect(p.owners).toHaveLength(2);
    expect(p.yearly.rent).toBe(10200);
    expect(p.yearly.interest).toBe(5500);
    expect(p.yearly.personalTax).toBeGreaterThan(0);
    expect(p.yearly.interestCompany).toBe(Math.round(110000 * 0.0575));
    expect(p.yearly.dividends).toBe(0); // default: profit left in the company
    expect(p.oneOff.sdlt).toBe(500 + 150000 * 0.05); // 2% on 125-150k + 5% surcharge
    expect(p.oneOff.gain).toBe(150000 - 104000); // the refurb lines were not marked capital, so not in the base cost
    expect(p.oneOff.total).toBeGreaterThan(p.oneOff.sdlt);
    expect(r.notes.length).toBeGreaterThan(2);
  });
});

describe('vendor outreach', () => {
  it('reads pasted addresses and fills in letters', () => {
    const t = parseTargets('12 Sample Street, Town AB1 2CD; Mr Example\n\n7 Example Road ab12 3ef\nno postcode here');
    expect(t).toEqual([
      { address: '12 Sample Street, Town', postcode: 'AB1 2CD', owner_name: 'Mr Example' },
      { address: '7 Example Road', postcode: 'AB12 3EF', owner_name: null },
      { address: 'no postcode here', postcode: null, owner_name: null },
    ]);
    const text = mergeLetter('Dear {owner}, about {address} {postcode}. {sender_name} {unknown}', t[1], { senderName: 'Sample Investor' }, '2026-12-14');
    expect(text).toBe('Dear The Owner, about 7 Example Road AB12 3EF. Sample Investor {unknown}');
  });

  it('runs a campaign: add, print, mark sent, follow up, turn a reply into a deal', async () => {
    await call('PUT', '/api/config/settings/outreach', { value: { followUpDays: 30, maxSends: 2, senderName: 'Sample Investor', senderPhone: '07000 000000' } });
    const c = (await call('POST', '/api/outreach-campaigns', { name: 'Sample streets', letter: 'Dear {owner}, {address}. {sender_name}' })).body;
    expect((await call('POST', `/api/outreach/${c.id}/targets`, { text: '1 Sample Street AB1 2CD; Ms Owner\n2 Sample Street AB1 2CD\n1 sample street ab1 2cd' })).body).toMatchObject({ added: 2, duplicate: 1 });
    expect((await call('POST', `/api/outreach/${c.id}/targets`, { dealIds: ['d1'] })).body.added).toBe(1);
    let due = (await call('GET', `/api/outreach/${c.id}/letters`)).body;
    expect(due.letters).toHaveLength(3);
    expect(due.senderMissing).toEqual([]);
    expect(due.letters.find((l) => l.target.owner_name).text).toBe('Dear Ms Owner, 1 Sample Street. Sample Investor');
    await call('POST', `/api/outreach/${c.id}/sent`, { targetIds: due.letters.map((l) => l.target.id) });
    due = (await call('GET', `/api/outreach/${c.id}/letters`)).body;
    expect(due.letters).toHaveLength(0);
    const targets = (await call('GET', `/api/outreach-targets?campaign_id=${c.id}`)).body;
    expect(targets.every((t) => t.status === 'sent' && t.sends === 1 && t.follow_up_on === inDays(30))).toBe(true);
    // Follow-up comes due.
    await db.query("UPDATE outreach_targets SET follow_up_on = $1 WHERE campaign_id = $2", [inDays(-1), c.id]);
    expect((await call('GET', `/api/outreach/${c.id}/letters`)).body.letters).toHaveLength(3);
    const owner = targets.find((t) => t.owner_name === 'Ms Owner');
    const made = (await call('POST', `/api/outreach/targets/${owner.id}/deal`)).body;
    expect(made.deal_id).toBeTruthy();
    expect(made.contact_id).toBeTruthy();
    const deal = (await db.query('SELECT data FROM deals WHERE id = $1', [made.deal_id])).rows[0];
    expect(deal.data).toMatchObject({ source: 'outreach', address: '1 Sample Street', stage: 'Lead' });
    const acts = (await call('GET', `/api/contact-activities?contact_id=${made.contact_id}`)).body;
    expect(acts[0]).toMatchObject({ kind: 'letter', direction: 'in' });
    // Do not contact is respected by later campaigns.
    const other = targets.find((t) => t.address === '2 Sample Street');
    expect((await call('PATCH', `/api/outreach-targets/${other.id}`, { status: 'do_not_contact' })).body).toMatchObject({ status: 'do_not_contact' });
    const c2 = (await call('POST', '/api/outreach-campaigns', { name: 'Again' })).body;
    expect((await call('POST', `/api/outreach/${c2.id}/targets`, { text: '2 Sample Street AB1 2CD' })).body).toMatchObject({ added: 0, doNotContact: 1 });
    const sum = (await call('GET', '/api/outreach/summary')).body.find((x) => x.id === c.id);
    expect(sum).toMatchObject({ total: 3, deals: 1, sent: 3 });
  });
});
