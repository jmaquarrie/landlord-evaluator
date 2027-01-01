// The Action window: each kind of decision gets its own details and settings, checked before anything is used up.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { generateWeeklySummary } from '../src/domain/review.js';

const SUPPLIER = 'bills@plumber.test';
const REPAIRS = 'https://api.sandbox.freeagent.com/v2/categories/365';
const b64 = (s) => Buffer.from(s).toString('base64');
const INVOICE = 'Sample Plumbing Ltd\nInvoice SP-100\n12 Sample Street\nTotal £145.50\nDate 2026-11-01';
let db; let app; let entity; let other; let property; let answers; let n = 0;
const asked = [];
const booked = [];
let freeagentUp = false;
const fetchImpl = async (url, init = {}) => {
  if (freeagentUp && String(url).endsWith('/v2/bank_transactions/2') && (!init.method || init.method==='GET')) {
    return Response.json({bank_transaction:{unexplained_amount:booked.length ? '0' : '-145.50'}});
  }
  if (String(url).endsWith('/v2/bank_transaction_explanations') && init.method === 'POST' && freeagentUp) {
    booked.push(JSON.parse(init.body).bank_transaction_explanation);
    return Response.json({ bank_transaction_explanation: { url: `${url}/1` } }, { status: 201 });
  }
  if (!String(url).endsWith('/chat/completions')) return new Response('no', { status: 404 });
  asked.push(JSON.parse(init.body).messages);
  return Response.json({ choices: [{ message: { content: JSON.stringify(answers.shift() ?? {}) } }] });
};
const call = async (method, url, payload) => {
  const r = await app.inject({ method, url, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
const ingest = (over = {}) => call('POST', '/api/email/intake', {
  message_id: `<m${++n}@x>`, mailbox: 'one@owner.test', from: SUPPLIER, to: 'one@owner.test', subject: 'Your invoice', text: 'Attached.', date: '2026-11-02T09:00:00Z',
  attachments: [{ filename: 'invoice.txt', content_type: 'text/plain', data_base64: b64(INVOICE + '\n' + n) }], ...over,
});
const waiting = async (action = 'file_document') => (await db.query("SELECT * FROM approvals WHERE status = 'pending' AND payload->>'action' = $1 ORDER BY created_at", [action])).rows;
const form = async (id) => (await call('GET', `/api/approvals/${id}/form`)).body;
const act = (id, outcome, values = {}) => call('POST', `/api/approvals/${id}/decide`, { decision: 'approve', form: { outcome, values } });
const propose = (body) => call('POST', '/api/approvals', body);
const fields = (f, outcome = f.outcome) => Object.fromEntries(f.outcomes.find((o) => o.value === outcome).fields.map((x) => [x.key, x]));

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), fetchImpl,
    freeagent: { clientId: 'x', clientSecret: 'x', redirectUri: 'http://localhost', environment: 'sandbox' },
    statementAi: { url: 'http://ai.test/v1', model: 'test-model', key: '' }, agent: { notify: null, askAi: null, env: {} } });
  entity = (await call('POST', '/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' })).body;
  other = (await call('POST', '/api/entities', { name: 'Example Lets Ltd', kind: 'ltd_company' })).body;
  property = (await call('POST', '/api/properties', { name: '12 Sample Street', address: '12 Sample Street', entity_id: entity.id })).body;
  await call('PUT', '/api/config/settings/email', { value: { domains: [{ domain: 'plumber.test', type: 'Contractor', autoDraft: false }], ownAddresses: ['one@owner.test', 'two@owner.test'], autoDraft: false } });
  await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ($1, 'sandbox', 'x', 'x', now() + interval '1 day')", [entity.id]);
  await db.query("INSERT INTO freeagent_categories (entity_id, url, nominal_code, description, kind) VALUES ($1, $2, '365', 'Repairs and Maintenance', 'expense')", [entity.id, REPAIRS]);
  await db.query("INSERT INTO bank_accounts (id, entity_id, name) VALUES ('acc', $1, 'Current account')", [entity.id]);
  await db.query(`INSERT INTO bank_transactions (id, entity_id, bank_account_id, external_url, dated_on, amount, description, unexplained_amount)
    VALUES ('paid', $1, 'acc', 'https://api.sandbox.freeagent.com/v2/bank_transactions/1', '2026-11-05', -145.50, 'SAMPLE PLUMBING', -145.50)`, [entity.id]);
});
afterAll(() => app.close());
beforeEach(async () => {
  answers = [];
  asked.length = 0;
  await db.query("UPDATE approvals SET status = 'rejected' WHERE status = 'pending'");
});

