// FreeAgent invoices and P&L per entity, maintenance from email, the receiving address, withdrawn
// approvals and starred contact fields. FreeAgent is faked.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { invoiceTotal } from '../src/domain/invoices.js';
import { maintenanceHits, receivedBy } from '../src/domain/email.js';

const CFG = { clientId: 'cid', clientSecret: 'cs', redirectUri: 'http://localhost/api/freeagent/callback', environment: 'sandbox' };
const BASE = 'https://api.sandbox.freeagent.com';
let db;
let app;
let joint;
let company;
let oak;
let elm;
let nextToken;
const posted = [];
const faContacts = { 'tok-co': [{ url: `${BASE}/v2/contacts/1`, organisation_name: 'Tenant Co', email: 'pay@tenant.example' }], 'tok-joint': [] };
const faInvoices = { 'tok-co': [], 'tok-joint': [] };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
async function fakeFetch(url, init = {}) {
  const u = new URL(url);
  if (u.pathname === '/v2/token_endpoint') return json({ access_token: nextToken, refresh_token: `r-${nextToken}`, expires_in: 3600 });
  const tok = String(init.headers?.authorization || '').replace('Bearer ', '');
  if (!faContacts[tok]) return json({}, 401);
  const method = init.method || 'GET';
  if (u.pathname === '/v2/company') return json({ company: { name: tok === 'tok-co' ? 'Company B Ltd' : 'Joint A', type: 'UkLimitedCompany', subdomain: tok } });
  if (u.pathname === '/v2/contacts' && method === 'GET') return json({ contacts: faContacts[tok] });
  if (u.pathname === '/v2/contacts' && method === 'POST') {
    const c = { ...JSON.parse(init.body).contact, url: `${BASE}/v2/contacts/${faContacts[tok].length + 10}` };
    faContacts[tok].push(c);
    return new Response(JSON.stringify({ contact: c }), { status: 201, headers: { location: c.url } });
  }
  if (u.pathname === '/v2/invoices' && method === 'POST') {
    const body = JSON.parse(init.body).invoice;
    posted.push({ tok, body });
    const total = body.invoice_items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0);
    const inv = { ...body, url: `${BASE}/v2/invoices/${100 + posted.length}`, status: 'Draft', reference: `INV-${posted.length}`, total_value: String(total), due_value: String(total) };
    faInvoices[tok].push(inv);
    return json({ invoice: inv }, 201);
  }
  if (u.pathname === '/v2/invoices') return json({ invoices: faInvoices[tok] });
  const tr = u.pathname.match(/^\/v2\/invoices\/(\d+)\/transitions\/mark_as_sent$/);
  if (tr && method === 'PUT') {
    const inv = faInvoices[tok].find((x) => x.url.endsWith(`/${tr[1]}`));
    inv.status = 'Open';
    return json({});
  }
  const one = u.pathname.match(/^\/v2\/invoices\/(\d+)$/);
  if (one) return json({ invoice: faInvoices[tok].find((x) => x.url.endsWith(`/${one[1]}`)) });
  if (u.pathname === '/v2/accounting/profit_and_loss/summary') {
    return json({ profit_and_loss_summary: { from: u.searchParams.get('from_date'), to: u.searchParams.get('to_date'), income: tok === 'tok-co' ? '9600' : '1', expenses: '2400', operating_profit: '7200', less: [{ title: 'Corp. Tax', total: '0' }], retained_profit: '7200' } });
  }
  return json({}, 404);
}

const call = async (method, url, payload, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body && res.headers['content-type']?.includes('json') ? JSON.parse(res.body) : res.body };
};
async function connect(entityId, token) {
  nextToken = token;
  const { body } = await call('POST', '/api/freeagent/connect', { entity_id: entityId });
  await call('GET', `/api/freeagent/callback?code=x&state=${new URL(body.url).searchParams.get('state')}`);
}

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), freeagent: CFG, fetchImpl: fakeFetch, statementAi: null, apiToken: 'auto', agent: { notify: null, askAi: null } });
  const auth = { authorization: 'Bearer auto' };
  const post = async (url, body) => (await call('POST', url, body, auth)).body;
  joint = await post('/api/entities', { name: 'Joint A', kind: 'joint' });
  company = await post('/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' });
  oak = await post('/api/properties', { entity_id: joint.id, name: '12 Oak Street', postcode: 'AB1 2CD', acquired_on: '2020-01-01' });
  elm = await post('/api/properties', { entity_id: company.id, name: '7 Elm Road', postcode: 'CD3 4EF', acquired_on: '2020-01-01' });
  app.authHeaders = auth;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

