// Rental rules. The worked examples are the ones printed on GOV.UK.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { FULL_ACCESS } from '../src/domain/access.js';
import { dueItems } from '../src/domain/attention.js';
import { addDays, addMonths, groundDates, noticeBy, petReplyBy, registerFee, registerState, rentIncrease } from '../../src/lib/rentalLaw.js';

describe('dates and fees', () => {
  it('works out the first register fee as GOV.UK does', () => {
    expect(registerFee({ on: '2026-12-15', chargesFrom: '2027-11-15' })).toBe(5.34);
    expect(registerFee({ on: '2027-06-25', chargesFrom: '2027-11-15' })).toBe(39.6);
    expect(registerFee({ on: '2028-06-25' })).toBe(65);
    // A second property only pays up to the date it shares with the first.
    expect(registerFee({ on: '2028-06-25', renewsOn: '2028-12-15' })).toBeLessThan(33);
  });

  it('starts a new rent two months after notice, a year after the last one, on a rent day', () => {
    const t = { start_on: '2024-03-10', rent_due_day: 10, rent_frequency: 'monthly' };
    expect(rentIncrease({ tenancy: t, noticeOn: '2026-12-22' }).earliest).toBe('2027-03-10');
    // GOV.UK: increased from 1 February 2026, so not again until 1 February 2027.
    expect(rentIncrease({ tenancy: { start_on: '2020-02-01' }, lastIncrease: '2026-02-01', noticeOn: '2026-06-01' }).earliest).toBe('2027-02-01');
    expect(rentIncrease({ tenancy: { ...t, start_on: '2026-11-10' }, noticeOn: '2026-12-22' })).toEqual({ earliest: '2027-11-10', because: 'a year after the tenancy started' });
    // Rent on the 31st: the last day of a short month.
    expect(rentIncrease({ tenancy: { start_on: '2020-01-31', rent_due_day: 31 }, noticeOn: '2026-12-10' }).earliest).toBe('2027-02-28');
    const weekly = rentIncrease({ tenancy: { start_on: '2026-01-05', rent_frequency: 'weekly' }, noticeOn: '2026-06-01' }).earliest;
    expect(weekly).toBe('2027-01-11');
    expect(new Date(weekly).getUTCDay()).toBe(1);
  });

  it('never gives a notice date that is too late, on any day', () => {
    for (let d = '2026-12-01'; d < '2028-03-05'; d = addDays(d, 1)) {
      expect(addMonths(noticeBy(d), 2) <= d).toBe(true);
      expect(addMonths(addDays(noticeBy(d), 4), 2) > d).toBe(true); // at most three days early, at month ends
    }
  });

  it('extends a pet answer only when more information was asked for in time', () => {
    expect(petReplyBy({ asked_on: '2026-12-01' })).toBe('2026-12-29');
    expect(petReplyBy({ asked_on: '2026-12-01', info_asked_on: '2026-12-20' })).toBe(null);
    expect(petReplyBy({ asked_on: '2026-12-01', info_asked_on: '2026-12-20', info_given_on: '2026-12-28' })).toBe('2027-01-04');
    expect(petReplyBy({ asked_on: '2026-12-01', info_asked_on: '2026-12-05', info_given_on: '2026-12-06' })).toBe('2026-12-29');
    expect(petReplyBy({ asked_on: '2026-12-01', info_asked_on: '2026-12-30' })).toBe('2026-12-29');
  });

  it('protects the first year for selling, and shows when it can be let again', () => {
    const sell = { months: 4, protectedMonths: 12, relet: true };
    expect(groundDates(sell, { noticeOn: '2026-12-22', startOn: '2020-01-01' })).toMatchObject({ ends: '2027-04-22', relet: '2028-04-22' });
    expect(groundDates(sell, { noticeOn: '2026-12-22', startOn: '2026-11-01' }).ends).toBe('2027-11-01');
    expect(groundDates({ days: 28 }, { noticeOn: '2026-12-22' }).ends).toBe('2027-01-19');
  });

  it('knows where a property stands with the register', () => {
    const register = { regions: [{ region: 'Yorkshire and The Humber', opens: '2027-04-15', deadline: '2027-07-14' }] };
    const at = (on, more = {}) => registerState({ region: 'Yorkshire and The Humber', isLet: true, register, on, ...more }).state;
    expect([at('2027-04-14'), at('2027-04-15'), at('2027-07-14'), at('2027-07-15')]).toEqual(['soon', 'open', 'open', 'late']);
    expect(at('2027-05-01', { isLet: false })).toBe('not_let');
    expect(at('2027-05-01', { region: null })).toBe('no_region');
    expect(at('2027-05-01', { registration: { registered_on: '2027-04-20' } })).toBe('details');
  });
});

