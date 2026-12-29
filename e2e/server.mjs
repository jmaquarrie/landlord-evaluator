// The app with a database in memory and made-up records, for the browser tests. It talks to nothing outside.
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../server/src/app.js';
import { connectMemory, migrate } from '../server/src/db.js';
import { setFollowedSender } from '../server/src/domain/email.js';
import { PORT } from './port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const base = `http://127.0.0.1:${PORT}`;
const db = await connectMemory();
await migrate(db);
let seeded = false;
const app = await buildApp({
  db,
  attachmentsDir: await mkdtemp(path.join(os.tmpdir(), 'nectaros-e2e-')),
  staticDir: path.join(root, 'dist'),
  statementAi: null,
  fetchImpl: async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }),
  agent: { notify: null, askAi: null, env: { APP_SECRET: 'browser-tests-only' } },
});
app.get('/ready', (_req, reply) => reply.code(seeded ? 200 : 503).send({ ready: seeded }));
await app.listen({ host: '127.0.0.1', port: PORT });

let cookie = '';
async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  cookie ||= res.headers.get('set-cookie')?.split(';')[0] || '';
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const add = (url, body) => call('POST', `/api/${url}`, body);
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

await add('auth/setup', { email: 'sam@example.com', name: 'Sam Sample', password: 'correct-horse-battery-9' });
await call('PATCH', '/api/auth/preferences', { appearance: { mode: 'device' } }); // light or dark, as each test's browser asks
const person = await add('people', { name: 'Sam Sample' });
const entity = await add('entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' });
await add('entity-shares', { entity_id: entity.id, person_id: person.id, share: 1, effective_from: '2017-01-01' });
const company = await add('companies', { name: 'Sample Lettings', kind: 'Letting agent', email: 'office@agent.example', phone: '+441253000001' });
const agent = await add('contacts', { kind: 'Letting agent', name: 'Priya Agent', company: company.name, company_id: company.id, email: 'priya@agent.example', phone: '+441253000001' });
await add('contacts', { kind: 'Contractor', name: 'Tom Sparks', email: 'tom@example.com', phone: '+441253000002', trades: ['Electrician'], core_team: true });
const property = await add('properties', { entity_id: entity.id, name: '12 Sample Street', address: '12 Sample Street, Blackpool', postcode: 'FY3 9AA', nation: 'england',
  tenure: 'freehold', status: 'owned', strategy: 'single_let', acquired_on: '2024-03-30', purchase_price: 67000, purchase_costs: 4000, beds: 2, letting_agent_id: agent.id });
await add('tenancies', { property_id: property.id, tenants: ['Jo Tenant'], status: 'current', start_on: '2024-05-01', rent: 795, rent_frequency: 'monthly', rent_due_day: 1, deposit: 795, deposit_scheme: 'DPS' });
await add('loans', { entity_id: entity.id, property_id: property.id, lender: 'Sample Bank', balance: 48000, rate: 5.4, rate_type: 'fixed', fixed_until: day(200), repayment_type: 'interest_only', monthly_payment: 216 });
await add('insurance', { entity_id: entity.id, property_id: property.id, insurer: 'Sample Insurer', policy_number: 'S1', renews_on: day(18), premium: 240 });
await add('valuations', { property_id: property.id, valued_on: day(-40), amount: 95000, source: 'estimate' });
const project = (await add('projects/from-template', { template_id: 'tpl-brr-purchase-to-let-v1', entity_id: entity.id, property_id: property.id, name: '12 Sample Street BRR', start_on: day(-30) }));
for (const [id, address, stage, price] of [['d1', 'Alpha Avenue', 'Viewed', 90000], ['d2', 'Beta Road', 'Lead', 105000], ['d3', 'Gamma Street', 'Offered', 85000]]) {
  await add('deals', { id, stage, data: { id, createdAt: `${day(-10)}T10:00:00Z`, address, postcode: 'FY3 9AB', propertyType: 'terraced', beds: 3, floorArea: 78, epc: 'E', askingPrice: price, listedDays: 60,
    signals: ['modernisation'], purchasePrice: price * 0.92, refurbScope: 'medium', refurbCost: 20000, arv: price * 1.5, rent: 795, nation: 'england', tenure: 'freehold', notes: '', offers: [], monthsToRefi: 6, serviceCharge: 0, refurbItems: [] } });
}
await add('viewings', { deal_id: 'd1', title: 'Viewing: Alpha Avenue', address: 'Alpha Avenue', postcode: 'FY3 9AB', scheduled_for: `${day(0)}T14:00:00Z`, contact_id: agent.id });
await add('approvals', { kind: 'email', title: 'Chase the EICR for 12 Sample Street', summary: 'Email to Priya', payload: { action: 'send_email', to: 'priya@agent.example', subject: 'EICR', body: 'Could you send the current EICR?' } });
await add('recipes/seed-examples', {});
const recipe = await add('recipes', { name: 'Get a roof quote', description: 'Emails a contractor, waits for the reply and tells you the price.', enabled: true, trigger: { kind: 'manual' }, limits: { maxSpendGBP: 0 },
  inputs: [{ key: 'contact', label: 'Contractor', type: 'contact', required: true }],
  steps: [
    { id: 'ask', type: 'approval.ask', name: 'Check the email', config: { title: 'Send this email?', summary: 'Asking for a price.' } },
    { id: 'mail', type: 'email.send', name: 'Ask for a quote', config: { to: '{{inputs.contact.email}}', subject: 'Roof quote', body: 'Could you quote for the roof?' } },
    { id: 'reply', type: 'wait.event', name: 'Wait for the reply', config: { kind: 'email.reply', timeoutDays: 5 } },
    { id: 'tell', type: 'notify', name: 'Tell me the price', config: { title: 'Quote is in', message: 'Have a look', where: 'today' } },
  ] });
