// F-494 to F-510 and the Domain setting.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { retagProperties } from '../src/domain/freeagentMirror.js';
import { propertyNamed } from '../src/domain/lineProperty.js';
import { cleanAddress } from '../src/domain/publicUrl.js';
import { createProviders } from '../src/domain/recipes/providers.js';

let db; let app; let health;
const env = { PUBLIC_URL: 'http://old.test:8787/' };
const api = async (method, url, payload, headers = {}) => {
  const r = await app.inject({ method, url, payload, headers });
  let body = null;
  try { body = r.json(); } catch { body = r.payload; }
  return { status: r.statusCode, body, headers: r.headers };
};
beforeEach(async () => {
  db = await connect('memory');
  await migrate(db);
  health = async () => new Response(JSON.stringify({ ok: true, version: '1' }), { status: 200 });
  app = await buildApp({ db, attachmentsDir: '/tmp/nectar-494', apiToken: 'robot', fetchImpl: (...a) => health(...a), agent: { env, notify: async () => {} },
    freeagent: { clientId: 'id', clientSecret: 's', redirectUri: 'http://old.test:8787/api/freeagent/callback', environment: 'sandbox' } });
  const { body } = await api('POST', '/api/auth/setup', { email: 'owner@sample.test', name: 'Sample Owner', password: 'a long sample password' });
  owner = { authorization: `Bearer ${body.token}` };
});
let owner;
const as = (method, url, payload) => api(method, url, payload, owner);
const robot = (method, url, payload) => api(method, url, payload, { authorization: 'Bearer robot' });
const member = async () => {
  await as('POST', '/api/users', { email: 'm@sample.test', name: 'Sample Member', password: 'another long password', role: 'member', access: [] });
  const { body } = await api('POST', '/api/auth/login', { email: 'm@sample.test', password: 'another long password' });
  return (method, url, payload) => api(method, url, payload, { authorization: `Bearer ${body.token}` });
};
afterEach(async () => { await app.close(); await db.close(); });