describe('in the app', () => {
  let app, db, co, house, flat, tenancy, agent;
  const now = new Date().toISOString().slice(0, 10);
  const call = async (method, url, payload, headers) => {
    const res = await app.inject({ method, url, payload, headers });
    return { status: res.statusCode, body: res.json() };
  };
  const post = async (url, payload) => (await call('POST', url, payload)).body;
  const fetchImpl = async (url) => {
    const region = String(url).includes('B12') ? 'West Midlands' : 'North West';
    return new Response(JSON.stringify({ result: { region, country: 'England' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'law-')), fetchImpl, agent: { notify: null, askAi: null, env: {} } });
    co = await post('/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' });
    agent = await post('/api/contacts', { name: 'Sam Agent', kind: 'Letting agent', email: 'sam@agent.example' });
    house = await post('/api/properties', { name: '12 Sample Street', entity_id: co.id, postcode: 'B12 9AA', status: 'let', letting_agent_id: agent.id });
    flat = await post('/api/properties', { name: 'Flat 1', entity_id: co.id, postcode: 'M1 1AA', status: 'void' });
    await post('/api/properties', { name: 'Holiday flat', entity_id: co.id, postcode: 'B12 9AB', status: 'let', strategy: 'sa' });
    await post('/api/properties', { name: 'Welsh house', entity_id: co.id, postcode: 'B12 9AC', status: 'let', nation: 'wales' });
    tenancy = await post('/api/tenancies', { property_id: house.id, status: 'periodic', start_on: '2024-03-10', rent: 800, rent_due_day: 10, tenants: ['A Tenant'] });
  });
  afterAll(async () => { await app.close(); await db.close(); });
  const due = async (on) => (await dueItems(db, { access: FULL_ACCESS, now: new Date(`${on}T12:00:00Z`) })).filter((i) => i.type === 'rental_rule');

  it('finds the region, the deadline and the fee', async () => {
    const { body } = await call('GET', '/api/rental-rules');
    expect(body.properties.map((p) => p.name)).toEqual(['12 Sample Street', 'Flat 1']);
    expect(body.properties[0]).toMatchObject({ region: 'West Midlands', deadline: '2027-03-14' });
    expect(body.properties[1]).toMatchObject({ region: 'North West', state: 'not_let' });
    expect(body.tenancies[0].terms).toMatchObject({ due: '2026-05-31' });
    expect((await due('2026-12-22')).find((i) => i.key.startsWith('rules_register'))).toMatchObject({ due_on: '2027-03-14', alert: false });
    expect((await due('2027-03-01')).find((i) => i.key.startsWith('rules_register')).alert).toBe(true);
    // The old vague check is gone.
    expect((await call('GET', '/api/config/settings')).body.compliance_rules.some((r) => r.key === 'prs_database')).toBe(false);
  });

  it('records a registration, then asks for the details, then the renewal', async () => {
    expect((await call('PUT', `/api/rental-rules/register/${house.id}`, { number: 'nonsense', registered_on: '2026-12-20' })).status).toBe(400);
    await call('PUT', `/api/rental-rules/register/${house.id}`, { number: 'p-ab12-cd34', registered_on: '2026-12-20' });
    expect((await due('2026-12-22')).find((i) => i.key.startsWith('rules_details'))).toMatchObject({ due_on: '2027-01-17' });
    await call('PUT', `/api/rental-rules/register/${house.id}`, { number: 'P-AB12-CD34', registered_on: '2026-12-20', details_on: '2026-12-21' });
    expect((await due('2026-12-22')).some((i) => /register|details/.test(i.key))).toBe(false);
    expect((await due('2027-12-01')).find((i) => i.key.startsWith('rules_renew'))).toMatchObject({ due_on: '2027-12-20' });
    // A second property doesn't move the shared date.
    await call('PUT', `/api/rental-rules/register/${flat.id}`, { registered_on: '2027-02-01' });
    expect((await call('GET', '/api/rental-rules')).body.properties[1].renews_on).toBe('2027-12-20');
  });

  it('plans a rent increase, drafts it for the agent, and updates the rent only once it starts', async () => {
    const early = await call('POST', '/api/rental-rules/requests', { kind: 'rent', tenancy_id: tenancy.id, rent: 850, starts_on: addDays(now, 10) });
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/can’t start before/);
    const plan = await post('/api/rental-rules/requests', { kind: 'rent', tenancy_id: tenancy.id, rent: 850 });
    expect(plan.data).toMatchObject({ from: 800, rent: 850 });
    expect((await call('POST', '/api/rental-rules/requests', { kind: 'rent', tenancy_id: tenancy.id, rent: 900 })).status).toBe(400);
    const mail = await post(`/api/rental-rules/requests/${plan.id}/draft`, {});
    expect(mail).toMatchObject({ status: 'pending', kind: 'email' });
    expect(mail.payload.body).toContain('£800 a month to £850 a month');
    expect(mail.payload.body).not.toMatch(/\{\{/);
    expect((await call('POST', `/api/rental-rules/requests/${plan.id}/draft`, {})).status).toBe(400);
    expect((await call('POST', `/api/rental-rules/requests/${plan.id}/start`, {})).status).toBe(400);
    expect((await call('GET', `/api/tenancies/${tenancy.id}`)).body.rent).toBe(800);
    // Three months on, the notice having been given in time.
    await db.query("UPDATE tenancy_requests SET data = data || $2 WHERE id = $1", [plan.id, JSON.stringify({ given_on: addDays(now, -100), starts_on: addDays(now, -5) })]);
    expect((await due(now)).find((i) => i.record_id === plan.id).title).toBe('New rent has started · 12 Sample Street');
    expect((await call('POST', `/api/rental-rules/requests/${plan.id}/start`, {})).status).toBe(200);
    expect((await call('GET', `/api/tenancies/${tenancy.id}`)).body.rent).toBe(850);
    // And not again for a year.
    const t = (await call('GET', '/api/rental-rules')).body.tenancies[0];
    expect(t.next_increase.earliest >= addMonths(addDays(now, -5), 12)).toBe(true);
  });

  it('counts down a pet request and needs a reason to refuse', async () => {
    const pet = await post('/api/rental-rules/requests', { kind: 'pet', tenancy_id: tenancy.id, pet: 'a small dog', asked_on: addDays(now, -20) });
    expect((await due(now)).find((i) => i.record_id === pet.id)).toMatchObject({ due_on: addDays(now, 8), alert: true });
    expect((await call('PATCH', `/api/rental-rules/requests/${pet.id}`, { answer: 'no' })).status).toBe(400);
    await call('PATCH', `/api/rental-rules/requests/${pet.id}`, { answer: 'no', reason: 'The building lease bans dogs.' });
    expect((await post(`/api/rental-rules/requests/${pet.id}/draft`, {})).payload.body).toContain('The reason is: The building lease bans dogs.');
    const done = await call('PATCH', `/api/rental-rules/requests/${pet.id}`, { answered_on: now });
    expect(done.body.status).toBe('done');
    expect((await due(now)).some((i) => i.record_id === pet.id)).toBe(false);
  });

  it('asks once about papers, however many tenancies', async () => {
    await post('/api/tenancies', { property_id: flat.id, status: 'periodic', start_on: '2026-08-01', rent: 500 });
    const item = (await due(now)).filter((i) => i.key.startsWith('rules_terms'));
    expect(item).toHaveLength(1);
    expect(item[0].title).toBe('Check 2 tenants have their rental terms');
    const list = (await call('GET', '/api/rental-rules')).body.tenancies.map((t) => t.id);
    await post('/api/rental-rules/terms', { tenancy_ids: list, given_on: '2026-05-20' });
    expect((await due(now)).some((i) => i.key.startsWith('rules_terms'))).toBe(false);
  });

  it('no longer warns about fixed terms in England, but does in Wales', async () => {
    const wales = (await call('GET', '/api/properties', undefined)).body.find((p) => p.nation === 'wales');
    for (const id of [house.id, wales.id]) await post('/api/tenancies', { property_id: id, status: 'current', start_on: '2026-01-01', fixed_term_end: addDays(now, 20), rent: 1 });
    const terms = (await dueItems(db, { access: FULL_ACCESS })).filter((i) => /Fixed term/.test(i.title));
    expect(terms.map((i) => i.title)).toEqual(['Fixed term ending · Welsh house']);
  });

  it('keeps each member to their own properties', async () => {
    const other = await post('/api/entities', { name: 'Someone Else Ltd', kind: 'ltd_company' });
    const headers = { authorization: `Bearer ${(await call('POST', '/api/auth/setup', { email: 'o@home.example', name: 'O', password: 'long enough pass 1' })).body.token}` };
    const made = await call('POST', '/api/users', { email: 'm@home.example', name: 'M', password: 'long enough pass 1', role: 'member', access: [{ entity_id: other.id, level: 'write' }] }, headers);
    expect(made.status).toBeLessThan(300);
    const mine = { authorization: `Bearer ${(await call('POST', '/api/auth/login', { email: 'm@home.example', password: 'long enough pass 1' })).body.token}` };
    expect((await call('GET', '/api/rental-rules', undefined, mine)).body.properties).toEqual([]);
    expect((await call('GET', `/api/rental-rules?property_id=${house.id}`, undefined, mine)).status).toBe(403);
    expect((await call('GET', `/api/rental-rules?entity_id=${co.id}`, undefined, mine)).body.tenancies).toEqual([]);
    expect((await call('PUT', `/api/rental-rules/register/${house.id}`, {}, mine)).status).toBe(403);
    expect((await call('PUT', `/api/rental-rules/landlord/${co.id}`, {}, mine)).status).toBe(403);
    expect((await call('POST', '/api/rental-rules/requests', { kind: 'pet', tenancy_id: tenancy.id }, mine)).status).toBe(403);
    expect((await call('POST', '/api/rental-rules/terms', { tenancy_ids: [tenancy.id], given_on: now }, mine)).status).toBe(403);
  });
});
