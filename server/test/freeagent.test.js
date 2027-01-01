// FreeAgent: OAuth, bank import and matching agent payments, against a fake FreeAgent.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { ledgerWindows } from '../src/domain/freeagentMirror.js';
import { open, seal } from '../src/domain/secrets.js';

let db;
let app;
let joint;
let company;
let oak;
const calls = [];
const CFG = { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'http://localhost:8787/api/freeagent/callback', environment: 'sandbox' };
const BASE = 'https://api.sandbox.freeagent.com';

// Each entity's FreeAgent account, keyed by access token.
const ACCOUNTS = {
  'tok-joint': {
    company: { name: 'Joint A (landlord)', type: 'UkUnincorporatedLandlord' },
    bank_accounts: [{ url: `${BASE}/v2/bank_accounts/1`, name: 'Joint current', type: 'StandardBankAccount', currency: 'GBP', current_balance: '5000.0' }],
    tx: [
      { url: `${BASE}/v2/bank_transactions/11`, dated_on: '2026-12-05', amount: '193.2', description: 'SAMPLE LETTINGS NOV', unexplained_amount: '193.2' },
      { url: `${BASE}/v2/bank_transactions/12`, dated_on: '2026-12-06', amount: '-40.0', description: 'Phone', unexplained_amount: '0.0' },
    ],
    properties: [{ url: `${BASE}/v2/properties/9`, address1: '12 Oak Street' }],
    explanations: [
      { url: `${BASE}/v2/bank_transaction_explanations/E1`, bank_transaction: `${BASE}/v2/bank_transactions/12`, dated_on: '2026-12-06', gross_value: '-40.0', category: `${BASE}/v2/categories/285`, description: 'Phone repair', property: `${BASE}/v2/properties/9` },
      { url: `${BASE}/v2/bank_transaction_explanations/E2`, bank_transaction: `${BASE}/v2/bank_transactions/11`, dated_on: '2026-12-05', gross_value: '193.2', category: `${BASE}/v2/categories/001`, description: 'Rent', property: `${BASE}/v2/properties/9` },
      { url: `${BASE}/v2/bank_transaction_explanations/E3`, dated_on: '2026-12-07', gross_value: '-100.0', transfer_bank_account: `${BASE}/v2/bank_accounts/7` },
      { url: `${BASE}/v2/bank_transaction_explanations/E4`, dated_on: '2026-12-07', gross_value: '-50.0', category: `${BASE}/v2/categories/750` },
    ],
  },
  'tok-company': {
    company: { name: 'Company B Ltd', type: 'UkLimitedCompany' },
    bank_accounts: [{ url: `${BASE}/v2/bank_accounts/2`, name: 'Company current', currency: 'GBP', current_balance: '9000.0' }],
    tx: [
      { url: `${BASE}/v2/bank_transactions/21`, dated_on: '2026-12-04', amount: '609.8', unexplained_amount: '609.8', description: 'SAMPLE LETTINGS' },
      { url: `${BASE}/v2/bank_transactions/22`, dated_on: '2026-12-04', amount: '609.8', unexplained_amount: '609.8', description: 'Other payer, same amount, outside window?' },
    ],
  },
};
let nextToken = 'tok-joint';
const explained = [];

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
async function fakeFetch(url, init = {}) {
  calls.push({ url, init });
  const u = new URL(url);
  if (u.pathname === '/v2/token_endpoint') {
    const body = new URLSearchParams(init.body);
    if (init.headers.authorization !== `Basic ${Buffer.from('cid:csecret').toString('base64')}`) return json({}, 401);
    if (body.get('grant_type') === 'authorization_code') return json({ access_token: nextToken, refresh_token: `r-${nextToken}`, expires_in: 3600 });
    if (body.get('grant_type') === 'refresh_token') return json({ access_token: body.get('refresh_token').slice(2), refresh_token: body.get('refresh_token'), expires_in: 3600 });
  }
  const acct = ACCOUNTS[String(init.headers?.authorization || '').replace('Bearer ', '')];
  if (!acct) return json({}, 401);
  if (u.pathname === '/v2/company') return json({ company: acct.company });
  if (u.pathname === '/v2/categories') return json({
    admin_expenses_categories: [
      { url: `${BASE}/v2/categories/285`, description: 'Repairs and Renewals', nominal_code: '285', allowable_for_tax: true },
      { url: `${BASE}/v2/categories/366`, description: 'Letting Agent Fees', nominal_code: '366', allowable_for_tax: true },
    ],
    income_categories: [{ url: `${BASE}/v2/categories/001`, description: 'Rental Income', nominal_code: '001' }],
    general_categories: [{ url: `${BASE}/v2/categories/750`, description: 'Director Loan Account', nominal_code: '750' }],
  });
  if (u.pathname === '/v2/bank_transaction_explanations' && init.method === 'POST') {
    explained.push(JSON.parse(init.body).bank_transaction_explanation);
    return new Response(JSON.stringify({ bank_transaction_explanation: { url: `${BASE}/v2/bank_transaction_explanations/${explained.length}` } }), { status: 201, headers: { location: `${BASE}/v2/bank_transaction_explanations/${explained.length}` } });
  }
  if (u.pathname === '/v2/bank_transaction_explanations') return json({ bank_transaction_explanations: (acct.explanations || []).filter(() => u.searchParams.get('bank_account')) });
  if (u.pathname === '/v2/properties') return json({ properties: acct.properties || [] });
  if (u.pathname === '/v2/accounting/transactions' && acct.startsOn && u.searchParams.get('from_date') < acct.startsOn) return new Response(JSON.stringify({ errors: { error: { message: 'No accounting period includes the specified dates' } } }), { status: 400 });
  const one = u.pathname.match(/^\/v2\/bank_transactions\/(\w+)$/);
  if (one) {
    const line = acct.tx.find((t) => t.url.endsWith(`/${one[1]}`));
    const parts = (acct.explanations || []).filter((x) => x.bank_transaction === line.url);
    const left = Number(line.amount) - parts.reduce((sum, x) => sum + Number(x.gross_value), 0);
    return json({ bank_transaction: { ...line, unexplained_amount: String(left), bank_transaction_explanations: parts } });
  }
  if (init.method === 'PUT' && u.pathname.startsWith('/v2/bank_transaction_explanations/')) {
    const x = acct.explanations.find((e) => e.url === url);
    Object.assign(x, JSON.parse(init.body).bank_transaction_explanation);
    return json({ bank_transaction_explanation: x });
  }
  if (u.pathname === '/v2/accounting/transactions' && acct.ledger) return json({ transactions: acct.ledger.filter((t) => t.dated_on >= u.searchParams.get('from_date') && t.dated_on <= u.searchParams.get('to_date')) });
  if (u.pathname === '/v2/bills') return json({ bills: acct.bills || [] });
  if (u.pathname === '/v2/projects') return json({ projects: [] });
  if (u.pathname === '/v2/bank_accounts') return json({ bank_accounts: acct.bank_accounts });
  if (u.pathname === '/v2/bank_transactions') return json({ bank_transactions: acct.tx.filter(() => u.searchParams.get('bank_account')) });
  return json({}, 404);
}