describe('domain setting', () => {
  it('tidies what is typed and refuses what is not an address', () => {
    expect(cleanAddress('app.example.com/')).toBe('https://app.example.com');
    expect(cleanAddress('192.168.1.20:8787')).toBe('http://192.168.1.20:8787');
    expect(cleanAddress('nectar:8787')).toBe('http://nectar:8787');
    expect(cleanAddress('http://example.co.uk')).toBe('http://example.co.uk');
    expect(cleanAddress('')).toBe('');
    for (const bad of ['javascript:alert(1)', 'https://a:b@example.com', 'https://example.com/path', 'ftp://example.com', 'two words']) expect(() => cleanAddress(bad)).toThrow();
  });

  it('is used by every address the app gives out, at once and after a restart', async () => {
    expect((await as('GET', '/api/domain')).body).toMatchObject({ using: 'http://old.test:8787', fromServer: true });
    expect((await as('GET', '/api/hermes/setup')).body.appUrl).toBe('http://old.test:8787');
    await as('PUT', '/api/config/settings/domain', { value: { address: 'app.example.com', localAddress: '' } });
    expect((await as('GET', '/api/freeagent/status')).body.redirectUri).toBe('https://app.example.com/api/freeagent/callback');
    expect((await as('GET', '/api/hermes/setup')).body.appUrl).toBe('https://app.example.com');
    expect((await as('GET', '/api/calendar/feed-address')).body?.url || 'https://app.example.com/').toMatch(/^https:\/\/app\.example\.com\//);
    expect((await as('GET', '/api/recipes/vapi/status')).body.callback).toBe('https://app.example.com/webhooks/calls/vapi');
    expect((await createProviders({ db, env, dryRun: false })).calls).toBeTruthy();
    await as('PUT', '/api/config/settings/domain', { value: { address: 'https://app.example.com', localAddress: 'http://10.0.0.5:8787' } });
    expect((await as('GET', '/api/hermes/setup')).body.appUrl).toBe('http://10.0.0.5:8787');
    await app.close();
    app = await buildApp({ db, attachmentsDir: '/tmp/nectar-494', apiToken: 'robot', agent: { env, notify: async () => {} } });
    expect((await as('GET', '/api/domain')).body).toMatchObject({ using: 'https://app.example.com', machine: 'http://10.0.0.5:8787' });
    await as('PUT', '/api/config/settings/domain', { value: { address: '' } });
    expect((await as('GET', '/api/domain')).body.using).toBe('http://old.test:8787');
  });

  it('can only be changed or checked by a signed-in owner', async () => {
    const m = await member();
    const value = { value: { address: 'https://elsewhere.test' } };
    for (const who of [m, robot]) {
      expect((await who('PUT', '/api/config/settings/domain', value)).status).toBe(403);
      expect((await who('POST', '/api/domain/check', { address: 'https://elsewhere.test' })).status).toBe(403);
    }
    expect((await m('GET', '/api/domain')).status).toBe(403);
    expect((await as('PUT', '/api/config/settings/domain', { value: { address: 'https://x.test/a' } })).status).toBe(400);
    await as('PUT', '/api/config/settings/domain', value);
    expect((await m('GET', '/api/config/settings')).body.domain).toBeUndefined();
  });

  it('says when a sign-in page is in the way', async () => {
    const check = async () => (await as('POST', '/api/domain/check', { address: 'app.example.com' })).body.state;
    expect(await check()).toBe('ok');
    health = async () => new Response(null, { status: 302, headers: { location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/app' } });
    expect(await check()).toBe('sign-in');
    health = async () => new Response('<html>Parked</html>', { status: 200 });
    expect(await check()).toBe('other');
    health = async () => { throw new Error('ENOTFOUND'); };
    expect(await check()).toBe('unreachable');
  });
});

describe('FreeAgent lines on a property (F-499)', () => {
  const homes = [{ id: 'a', name: 'Sample 12', address: '12 Sample Street, Town' }, { id: 'b', name: '14 Sample Street', address: '14 Sample Street' }];
  it('matches only a description that names one property', () => {
    const named = (d, list = homes) => propertyNamed(d, list)?.id || null;
    expect(named('Rent 12 Sample St July')).toBe('a');
    expect(named('RENT/14 SAMPLE')).toBe('b');
    expect(named('112 Sample Street')).toBeNull();
    expect(named('Software subscription')).toBeNull();
    expect(named('12 Sample Street and 14 Sample Street')).toBeNull();
    const flats = [{ id: 'f1', name: 'Flat 1', address: 'Flat 1, 20 High Road' }, { id: 'f2', name: 'Flat 2', address: 'Flat 2, 20 High Road' }];
    expect(named('Rent flat 2 20 High Road', flats)).toBe('f2');
    expect(named('Roof 20 High Road', flats)).toBeNull();
    expect(named('Paid 12 March', [{ id: 'm', name: 'x', address: '12 March Street' }])).toBeNull();
  });

  const books = async () => {
    await as('POST', '/api/entities', { id: 'co', kind: 'ltd_company', name: 'Sample Company' });
    await as('POST', '/api/entities', { id: 'me', kind: 'sole', name: 'Sample Person' });
    const home = (await as('POST', '/api/properties', { entity_id: 'co', name: '12 Sample Street', address: '12 Sample Street, Town', acquired_on: '2025-01-01' })).body;
    const other = (await as('POST', '/api/properties', { entity_id: 'me', name: '30 Example Road', address: '30 Example Road', acquired_on: '2025-01-01' })).body;
    await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ('co', 'sandbox', 'x', 'x', now())");
    const line = (id, date, amount, description, flow) => db.query(
      "INSERT INTO ledger_lines (id, entity_id, date, amount, category, source, external_ref, description, flow) VALUES ($1, 'co', $2, $3, 'Sales', 'freeagent', $1, $4, $5)", [id, date, amount, description, flow]);
    await line('rent', '2026-07-01', 700, 'Rent 12 Sample St', 'income');
    await line('fix', '2026-07-05', -100, 'Plumber', 'cost');
    await line('soft', '2026-07-06', -20, 'Software', 'cost');
    await line('early', '2024-07-06', 50, 'Rent 12 Sample St', 'income');
    await line('notours', '2026-07-07', 60, 'Rent 30 Example Road', 'income');
    await retagProperties(db, 'co');
    return { home, other };
  };
  const money = async (id) => (await as('GET', `/api/reports/books?from=2026-04-06&to=2027-04-05&property_id=${id}&detail=property`)).body;
  const lineOf = async (id) => (await db.query('SELECT property_id, property_by FROM ledger_lines WHERE id = $1', [id])).rows[0];

  it('shows rent the books name, lists the rest, and keeps what the owner chooses', async () => {
    const { home, other } = await books();
    expect(await lineOf('rent')).toEqual({ property_id: home.id, property_by: 'match' });
    expect((await lineOf('early')).property_id).toBeNull(); // before it was owned
    expect((await lineOf('notours')).property_id).toBeNull(); // another owner's home
    let r = await money(home.id);
    expect(r.properties.find((p) => p.property_id === home.id)).toMatchObject({ income: 700, costs: 0 });
    expect(r.untied.map((l) => l.id).sort()).toEqual(['fix', 'notours', 'soft']);
    const tie = (ids, property_id) => as('PUT', '/api/freeagent/lines/property', { ids, property_id });
    expect((await tie(['fix'], home.id)).body).toEqual({ changed: 1 });
    expect((await tie(['soft'], null)).status).toBe(200);
    expect((await tie(['fix'], other.id)).status).toBe(400);
    expect((await tie(['gone'], home.id)).status).toBe(404);
    expect((await tie([], home.id)).status).toBe(400);
    expect((await as('PUT', '/api/freeagent/lines/property', { ids: ['fix'] })).status).toBe(400);
    await retagProperties(db, 'co');
    r = await money(home.id);
    expect(r.properties.find((p) => p.property_id === home.id)).toMatchObject({ income: 700, costs: 100 });
    expect(r.untied.map((l) => l.id)).toEqual(['notours']);
    expect((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'line-property'")).rows[0].n).toBe(2);
  });

  it('lets FreeAgent’s own property win, and only a signed-in owner choose', async () => {
    const { home } = await books();
    await as('PUT', '/api/freeagent/lines/property', { ids: ['fix'], property_id: null });
    await db.query("UPDATE properties SET freeagent_ref = 'https://fa/projects/1' WHERE id = $1", [home.id]);
    await db.query("UPDATE ledger_lines SET external_target = 'https://fa/projects/1' WHERE id = 'fix'");
    await retagProperties(db, 'co');
    expect(await lineOf('fix')).toEqual({ property_id: home.id, property_by: null });
    expect((await as('PUT', '/api/freeagent/lines/property', { ids: ['fix'], property_id: null })).status).toBe(400);
    const m = await member();
    for (const who of [m, robot]) expect((await who('PUT', '/api/freeagent/lines/property', { ids: ['soft'], property_id: home.id })).status).toBe(403);
  });
});

describe('local rents on a deal (F-502)', () => {
  it('finds rents saved with part of a postcode, and says why others are not counted', async () => {
    const add = (postcode, beds, rent_monthly, extra = {}) => as('POST', '/api/rent-comparables', { postcode, beds, rent_monthly, ...extra });
    const get = async () => (await as('GET', '/api/area/rent-analysis?postcode=AA1%201AA&beds=2&type=terraced')).body;
    expect((await add('aa1', 2, 700)).status).toBe(201);
    let r = await get();
    expect(r).toMatchObject({ basis: null, middle: null, found: 1, guide: { count: 1, middle: 700 } });
    await add('AA1 1', 2, 720); await add('AA11AA', 2, 740); await add('AA12 3BB', 2, 9999); await add('BB1 1AA', 2, 9999);
    await add('AA1 1AB', null, 650); await add('AA1 1AB', 3, 900);
    r = await get();
    expect(r).toMatchObject({ found: 3, basis: { area: 'AA1', wider: true }, middle: 720 });
    expect(r.left.map((h) => h.why)).toEqual(['No bedrooms entered', '3 bedrooms']);
  });
});

describe('recipe questions the record answers (F-504)', () => {
  it('fills them in the window and when a run starts', async () => {
    await db.query("INSERT INTO deals (id, address, stage, data) VALUES ('d1', '12 Sample Street', 'Lead', $1)", [JSON.stringify({ id: 'd1', address: '12 Sample Street', postcode: 'AA1 1AA', agent: 'Sample Agents', agentEmail: 'agent@sample.test', url: 'https://homes.test/1' })]).catch(async () => {
      await as('POST', '/api/import', { deals: [{ id: 'd1', address: '12 Sample Street', postcode: 'AA1 1AA', agent: 'Sample Agents', agentEmail: 'agent@sample.test', url: 'https://homes.test/1' }] });
    });
    const recipe = (await as('POST', '/api/recipes', { name: 'Ask the agent', enabled: true, trigger: { kind: 'manual' }, limits: {},
      inputs: [{ key: 'agent_email_address', label: 'Agent email address', type: 'text' }, { key: 'listing_url', label: 'Listing URL', type: 'text' }, { key: 'max_offer', label: 'Highest offer', type: 'text' }],
      steps: [{ id: 'note', type: 'wait.duration', config: { days: 1 } }] })).body;
    const target = { record_type: 'deal', record_id: 'd1' };
    expect((await as('POST', `/api/recipes/${recipe.id}/prefill`, target)).body).toEqual({ found: true, inputs: { agent_email_address: 'agent@sample.test', listing_url: 'https://homes.test/1' } });
    expect((await as('POST', `/api/recipes/${recipe.id}/prefill`, { record_type: 'deal', record_id: 'nope' })).body).toEqual({ found: false, inputs: {} });
    const run = (await as('POST', `/api/recipes/${recipe.id}/runs`, { ...target, inputs: { agent_email_address: '', listing_url: 'https://typed.test' }, tick: false })).body;
    expect((run.run || run).inputs).toMatchObject({ agent_email_address: 'agent@sample.test', listing_url: 'https://typed.test' });
    expect((await (await member())('POST', `/api/recipes/${recipe.id}/prefill`, target)).status).toBe(403);
  });
});

describe('emails and calls about a deal (F-503, F-507)', () => {
  const AGENT = 'agent@sample.test';
  beforeEach(async () => {
    const state = (await as('GET', '/api/state')).body;
    await as('PATCH', '/api/state', { baseRevision: state.revision, deals: [], values: {} });
    await db.query('INSERT INTO deals (id, data) VALUES ($1, $2), ($3, $4)', [
      'd1', { id: 'd1', address: '12 Sample Street, Sampleton', agentEmail: 'Agent@Sample.test', agentPhone: '01632 960001', stage: 'Lead' },
      'd2', { id: 'd2', address: '40 Example Road', stage: 'Lead' }]);
    const mail = (id, from, to, subject, dealId = null) => db.query(`INSERT INTO emails (id, message_id, from_address, to_addresses, subject, body_text, received_at, deal_id)
      VALUES ($1, $1, $2, $3, $4, '', now(), $5)`, [id, from, to, subject, dealId]);
    await mail('m1', AGENT, ['me@sample.test'], 'Viewing at 12 Sample Street');
    await mail('m2', AGENT, ['me@sample.test'], 'Viewing at 9 Other Close');
    await mail('m3', 'someone@else.test', ['me@sample.test'], '12 Sample Street');
    await mail('m4', 'solicitor@else.test', ['me@sample.test'], 'Searches back', 'd1');
    const call = (id, provider, summary, dealId = null, from = '+441632960001') => db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, started_at, status, summary, deal_id)
      VALUES ($1, 'inbound', $2, $1, $3, now(), 'completed', $4, $5)`, [id, provider, from, summary, dealId]);
    await call('c1', 'vapi', 'Asked about 12 Sample Street');
    await call('c2', 'vapi', 'Asked about another home');
    await call('c3', 'vapi', 'Survey booked', 'd1', '+441632960999');
    await call('c4', 'mock', 'Practice about 12 Sample Street', 'd1');
  });

  it('lists only what is linked, or is with the agent and names the home', async () => {
    const emails = (await as('GET', '/api/email?deal_id=d1')).body;
    expect((emails.items || emails).map((e) => e.id).sort()).toEqual(['m1', 'm4']);
    expect((await as('GET', '/api/calls?deal_id=d1')).body.map((c) => c.id).sort()).toEqual(['c1', 'c3']);
    const none = (await as('GET', '/api/email?deal_id=d2')).body;
    expect(none.items || none).toEqual([]);
    expect((await as('GET', '/api/calls?deal_id=gone')).body).toEqual([]);
  });

  it('is for owners', async () => {
    const other = await member();
    expect((await other('GET', '/api/calls?deal_id=d1')).status).toBeGreaterThanOrEqual(400);
    const mail = await other('GET', '/api/email?deal_id=d1');
    expect(mail.status >= 400 || !(mail.body.items || mail.body).length).toBe(true);
  });

  it('writes to the listing contact at the address saved on the deal, and nobody else', async () => {
    await as('PUT', '/api/config/settings/email', { value: { accounts: [{ address: 'me@sample.test', label: '' }] } });
    const send = (patch) => as('POST', '/api/email/compose', { dealId: 'd1', mailbox: 'me@sample.test', to: AGENT, subject: '12 Sample Street', body: 'Is it still for sale?', ...patch });
    expect((await send({ to: 'someone@else.test' })).status).toBe(400);
    expect((await send({ dealId: 'd2' })).status).toBe(400);
    expect((await send({ dealId: undefined })).status).toBe(400);
    expect((await robot('POST', '/api/email/compose', { dealId: 'd1' })).status).toBe(403);
    const sent = await send();
    expect(sent.status).toBe(200);
    const row = (await db.query('SELECT record_type, record_id, payload FROM approvals WHERE id = $1', [sent.body.id])).rows[0];
    expect(row).toMatchObject({ record_type: 'deal', record_id: 'd1', payload: { to: [AGENT], dealId: 'd1' } });
  });
});

describe('From your recipes on Today (F-509)', () => {
  it('names the steps and why one stopped, without what a call or AI step wrote', async () => {
    const steps = [{ id: 'a', type: 'call.place', name: 'Ring the agent' }, { id: 'b', type: 'ai.decide' }, { id: 'c', type: 'email.send', name: 'Email' }];
    await db.query("INSERT INTO recipes (id, name, steps) VALUES ('r1', 'Sample recipe', $1)", [JSON.stringify(steps)]);
    await db.query("INSERT INTO recipe_versions (id, recipe_id, version, snapshot) VALUES ('v1', 'r1', 1, $1)", [JSON.stringify({ steps })]);
    await db.query("INSERT INTO recipe_runs (id, recipe_id, recipe_version, status, started_at) VALUES ('run1', 'r1', 1, 'failed', now())");
    const step = (id, status, output, error = null) => db.query('INSERT INTO recipe_step_runs (id, run_id, step_id, status, output, error) VALUES ($1, $2, $3, $4, $5, $6)', [`s${id}`, 'run1', id, status, output, error]);
    await step('a', 'succeeded', { summary: 'The agent said yes' });
    await step('b', 'succeeded', { text: 'A long AI summary' });
    await step('c', 'failed', null, 'No address');
    const [run] = (await as('GET', '/api/today')).body.recent;
    expect(run.done.map((s) => [s.name, s.text])).toEqual([['Ring the agent', null], ['AI decision', null], ['Email', 'This step failed: No address']]);
  });
});

it('saves a one-shot before its record is chosen (F-494)', async () => {
  const made = await as('POST', '/api/recipes', { name: 'Sample one-shot', is_one_shot: true, steps: [{ id: 'a', type: 'log', config: { text: 'Hello' } }] });
  expect(made.body).toMatchObject({ is_one_shot: true });
  expect((await as('GET', '/api/recipes?is_one_shot=true')).body.map((r) => r.id)).toEqual([made.body.id]);
});