describe('one question per file', () => {
  it('asks once when one email carries the same file three times', async () => {
    const file = { filename: 'invoice.txt', content_type: 'text/plain', data_base64: b64('same bytes') };
    const { body } = await ingest({ attachments: [file, file, { ...file, filename: 'invoice (1).txt' }] });
    expect(body.proposed).toHaveLength(1);
    expect(await waiting()).toHaveLength(1);
  });

  it('asks once when the same email reaches two of your mailboxes, but not for a different email', async () => {
    const same = { message_id: '<shared@x>', attachments: [{ filename: 'invoice.txt', content_type: 'text/plain', data_base64: b64('shared') }] };
    await ingest(same);
    await ingest({ ...same, mailbox: 'two@owner.test', to: 'two@owner.test' });
    expect(await waiting()).toHaveLength(1);
    await ingest({ attachments: same.attachments });
    expect(await waiting()).toHaveLength(2);
  });
});

it('the update withdraws copies already waiting and keeps the oldest', async () => {
  await ingest();
  const [a] = await waiting();
  for (const x of ['copy1', 'copy2']) {
    await db.query(`INSERT INTO approvals (id, kind, title, payload, record_type, record_id, executor, status, created_at)
      SELECT $2, kind, title, payload, record_type, record_id, executor, 'pending', now() + interval '1 minute' FROM approvals WHERE id = $1`, [a.id, x]);
  }
  await ingest();
  const sql = await readFile(new URL('../migrations/069_decision_forms.sql', import.meta.url), 'utf8');
  await db.query(sql.slice(sql.indexOf('UPDATE approvals')).replace(/;\s*$/, ''));
  const left = (await waiting()).map((x) => x.id);
  expect(left).toHaveLength(2);
  expect(left).toContain(a.id);
  expect((await db.query("SELECT status FROM approvals WHERE id = 'copy1'")).rows[0].status).toBe('withdrawn');
});

