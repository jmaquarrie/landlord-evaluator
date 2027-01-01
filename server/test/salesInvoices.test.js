// Invoices sent by a person or an owner: numbers, issuing, the PDF, FreeAgent (faked) and the email that carries the file.
import { approvedToSend } from './approved.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { sendDirectGmail } from '../src/domain/googleDirect.js';

const CFG = { clientId: 'cid', clientSecret: 'cs', redirectUri: 'http://localhost/api/freeagent/callback', environment: 'sandbox' };
const BASE = 'https://api.sandbox.freeagent.com';
const FROM = 'sam@example.test';
let db;
let app;
let auth;
let company;
let landlord;
let sole;
let sam;
let jo;
let theirs;
let mine;
let nextToken;
let made = 0; // FreeAgent never uses an id twice
let down = null; // what FreeAgent does instead of taking an invoice
const books = { co: { type: 'UkLimitedCompany', contacts: [], invoices: [] }, land: { type: 'UkUnincorporatedLandlord', contacts: [], invoices: [], properties: [1, 2] } };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
async function fakeFetch(url, init = {}) {
  const u = new URL(url);
  if (u.pathname === '/v2/token_endpoint') return json({ access_token: nextToken, refresh_token: 'r', expires_in: 3600 });
  const book = books[String(init.headers?.authorization || '').replace('Bearer ', '')];
  if (!book) return json({}, 401);
  const body = init.method === 'POST' ? JSON.parse(init.body) : null;
  if (u.pathname === '/v2/company') return json({ company: { name: 'Books', type: book.type, subdomain: 'books' } });
  if (u.pathname === '/v2/properties') return json({ properties: (book.properties || []).map((n) => ({ url: `${BASE}/v2/properties/${n}` })) });
  if (u.pathname === '/v2/contacts' && body) {
    const c = { ...body.contact, url: `${BASE}/v2/contacts/${book.contacts.length + 1}` };
    book.contacts.push(c);
    return new Response(JSON.stringify({ contact: c }), { status: 201, headers: { location: c.url } });
  }
  if (u.pathname === '/v2/contacts') return json({ contacts: book.contacts });
  if (u.pathname === '/v2/invoices' && body) {
    if (down === 'refuses') return json({ errors: { error: { message: 'Reference has already been taken' } } }, 422);
    const total = String(body.invoice.invoice_items.reduce((s, i) => s + i.price * i.quantity * (1 + (i.sales_tax_rate || 0) / 100), 0));
    const inv = { ...body.invoice, url: `${BASE}/v2/invoices/${book.type}${++made}`, status: 'Draft', total_value: total, due_value: total };
    book.invoices.push(inv);
    if (down === 'loses the reply') throw new TypeError('fetch failed');
    return json({ invoice: inv }, 201);
  }
  if (u.pathname === '/v2/invoices') return down === 'busy' ? json({}, 503) : json({ invoices: book.invoices });
  const at = u.pathname.match(/^\/v2\/invoices\/([^/]+)(?:\/transitions\/(\w+))?$/);
  if (at) {
    const inv = book.invoices.find((i) => i.url.endsWith(`/${at[1]}`));
    if (!inv) return json({}, 404);
    if (init.method === 'DELETE') { book.invoices.splice(book.invoices.indexOf(inv), 1); return json({}); }
    if (at[2]) { inv.status = { mark_as_cancelled: 'Written-off', mark_as_draft: 'Draft' }[at[2]]; return json({}); }
    return json({ invoice: inv });
  }
  return json({}, 404);
}