const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, headers: res.headers, body: res.body && res.headers['content-type']?.includes('json') ? JSON.parse(res.body) : res.body };
};

async function connect(entityId, token) {
  nextToken = token;
  const { body } = await call('POST', '/api/freeagent/connect', { entity_id: entityId });
  const state = new URL(body.url).searchParams.get('state');
  return call('GET', `/api/freeagent/callback?code=abc&state=${state}`);
}

beforeAll(async () => {
  process.env.APP_SECRET = 'test-secret';
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), freeagent: CFG, fetchImpl: fakeFetch, statementAi: null });
  joint = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint' })).body;
  company = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  oak = (await call('POST', '/api/properties', { entity_id: joint.id, name: '12 Oak Street', postcode: 'AB1 2CD', acquired_on: '2020-01-01' })).body;
  const elm = (await call('POST', '/api/properties', { entity_id: company.id, name: '7 Elm Road', postcode: 'CD3 4EF', acquired_on: '2020-01-01' })).body;
  expect(oak.id && elm.id).toBeTruthy();
  const text = [
    'Statement period: 01/11/2026 to 30/11/2026',
    '12 Oak Street, AB1 2CD', '01/11/2026 Rent received 950.00', '01/11/2026 Management fee (136.80)', '14/11/2026 Plumber 620.00',
    '7 Elm Road, CD3 4EF', '01/11/2026 Rent received 800.00', '01/11/2026 Management fee (115.20)', '20/11/2026 Gas safety certificate 75.00',
    'Total paid to you 803.00',
  ].join('\n');
  const st = (await call('POST', '/api/statements', { text })).body;
  expect((await call('POST', `/api/statements/${st.statement.id}/post`, {})).status).toBe(200);
});

