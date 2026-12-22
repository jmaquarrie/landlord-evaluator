// Scans: read, plan, save. All names and figures are made up.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { certificateRule, cleanField, inText } from '../src/domain/captures.js';
import { reminderFor } from '../../src/lib/captures.js';

let app, db, entity, property, asked, answer, refusePhotos = false;
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fakeFetch = async (url, init) => {
  if (!String(url).includes('ai.test')) return reply({}, 404);
  const body = JSON.parse(init.body);
  asked.push(body);
  if (refusePhotos && Array.isArray(body.messages[1].content)) return reply({ error: 'no images' }, 400);
  return reply({ choices: [{ message: { content: JSON.stringify(answer) } }] });
};
let owner; // the owner's sign-in, used unless a test says otherwise
const call = async (method, url, payload, headers = owner) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.json() };
};
const upload = async (files, note) => {
  const b = 'xXx';
  const parts = [...(note ? [`--${b}\r\ncontent-disposition: form-data; name="note"\r\n\r\n${note}\r\n`] : []),
    ...files.map((f) => `--${b}\r\ncontent-disposition: form-data; name="files"; filename="${f.name}"\r\ncontent-type: ${f.type}\r\n\r\n${f.data}\r\n`)];
  const res = await app.inject({ method: 'POST', url: '/api/captures', payload: `${parts.join('')}--${b}--\r\n`, headers: { ...owner, 'content-type': `multipart/form-data; boundary=${b}` } });
  return { status: res.statusCode, body: res.json() };
};
const ready = async (id) => {
  for (let i = 0; i < 200; i++) {
    const c = (await call('GET', `/api/captures/${id}`)).body;
    if (c.status !== 'reading') return c;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('never read');
};
const gasText = 'Landlord Gas Safety Record. 12 Sample Street AB1 2CD. Date of inspection 3rd March 2026.';
const gas = (over = {}) => ({ kind: 'certificate', property_id: property.id, rule_key: 'gas_safety', fields: { issued_on: '2026-03-03' }, summary: 'Gas check passed.', actions: [], ...over });
const txt = (data, name = 'scan.txt') => ({ name, type: 'text/plain', data });

beforeAll(async () => {
  asked = [];
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'cap-')), statementAi: { url: 'http://ai.test/v1', model: 'reader' }, fetchImpl: fakeFetch, apiToken: 'automation-secret', agent: { notify: null, askAi: null, env: {} } });
  owner = { authorization: `Bearer ${(await call('POST', '/api/auth/setup', { email: 'owner@home.example', name: 'O', password: 'long enough pass 1' })).body.token}` };
  entity = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  property = (await call('POST', '/api/properties', { entity_id: entity.id, name: '12 Sample Street', postcode: 'AB1 2CD' })).body;
});
afterAll(async () => { await app.close(); await db.close(); });

describe('reading helpers', () => {
  it('finds dates however they are written, and not other dates', () => {
    const d = { type: 'date' };
    for (const t of ['3 March 2026', '03/03/2026', '3rd Mar 2026', '03.03.26', '2026-03-03', '3 of March, 2026']) expect(inText(d, '2026-03-03', `Issued ${t}.`)).toBe(true);
    expect(inText(d, '2026-03-03', 'Issued 13/03/2026')).toBe(false);
    expect(inText(d, '2026-03-03', '')).toBe(null);
  });
  it('finds money with or without commas and pence', () => {
    const n = { type: 'number' };
    expect(inText(n, 1250, 'Rent £1,250.00 a month')).toBe(true);
    expect(inText(n, 250, 'Rent £1,250.00')).toBe(false);
    expect(cleanField(n, '£1,250.50')).toBe(1250.5);
    expect(cleanField({ type: 'date' }, '2026-02-31')).toBe(null);
  });
  it('knows a certificate by its words, but not a tenancy that mentions a deposit', () => {
    const rules = [{ key: 'gas_safety', label: 'Gas safety certificate', intervalMonths: 12 }, { key: 'epc', label: 'EPC', intervalMonths: 120 }, { key: 'deposit', label: 'Deposit protected' }];
    expect(certificateRule('CP12 for the flat', rules).key).toBe('gas_safety');
    expect(certificateRule('epc.pdf', rules).key).toBe('epc');
    expect(certificateRule('The deposit is £500', rules)).toBe(null);
  });
  it('suggests a reminder before the deadline, never in the past', () => {
    expect(reminderFor({ fields: { due_on: '2026-05-20', supplier: 'Sample Plumbing' } }, 7, '2026-05-01')).toMatchObject({ text: 'Pay Sample Plumbing', on: '2026-05-13' });
    expect(reminderFor({ fields: { deadline: '2026-05-03' } }, 7, '2026-05-01').on).toBe('2026-05-03');
    expect(reminderFor({ fields: {} })).toBe(null);
  });
});