const recipeRun = (await add(`recipes/${recipe.id}/dry-run`, { mockScenario: 'quote_given', inputs: { contact: { id: agent.id, name: agent.name, email: agent.email } } }));
// Its question is answered, so the run has something done, something it waits for and something still to come.
const recipeRunId = recipeRun.run?.id || recipeRun.id;
for (const a of (await call('GET', `/api/runs/${recipeRunId}`)).approvals) await add(`approvals/${a.id}/decide`, { decision: 'approve' });
await add(`runs/${recipeRunId}/tick`, {});
await setFollowedSender(db, agent.email, true, 'browser-test');
await add('email/intake', { message_id: 'm1', mailbox: 'sam@example.com', from: 'Priya Agent <priya@agent.example>', to: ['sam@example.com'], subject: 'EICR for 12 Sample Street', text: 'The electrician can test on Tuesday.', date: `${day(-1)}T07:40:00Z` });
const { statement } = await add('statements', { text: ['Statement period: 01/11/2026 to 30/11/2026', '12 Sample Street, FY3 9AA', '01/11/2026 Rent received 795.00', '01/11/2026 Management fee (79.50)', 'Total paid to you 715.50'].join('\n') });
// What the deal for the sample property said, and three months of figures, so Reports has something to compare.
await db.query("INSERT INTO deals (id, stage, data, property_id) VALUES ('d0', 'Refinanced', $1, $2)", [JSON.stringify({ id: 'd0', createdAt: '2024-01-10T10:00:00Z', address: '12 Sample Street', postcode: 'FY3 9AA', propertyId: property.id,
  askingPrice: 70000, purchasePrice: 67000, refurbCost: 12000, arv: 92000, rent: 750, monthsToRefi: 6, serviceCharge: 0, offers: [], signals: [], refurbItems: [] }), property.id]);
for (const [month, value] of [['2026-10', 90000], ['2026-11', 93000], ['2026-12', 95000]]) {
  await db.query('INSERT INTO performance_months (entity_id, month, taken_on, value, debt, income, growth) VALUES ($1, $2, $3, $4, 48000, 3900, 2800)', [entity.id, month, `${month}-28`, value]);
}
// A dashboard with one report of each shape.
const dashboard = await add('report-builder/dashboards', { name: 'My numbers' });
const { templates } = await call('GET', '/api/report-builder/schema');
const madeReports = [];
for (const id of ['tpl-deals-by-stage', 'tpl-deal-value-by-strategy', 'tpl-deals-created-monthly', 'tpl-tasks-by-priority', 'tpl-loans-by-lender', 'tpl-rent-roll-by-property', 'tpl-contacts-table']) {
  const { name, description, object_type, config } = templates.find((t) => t.id === id);
  madeReports.push(await add('report-builder/reports', { name, description, object_type, config, dashboard_ids: [dashboard.id] }));
}
const rates = await add('report-builder/reports', { name: 'Average price by stage', object_type: 'deals', dashboard_ids: [dashboard.id],
  config: { chartType: 'pivot', groupBy: 'stage', metrics: [{ field: 'asking_price', agg: 'avg', label: 'Average price' }, { field: 'id', agg: 'count', label: 'Deals' }] } });