const send = (method) => async (url, payload, headers = auth) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, headers: res.headers, raw: res.rawPayload, body: /json/.test(res.headers['content-type'] || '') ? JSON.parse(res.body) : res.body };
};
const get = (url, headers) => send('GET')(url, undefined, headers);
const post = send('POST');
const put = send('PUT');
const S = '/api/invoicing/senders';
const I = '/api/invoicing/invoices';
const setUp = (who, more) => put(S, { address: '1 Sample Road\nSampleton', name: 'x', ...who, ...more });
const work = { to_name: 'Priya Agent', to_address: '2 High Street', to_email: 'priya@agent.test', dated_on: '2026-12-28', lines: [{ description: 'Cleaning', quantity: '2', price: '45.50' }] };
const draft = async (sender, more) => (await post(I, { sender_id: sender.id, ...work, ...more })).body;
const issue = (id, body = {}) => post(`${I}/${id}/issue`, body);

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), freeagent: CFG, fetchImpl: fakeFetch, statementAi: null, apiToken: 'auto', agent: { notify: null, askAi: null } });
  await post('/api/auth/setup', { email: 'owner@example.com', name: 'Owner', password: 'correct horse battery' }, {});
  auth = { authorization: `Bearer ${(await post('/api/auth/login', { email: 'owner@example.com', password: 'correct horse battery' }, {})).body.token}` };
  const add = async (url, body) => (await post(`/api/${url}`, body)).body;
  company = await add('entities', { name: 'Sample Homes Ltd', kind: 'ltd_company', company_number: '01234567' });
  landlord = await add('entities', { name: 'Joint names', kind: 'joint' });
  sole = await add('entities', { name: 'Jo alone', kind: 'sole' });
  sam = await add('people', { name: 'Sam Hart', email: 'sam@example.test' });
  jo = await add('people', { name: 'Jo Hart' });
  await add('entity-shares', { entity_id: sole.id, person_id: jo.id, share: 1, effective_from: '2017-01-01' });
  theirs = await add('properties', { entity_id: landlord.id, name: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2020-01-01' });
  mine = await add('properties', { entity_id: company.id, name: '7 Elm Road', postcode: 'CD3 4EF', acquired_on: '2020-01-01' });
  for (const [e, token] of [[company, 'co'], [landlord, 'land'], [sole, 'co']]) {
    nextToken = token;
    const { body } = await post('/api/freeagent/connect', { entity_id: e.id });
    await get(`/api/freeagent/callback?code=x&state=${new URL(body.url).searchParams.get('state')}`);
  }
  await put('/api/config/settings/email', { value: { sendVia: 'n8n', accounts: [{ address: FROM }] } });
});
afterAll(async () => { await app.close(); await db.close(); });

describe('invoice senders', () => {
  it('offers every owner and person, with different letters to number from', async () => {
    const { body } = await get(S);
    expect(body.map((s) => [s.name, s.kind, s.id, s.prefix])).toEqual([['Jo alone', 'entity', null, 'JA'], ['Joint names', 'entity', null, 'JN'], ['Sample Homes Ltd', 'entity', null, 'SH'], ['Jo Hart', 'person', null, 'JH'], ['Sam Hart', 'person', null, 'SH2']]);
    expect(body[2]).toMatchObject({ company_number: '01234567', vat_registered: false, freeagent_entity_id: null, accounts: [{ id: company.id }] });
    // A person can only use the books of a sole owner that is them.
    expect(body.find((s) => s.person_id === jo.id).accounts).toEqual([{ id: sole.id, name: 'Jo alone' }]);
    expect(body.find((s) => s.person_id === sam.id).accounts).toEqual([]);
  });

  it('checks what is saved', async () => {
    const bad = async (more, says) => { const r = await setUp({ entity_id: company.id }, { prefix: 'SH', ...more }); expect(r.body.error).toMatch(says); expect(r.status).toBeGreaterThanOrEqual(400); };
    await bad({ name: '' }, /name/);
    await bad({ sort_code: '12345', account_number: '12345678' }, /sort code/);
    await bad({ sort_code: '123456' }, /both/);
    await bad({ freeagent_entity_id: landlord.id }, /own FreeAgent/);
    await bad({ person_id: sam.id }, /one owner or one person/);
    const ok = await setUp({ entity_id: company.id }, { name: 'Sample Homes Ltd', prefix: 'sh', sort_code: '00 00 00', account_number: '1234 5678', company_number: '01234567', freeagent_entity_id: company.id });
    expect(ok.body).toMatchObject({ prefix: 'SH', sort_code: '00-00-00', account_number: '12345678', next_number: 1, terms_days: 14 });
    expect((await setUp({ person_id: sam.id }, { name: 'Sam Hart', prefix: 'SH' })).body.error).toBe('Sample Homes Ltd already uses SH. Choose another start for these numbers.');
  });
});