// Owner calls go with the automation token except where a person is needed; a signed-in owner is
// made below for those.
let ownerAuth;
const as = (h) => ({ get: (u) => call('GET', u, undefined, h), post: (u, b) => call('POST', u, b, h), patch: (u, b) => call('PATCH', u, b, h) });

describe('Invoices in FreeAgent', () => {
  it('adds up lines with VAT', () => {
    expect(invoiceTotal([{ item_type: 'Services', quantity: 2, price: 100, sales_tax_rate: 20 }, { item_type: 'Comment', quantity: 1, price: 999 }])).toBe(240);
  });

  it('connects both entities and needs a person to create invoices', async () => {
    const auto = as(app.authHeaders);
    // The automation token can connect (owner) but not raise invoices.
    nextToken = 'tok-co';
    const c1 = (await auto.post('/api/freeagent/connect', { entity_id: company.id })).body;
    await call('GET', `/api/freeagent/callback?code=x&state=${new URL(c1.url).searchParams.get('state')}`);
    const c2 = (await auto.post('/api/freeagent/connect', { entity_id: joint.id })).body;
    nextToken = 'tok-joint';
    await call('GET', `/api/freeagent/callback?code=x&state=${new URL(c2.url).searchParams.get('state')}`);
    const r = await auto.post('/api/freeagent/invoices', { property_id: elm.id, freeagent_contact: `${BASE}/v2/contacts/1`, items: [{ description: 'Rent', price: 800 }] });
    expect(r.status).toBe(403);
    // A signed-in owner can.
    await call('POST', '/api/auth/setup', { email: 'owner@example.com', name: 'Owner', password: 'correct horse battery' });
    const login = await call('POST', '/api/auth/login', { email: 'owner@example.com', password: 'correct horse battery' });
    ownerAuth = { authorization: `Bearer ${login.body.token}` };
  });

  it('lists FreeAgent contacts per entity', async () => {
    const r = await as(ownerAuth).get(`/api/freeagent/contacts?entity_id=${company.id}`);
    expect(r.body).toEqual([{ url: `${BASE}/v2/contacts/1`, name: 'Tenant Co', email: 'pay@tenant.example' }]);
  });

  it('raises a property invoice in the account of the entity that owns it', async () => {
    const r = await as(ownerAuth).post('/api/freeagent/invoices', {
      property_id: elm.id, freeagent_contact: `${BASE}/v2/contacts/1`, contact_name: 'Tenant Co', dated_on: '2026-12-01', payment_terms_in_days: 14,
      items: [{ description: 'Dilapidations', quantity: 2, price: 150 }],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ entity_id: company.id, property_id: elm.id, status: 'Draft', total_value: 300, contact_name: 'Tenant Co' });
    expect(posted.at(-1).tok).toBe('tok-co');
    expect(posted.at(-1).body).toMatchObject({ contact: `${BASE}/v2/contacts/1`, dated_on: '2026-12-01', payment_terms_in_days: 14 });
  });

  it('refuses a property from another entity, and an empty invoice', async () => {
    const o = as(ownerAuth);
    expect((await o.post('/api/freeagent/invoices', { entity_id: company.id, property_id: oak.id, freeagent_contact: 'x', items: [{ description: 'a', price: 1 }] })).status).toBe(400);
    expect((await o.post('/api/freeagent/invoices', { property_id: elm.id, freeagent_contact: 'x', items: [] })).status).toBe(400);
  });

  it('adds an app contact to FreeAgent when it is not there yet', async () => {
    const o = as(ownerAuth);
    const contact = (await o.post('/api/contacts', { name: 'Sam Tenant', email: 'sam@tenant2.example' })).body;
    const r = await o.post('/api/freeagent/invoices', { property_id: oak.id, contact_id: contact.id, items: [{ description: 'Key replacement', price: 40 }] });
    expect(r.status).toBe(201);
    expect(posted.at(-1).tok).toBe('tok-joint');
    expect(faContacts['tok-joint'][0]).toMatchObject({ first_name: 'Sam', last_name: 'Tenant', email: 'sam@tenant2.example' });
  });

  it('lists a property\'s invoices with a FreeAgent link, marks one sent and syncs', async () => {
    const o = as(ownerAuth);
    const list = (await o.get(`/api/freeagent/invoices?property_id=${elm.id}`)).body;
    expect(list).toHaveLength(1);
    expect(list[0].web_url).toBe('https://tok-co.sandbox.freeagent.com/invoices/101');
    const sent = await o.post(`/api/freeagent/invoices/${list[0].id}/mark-sent`, {});
    expect(sent.body.status).toBe('Open');
    faInvoices['tok-co'].push({ url: `${BASE}/v2/invoices/900`, contact: `${BASE}/v2/contacts/1`, dated_on: '2026-11-01', status: 'Paid', total_value: '50', due_value: '0' });
    const s = (await o.post(`/api/freeagent/${company.id}/invoices/sync`, {})).body;
    expect(s).toMatchObject({ invoices: 2, added: 1 });
    const all = (await o.get(`/api/freeagent/invoices?entity_id=${company.id}`)).body;
    expect(all.map((x) => x.status).sort()).toEqual(['Open', 'Paid']);
    // Link the imported one to a property of the same entity, not another's.
    const imported = all.find((x) => x.status === 'Paid');
    expect((await o.patch(`/api/freeagent/invoices/${imported.id}`, { property_id: oak.id })).status).toBe(400);
    expect((await o.patch(`/api/freeagent/invoices/${imported.id}`, { property_id: elm.id })).body.property_id).toBe(elm.id);
  });

  it('reads profit and loss from the selected entity\'s FreeAgent account', async () => {
    const r = await as(ownerAuth).get(`/api/freeagent/pnl?entity_id=${company.id}&from=2026-04-06&to=2027-04-05`);
    expect(r.body).toMatchObject({ entity_id: company.id, account: 'Company B Ltd', income: 9600, expenses: 2400, operating_profit: 7200, from: '2026-04-06' });
    const j = await as(ownerAuth).get(`/api/freeagent/pnl?entity_id=${joint.id}`);
    expect(j.body.income).toBe(1);
  });
});