// And two of the app's own beside them.
for (const id of ['finance:balance-sheet/figures', 'dashboard:pipeline']) await add(`report-builder/dashboards/${dashboard.id}/reports`, { report_id: id, width: id.endsWith('figures') ? 2 : 1 });
const first = (x) => (Array.isArray(x) ? x : x.items || x.recipes || x.rows)[0]?.id;

// Someone with only some areas switched on, signed in on their own.
// Invoices: from an owner and from a person, one issued, one still a draft.
const cleanerPerson = await add('people', { name: 'Alex Sample' });
const put = (url, body) => call('PUT', `/api/${url}`, body);
const sender = await put('invoicing/senders', { entity_id: entity.id, name: 'Sample Homes Ltd', address: '1 Sample Road, Blackpool', prefix: 'SH', sort_code: '00-00-00', account_number: '00000000' });
const cleaner = await put('invoicing/senders', { person_id: cleanerPerson.id, name: 'Alex Sample', address: '2 Sample Road, Blackpool', prefix: 'AS' });
const billed = { to_name: 'Sample Lettings', to_address: '3 Sample Road, Blackpool', to_email: 'office@example.com', dated_on: day(-20), terms_days: 14 };
const invoice = await add('invoicing/invoices', { ...billed, sender_id: sender.id, property_id: property.id, lines: [{ description: 'Management fee', quantity: '1', price: '120' }] });
await add(`invoicing/invoices/${invoice.id}/issue`, {});
// Two that are in FreeAgent as well: one part paid and edited there, and one sent there as a draft.
const inFreeagent = async (dated, copy) => {
  const { id } = await add('invoicing/invoices', { ...billed, sender_id: sender.id, dated_on: day(dated), lines: [{ description: 'Management fee', quantity: '1', price: '200' }] });
  const { number, due_on } = await add(`invoicing/invoices/${id}/issue`, {});
  const row = { reference: number, dated_on: day(dated), due_on, total_value: 200, due_value: 200, paid_value: 0, status: 'Draft', items: [{ description: 'Management fee', quantity: 1, price: 200 }], ...copy };
  await db.query(`INSERT INTO invoices (id, entity_id, freeagent_url, contact_name, ${Object.keys(row).join(', ')}) VALUES ($1, $2, $3, 'Sample Lettings', ${Object.keys(row).map((_, i) => `$${i + 4}`).join(', ')})`,
    [`fa-${id}`, entity.id, `https://api.freeagent.com/v2/invoices/${id}`, ...Object.values(row).map((v) => (Array.isArray(v) ? JSON.stringify(v) : v))]);
  await db.query('UPDATE sales_invoices SET freeagent_invoice_id = $2 WHERE id = $1', [id, `fa-${id}`]);
  return id;
};
const editedInvoice = await inFreeagent(-3, { status: 'Open', total_value: 220, due_value: 120, paid_value: 100, items: [{ description: 'Management fee', quantity: 1, price: 220 }] });
const sentInvoice = await inFreeagent(-2, {});
const draftInvoice = await add('invoicing/invoices', { ...billed, sender_id: cleaner.id, dated_on: day(0), lines: [{ description: 'Cleaning', quantity: '3', price: '18.50' }] });
await add('users', { email: 'manager@example.com', name: 'Robin Manager', password: 'correct-horse-battery-9', role: 'manager', areas: ['calendar', 'properties', 'work', 'contacts'] });
const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager@example.com', password: 'correct-horse-battery-9' }) });
const managerCookie = login.headers.get('set-cookie').split(';')[0];

const email = first(await call('GET', '/api/email?status=all'));
if (!email) throw new Error('Email detail test requires a sample message');
await writeFile(path.join(import.meta.dirname, '.state.json'), JSON.stringify({ cookie, managerCookie, ids: {
  property: property.id, project: project.project?.id || project.id, contact: agent.id, company: company.id, entity: entity.id, statement: statement.id, deal: 'd1', invoice: invoice.id, draftinvoice: draftInvoice.id, editedinvoice: editedInvoice, sentinvoice: sentInvoice, dashboard: dashboard.id, report: madeReports[0].id, pivot: rates.id,
  email, recipe: recipe.id, run: recipeRunId,
} }));
seeded = true;