afterAll(async () => {
  delete process.env.APP_SECRET;
  await app.close();
  await db.close();
});

describe('token encryption', () => {
  it('round-trips and is not plain text', () => {
    const s = seal('abc', 'k');
    expect(s).not.toContain('abc');
    expect(open(s, 'k')).toBe('abc');
    expect(seal('abc', '')).toBe('abc');
  });
});

describe('FreeAgent', () => {
  it('reports when it is set up', async () => {
    const res = await call('GET', '/api/freeagent/status');
    expect(res.body).toMatchObject({ configured: true, environment: 'sandbox', connections: [] });
  });

  it('connects an entity through OAuth and stores encrypted tokens', async () => {
    const res = await connect(joint.id, 'tok-joint');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/#/settings/freeagent?connected=${encodeURIComponent(joint.id)}`);
    const row = (await db.query('SELECT * FROM freeagent_connections WHERE entity_id = $1', [joint.id])).rows[0];
    expect(row.company_name).toBe('Joint A (landlord)');
    expect(row.access_token.startsWith('enc:v1:')).toBe(true);
    const approve = calls.find((c) => c.url.includes('/v2/token_endpoint'));
    expect(new URLSearchParams(approve.init.body).get('redirect_uri')).toBe(CFG.redirectUri);
  });

  it('refuses a reused or unknown state', async () => {
    const res = await call('GET', '/api/freeagent/callback?code=abc&state=nope');
    expect(res.headers.location).toMatch(/error=/);
  });

  it('imports bank transactions and matches each entity\'s share of the agent payment', async () => {
    await connect(company.id, 'tok-company');
    await db.query(`INSERT INTO recipes (id,slug,name,version,enabled,is_example,trigger,steps)
      VALUES ('bank','bank','Review',1,true,false,$1,$2)`,[
      JSON.stringify({kind:'event',event:'freeagent.unmatched'}),JSON.stringify([{id:'log',type:'log',name:'Log'}])]);
    const a = await call('POST', `/api/freeagent/${joint.id}/sync`, { from_date: '2026-11-01' });
    expect(a.body).toMatchObject({ accounts: 1, added: 2, matched: 1 });
    const again = await call('POST', `/api/freeagent/${joint.id}/sync`, { from_date: '2026-11-01' });
    expect(again.body.added).toBe(0);
    // Two identical amounts in the window: ambiguous, so left for a person.
    const b = await call('POST', `/api/freeagent/${company.id}/sync`, { from_date: '2026-11-01' });
    expect(b.body).toMatchObject({ added: 2, matched: 0 });
    const runs = (await db.query("SELECT inputs FROM recipe_runs WHERE recipe_id='bank'")).rows;
    expect(runs.map(r=>r.inputs.entityId)).toEqual([company.id,company.id]);

    const rec = (await call('GET', '/api/freeagent/reconciliation')).body;
    expect(rec.find((r) => r.entity_id === joint.id)).toMatchObject({ amount: 193.2, status: 'paid' });
    expect(rec.find((r) => r.entity_id === company.id)).toMatchObject({ amount: 609.8, transaction: null });

    const open = (await call('GET', `/api/freeagent/transactions?entity_id=${company.id}&status=unmatched&direction=in`)).body;
    expect(open).toHaveLength(2);
    const fixed = await call('PATCH', `/api/freeagent/transactions/${open[0].id}`, { statement_id: rec[0].statement_id });
    expect(fixed.body.match_status).toBe('matched');
    expect((await call('PATCH', `/api/freeagent/transactions/${open[1].id}`, { match_status: 'ignored' })).body.match_status).toBe('ignored');
    const rec2 = (await call('GET', '/api/freeagent/reconciliation')).body;
    expect(rec2.every((r) => r.status === 'paid')).toBe(true);
  });

  it('mirrors FreeAgent explanations into the books and follows edits and deletes there', async () => {
    const lines = async () => (await db.query("SELECT * FROM ledger_lines WHERE source = 'freeagent' AND entity_id = $1 ORDER BY date", [joint.id])).rows;
    // Transfers and balance-sheet categories are not profit or loss.
    expect((await lines()).map((l) => [l.category, Number(l.amount)])).toEqual([['Rental Income', 193.2], ['Repairs and Renewals', -40]]);
    // Reports for a connected entity use its FreeAgent books only, not the posted agent statement.
    const pnl = (await call('GET', `/api/reports/pnl?tax_year=2026&entity_id=${joint.id}`)).body;
    expect(pnl.entities[0].totals).toMatchObject({ income: 193.2, expenses: 40 });
    // Link the FreeAgent property: lines move onto 12 Oak Street.
    const targets = (await call('GET', `/api/freeagent/${joint.id}/targets`)).body;
    const row = targets.properties.find((p) => p.id === oak.id);
    expect(row.suggestion.url).toBe(`${BASE}/v2/properties/9`);
    const linked = await call('PUT', `/api/freeagent/properties/${oak.id}`, { freeagent_ref: row.suggestion.url });
    expect(linked.body.tagged).toBe(2);
    const books = (await call('GET', `/api/reports/books?tax_year=2026&entity_id=${joint.id}`)).body;
    expect(books.properties[0]).toMatchObject({ name: '12 Oak Street', income: 193.2, costs: 40, net: 153.2 });
    expect(books.unexplained.count).toBe(1);
    const bank = (await call('GET', `/api/reports/bank-lines?entity_id=${joint.id}`)).body;
    expect(bank.find((t) => t.description === 'Phone').category).toBe('Repairs and Renewals');
    // Deleted in FreeAgent: gone here at the next fetch.
    const saved = ACCOUNTS['tok-joint'].explanations;
    ACCOUNTS['tok-joint'].explanations = saved.filter((x) => !x.url.endsWith('/E1'));
    await call('POST', `/api/freeagent/${joint.id}/sync`, { from_date: '2026-11-01' });
    expect((await lines()).map((l) => l.category)).toEqual(['Rental Income']);
    ACCOUNTS['tok-joint'].explanations = saved;
  });

  it('agrees with FreeAgent on bills, refunds, VAT and invoices', async () => {
    const acct = ACCOUNTS['tok-joint'];
    const saved = { ...acct };
    const tx = (n, day, code, debit, source) => ({ url: `${BASE}/v2/accounting/transactions/${n}`, dated_on: day, category: `${BASE}/v2/categories/${code}`, nominal_code: code, debit_value: String(debit), source_item_url: `${BASE}/v2/${source}` });
    acct.explanations = [
      ...saved.explanations,
      { url: `${BASE}/v2/bank_transaction_explanations/E5`, dated_on: '2026-12-08', gross_value: '162.0', category: `${BASE}/v2/categories/285`, description: 'Refund', property: `${BASE}/v2/properties/9` },
      { url: `${BASE}/v2/bank_transaction_explanations/E6`, dated_on: '2026-12-09', gross_value: '500.0', paid_invoice: `${BASE}/v2/invoices/1` },
    ];
    acct.bills = [{ url: `${BASE}/v2/bills/3`, reference: 'Roof', property: `${BASE}/v2/properties/9` }];
    acct.ledger = [
      tx(1, '2026-12-06', '285', 33.33, 'bank_transaction_explanations/E1'), tx(2, '2026-12-05', '001', -193.2, 'bank_transaction_explanations/E2'),
      tx(3, '2026-12-08', '285', -162, 'bank_transaction_explanations/E5'), tx(4, '2026-11-20', '285', 3000, 'bills/3'),
      tx(5, '2026-12-01', '001', -500, 'invoices/1'), tx(6, '2026-12-07', '750', 50, 'bank_transaction_explanations/E4'),
    ];
    const before = (await db.query("SELECT id FROM ledger_lines WHERE external_ref LIKE '%/E1'")).rows[0]?.id;
    // The first sync that can read the ledger goes back to the start, not just 60 days.
    const r = (await call('POST', `/api/freeagent/${joint.id}/sync`, {})).body;
    expect(r).toMatchObject({ from: expect.stringMatching(/-04-06$/), books_note: null });
    const pnl = (await call('GET', `/api/reports/pnl?tax_year=2026&entity_id=${joint.id}`)).body;
    expect(pnl.entities[0].totals).toMatchObject({ income: 693.2, expenses: 2871.33, profit: -2178.13 });
    const books = (await call('GET', `/api/reports/books?tax_year=2026&entity_id=${joint.id}`)).body;
    expect(books.totals).toMatchObject({ income: 693.2, costs: 2871.33 });
    // The bill lands on its property, and a line already known keeps its identity.
    expect(books.properties.find((p) => p.property_id === oak.id)).toMatchObject({ income: 193.2, costs: 2871.33 });
    if (before) expect((await db.query("SELECT id FROM ledger_lines WHERE external_ref LIKE '%/E1'")).rows[0].id).toBe(before);
    const v = (await call('GET', `/api/reports/vacancies?tax_year=2026&entity_id=${joint.id}`)).body;
    expect(v.properties.find((p) => p.property_id === oak.id).rentCollected).toBe(193.2);
    expect(v.untied).toBe(500);
    for (const k of ['ledger', 'bills']) delete acct[k];
    acct.explanations = saved.explanations;
    const back = (await call('POST', `/api/freeagent/${joint.id}/sync`, { from_date: '2026-04-06' })).body;
    expect(back.books_note).toMatch(/Bank lines only/);
  });

  it('reads the ledger of a company whose books started after last tax year (F-387)', async () => {
    const acct = ACCOUNTS['tok-joint'];
    const saved = { ...acct };
    acct.startsOn = '2026-11-14';
    acct.ledger = [{ url: `${BASE}/v2/accounting/transactions/1`, dated_on: '2026-12-06', category: `${BASE}/v2/categories/285`, nominal_code: '285', debit_value: '40', source_item_url: `${BASE}/v2/bank_transaction_explanations/E1` }];
    const sync = async () => (await call('POST', `/api/freeagent/${joint.id}/sync`, { from_date: '2025-04-06' })).body.books_note;
    // Without a start date to go by, the note carries FreeAgent's own reason.
    expect(await sync()).toMatch(/FreeAgent replied 400: No accounting period includes the specified dates \(ledger, 6 Apr 2025 to /);
    acct.company = { ...acct.company, annual_accounting_periods: [{ starts_on: '2026-11-14', ends_on: '2027-11-30' }] };
    expect(await sync()).toBeNull();
    for (const k of ['ledger', 'startsOn']) delete acct[k];
    acct.company = saved.company;
    await sync();
  });

  it('asks for the ledger one accounting period at a time', () => {
    const young = { annual_accounting_periods: [{ starts_on: '2025-06-10', ends_on: '2026-06-30' }, { starts_on: '2026-07-01', ends_on: '2027-06-30' }] };
    expect(ledgerWindows(young, '2025-04-06', '2026-12-23')).toEqual([['2025-06-10', '2026-06-30'], ['2026-07-01', '2026-12-23']]);
    expect(ledgerWindows(young, '2026-10-24', '2026-12-23')).toEqual([['2026-10-24', '2026-12-23']]);
    // After the last period, and with no periods listed.
    expect(ledgerWindows(young, '2027-06-01', '2027-08-01')).toEqual([['2027-06-01', '2027-06-30'], ['2027-07-01', '2027-08-01']]);
    expect(ledgerWindows({ company_start_date: '2025-06-10' }, '2025-04-06', '2026-12-23')).toEqual([['2025-06-10', '2026-06-09'], ['2026-06-10', '2026-12-23']]);
    expect(ledgerWindows({}, '2026-04-06', '2026-12-23')).toEqual([['2026-04-06', '2026-12-23']]);
  });

  it("saves the owner's change to a bank line in FreeAgent and reads it back (F-385, F-386)", async () => {
    await call('POST', `/api/freeagent/${joint.id}/categories`);
    const { id } = (await db.query("SELECT id FROM bank_transactions WHERE description = 'Phone'")).rows[0];
    const line = (await call('GET', `/api/freeagent/bank-lines/${id}`)).body;
    expect(line).toMatchObject({ amount: -40, unexplained_amount: 0, vat: false, targets: [{ kind: 'property' }] });
    expect(line.explanations).toMatchObject([{ gross_value: -40, description: 'Phone repair', fixed: null }]);
    const fees = `${BASE}/v2/categories/366`;
    const r = await call('PATCH', `/api/freeagent/bank-lines/${id}`, { category: fees });
    expect(r.body).toMatchObject({ saved: true, line: { category: 'Letting Agent Fees' } });
    expect(r.body.warning).toBeUndefined();
    const mirrored = () => db.query("SELECT category, amount::float FROM ledger_lines WHERE external_ref LIKE '%/E1'").then((x) => x.rows[0]);
    expect(await mirrored()).toEqual({ category: 'Letting Agent Fees', amount: -40 });

    // Lowering the amount leaves the rest to explain. Nothing beyond the line itself is accepted.
    const part = line.explanations[0].url;
    expect((await call('PATCH', `/api/freeagent/bank-lines/${id}`, { explanation: part, gross_value: -41 })).status).toBe(400);
    expect((await call('PATCH', `/api/freeagent/bank-lines/${id}`, { explanation: part, gross_value: 10 })).status).toBe(400);
    expect((await call('PATCH', `/api/freeagent/bank-lines/${id}`, { category: 'https://example.test/x' })).status).toBe(400);
    await call('PATCH', `/api/freeagent/bank-lines/${id}`, { explanation: part, gross_value: -30, description: 'Part' });
    expect((await call('GET', `/api/freeagent/bank-lines/${id}`)).body).toMatchObject({ unexplained_amount: -10, explanations: [{ gross_value: -30, description: 'Part' }] });
    expect(await mirrored()).toMatchObject({ amount: -30 });
    await call('PATCH', `/api/freeagent/bank-lines/${id}`, { explanation: part, gross_value: -40, category: `${BASE}/v2/categories/285`, description: 'Phone repair' });
    expect(await mirrored()).toEqual({ category: 'Repairs and Renewals', amount: -40 });

    // What pays an invoice, or is locked, stays FreeAgent's to change.
    const x = ACCOUNTS['tok-joint'].explanations.find((e) => e.url === part);
    x.is_locked = true;
    expect((await call('PATCH', `/api/freeagent/bank-lines/${id}`, { description: 'No' })).body.error).toMatch(/locked/);
    delete x.is_locked;
    await db.query("UPDATE bank_transactions SET explanation_status = 'none' WHERE id = $1", [id]);
  });

  it('refreshes an expired access token', async () => {
    await db.query("UPDATE freeagent_connections SET expires_at = now() - interval '1 minute' WHERE entity_id = $1", [joint.id]);
    const before = calls.length;
    expect((await call('POST', `/api/freeagent/${joint.id}/sync`, {})).status).toBe(200);
    const refresh = calls.slice(before).find((c) => c.url.endsWith('/v2/token_endpoint'));
    expect(new URLSearchParams(refresh.init.body).get('grant_type')).toBe('refresh_token');
  });

  it('reads FreeAgent categories per entity, maps them, and explains a bank line only after approval', async () => {
    expect((await call('POST', `/api/freeagent/${joint.id}/categories`)).body).toMatchObject({ categories: 4 });
    let map = (await call('GET', `/api/freeagent/categories?entity_id=${joint.id}`)).body[0];
    const row = (name) => map.rows.find((r) => r.appCategory === name);
    expect(row('Rent').suggestion.nominal_code).toBe('001');
    expect(row('Repairs').suggestion.nominal_code).toBe('285');
    expect(row('Letting agent fees').suggestion.nominal_code).toBe('366');

    const tx = (await call('GET', `/api/freeagent/transactions?entity_id=${joint.id}&status=matched`)).body[0];
    const early = await call('POST', `/api/freeagent/transactions/${tx.id}/explain`, {});
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/Map these/);

    for (const [cat, code] of [['Rent', '001'], ['Repairs', '285'], ['Letting agent fees', '366']]) {
      map = (await call('PUT', '/api/freeagent/categories/map', { entity_id: joint.id, appCategory: cat, nominal_code: code })).body[0];
    }
    expect(row('Rent').chosen.nominal_code).toBe('001');
    const preview = (await call('GET', `/api/freeagent/transactions/${tx.id}/explanation`)).body;
    expect(preview.reduce((s, e) => s + e.gross_value, 0)).toBeCloseTo(193.2, 2);

    const a = await call('POST', `/api/freeagent/transactions/${tx.id}/explain`, {});
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ kind: 'freeagent', executor: 'app', status: 'pending' });
    expect((await call('POST', `/api/freeagent/transactions/${tx.id}/explain`, {})).status).toBe(409);
    expect(explained).toHaveLength(0);

    // This case starts with a genuinely open bank line in both systems.
    const account=ACCOUNTS['tok-joint'];
    const previous=account.explanations;
    account.explanations=previous.filter(part=>!part.bank_transaction?.endsWith('/11'));
    let done;
    try {
      done = (await call('POST', `/api/approvals/${a.body.id}/decide`, { decision: 'approve' })).body;
    } finally { account.explanations=previous; }
    expect(done.status).toBe('done');
    expect(explained).toHaveLength(3);
    expect(explained.map((e) => e.category).sort()).toEqual([`${BASE}/v2/categories/001`, `${BASE}/v2/categories/285`, `${BASE}/v2/categories/366`]);
    expect(explained.every((e) => e.bank_transaction === `${BASE}/v2/bank_transactions/11` && e.dated_on === '2026-12-05')).toBe(true);
    expect((await db.query('SELECT explanation_status FROM bank_transactions WHERE id = $1', [tx.id])).rows[0].explanation_status).toBe('explained');

    // Any other line: one category, chosen by you.
    const phone = (await db.query("SELECT id FROM bank_transactions WHERE description = 'Phone'")).rows[0];
    expect((await call('POST', `/api/freeagent/transactions/${phone.id}/explain`, { category: 'Repairs' })).body.error).toMatch(/Already explained/);
    await db.query("UPDATE bank_transactions SET fa_explained=false, unexplained_amount=amount WHERE id=$1",[phone.id]);
    expect((await call('POST', `/api/freeagent/transactions/${phone.id}/explain`, {})).body.error).toMatch(/Pick a category/);
    const b = await call('POST', `/api/freeagent/transactions/${phone.id}/explain`, { category: 'Repairs' });
    expect(b.body.payload.explanations[0]).toMatchObject({ gross_value: -40, appCategory: 'Repairs' });
    await call('POST', `/api/approvals/${b.body.id}/decide`, { decision: 'reject' });
    expect(explained).toHaveLength(3);
    expect((await db.query('SELECT explanation_status FROM bank_transactions WHERE id = $1', [phone.id])).rows[0].explanation_status).toBe('none');
    // The local copy is stale. The phone expense is already explained remotely.
    const stale = await call('POST', `/api/freeagent/transactions/${phone.id}/explain`, {category:'Repairs'});
    const result = await call('POST', `/api/approvals/${stale.body.id}/decide`, {decision:'approve'});
    expect(result.body.status).toBe('done');
    expect(explained).toHaveLength(3);
    expect((await db.query('SELECT fa_explained FROM bank_transactions WHERE id=$1',[phone.id])).rows[0].fa_explained).toBe(true);
    // A sync proposes matched lines on its own once categories are mapped (this one is already explained).
    expect((await call('POST', `/api/freeagent/${joint.id}/sync`, {})).body.proposed).toEqual({ proposed: 0, skipped: 0 });
  });

  it('syncs everything for a scheduled job, and disconnects', async () => {
    const all = (await call('POST', '/api/freeagent/sync-all')).body;
    expect(all.filter((r) => r.ok)).toHaveLength(2);
    expect((await call('DELETE', `/api/freeagent/${company.id}`)).status).toBe(200);
    expect((await call('GET', '/api/freeagent/status')).body.connections).toHaveLength(1);
  });
});
