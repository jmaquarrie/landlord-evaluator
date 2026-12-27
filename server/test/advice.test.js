// What to do with a property: one answer from the owner's own figures, and what would change it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { propertyAdvice } from '../src/domain/advice.js';
import { sellVsHold } from '../src/domain/planning.js';

const ON = '2026-12-22';
let db, app, co, joint;
const call = async (method, url, payload, as = 'tok') => {
  const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${as}` } });
  return { status: r.statusCode, body: r.json() };
};
const made = async (url, body) => { const r = await call('POST', url, body); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
let n = 0;
/** A property in the company, let at £900, worth £150,000, with a £75,000 loan unless told otherwise. */
const home = async ({ entity = co, rent = 900, value = 150000, paid = 120000, loan = {}, beds = 2, ...rest } = {}) => {
  n += 1;
  const p = await made('/api/properties', { entity_id: entity.id, name: `${n} Sample Street`, postcode: `ZZ${n} 1ZZ`, nation: 'england', acquired_on: '2018-01-01', purchase_price: paid, beds, ...rest });
  if (value) await made('/api/valuations', { property_id: p.id, valued_on: '2026-10-01', amount: value });
  if (rent) await made('/api/tenancies', { property_id: p.id, rent, start_on: '2023-01-01', rent_due_day: 1, status: 'periodic' });
  if (loan) await made('/api/loans', { entity_id: entity.id, property_id: p.id, lender: 'Sample Bank', balance: 75000, rate: 4, fixed_until: '2029-06-01', revert_rate: 8, ...loan });
  return p;
};
const line = (p, date, category, amount, description) => made('/api/ledger', { entity_id: p.entity_id, property_id: p.id, date, category, amount, description });
const books = async (p, { repair = -50, fees = -108 } = {}) => {
  for (let m = 1; m <= 12; m++) {
    const d = `2026-${String(m).padStart(2, '0')}-05`;
    await line(p, d, 'Rent', 900); if (fees) await line(p, d, 'Letting agent fees', fees);
    await line(p, d, 'Repairs', repair); await line(p, d, 'Mortgage interest', -250);
  }
};
const adverts = async (p, rents) => { for (const r of rents) await made('/api/rent-comparables', { address: 'Nearby', postcode: p.postcode, beds: 2, rent_monthly: r, seen_on: '2026-11-01' }); };
const advise = (p, more) => propertyAdvice(db, p.id, { on: ON, ...more });
const option = (r, key) => r.options.find((o) => o.key === key);

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, apiToken: 'tok', attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, agent: { notify: null } });
  co = await made('/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company', cash_balance: 20000 });
  joint = await made('/api/entities', { name: 'Person A', kind: 'sole' });
  const a = await made('/api/people', { name: 'Person A', other_income: 60000 });
  await made('/api/entity-shares', { entity_id: joint.id, person_id: a.id, share: 1, kind: 'beneficial', effective_from: '2018-01-01' });
});
afterAll(() => app.close());

describe('running costs', () => {
  it('uses what the books show, without the rent or the mortgage', async () => {
    const p = await home(); await books(p);
    const r = await advise(p);
    expect(r.figures.costs).toMatchObject({ basis: 'books', total: 158 * 12, months: 12 });
    expect(r.figures.costs.categories.map((c) => c.category)).toEqual(['Letting agent fees', 'Repairs']);
    // Sell or hold uses the same costs, so the two can't disagree.
    expect((await sellVsHold(db, p.id, { on: ON })).hold.rows[0].costs).toBe(158 * 12);
  });
  it('reads other names for rent and interest, and adds an agent fee the books leave out', async () => {
    const agent = await made('/api/contacts', { name: 'Sample Agent', kind: 'Letting agent' });
    const p = await home({ letting_agent_id: agent.id });
    for (let m = 1; m <= 12; m++) { const d = `2026-${String(m).padStart(2, '0')}-05`; await line(p, d, 'Rental income', 740 + m * 3); await line(p, d, 'Repairs', -40); await line(p, d, 'Loan interest payable', -250); }
    const r = await advise(p);
    expect(r.figures.costs.categories).toEqual([{ category: 'Letting agent fees', amount: Math.round(10800 * 0.144), estimated: true }, { category: 'Repairs', amount: 480 }]);
    expect(r.checks.map((c) => c.text).join()).toContain('Letting agent fees estimated');
  });
  it('reads the agent fee from the rent when the same amount arrives each month, and leaves out company costs', async () => {
    const agent = await made('/api/contacts', { name: 'Ten Percent Agent', kind: 'Letting agent' });
    const p = await home({ letting_agent_id: agent.id });
    for (let m = 1; m <= 12; m++) { const d = `2026-${String(m).padStart(2, '0')}-05`; await line(p, d, 'Rental income', 810); await line(p, d, 'Repairs', -40); await line(p, d, 'Computer Software', -25); }
    expect((await advise(p)).figures.costs.categories).toEqual([{ category: 'Letting agent fees', amount: 1080, estimated: false }, { category: 'Repairs', amount: 480 }]);
  });
  it('estimates, and says so, until there are enough months', async () => {
    const p = await home(); await line(p, '2026-11-05', 'Repairs', -4000);
    const r = await advise(p);
    expect(r.figures.costs.basis).toBe('estimate');
    expect(r.checks.map((c) => c.text).join()).toContain('cover 1 of the last 12 months');
  });
});

describe('the answer', () => {
  it('keeps a sound property on a good fixed rate', async () => {
    const p = await home({ value: 120000 }); await books(p);
    const r = await advise(p);
    expect(r).toMatchObject({ pick: 'keep', gain: 0, action: null });
    expect(option(r, 'refinance')).not.toHaveProperty('gain');
    expect(option(r, 'refinance').note).toContain('Fixed until 1 June 2029');
    expect(option(r, 'company').note).toBe('Already in a company.');
  });

  it('raises a low rent, from the date the law allows, unless one is already under way', async () => {
    const p = await home({ value: 120000 }); await books(p); await adverts(p, [1150, 1200, 1250]);
    const r = await advise(p);
    expect(r.pick).toBe('rent');
    expect(r.why).toContain('£1,200');
    expect(option(r, 'rent').note).toContain('from 1 March 2027');
    expect(r.changes.some((c) => /market rent is under/.test(c.text))).toBe(true);
    const t = (await db.query('SELECT id FROM tenancies WHERE property_id = $1', [p.id])).rows[0].id;
    await db.query("INSERT INTO tenancy_requests (id, tenancy_id, kind, data) VALUES ('r1', $1, 'rent', '{}')", [t]);
    const again = await advise(p);
    expect(again.pick).not.toBe('rent');
    expect(option(again, 'rent').note).toContain('already');
  });

  it('refinances when a fix is ending, and says at what rate it stops being worth it', async () => {
    const p = await home({ value: 120000, loan: { fixed_until: '2027-03-01' } }); await books(p);
    const r = await advise(p);
    expect(r).toMatchObject({ pick: 'refinance', fixEnds: '2027-03-01', figures: { newRate: 5.5, newRateAssumed: true } });
    expect(r.checks.map((c) => c.text).join()).toContain('No quoted mortgage rate');
    const worse = r.changes.find((c) => /new mortgage costs more than/.test(c.text));
    const at = Number(/more than ([\d.]+)%/.exec(worse.text)[1]);
    expect((await advise(p, { newRate: at - 0.2 })).pick).toBe('refinance');
    expect((await advise(p, { newRate: at + 0.2 })).pick).toBe(worse.to);
    expect((await advise(p, { newRate: at + 0.2 })).checks.map((c) => c.text).join()).not.toContain('No quoted');
  });

  it('does not call swapping two things worth doing together a change of mind', async () => {
    const p = await home({ value: 120000, loan: { fixed_until: '2027-03-01' } }); await books(p); await adverts(p, [1150, 1200, 1250]);
    const r = await advise(p);
    expect([r.pick, ...r.also.map((x) => x.key)].sort()).toEqual(['refinance', 'rent']);
    for (const c of r.changes) if (['rent', 'refinance'].includes(c.to)) expect(c.text).toMatch(/new mortgage|market rent/);
    expect(r.changes.some((c) => /market rent is under/.test(c.text) && Number(/£([\d,]+)/.exec(c.text)[1].replace(',', '')) > 1100)).toBe(false);
  });

  it('sells what earns too little for the money tied up, and the turning point is real', async () => {
    const p = await home({ value: 300000, paid: 280000, loan: null, rent: 700 }); await books(p, { repair: -250 });
    const r = await advise(p);
    expect(r.pick).toBe('sell');
    expect(r.gain).toBeGreaterThan(0);
    const c = r.changes.find((x) => /Prices grow more than/.test(x.text));
    const at = Number(/more than ([\d.]+)%/.exec(c.text)[1]);
    const cfg = (await call('GET', '/api/config/settings')).body.sell_vs_hold;
    await call('PUT', '/api/config/settings/sell_vs_hold', { value: { ...cfg, houseGrowthPercent: at + 0.2 } });
    expect((await advise(p)).pick).toBe(c.to);
    await call('PUT', '/api/config/settings/sell_vs_hold', { value: cfg });
  });

  it('weighs up a company only for a property held personally', async () => {
    const p = await home({ entity: joint, value: 130000, loan: { rate: 6, revert_rate: 6, balance: 95000 } }); await books(p);
    const r = await advise(p);
    expect(option(r, 'company').note).toMatch(/to move, before any reliefs/);
    expect(typeof option(r, 'company').gain).toBe('number');
  });

  it('asks for what is missing instead of guessing', async () => {
    const p = await home({ rent: null, value: null, paid: null });
    const r = await advise(p);
    expect(r.pick).toBeNull();
    expect(r.missing).toHaveLength(3);
  });
});

describe('who can see it', () => {
  it('lists every property with the most to gain first, for the owner only', async () => {
    const r = (await call('GET', '/api/advice')).body;
    expect(r).toHaveLength(n);
    const gains = r.filter((x) => x.pick).map((x) => x.gain);
    expect(gains).toEqual([...gains].sort((a, b) => b - a));
    expect(r.at(-1).missing).toBeTruthy();
    expect((await call('GET', `/api/properties/${r[0].property_id}/advice?years=99`)).status).toBe(400);
    expect((await call('GET', '/api/properties/nope/advice')).status).toBe(404);
    expect((await call('GET', '/api/advice', undefined, 'someone')).status).toBe(401);
  });
});