describe('Email: maintenance, receiving address and approvals', () => {
  it('spots maintenance words as whole words', () => {
    expect(maintenanceHits('The boiler is LEAKING again', ['leaking', 'boiler', 'lock'])).toEqual(['leaking', 'boiler']);
    expect(maintenanceHits('Blocked sink, no hot water', ['no hot water', 'lock'])).toEqual(['no hot water']);
  });

  it('works out which of my addresses got it', () => {
    const own = ['me@home.example', 'josh@work.example'];
    expect(receivedBy({ to_addresses: ['other@x.example', 'josh@work.example'], cc_addresses: [] }, own)).toBe('josh@work.example');
    expect(receivedBy({ to_addresses: ['alias@x.example'], cc_addresses: [], mailbox: 'Box <me@home.example>' }, own)).toBe('me@home.example');
    expect(receivedBy({ direction: 'out', from_address: 'me@home.example' }, own)).toBe('me@home.example');
  });

  let emailId;
  it('flags it, shows the receiving address and starts a Maintenance project', async () => {
    const o = as(ownerAuth);
    const s = (await o.get('/api/config/settings')).body.email;
    await call('PUT', '/api/config/settings/email', { value: { ...s, autoDraft: false, ownAddresses: ['josh@work.example'], domains: [{ domain: 'agent.example', type: 'Letting agent' }] } }, ownerAuth);
    const r = await call('POST', '/api/email/intake', { message_id: 'mx1', from: 'Jo <jo@agent.example>', to: ['josh@work.example'], subject: 'Leak at 7 Elm Road', text: 'Tenant reports a leak under the sink.' }, app.authHeaders);
    emailId = r.body.id;
    expect(r.body.property_id).toBe(elm.id);
    const list = (await o.get('/api/email')).body;
    expect(list[0]).toMatchObject({ id: emailId, received_by: 'josh@work.example', maintenance: true });
    const d = (await o.get(`/api/email/${emailId}`)).body;
    expect(d.maintenance.words).toContain('leak');
    const m = await o.post(`/api/email/${emailId}/maintenance`, {});
    expect(m.status).toBe(201);
    expect(m.body.project).toMatchObject({ entity_id: company.id, property_id: elm.id, name: 'Leak at 7 Elm Road', template_id: 'tpl-maintenance-v1' });
    expect(m.body.project.data).toMatchObject({ type: 'maintenance', emailId });
    expect(m.body.tasks.length).toBeGreaterThan(3);
    expect((await o.get(`/api/email/${emailId}`)).body.maintenance.projects[0].id).toBe(m.body.project.id);
    // The agent's emails, for the property screen.
    expect((await o.get('/api/email?domain=agent.example')).body).toHaveLength(1);
    expect((await o.get(`/api/email?property_id=${oak.id}`)).body).toHaveLength(0);
  });

  it('proposes one maintenance project for a linked agent thread and reuses the job',async()=>{
    const o=as(ownerAuth);
    const {email}= (await o.get('/api/config/settings')).body;
    const agent=(await o.post('/api/email/'+emailId+'/contact',{})).body.contact_id;
    await db.query('UPDATE properties SET letting_agent_id=$1 WHERE id=$2',[agent,elm.id]);
    await call('PUT','/api/config/settings/email',{value:{...email,proposeMaintenance:true}},ownerAuth);
    const send=(message_id,thread_ref='repair1')=>call('POST','/api/email/intake',{message_id,thread_ref,mailbox:'work',
      from:'jo@agent.example',subject:'Repair at 7 Elm Road',text:'Roof leak at 7 Elm Road'},app.authHeaders);
    const first=await send('repairA');
    expect(first.body.proposed).toHaveLength(1);
    expect((await send('repairB')).body.proposed).toHaveLength(0);
    const approved=await o.post('/api/approvals/'+first.body.proposed[0]+'/decide',{decision:'approve'});
    expect(approved.body.status).toBe('done');
    const last=await send('repairC');
    expect(last.body.proposed).toHaveLength(0);
    const linkProject=approved.body.result.projectId;
    expect((await o.post('/api/email/'+last.body.id+'/maintenance',{})).body.project.id).toBe(linkProject);
    const fresh=await send('repairD','new-thread');
    expect(fresh.body.proposed).toHaveLength(0);
    const url='/api/email/'+fresh.body.id;
    expect((await o.get(url)).body.maintenance).toMatchObject({projects:[],suggestions:[{id:linkProject}]});
    expect((await call('PATCH',url,{linkProject:'wrong'},ownerAuth)).status).toBe(400);
    expect((await call('PATCH',url,{linkProject},ownerAuth)).body.maintenance.projects[0].id).toBe(linkProject);
    expect((await o.post(url+'/maintenance',{})).body.reused).toBe(true);
  });

  it('takes a suggested reply off the approval list once the email is done, and everything once ignored', async () => {
    const o = as(ownerAuth);
    const reply = (await o.post(`/api/email/${emailId}/drafts/blank`, {})).body;
    await o.patch(`/api/email/drafts/${reply.id}`, { body: 'Thanks' });
    const a = (await call('POST', '/api/approvals', { kind: 'email', title: 'Reply', record_type: 'email', record_id: emailId, payload: { action: 'send_email', draftId: reply.id } }, app.authHeaders)).body;
    const other = (await call('POST', '/api/approvals', { kind: 'other', title: 'File it', record_type: 'email', record_id: emailId, executor: 'app', payload: { action: 'file_document' } }, app.authHeaders)).body;
    await o.patch(`/api/email/${emailId}`, { status: 'done' });
    const status = async (id) => (await db.query('SELECT status FROM approvals WHERE id = $1', [id])).rows[0].status;
    expect(await status(a.id)).toBe('withdrawn');
    expect(await status(other.id)).toBe('pending');
    await o.patch(`/api/email/${emailId}`, { status: 'ignored' });
    expect(await status(other.id)).toBe('withdrawn');
    expect((await o.get('/api/approvals?status=pending')).body.filter((x) => x.record_id === emailId)).toHaveLength(0);
  });
});

describe('Starred contact fields', () => {
  it('stores the star on the field for everyone', async () => {
    const o = as(ownerAuth);
    const f = (await o.post('/api/field-definitions', { record_type: 'contact', key: 'gas_safe_no', label: 'Gas Safe number', type: 'text', starred: true })).body;
    expect(f.starred).toBe(true);
    expect((await o.patch(`/api/field-definitions/${f.id}`, { starred: false })).body.starred).toBe(false);
  });
});
