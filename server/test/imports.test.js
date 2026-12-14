// Learned statement wording, email logging, AI alert fallback, CSV imports, capital vs revenue,
// OCR, property strategies and templates, and the Hermes MCP server.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { parseCsv, money, ukDate } from '../../src/lib/csv.js';
import { suggestCapitalRevenue } from '../../src/lib/capitalRevenue.js';
import { phraseOf } from '../src/domain/learning.js';
import { summaryOf } from '../src/domain/emails.js';
import { indexAttachment } from '../src/domain/documents.js';
import { ocrAvailable } from '../src/domain/ocr.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../../connectors/hermes-mcp/server.js';

const HAS_OCR = await ocrAvailable();

const TOKEN = 'tok';
let db;
let app;
let dir;
let co;
let prop;
let aiCalls = 0;
const fakeAi = async (url, init) => {
  aiCalls++;
  const body = JSON.parse(init.body);
  const content = body.messages[1].content.includes('properties to rent') || body.messages[1].content.includes('property to rent')
    ? { listings: [] }
    : { listings: [{ portal: 'other', listingId: 'x1', url: 'https://agent.example/p/1', address: '9 Sample Lane', postcode: 'AB1 3CD', price: 120000, beds: 2, propertyType: 'terraced', reduced: false }] };
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${TOKEN}` } });
  return { status: res.statusCode, body: (res.headers['content-type'] || '').includes('json') ? JSON.parse(res.body) : res.body };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'att-'));
  app = await buildApp({ db, apiToken: TOKEN, attachmentsDir: dir, statementAi: null, fetchImpl: fakeAi, agent: { notify: null, askAi: { url: 'https://ai.example/v1', model: 'free-model' } } });
  co = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  prop = (await call('POST', '/api/properties', { entity_id: co.id, name: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2024-01-01' })).body;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('statement wording learned from corrections', () => {
  const TEXT = 'Statement period 01/11/2026 to 30/11/2026\n12 Sample Street AB1 2CD\n05/11/2026 Rent received 900.00\n10/11/2026 Drain unblocking by Sample Drains Ltd 120.00\nFlat 2, Other Place AB9 9ZZ\n12/11/2026 Rent received 500.00\nAmount paid to you 1280.00';
  it('makes phrases without dates, amounts or postcodes', () => {
    expect(phraseOf('10/11/2026 Drain unblocking by Sample Drains Ltd £120.00')).toBe('drain unblocking by sample');
    expect(phraseOf('Flat 2, Other Place AB1 9ZZ', 6)).toBe('flat other place');
    expect(phraseOf('12 34')).toBe(null);
  });

  it('remembers a category and a property, and uses them after two corrections or on accept', async () => {
    const upload = async () => (await call('POST', '/api/statements', { text: TEXT })).body;
    for (let i = 0; i < 2; i++) {
      const s = await upload();
      const drain = s.lines.find((l) => /Drain/.test(l.description));
      expect(drain.category).not.toBe('Repairs');
      await call('PATCH', `/api/statements/${s.statement.id}/lines/${drain.id}`, { category: 'Repairs' });
      const other = s.lines.find((l) => /Other Place/.test(l.property_hint || ''));
      if (i === 0) await call('PATCH', `/api/statements/${s.statement.id}/lines/${other.id}`, { property_id: prop.id });
    }
    const learned = (await call('GET', '/api/statements/learned')).body;
    const cat = learned.find((w) => w.kind === 'category');
    expect(cat).toMatchObject({ phrase: 'drain unblocking by sample', category: 'Repairs', times: 2, active: true });
    const alias = learned.find((w) => w.kind === 'property');
    expect(alias).toMatchObject({ phrase: 'flat other place', times: 1, active: false, property_name: '12 Sample Street' });
    let s = await upload();
    expect(s.lines.find((l) => /Drain/.test(l.description)).category).toBe('Repairs');
    expect(s.lines.find((l) => /Other Place/.test(l.property_hint || ''))?.property_id ?? null).toBe(null);
    await call('PATCH', `/api/statements/learned/${alias.id}`, { status: 'accepted' });
    s = await upload();
    expect(s.lines.find((l) => Math.abs(l.amount) === 500).property_id).toBe(prop.id);
    await call('PATCH', `/api/statements/learned/${cat.id}`, { status: 'rejected' });
    s = await upload();
    expect(s.lines.find((l) => /Drain/.test(l.description)).category).not.toBe('Repairs');
  });
});

describe('emails on contact timelines', () => {
  it('logs emails from and to known contacts once, and ignores strangers', async () => {
    await call('PUT', '/api/config/settings/email_logging', { value: { ownAddresses: ['me@example.com'], ignoreDomains: ['rightmove.co.uk'], summaryChars: 400 } });
    const agent = (await call('POST', '/api/contacts', { name: 'Sam Agent', kind: 'Letting agent', email: 'Sam@Sample-Lettings.example' })).body;
    const incoming = { messageId: '<m1@x>', from: 'Sam Agent <sam@sample-lettings.example>', to: ['me@example.com'], subject: 'Gas safety booked', text: 'Hi, booked for Tuesday.\n\nOn Mon, me wrote:\n> old text', date: '2026-12-01T10:00:00Z' };
    expect((await call('POST', '/api/intake/email', incoming)).body.logged).toEqual([{ contact_id: agent.id, name: 'Sam Agent', direction: 'in' }]);
    expect((await call('POST', '/api/intake/email', incoming)).body.logged).toEqual([]);
    const out = await call('POST', '/api/intake/email', { messageId: '<m2@x>', from: 'me@example.com', to: 'sam@sample-lettings.example, stranger@else.example', subject: 'Thanks', text: 'Great' });
    expect(out.body.logged[0]).toMatchObject({ direction: 'out' });
    expect((await call('POST', '/api/intake/email', { from: 'nobody@else.example', to: 'me@example.com', subject: 'Spam' })).body.skipped).toMatch(/No known contact/);
    const acts = (await call('GET', `/api/contact-activities?contact_id=${agent.id}&sort=happened_at`)).body;
    expect(acts).toHaveLength(2);
    expect(acts.find((a) => a.direction === 'in').summary).toBe('Gas safety booked: Hi, booked for Tuesday.');
    expect(summaryOf('S', 'x'.repeat(50), 20)).toHaveLength(20);
  });
});

describe('AI fallback for alert emails', () => {
  it('asks the AI model only when the built-in reader finds nothing', async () => {
    const before = aiCalls;
    const r = (await call('POST', '/api/intake/listings', { email: { subject: 'New homes', text: 'A new layout with no portal links. 9 Sample Lane AB1 3CD £120,000' } })).body;
    expect(r).toMatchObject({ found: 1, reader: 'ai', created: 1 });
    expect(aiCalls).toBe(before + 1);
    const usage = (await db.query("SELECT job FROM ai_usage WHERE job = 'alert_email'")).rows;
    expect(usage).toHaveLength(1);
    const built = (await call('POST', '/api/intake/listings', { email: { subject: 'Rightmove', text: '3 bed terraced house\n1 Sample Road, Town AB1 4EF\n£95,000\nhttps://www.rightmove.co.uk/properties/123456' } })).body;
    expect(built.reader).toBe('built-in');
    expect(aiCalls).toBe(before + 1);
  });
});

describe('CSV imports', () => {
  it('reads CSV, UK dates and money', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(ukDate('05/11/2026')).toBe('2026-11-05');
    expect(ukDate('5 Nov 2026')).toBe('2026-11-05');
    expect(money('(1,234.50)')).toBe(-1234.5);
    expect(money('£12')).toBe(12);
  });

  it('previews, imports and dedupes money lines, guessing categories and capital vs revenue', async () => {
    const csv = 'Date,Description,Paid in,Paid out\n01/12/2026,Rent from Sample Lettings,900.00,\n02/12/2026,Drain unblocking by Sample Drains,,80.00\n03/12/2026,Loft conversion deposit,,5000\nbad,Nothing,,\n';
    const preview = (await call('POST', '/api/import/ledger', { csv, property_id: prop.id })).body;
    expect(preview.mapping).toMatchObject({ date: 'Date', description: 'Description', paidIn: 'Paid in', paidOut: 'Paid out' });
    expect(preview.counts).toMatchObject({ total: 4, ok: 3, errors: 1 });
    const [rent, drain, loft] = preview.rows;
    expect(rent.record).toMatchObject({ amount: 900, entity_id: co.id, capital_or_revenue: 'revenue' });
    expect(drain.record.amount).toBe(-80);
    expect(loft.record.capital_or_revenue).toBe(null); // a guess, left for review
    const saved = (await call('POST', '/api/import/ledger', { csv, property_id: prop.id, dryRun: false })).body;
    expect(saved.saved).toBe(3);
    const again = (await call('POST', '/api/import/ledger', { csv, property_id: prop.id })).body;
    expect(again.counts).toMatchObject({ ok: 0, duplicate: 3 });
  });

  it('imports certificates and tenancies by property name or postcode', async () => {
    const certs = 'Property,Certificate,Issued,Expiry\nAB1 2CD,Gas safety,01/03/2026,01/03/2027\n12 Sample Street,EICR,01/01/2025,\nUnknown Road,EPC,01/01/2020,\n';
    const r = (await call('POST', '/api/import/compliance', { csv: certs, dryRun: false })).body;
    expect(r.saved).toBe(2);
    expect(r.counts.errors).toBe(1);
    const items = (await call('GET', `/api/compliance?property_id=${prop.id}`)).body;
    expect(items.find((i) => i.rule_key === 'eicr').next_due).toBe('2030-01-01'); // 60 months from the rule
    const ten = 'Property,Tenants,Rent,Frequency,Start,Deposit\n12 Sample Street,Tenant One & Tenant Two,950,pcm,01/02/2026,1000\n';
    const t = (await call('POST', '/api/import/tenancies', { csv: ten, dryRun: false })).body;
    expect(t.saved).toBe(1);
    const rows = (await call('GET', `/api/tenancies?property_id=${prop.id}`)).body;
    expect(rows[0]).toMatchObject({ tenants: ['Tenant One', 'Tenant Two'], rent: 950, rent_frequency: 'monthly', start_on: '2026-02-01', deposit: 1000 });
  });
});

describe('capital vs revenue', () => {
  it('suggests and lists lines to classify', async () => {
    const cfg = (await db.query("SELECT value FROM settings WHERE key = 'capital_revenue'")).rows[0].value;
    expect(suggestCapitalRevenue({ category: 'Stamp duty', amount: -5000 }, cfg)).toMatchObject({ value: 'capital', sure: true });
    expect(suggestCapitalRevenue({ category: 'Repairs', description: 'Boiler repair', amount: -200 }, cfg)).toMatchObject({ value: 'revenue', sure: false });
    expect(suggestCapitalRevenue({ category: 'Other', description: 'Skip hire', amount: -200, projectBeforeLet: true }, cfg).value).toBe('capital');
    const list = (await call('GET', '/api/ledger/to-classify')).body;
    const loft = list.find((l) => /Loft/.test(l.description));
    expect(loft.suggestion).toMatchObject({ value: 'capital' });
    expect((await call('POST', '/api/ledger/classify', { items: [{ id: loft.id, value: 'capital' }] })).body.updated).toBe(1);
    expect((await call('GET', '/api/ledger/to-classify')).body.some((l) => l.id === loft.id)).toBe(false);
  });
});

describe('property strategies', () => {
  it('adds HMO, SA and commercial checks and templates', async () => {
    const hmo = (await call('PATCH', `/api/properties/${prop.id}`, { strategy: 'hmo' })).body;
    expect(hmo.strategy).toBe('hmo');
    expect((await call('PATCH', `/api/properties/${prop.id}`, { strategy: 'castle' })).status).toBe(400);
    const rules = (await call('GET', '/api/config/settings')).body.compliance_rules;
    expect(rules.find((r) => r.key === 'hmo_licence').strategies).toEqual(['hmo']);
    expect(rules.find((r) => r.key === 'gas_safety').strategies).toBeUndefined();
    const templates = (await call('GET', '/api/config/templates')).body.map((t) => t.name);
    expect(templates).toEqual(expect.arrayContaining(['HMO conversion', 'Serviced accommodation setup']));
  });
});

describe('OCR', () => {
  it.runIf(HAS_OCR)('reads text from a photo', async () => {
    // Render a small image with ImageMagick if present, else skip quietly.
    let ok = true;
    try {
      execFileSync('convert', ['-size', '900x200', 'xc:white', '-font', 'DejaVu-Sans', '-pointsize', '48', '-fill', 'black', '-annotate', '+20+120', 'GAS SAFETY RECORD', path.join(dir, 'photo.png')]);
    } catch {
      ok = false;
    }
    if (!ok) return;
    const row = { id: 'att-ocr', record_type: 'property', record_id: prop.id, filename: 'photo.png', mime: 'image/png', storage_key: 'photo.png', tags: [] };
    await db.query("INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key) VALUES ($1, $2, $3, $4, $5, 1, 'local', $6)", [row.id, row.record_type, row.record_id, row.filename, row.mime, row.storage_key]);
    expect(await indexAttachment(db, dir, row, { ocrNow: false })).toBe('ocr_pending');
    expect(await indexAttachment(db, dir, row)).toBe('ocr');
    const found = (await call('GET', '/api/documents/search?q=gas%20safety')).body;
    expect(found.some((f) => f.id === 'att-ocr' || f.attachment_id === 'att-ocr' || f.filename === 'photo.png')).toBe(true);
  });
  it('leaves photos alone when OCR is turned off', async () => {
    await writeFile(path.join(dir, 'p2.png'), 'not really a png');
    await call('PUT', '/api/config/settings/ocr', { value: { enabled: false } });
    const row = { id: 'att-p2', filename: 'p2.png', mime: 'image/png', storage_key: 'p2.png', tags: [] };
    await db.query("INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key) VALUES ($1, 'property', $2, $3, $4, 1, 'local', $5)", [row.id, prop.id, row.filename, row.mime, row.storage_key]);
    expect(await indexAttachment(db, dir, row)).toBe('no_text');
    await call('PUT', '/api/config/settings/ocr', { value: { enabled: true, maxPages: 10, language: 'eng' } });
  });
});

describe('Hermes MCP server', () => {
  it('lists tools, reads the app and proposes into the approval queue', async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const server = createServer({ url: address, token: TOKEN, actor: 'hermes' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(b);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(['today', 'list_properties', 'property', 'propose', 'draft_chasers', 'ask_documents', 'log_ai_usage']));
    const props = JSON.parse((await client.callTool({ name: 'list_properties', arguments: {} })).content[0].text);
    expect(props[0]).toMatchObject({ name: '12 Sample Street', strategy: 'hmo' });
    const today = JSON.parse((await client.callTool({ name: 'today', arguments: {} })).content[0].text);
    expect(today).toHaveProperty('certificates');
    const proposed = JSON.parse((await client.callTool({ name: 'propose', arguments: { kind: 'task', title: 'Book EICR', summary: 'EICR due soon' } })).content[0].text);
    expect(proposed).toMatchObject({ status: 'pending', title: 'Book EICR' });
    const bad = await client.callTool({ name: 'property', arguments: { id: 'nope' } });
    expect(bad.isError).toBe(true);
    const audit = (await db.query("SELECT actor FROM audit_log WHERE record_type = 'approvals' ORDER BY id DESC LIMIT 1")).rows[0];
    expect(audit.actor).toMatch(/hermes/);
    await client.close();
  });
});