describe('scans', () => {
  it('reads a certificate, shows the change, saves it and stops the chaser', async () => {
    const item = (await call('POST', '/api/compliance', { property_id: property.id, rule_key: 'gas_safety', status: 'missing' })).body;
    const chaser = (await call('POST', '/api/approvals', { kind: 'email', executor: 'n8n', title: 'Ask for 1 certificate', payload: { to: 'a@agent.example', subject: 's', body: 'b', onDone: { complianceRequested: [item.id] } } })).body;
    answer = gas();
    const made = await upload([txt(gasText)], 'Sample Street');
    expect(made.status).toBe(201);
    const cap = await ready(made.body.id);
    expect(cap).toMatchObject({ status: 'review', problem: null });
    expect(cap.reading.checks.issued_on).toBe(true);
    expect(cap.plan.change).toMatchObject({ type: 'compliance', operation: 'update', id: item.id });
    expect(Object.fromEntries(cap.plan.change.changes.map((c) => [c.field, c.to]))).toEqual({ last_done: '2026-03-03', next_due: '2027-03-03', status: 'ok' });
    // Nothing has changed yet, and Today says so.
    expect((await call('GET', `/api/compliance/${item.id}`)).body.status).toBe('missing');
    expect((await call('GET', '/api/today')).body.items.find((i) => i.key === `scan:${cap.id}`)).toMatchObject({ detail: '12 Sample Street' });

    const out = await call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key, reminder: { text: 'Book next check', on: '2027-07-01' } });
    expect(out.body).toMatchObject({ type: 'compliance', id: item.id, chasers_stopped: 1 });
    expect((await call('GET', `/api/compliance/${item.id}`)).body).toMatchObject({ last_done: '2026-03-03', next_due: '2027-03-03', status: 'ok' });
    expect((await call('GET', '/api/approvals')).body.find((a) => a.id === chaser.id).status).toBe('withdrawn');
    const files = (await call('GET', `/api/attachments/property/${property.id}`)).body;
    expect(files[0]).toMatchObject({ filename: 'scan.txt', tags: expect.arrayContaining(['gas_safety', 'scan']) });
    const event = (await call('GET', `/api/viewings/${out.body.reminder_id}`)).body;
    expect(new Date(event.scheduled_for).toISOString()).toBe('2027-07-01T08:00:00.000Z'); // 9am in summer
    expect((await call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key })).status).toBe(409);
  });

  it('never replaces a newer certificate with an older one', async () => {
    answer = gas({ fields: { issued_on: '2025-03-01' } });
    const cap = await ready((await upload([txt(gasText)])).body.id);
    expect(cap.plan.change).toBe(null);
    expect(cap.plan.warnings.join()).toMatch(/earlier certificate/i);
    expect(cap.reading.checks.issued_on).toBe(false);
  });

  it('saves nothing if the record changed after it was shown', async () => {
    answer = { kind: 'insurance', property_id: property.id, fields: { insurer: 'Sample Mutual', policy_number: 'P1', renews_on: '2027-01-10', premium: 300 } };
    const cap = await ready((await upload([txt('Sample Mutual policy P1')])).body.id);
    expect(cap.plan.change.operation).toBe('create');
    await call('POST', '/api/insurance', { entity_id: entity.id, property_id: property.id, insurer: 'Sample Mutual', policy_number: 'P1', premium: 280 });
    const stale = await call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key });
    expect(stale.status).toBe(409);
    const again = (await call('POST', `/api/captures/${cap.id}/plan`, { reading: cap.plan.reading })).body;
    expect(again.change).toMatchObject({ operation: 'update', changes: expect.arrayContaining([{ field: 'premium', from: 280, to: 300 }]) });
    expect((await call('POST', `/api/captures/${cap.id}/apply`, { reading: again.reading, key: again.key })).status).toBe(200);
    expect((await call('GET', '/api/insurance')).body.filter((p) => p.policy_number === 'P1')).toHaveLength(1);
  });

  it('adds a loan, tenancy and valuation to the owner of the property', async () => {
    const save = async (a) => {
      answer = { property_id: property.id, ...a };
      const cap = await ready((await upload([txt('x')])).body.id);
      return call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key });
    };
    const loan = await save({ kind: 'mortgage', fields: { lender: 'Sample Bank', balance: 90000, rate: 5.2, fixed_until: '2028-01-31' } });
    expect((await call('GET', `/api/loans/${loan.body.id}`)).body).toMatchObject({ entity_id: entity.id, balance: 90000, rate: 5.2 });
    const ten = await save({ kind: 'tenancy', fields: { tenants: ['A Tenant'], start_on: '2026-01-05', rent: 850, rent_frequency: 'monthly' } });
    expect((await call('GET', `/api/tenancies/${ten.body.id}`)).body).toMatchObject({ rent: 850, status: 'periodic', tenants: ['A Tenant'] });
    const val = await save({ kind: 'valuation', fields: { amount: 150000, valued_on: '2026-02-01', source: 'surveyor' } });
    expect((await call('GET', `/api/valuations/${val.body.id}`)).body.amount).toBe(150000);
    const meter = await save({ kind: 'meter', fields: { meter: 'gas', reading: 1234, read_on: '2026-02-01' } });
    expect(meter.body.type).toBe('property-log');
    expect(JSON.stringify((await call('GET', `/api/investor/property/${property.id}/history`)).body)).toBeTruthy();
  });

  it('files a bill without touching the books, and asks for what is missing', async () => {
    answer = { kind: 'invoice', property_id: 'not-a-property', fields: { supplier: 'Sample Plumbing', total: 120, due_on: '2030-01-10' } };
    const before = (await db.query('SELECT (SELECT count(*) FROM ledger_lines) + (SELECT count(*) FROM invoices) AS n')).rows[0].n;
    const cap = await ready((await upload([txt('Sample Plumbing invoice £120.00')])).body.id);
    expect(cap.plan.missing).toEqual(['the property']);
    expect((await call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key })).status).toBe(400);
    const reading = { ...cap.plan.reading, property_id: property.id };
    expect((await call('POST', `/api/captures/${cap.id}/apply`, { reading, fileOnly: true })).body).toEqual({ property_id: property.id });
    expect((await db.query('SELECT (SELECT count(*) FROM ledger_lines) + (SELECT count(*) FROM invoices) AS n')).rows[0].n).toBe(before);
  });

  it('sends the photo to the AI, marks what only the photo shows, and can be told not to', async () => {
    answer = gas();
    asked.length = 0;
    const photo = { name: 'cert.jpg', type: 'image/jpeg', data: 'not really a jpeg' };
    const cap = await ready((await upload([photo, photo])).body.id);
    expect(asked.at(-1).messages[1].content.filter((c) => c.type === 'image_url')).toHaveLength(2);
    expect(cap.reading.checks.issued_on).toBe(null);
    await call('PUT', '/api/config/settings/capture', { value: { photosToAi: false } });
    asked.length = 0;
    const off = await ready((await upload([photo])).body.id);
    expect(asked).toHaveLength(0);
    expect(off.problem).toMatch(/Nothing could be read/);
    await call('PUT', '/api/config/settings/capture', { value: { photosToAi: true, fromEmail: true } });
    refusePhotos = true;
    const failed = await ready((await upload([photo])).body.id);
    refusePhotos = false;
    expect(failed).toMatchObject({ status: 'review', reading: { kind: 'other' } });
    expect(failed.problem).toMatch(/by hand/);
  });

  it('turns an emailed certificate into one scan, and keeps the file on its email if removed', async () => {
    answer = gas({ fields: { issued_on: '2026-09-01' } });
    await call('PUT', '/api/config/settings/email', { value: { autoDraft: false, domains: [{ domain: 'agent.example', type: 'Letting agent' }] } });
    const mail = await call('POST', '/api/email/intake', { message_id: 'g1', from: 'x@agent.example', subject: '12 Sample Street AB1 2CD', text: 'Attached',
      attachments: [{ filename: 'gas.txt', content_type: 'text/plain', data_base64: Buffer.from(gasText).toString('base64') }, { filename: 'notes.txt', content_type: 'text/plain', data_base64: Buffer.from('Some notes').toString('base64') }] });
    expect(mail.body.captures).toHaveLength(1);
    const cap = await ready(mail.body.captures[0]);
    expect(cap).toMatchObject({ source: 'email', email_id: mail.body.id });
    const same = await call('POST', '/api/captures/email', { emailId: mail.body.id, fileId: cap.files[0].id });
    expect(same.body.id).toBe(cap.id);
    await call('POST', `/api/captures/${cap.id}/dismiss`, {});
    expect((await call('GET', `/api/email/${mail.body.id}`)).body.attachments).toHaveLength(2);
  });

  it('deletes an uploaded photo when removed, and refuses other file types', async () => {
    const cap = await ready((await upload([txt('x')])).body.id);
    await call('POST', `/api/captures/${cap.id}/dismiss`, {});
    expect((await db.query('SELECT 1 FROM attachments WHERE record_id = $1', [cap.id])).rows).toHaveLength(0);
    expect((await upload([{ name: 'a.exe', type: 'application/x-msdownload', data: 'x' }])).status).toBe(400);
  });

  it('is for the owner, and only a person can save', async () => {
    answer = gas();
    const cap = await ready((await upload([txt(gasText)])).body.id);
    await call('POST', '/api/users', { email: 'member@home.example', name: 'M', password: 'long enough pass 1', role: 'member' }, owner);
    const login = await call('POST', '/api/auth/login', { email: 'member@home.example', password: 'long enough pass 1' });
    expect(login.status).toBe(200);
    const headers = { authorization: `Bearer ${login.body.token}` };
    for (const [m, u] of [['GET', '/api/captures'], ['GET', `/api/captures/${cap.id}`], ['POST', `/api/captures/${cap.id}/apply`], ['GET', `/api/attachments/file/${cap.files[0].id}`]])
      expect((await call(m, u, m === 'POST' ? {} : undefined, headers)).status, u).toBe(403);
    // Automations may add a scan but never save one.
    const robot = { authorization: 'Bearer automation-secret' };
    expect((await call('GET', '/api/captures', undefined, robot)).status).toBe(200);
    expect((await call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key }, robot)).status).toBe(403);
    expect((await call('POST', `/api/captures/${cap.id}/apply`, { reading: cap.plan.reading, key: cap.plan.key }, owner)).status).toBe(200);
  });
});