describe('invoices', () => {
  let co;
  let person;
  const senders = async () => { const { body } = await get(S); co = body.find((s) => s.entity_id === company.id); person = body.find((s) => s.person_id === jo.id); };
  beforeAll(async () => { await setUp({ person_id: jo.id }, { name: 'Jo Hart', prefix: 'JH', terms_days: 7 }); await senders(); });

  it('needs a person, and the owner for bank details', async () => {
    const token = { authorization: 'Bearer auto' };
    expect((await get(I, token)).status).toBe(200);
    expect((await post(I, { sender_id: co.id, ...work }, token)).status).toBe(403);
    expect((await put(S, { entity_id: company.id, name: 'x', prefix: 'SH' }, token)).status).toBe(403);
    await post('/api/users', { email: 'robin@example.com', name: 'Robin', password: 'correct horse battery', role: 'manager', areas: ['finance'] });
    const robin = { authorization: `Bearer ${(await post('/api/auth/login', { email: 'robin@example.com', password: 'correct horse battery' }, {})).body.token}` };
    expect((await get(S, robin)).status).toBe(200);
    expect((await put(S, { entity_id: company.id, name: 'x', prefix: 'SH' }, robin)).status).toBe(403);
    await post('/api/users', { email: 'viewer@example.com', name: 'Vic', password: 'correct horse battery', role: 'manager', areas: ['work'] });
    const vic = { authorization: `Bearer ${(await post('/api/auth/login', { email: 'viewer@example.com', password: 'correct horse battery' }, {})).body.token}` };
    expect((await get(I, vic)).status).toBe(403);
  });

  it('keeps a draft that is not finished, and says what it needs', async () => {
    const d = await draft(co, { to_name: '', to_address: '', lines: [{ description: '', quantity: '1', price: '' }] });
    expect(d).toMatchObject({ status: 'draft', number: null, due_on: '2027-01-11', total: 0 });
    expect((await issue(d.id)).body.error).toBe('Add who it is to, their address, a line with a price');
    expect((await get(`${I}/${d.id}/pdf`)).status).toBe(400);
    const saved = await put(`${I}/${d.id}`, { sender_id: co.id, ...work, terms_days: 30 });
    expect(saved.body).toMatchObject({ total: 91, due_on: '2027-01-27' });
    expect((await put(`${I}/${d.id}`, { sender_id: co.id, ...work, lines: [{ description: 'x', price: 'ten' }] })).body.error).toBe('Line 1: the price must be a number');
    expect((await send('DELETE')(`${I}/${d.id}`)).status).toBe(200);
    expect((await get(`${I}/${d.id}`)).status).toBe(404);
  });

  it('numbers each sender apart, two at once included, and saves the PDF', async () => {
    const [a, b, c] = await Promise.all([draft(co), draft(co), draft(person)]);
    const done = (await Promise.all([a, b, c].map((d) => issue(d.id)))).map((r) => r.body);
    expect(done.map((d) => d.number).sort()).toEqual(['JH-0001', 'SH-0001', 'SH-0002']);
    expect(done[2]).toMatchObject({ status: 'issued', due_on: '2027-01-04', supplied_on: '2026-12-28', sender: { name: 'Jo Hart' } });
    expect((await issue(a.id)).status).toBe(409);
    const pdf = await get(`${I}/${a.id}/pdf`);
    expect(pdf.raw.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['content-disposition']).toContain('inline; filename="Invoice SH-000');
    expect((await get(`/api/attachments/sales_invoice/${a.id}`)).body).toHaveLength(1);
    expect((await get('/api/documents/library?type=sales_invoice')).body[0].label).toMatch(/^Invoice .* Priya Agent$/);
  });

  it('is locked once issued, keeps the details it went out with, and is made void instead', async () => {
    const list = (await get(I)).body;
    const one = list.find((r) => r.number === 'SH-0001');
    expect((await put(`${I}/${one.id}`, { sender_id: co.id, ...work })).status).toBe(409);
    expect((await send('DELETE')(`${I}/${one.id}`)).status).toBe(409);
    await setUp({ entity_id: company.id }, { name: 'Renamed Ltd', prefix: 'SH', next_number: 3, freeagent_entity_id: company.id });
    expect((await get(`${I}/${one.id}`)).body.sender.name).toBe('Sample Homes Ltd');
    expect((await post(`${I}/${one.id}/void`, { reason: 'Wrong price' })).body).toMatchObject({ status: 'void', void_reason: 'Wrong price' });
    expect((await get(`${I}/${one.id}/pdf`)).headers['content-disposition']).toContain('void');
    expect((await post(`${I}/${one.id}/paid`, {})).status).toBe(409);
    const copy = (await post(`${I}/${one.id}/copy`, {})).body;
    expect(copy).toMatchObject({ status: 'draft', number: null, to_name: 'Priya Agent', total: 91 });
    expect((await issue(copy.id)).body.number).toBe('SH-0003');
  });

  it('carries on from a number you type, and never uses one twice', async () => {
    const typed = async (number) => (await issue((await draft(co, { number })).id)).body;
    expect((await typed('sh-0001')).error).toBe('Renamed Ltd already has an invoice numbered sh-0001');
    expect((await typed('SH-0040')).number).toBe('SH-0040');
    expect((await typed('')).number).toBe('SH-0041');
    expect((await typed('LETTER-A')).number).toBe('LETTER-A');
    await setUp({ entity_id: company.id }, { name: 'Renamed Ltd', prefix: 'SH', next_number: 40, freeagent_entity_id: company.id });
    expect((await typed('')).number).toBe('SH-0042');
  });

  it('marks one paid and back by hand', async () => {
    const one = (await get(I)).body.find((r) => r.number === 'JH-0001');
    expect((await post(`${I}/${one.id}/paid`, { paid_on: '2027-01-02' })).body).toMatchObject({ status: 'paid', paid_on: '2027-01-02' });
    expect((await post(`${I}/${one.id}/void`, {})).status).toBe(409);
    expect((await post(`${I}/${one.id}/unpaid`, {})).body).toMatchObject({ status: 'issued', paid_on: null });
  });

  it('remembers the address used for each customer', async () => {
    const { body } = await get('/api/invoicing/recipients');
    expect(body.find((r) => r.group === 'Invoiced before')).toMatchObject({ name: 'Priya Agent', address: '2 High Street', email: 'priya@agent.test' });
    expect(body.find((r) => r.to_entity_id === company.id)).toMatchObject({ label: 'Sample Homes Ltd', name: 'Renamed Ltd', address: '1 Sample Road\nSampleton' });
  });

  it('adds VAT only when the sender is registered', async () => {
    const lines = [{ description: 'Fee', price: '100', vat_rate: '20' }];
    expect((await draft(co, { lines })).total).toBe(100);
    await setUp({ entity_id: landlord.id }, { name: 'Joint names', prefix: 'JN', vat_registered: true, vat_number: 'GB1', freeagent_entity_id: landlord.id });
    const joint = (await get(S)).body.find((s) => s.entity_id === landlord.id);
    expect(await draft(joint, { lines })).toMatchObject({ net: 100, vat: 20, total: 120 });
  });

  describe('in FreeAgent', () => {
    it('goes in as a draft with the same number, on the books of its sender only', async () => {
      const d = await draft(co, { property_id: theirs.id });
      const out = (await issue(d.id, { freeagent: true })).body;
      expect(out).toMatchObject({ status: 'issued', freeagent_status: 'Draft', freeagent_error: null, property_name: '12 Sample Street', freeagent_link: expect.stringContaining('books.sandbox.freeagent.com') });
      expect(books.co.invoices[0]).toMatchObject({ reference: out.number, payment_terms_in_days: 14, invoice_items: [{ description: 'Cleaning', quantity: '2', price: '45.5' }] });
      expect(books.co.invoices[0].property).toBeUndefined();
      expect(books.co.contacts[0]).toMatchObject({ organisation_name: 'Priya Agent', address1: '2 High Street', email: 'priya@agent.test' });
      // The work was at another owner's property, so this owner's books don't say it is theirs.
      const copy = (await get(`/api/freeagent/invoices?entity_id=${company.id}`)).body.find((r) => r.sales_invoice_id === d.id);
      expect(copy).toMatchObject({ property_id: null, reference: out.number });
      expect((await post(`${I}/${d.id}/freeagent`, {})).status).toBe(409);
      expect((await issue((await draft(co, { property_id: mine.id })).id, { freeagent: true })).body.freeagent_status).toBe('Draft');
      expect(books.co.contacts).toHaveLength(1);
    });

    it('says when it is paid', async () => {
      const one = (await get(I)).body.find((r) => r.freeagent_invoice_id);
      expect((await post(`${I}/${one.id}/paid`, {})).body.error).toMatch(/FreeAgent says/);
      const there = books.co.invoices.find((i) => i.reference === one.number);
      Object.assign(there, { status: 'Paid', paid_on: '2027-01-05' });
      await post(`/api/freeagent/${company.id}/invoices/sync`, {});
      expect((await get(`${I}/${one.id}`)).body).toMatchObject({ status: 'paid', paid_on: '2027-01-05' });
      there.status = 'Open';
      await post(`/api/freeagent/${company.id}/invoices/sync`, {});
      expect((await get(`${I}/${one.id}`)).body).toMatchObject({ status: 'issued', paid_on: null });
    });

    it('still issues when FreeAgent refuses, and tries again without making two', async () => {
      down = 'refuses';
      const d = (await issue((await draft(co)).id, { freeagent: true })).body;
      expect(d).toMatchObject({ status: 'issued', freeagent_invoice_id: null, freeagent_error: expect.stringContaining('already been taken') });
      down = 'loses the reply';
      const before = books.co.invoices.length;
      expect((await post(`${I}/${d.id}/freeagent`, {})).body.freeagent_error).toBe('FreeAgent could not be reached');
      down = null;
      expect((await post(`${I}/${d.id}/freeagent`, {})).body).toMatchObject({ freeagent_status: 'Draft', freeagent_error: null });
      expect(books.co.invoices).toHaveLength(before + 1);
    });

    describe('after someone changes it there', () => {
      const sync = () => post(`/api/freeagent/${company.id}/invoices/sync`, {});
      const sent = async (more) => {
        const sale = (await issue((await draft(co, more)).id, { freeagent: true })).body;
        const there = books.co.invoices.find((i) => i.reference === sale.number);
        return { sale, there, now: async () => { await sync(); return (await get(`${I}/${sale.id}`)).body; } };
      };

      it('shows a part payment and a write-off, and warns when it has been edited', async () => {
        const { sale, there, now } = await sent();
        expect(await now()).toMatchObject({ freeagent_differs: [], freeagent_paid: 0 });
        Object.assign(there, { status: 'Open', paid_value: '40.0', due_value: '51.0' });
        expect(await now()).toMatchObject({ status: 'issued', freeagent_paid: 40, freeagent_due: 51, freeagent_differs: [] });
        expect((await post(`${I}/${sale.id}/void`, {})).body.error).toMatch(/£40.00 paid towards/);
        Object.assign(there, { total_value: '100.0', contact: `${BASE}/v2/contacts/99`, invoice_items: [{ description: 'Cleaning', quantity: '2.0', price: '50.0' }] });
        const after = await now();
        expect(after.freeagent_differs.map((d) => d.what)).toEqual(['customer', 'total', 'lines']);
        expect(after).toMatchObject({ total: 91, to_name: 'Priya Agent' }); // what was issued stands
        Object.assign(there, { status: 'Written-off', written_off_date: '2027-03-01' });
        expect(await now()).toMatchObject({ status: 'issued', freeagent_status: 'Written-off', written_off_on: '2027-03-01' });
      });

      it('notices one that was deleted, and can add it again', async () => {
        const { sale, there, now } = await sent();
        books.co.invoices.splice(books.co.invoices.indexOf(there), 1);
        expect(await now()).toMatchObject({ status: 'issued', freeagent_removed: true, freeagent_link: null });
        const again = (await post(`${I}/${sale.id}/freeagent`, {})).body;
        expect(again).toMatchObject({ freeagent_removed: false, freeagent_status: 'Draft' });
        expect((await get(`/api/freeagent/invoices?entity_id=${company.id}`)).body.filter((r) => r.reference === sale.number)).toHaveLength(1);
        books.co.invoices.splice(books.co.invoices.findIndex((i) => i.reference === sale.number), 1);
        await sync();
        expect((await post(`${I}/${sale.id}/paid`, { paid_on: '2027-01-03' })).body.status).toBe('paid'); // nobody else will say so
      });

      it('takes nothing for deleted when FreeAgent can’t answer', async () => {
        const { sale } = await sent();
        down = 'busy';
        expect((await sync()).status).toBe(502);
        down = null;
        expect((await get(`${I}/${sale.id}`)).body.freeagent_removed).toBe(false);
      });

      it('is taken out of FreeAgent when made void, as far as FreeAgent allows', async () => {
        const a = await sent();
        expect((await post(`${I}/${a.sale.id}/void`, { freeagent: 'delete' })).body).toMatchObject({ status: 'void', freeagent_removed: true, freeagent_undo: null });
        expect(books.co.invoices).not.toContain(a.there);

        const late = await sent({ dated_on: '2026-01-05' });
        Object.assign(late.there, { status: 'Overdue', due_on: '2026-01-19' });
        await sync();
        expect((await post(`${I}/${late.sale.id}/void`, { freeagent: 'cancel' })).body).toMatchObject({ freeagent_status: 'Written-off', freeagent_undo: null, freeagent_error: null });

        // Left there at first, and sent by someone since: agreeing to delete a draft doesn't delete that.
        const c = await sent();
        expect((await post(`${I}/${c.sale.id}/void`, {})).body.freeagent_undo).toBe('delete');
        Object.assign(c.there, { status: 'Open', due_on: '2099-01-01' });
        expect((await post(`${I}/${c.sale.id}/freeagent-undo`, { expect: 'delete' })).body).toMatchObject({ freeagent_error: expect.stringContaining('changed in FreeAgent'), freeagent_undo: 'draft' });
        expect(books.co.invoices).toContain(c.there);
        expect((await post(`${I}/${c.sale.id}/freeagent-undo`, { expect: 'draft' })).body).toMatchObject({ freeagent_status: 'Draft', freeagent_error: null });
      });

      it('reads invoices made in FreeAgent on every sync, not only while one is owed', async () => {
        books.co.invoices.push({ url: `${BASE}/v2/invoices/theirs`, contact: books.co.contacts[0].url, reference: 'FA-1', dated_on: '2027-01-01', status: 'Open', total_value: '10', due_value: '4', paid_value: '6' });
        await db.query("UPDATE sales_invoices SET status = 'void' WHERE status = 'issued' AND freeagent_invoice_id IS NOT NULL AND number <> 'JH-0001'");
        const { syncInvoicesToo } = await import('../src/domain/invoices.js');
        expect((await syncInvoicesToo(db, CFG, company.id, { fetchImpl: fakeFetch, actor: 'autopilot' })).invoices.added).toBe(1);
        expect((await get(`/api/freeagent/invoices?entity_id=${company.id}`)).body.find((r) => r.reference === 'FA-1')).toMatchObject({ paid_value: 6, due_value: 4 });
        books.co.invoices.pop();
        await sync();
        expect((await get(`/api/freeagent/invoices?entity_id=${company.id}`)).body.find((r) => r.reference === 'FA-1').removed_at).toBeTruthy();
      });
    });

    it('is off until the sender has an account', async () => {
      const d = (await issue((await draft(person)).id, { freeagent: true }));
      expect(d.status).toBe(400);
      expect((await get(I)).body.filter((r) => r.sender_id === person.id && r.status === 'draft')).toHaveLength(1);
    });

    it('names the property for a landlord account, which FreeAgent needs', async () => {
      const joint = (await get(S)).body.find((s) => s.entity_id === landlord.id);
      const without = (await issue((await draft(joint)).id, { freeagent: true })).body;
      expect(without.freeagent_error).toMatch(/needs a property/);
      await send('PATCH')(`/api/properties/${theirs.id}`, { freeagent_ref: `${BASE}/v2/properties/2` });
      const d = (await issue((await draft(joint, { property_id: theirs.id, lines: [{ description: 'Fee', price: '100', vat_rate: '20' }] })).id, { freeagent: true })).body;
      expect(d.freeagent_status).toBe('Draft');
      expect(books.land.invoices[0]).toMatchObject({ property: `${BASE}/v2/properties/2`, invoice_items: [{ sales_tax_rate: 20 }] });
    });
  });

  describe('by email', () => {
    const claim = async (body) => (await post('/api/email/outbox/claim', body, { authorization: 'Bearer auto' })).body.emails;
    const compose = (invoiceId) => post('/api/email/compose', { blank: true, mailbox: FROM, to: 'priya@agent.test', subject: 'Invoice', body: 'Attached.', invoiceId });

    it('goes with its PDF, and never without it', async () => {
      const one = (await get(I)).body.find((r) => r.number === 'JH-0001');
      const { body: { id } } = await compose(one.id);
      expect(await claim({})).toEqual([]); // a workflow from before files
      await db.query("UPDATE approvals SET decided_at = now() - interval '20 minutes' WHERE id = $1", [id]);
      expect((await get('/api/email/outbox')).body.waiting[0].why).toMatch(/too old to attach/);
      const [mail] = await claim({ files: true });
      expect(mail).toMatchObject({ approval_id: id, attachments: [{ filename: 'Invoice JH-0001 Priya Agent.pdf', mime: 'application/pdf' }] });
      expect(Buffer.from(mail.attachments[0].data, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
      // The workflow we ship puts it in the message.
      const w = JSON.parse(readFileSync(new URL('../../connectors/hermes-workshop/n8n-gmail-send.json', import.meta.url)));
      const code = w.nodes.find((n) => n.name === 'Write the email').parameters.jsCode;
      // eslint-disable-next-line no-new-func
      const [out] = new Function('$', '$input', code)(() => ({ all: () => [{ json: mail }] }), { all: () => [{ json: {} }] });
      const mime = Buffer.from(out.json.raw, 'base64url').toString();
      const edge = mime.match(/multipart\/mixed; boundary="(.+?)"/)[1];
      const parts = mime.split(`--${edge}`);
      expect(parts).toHaveLength(4);
      expect(Buffer.from(parts[1].split('\r\n\r\n')[1], 'base64').toString()).toContain('Attached.');
      expect(parts[2]).toContain('filename="Invoice JH-0001 Priya Agent.pdf"');
      expect(Buffer.from(parts[2].split('\r\n\r\n')[1], 'base64').equals(Buffer.from(mail.attachments[0].data, 'base64'))).toBe(true);
      const smtp = JSON.parse(readFileSync(new URL('../../connectors/hermes-workshop/n8n-email-send.json', import.meta.url)));
      // eslint-disable-next-line no-new-func
      const [item, plain] = new Function('$input', smtp.nodes.find((n) => n.name === 'One item per email').parameters.jsCode)({ first: () => ({ json: { emails: [mail, { subject: 'x' }] } }) });
      expect(item).toMatchObject({ json: { fileNames: 'file0' }, binary: { file0: { fileName: 'Invoice JH-0001 Priya Agent.pdf', mimeType: 'application/pdf' } } });
      expect([plain.json.fileNames, plain.binary]).toEqual(['', undefined]);
    });

    it('is refused when Hermes sends the email, or before it is issued', async () => {
      const all = (await get(I)).body;
      expect((await compose(all.find((r) => r.status === 'draft').id)).status).toBe(400);
      await put('/api/config/settings/email', { value: { sendVia: 'hermes', accounts: [{ address: FROM }] } });
      expect((await compose(all.find((r) => r.status === 'issued').id)).body.error).toMatch(/Hermes can’t send files/);
    });

    it('is attached by Google Direct', async () => {
      let raw;
      const fetchImpl = async (url, init) => { if (/messages\/send/.test(url)) raw = JSON.parse(init.body).raw; return json({ access_token: 't', expires_in: 3600, threadId: 'th' }); };
      const env = { APP_SECRET: 'x', GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b' };
      const { seal } = await import('../src/domain/secrets.js');
      const names = [...readFileSync(new URL('../src/domain/googleDirect.js', import.meta.url), 'utf8').matchAll(/const SECRET_\w+ = '([^']+)'/g)].map((m) => m[1]);
      for (const n of names) await db.query('INSERT INTO app_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = excluded.value', [n, seal(/meta/.test(n) ? JSON.stringify({ email: FROM }) : JSON.stringify({ refresh_token: 'r' }))]);
      await sendDirectGmail(db, env, { to: 'priya@agent.test', subject: 'Invoice', body: 'Attached £5.', clearance: await approvedToSend(db, { channel: 'email', to: 'priya@agent.test', subject: 'Invoice', body: 'Attached £5.' }), files: [{ filename: 'a "b".pdf', mime: 'application/pdf', data: Buffer.from('%PDF-x') }] }, { fetchImpl });
      const mime = Buffer.from(raw, 'base64url').toString();
      const parts = mime.split(`--${mime.match(/boundary="(.+?)"/)[1]}`);
      expect(Buffer.from(parts[1].split('\r\n\r\n')[1], 'base64').toString()).toBe('Attached £5.');
      expect(parts[2]).toContain('filename="a _b_.pdf"');
      expect(Buffer.from(parts[2].split('\r\n\r\n')[1], 'base64').toString()).toBe('%PDF-x');
    });
  });

  it('links a FreeAgent bank transaction when marking an invoice paid and clears it on unpaid (F-650)', async () => {
    const ent = (await get('/api/entities')).body[0];
    await db.query(
      `INSERT INTO bank_accounts (id, entity_id, name, currency, source, external_url, current_balance)
       VALUES ('ba-f650', $1, 'Main Business Account', 'GBP', 'freeagent', 'https://api.freeagent.com/v2/bank_accounts/1', 5000)
       ON CONFLICT (id) DO NOTHING`,
      [ent.id],
    );
    await db.query(
      `INSERT INTO bank_transactions (id, bank_account_id, entity_id, external_url, dated_on, amount, description)
       VALUES ('bt-f650', 'ba-f650', $1, 'https://api.freeagent.com/v2/bank_transactions/1', '2026-04-10', 120.00, 'Invoice payment Acme')
       ON CONFLICT (id) DO NOTHING`,
      [ent.id],
    );
    const txSearch = await get('/api/freeagent/transactions?direction=in&q=Acme');
    expect(txSearch.status).toBe(200);
    expect(txSearch.body.some((t) => t.id === 'bt-f650' && t.entity_name)).toBe(true);

    const all = (await get(I)).body;
    const issued = all.find((r) => r.status === 'issued' && !r.freeagent_invoice_id);
    if (issued) {
      const paid = await post(`${I}/${issued.id}/paid`, { paid_on: '2026-04-10', bank_transaction_id: 'bt-f650' });
      expect(paid.status).toBe(200);
      expect(paid.body.bank_transaction_id).toBe('bt-f650');
      expect(paid.body.bank_account_name).toBe('Main Business Account');
      const unpaid = await post(`${I}/${issued.id}/unpaid`, {});
      expect(unpaid.status).toBe(200);
      expect(unpaid.body.bank_transaction_id).toBeNull();
    }
  });
  it('creates unique recurring drafts, anchors month ends and stops future drafts',async()=>{
    const {repeatDue}=await import('../src/domain/salesInvoices.js');
    const original=await draft(co,{dated_on:'2024-01-31',repeat_months:1,purpose:'Private',pay_note:'Cheque'});
    const sale=(await issue(original.id)).body;
    expect(sale.next_repeat).toBe('2024-02-29');
    await repeatDue(db);
    const drafts=(await get('/api/invoicing/review')).body.drafts;
    expect(drafts.map(d=>d.dated_on)).toContain('2024-02-29');
    const next=(await get(I+'/'+sale.id)).body;
    expect(next.next_repeat).toBe('2024-03-31');
    await post(I+'/'+sale.id+'/stop-repeat',{});
    await repeatDue(db);
    const copies=await db.query('SELECT * FROM sales_invoices WHERE series_id=$1 AND occurrence IS NOT NULL',[sale.id]);
    expect(copies.rows).toHaveLength(1);
    expect(copies.rows[0]).toMatchObject({status:'draft',purpose:'Private',pay_note:'Cheque',number:null});
    expect(copies.rows[0].id).not.toBe(sale.id);
  });
});