describe('an emailed invoice', () => {
  const readIt = async () => {
    await ingest();
    const [item] = await waiting();
    answers = [
      { type: 'Invoice', is_invoice: true, summary: 'A plumbing bill.', fields: [], actions: [] },
      { supplier: 'Sample Plumbing Ltd', amount: 145.5, date: '2026-11-01', reference: 'SP-100', description: 'Fix a leak', category: 'Repairs', property_id: property.id, lines: [] },
    ];
    const read = (await call('POST', `/api/approvals/${item.id}/form/suggest`)).body;
    return { item, read };
  };

  it('reads the file, then offers the company, the payment and its FreeAgent category', async () => {
    await ingest();
    expect(await form((await waiting())[0].id)).toMatchObject({ outcome: 'keep', suggest: 'auto', source: { file: { name: 'invoice.txt' }, email: { subject: 'Your invoice' } } });
    const { item, read } = await readIt();
    expect(read).toMatchObject({ outcome: 'invoice', suggest: 'done' });
    const f = fields(read);
    expect(f.amount).toMatchObject({ value: 145.5, help: 'Read from the file.' });
    expect([f.supplier.value, f.date.value, f.reference.value, f.property_id.value]).toEqual(['Sample Plumbing Ltd', '2026-11-01', 'SP-100', property.id]);
    expect(f.property_id.options.find((o) => o.value === property.id)).toMatchObject({ entity_id: entity.id, owner: 'Sample Homes Ltd' });
    expect(f.payment.payments.map((p) => p.id)).toEqual(['paid']);
    expect(f.payment.categories[entity.id]).toMatchObject({ suggested: REPAIRS });
    // Kept with the file, so opening it again costs nothing.
    asked.length = 0;
    expect(fields(await form(item.id)).amount.value).toBe(145.5);
    expect(asked).toHaveLength(0);
  });

  it('saves what the owner settled on, and says so when FreeAgent could not be updated', async () => {
    const { item, read } = await readIt();
    const v = Object.fromEntries(Object.values(fields(read)).map((x) => [x.key, x.value]));
    // Mistakes leave it waiting.
    expect((await act(item.id, 'invoice', { ...v, amount: '' })).status).toBe(400);
    expect((await act(item.id, 'invoice', { ...v, date: '2026-02-31' })).status).toBe(400);
    expect((await act(item.id, 'invoice', { ...v, property_id: '', entity_id: '' })).status).toBe(400);
    expect((await act(item.id, 'invoice', { ...v, amount: '100', payment: { id: 'paid' } })).status).toBe(400);
    expect((await act(item.id, 'invoice', { ...v, payment: { id: 'paid', category_url: 'https://elsewhere.test' } })).status).toBe(400);
    expect((await act(item.id, 'invoice', { ...v, sneaky: 1 })).status).toBe(400);
    expect((await db.query('SELECT status FROM approvals WHERE id = $1', [item.id])).rows[0].status).toBe('pending');

    const done = await act(item.id, 'invoice', { ...v, supplier: 'Sample Plumbing Limited', payment: { id: 'paid', category_url: REPAIRS } });
    expect(done.body, JSON.stringify(done.body)).toMatchObject({ status: 'done', result: { warning: expect.stringContaining('FreeAgent was not updated') } });
    expect((await db.query('SELECT * FROM invoices WHERE id = $1', [done.body.result.invoice_id])).rows[0])
      .toMatchObject({ contact_name: 'Sample Plumbing Limited', entity_id: entity.id, property_id: property.id, bank_transaction_id: 'paid', status: 'Paid' });
    expect((await db.query('SELECT record_type, record_id FROM attachments WHERE id = $1', [item.payload.attachmentId])).rows[0]).toEqual({ record_type: 'property', record_id: property.id });
    // The payment is spoken for, so the next invoice can't take it.
    const again = await readIt();
    expect(fields(again.read).payment.payments).toEqual([]);
  });

  it('updates FreeAgent once, with the payment and category the owner picked', async () => {
    await db.query(`INSERT INTO bank_transactions (id, entity_id, bank_account_id, external_url, dated_on, amount, description, unexplained_amount)
      VALUES ('second', $1, 'acc', 'https://api.sandbox.freeagent.com/v2/bank_transactions/2', '2026-11-08', -145.50, 'SAMPLE PLUMBING', -145.50)`, [entity.id]);
    const { item, read } = await readIt();
    const v = Object.fromEntries(Object.values(fields(read)).map((x) => [x.key, x.value]));
    freeagentUp = true;
    const answer = { ...v, payment: { id: 'second', category_url: REPAIRS } };
    const both = await Promise.all([act(item.id, 'invoice', answer), act(item.id, 'invoice', answer)]);
    freeagentUp = false;
    expect(both.map((x) => x.status).sort(), JSON.stringify(both.map((x) => x.body))).not.toEqual([200, 200]);
    expect(both.find((x) => x.status === 200).body).toMatchObject({ status: 'done', result: { freeagent: 'explained' } });
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatchObject({ bank_transaction: 'https://api.sandbox.freeagent.com/v2/bank_transactions/2', category: REPAIRS, gross_value: '-145.50', dated_on: '2026-11-08' });
    expect((await db.query("SELECT explanation_status FROM bank_transactions WHERE id = 'second'")).rows[0].explanation_status).toBe('explained');
  });

  it('files under a company when no property fits', async () => {
    const { item, read } = await readIt();
    const v = Object.fromEntries(Object.values(fields(read)).map((x) => [x.key, x.value]));
    const done = await act(item.id, 'invoice', { ...v, property_id: '', entity_id: other.id, payment: null });
    expect(done.body).toMatchObject({ status: 'done' });
    expect((await db.query('SELECT entity_id, property_id, status FROM invoices WHERE id = $1', [done.body.result.invoice_id])).rows[0]).toEqual({ entity_id: other.id, property_id: null, status: 'Received' });
    expect((await db.query('SELECT record_type, record_id FROM attachments WHERE id = $1', [item.payload.attachmentId])).rows[0]).toEqual({ record_type: 'entity', record_id: other.id });
  });

  it('can simply be kept, or read as a certificate', async () => {
    await ingest(); await ingest();
    const [a, b] = await waiting();
    expect((await act(a.id, 'keep', { where: 'property:nowhere' })).status).toBe(400);
    expect((await act(a.id, 'keep', { where: `entity:${other.id}` })).body).toMatchObject({ status: 'done', result: { entity_id: other.id } });
    const scan = (await act(b.id, 'record')).body;
    expect(scan).toMatchObject({ status: 'done', result: { href: expect.stringMatching(/^#\/scan\//) } });
  });

  it('an assistant cannot plant an invoice or a payment inside a file request', async () => {
    const { body } = await propose({ kind: 'other', executor: 'app', title: 'File it', payload: { action: 'file_document', attachmentId: 'x', outcome: 'invoice', invoice: { amount: 1 }, payment: { id: 'paid' }, href: '#/x' } });
    expect(body.payload).toEqual({ action: 'file_document', attachmentId: 'x' });
  });
});

describe('every other kind', () => {
  it('money lines can be corrected or left out', async () => {
    const line = { date: '2026-11-01', amount: -50, category: 'Repairs', description: 'Tap', property_id: property.id };
    const { body: a } = await propose({ kind: 'ledger', executor: 'app', title: 'Add 2 lines', payload: { action: 'add_lines', emailId: 'e1', lines: [line, { ...line, description: 'Wrong' }] } });
    const [f] = (await form(a.id)).outcomes[0].fields;
    const [one, two] = f.value;
    expect((await act(a.id, 'add', { lines: [{ ...one, include: false }, { ...two, include: false }] })).status).toBe(400);
    expect((await act(a.id, 'add', { lines: [{ ...one, category: 'Nonsense' }, two] })).status).toBe(400);
    const done = (await act(a.id, 'add', { lines: [{ ...one, amount: '-55.20' }, { ...two, include: false }] })).body;
    expect(done.status).toBe('done');
    expect((await db.query('SELECT amount::float, description FROM ledger_lines WHERE id = ANY($1)', [done.result.ledger_lines])).rows).toEqual([{ amount: -55.2, description: 'Tap' }]);
  });

  it('a record change can be adjusted, and goes through the same checks', async () => {
    const { body: a, status } = await propose({ kind: 'other', executor: 'app', title: 'x', payload: { action: 'record_change', operation: 'create', type: 'contacts', fields: { name: 'Sam Smaple', email: 'sam@example.test' } } });
    expect(status).toBe(201);
    expect(fields(await form(a.id)).name).toMatchObject({ value: 'Sam Smaple', required: true });
    expect((await act(a.id, 'save', { name: '' })).status).toBe(400);
    expect((await act(a.id, 'save', { name: 'Sam Sample' })).body.status).toBe('done');
    expect((await db.query("SELECT name FROM contacts WHERE email = 'sam@example.test'")).rows).toEqual([{ name: 'Sam Sample' }]);
  });

  it('a page change can be adjusted', async () => {
    const c = (await call('POST', '/api/contacts', { name: 'Alex Example' })).body;
    const { body: a } = await propose({ kind: 'other', executor: 'app', title: 'x', record_type: 'contact', record_id: c.id, payload: { action: 'page_change', change: 'next_follow_up', value: '2027-01-10' } });
    expect((await act(a.id, 'save', { value: '2027-01-12' })).body.status).toBe('done');
    expect((await call('GET', `/api/contacts/${c.id}`)).body.next_follow_up_on).toBe('2027-01-12');
  });

  it('an email only goes to addresses the owner can see, and waits if one is wrong', async () => {
    const { body: a } = await propose({ kind: 'email', executor: 'hermes', title: 'Reply', payload: { action: 'send_email', to: ['sam@example.test'], subject: 'Hello', body: 'Draft', mailbox: 'one@owner.test' } });
    const f = await form(a.id);
    expect(f.outcomes[0]).toMatchObject({ button: 'Send' });
    expect(fields(f).to.value).toBe('sam@example.test');
    expect((await act(a.id, 'send', { to: 'sam@example.test, nonsense' })).status).toBe(400);
    expect((await act(a.id, 'send', { subject: '' })).status).toBe(400);
    expect((await act(a.id, 'send', { body: 'Edited' })).body).toMatchObject({ status: 'approved', payload: { to: ['sam@example.test'], subject: 'Hello', body: 'Edited' } });
  });

  it('a question with options takes one of them, and unknown requests show their plain values', async () => {
    const { body: a } = await propose({ kind: 'recipe', executor: 'nectaros', title: 'Which quote?', payload: { options: [{ key: 'a', label: 'Quote A' }, { key: 'b', label: 'Quote B' }] } });
    expect((await form(a.id)).outcomes.map((o) => o.label)).toEqual(['Quote A', 'Quote B']);
    expect((await act(a.id, 'c')).status).toBe(400);
    expect((await act(a.id, 'b')).body.payload.choice).toBe('b');
    const { body: c } = await propose({ kind: 'payment', executor: 'n8n', title: 'Pay', payload: { payee: 'Sample Roofing', amount: 20, contactId: 'c1', secretKey: 'x' } });
    expect(Object.keys(fields(await form(c.id)))).toEqual(['payee', 'amount']);
    expect((await act(c.id, 'approve', { contactId: 'c2' })).status).toBe(400);
    expect((await act(c.id, 'approve', { amount: '25' })).body.payload).toMatchObject({ payee: 'Sample Roofing', amount: 25, contactId: 'c1' });
    expect((await call('GET', `/api/approvals/${c.id}/form`)).status).toBe(409);
  });
});

it('gives the weekly summary the exact names it may mention, so they can become links', async () => {
  const project = (await call('POST', '/api/projects', { name: 'Sample refurb', entity_id: entity.id, property_id: property.id })).body;
  await call('POST', '/api/tasks', { name: 'Order kitchen', project_id: project.id, due_on: '2020-01-01' });
  answers = [{ summary: 'Order kitchen is late on Sample refurb.' }];
  const { summary } = await generateWeeklySummary(db, { force: true, fetchImpl, env: { ASK_AI_URL: 'http://ai.test/v1', ASK_AI_MODEL: 'test-model' } });
  expect(summary?.summary).toContain('Sample refurb');
  expect(JSON.parse(asked.at(-1)[1].content).named.due).toContainEqual({ what: 'Order kitchen', about: 'Sample refurb', due: '2020-01-01', overdue: true });
});
