// Letting agent statements: PDF -> lines -> checks -> ledger. Uses a made-up statement built with pdf-lib.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { findAmounts, findDates, parseWithRules, pdfToText } from '../src/domain/statementParser.js';

let db;
let app;
let joint;
let company;
let oak;
let elm;
const aiCalls = [];

const call = async (method, url, payload, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

// A two-column statement like most agents send: description on the left, amounts on the right.
async function samplePdf(rows) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 800;
  for (const row of rows) {
    const [left, right, balance] = Array.isArray(row) ? row : [row];
    page.drawText(left, { x: 40, y, size: 10, font });
    if (right) page.drawText(right, { x: 420, y, size: 10, font });
    if (balance) page.drawText(balance, { x: 500, y, size: 10, font });
    y -= 16;
  }
  return Buffer.from(await doc.save());
}

const STATEMENT = [
  'Sample Lettings Ltd, 1 High Street, ZZ1 1ZZ',
  'Landlord statement',
  'Statement period: 01/11/2026 to 30/11/2026',
  'Property: 12 Oak Street, AB1 2CD',
  ['01/11/2026 Rent received', '950.00', '950.00'],
  ['01/11/2026 Management fee 12% inc VAT', '(136.80)', '813.20'],
  ['14/11/2026 Plumber - leaking trap', '620.00', '193.20'],
  'Property: 7 Elm Road, CD3 4EF',
  ['01/11/2026 Rent received', '800.00', '993.20'],
  ['01/11/2026 Management fee 12% inc VAT', '(115.20)', '878.00'],
  ['20/11/2026 Gas safety certificate', '75.00', '803.00'],
  ['Total paid to you', '£803.00'],
];

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  const fakeFetch = async (url, init) => {
    aiCalls.push({ url, body: JSON.parse(init.body) });
    const content = JSON.stringify({
      period_start: '2026-11-01', period_end: '2026-11-30', stated_payout: 950,
      lines: [{ property_id: oak.id, date: '2026-11-01', description: 'Rent', category: 'Rent', amount: 950 }],
    });
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  app = await buildApp({
    db,
    attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')),
    statementAi: { url: 'http://ai.test/v1', key: 'k', model: 'test-model' },
    fetchImpl: fakeFetch,
  });
  joint = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint' })).body;
  company = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  oak = (await call('POST', '/api/properties', { entity_id: joint.id, name: '12 Oak Street', postcode: 'AB1 2CD', acquired_on: '2020-01-01' })).body;
  elm = (await call('POST', '/api/properties', { entity_id: company.id, name: '7 Elm Road', postcode: 'CD3 4EF', acquired_on: '2020-01-01' })).body;
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('reading text', () => {
  it('finds UK dates and money, ignoring percentages', () => {
    expect(findDates('Paid 01/11/26 and 3rd December 2026').map((d) => d.iso)).toEqual(['2026-11-01', '2026-12-03']);
    expect(findAmounts('Fee 12.00% of £1,250.00 (150.00) 20.00 DR 5.00 CR').map((a) => a.value)).toEqual([1250, -150, -20, 5]);
    expect(findAmounts('01.11.2026 rent')).toEqual([]);
  });

  it('rebuilds rows from a PDF', async () => {
    const text = await pdfToText(await samplePdf(STATEMENT));
    expect(text).toContain('Statement period: 01/11/2026 to 30/11/2026');
    expect(text).toMatch(/01\/11\/2026 Rent received\s+950\.00\s+950\.00/);
  });

  it('assigns lines to properties and categories with the free reader', () => {
    const rules = { keywords: [{ match: 'fee', category: 'Letting agent fees', sign: 'out' }, { match: 'rent', category: 'Rent', sign: 'in' }], payoutWords: ['paid to you'] };
    const r = parseWithRules('Flat 2, 9 Nowhere Lane, ZZ9 9ZZ\n02/11/2026 Rent 500.00\nTotal paid to you 500.00', { properties: [oak], rules });
    expect(r.lines[0]).toMatchObject({ property_id: null, property_hint: 'Flat 2, 9 Nowhere Lane, ZZ9 9ZZ', amount: 500, category: 'Rent' });
    expect(r.stated_payout).toBe(500);
  });
});

describe('statements API', () => {
  let st;

  it('reads an uploaded PDF into lines per property and checks the total', async () => {
    const pdf = await samplePdf(STATEMENT);
    const boundary = 'XBOUNDARY';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="nov.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      pdf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await call('POST', '/api/statements?parser=rules', payload, { 'content-type': `multipart/form-data; boundary=${boundary}` });
    expect(res.status).toBe(201);
    st = res.body;
    expect(st.statement).toMatchObject({ period_start: '2026-11-01', period_end: '2026-11-30', stated_payout: 803, parser: 'rules' });
    expect(st.lines.map((l) => [l.property_id, l.category, l.amount])).toEqual([
      [oak.id, 'Rent', 950],
      [oak.id, 'Letting agent fees', -136.8],
      [oak.id, 'Repairs', -620],
      [elm.id, 'Rent', 800],
      [elm.id, 'Letting agent fees', -115.2],
      [elm.id, 'Compliance certificates', -75],
    ]);
    expect(st.total).toBe(803);
    const codes = st.statement.problems.map((p) => p.code);
    expect(codes).toContain('over_limit');
    expect(codes).not.toContain('total_mismatch');
    expect(st.split).toEqual(expect.arrayContaining([
      expect.objectContaining({ entity_id: joint.id, amount: 193.2 }),
      expect.objectContaining({ entity_id: company.id, amount: 609.8 }),
    ]));
    const file = await app.inject({ method: 'GET', url: `/api/statements/${st.statement.id}/file` });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('compares rent received with the tenancy', async () => {
    await call('POST', '/api/tenancies', { property_id: oak.id, rent: 950, start_on: '2025-01-01' });
    await call('POST', '/api/tenancies', { property_id: elm.id, rent: 850, start_on: '2025-01-01' });
    const res = await call('GET', `/api/statements/${st.statement.id}`);
    const rent = res.body.statement.problems.filter((p) => p.code.startsWith('rent_'));
    expect(rent).toHaveLength(1);
    expect(rent[0]).toMatchObject({ code: 'rent_short', property_id: elm.id });
  });

  it('blocks posting when the lines do not add up, until fixed', async () => {
    const line = st.lines[2];
    let res = await call('PATCH', `/api/statements/${st.statement.id}/lines/${line.id}`, { amount: -600 });
    expect(res.body.statement.problems.map((p) => p.code)).toContain('total_mismatch');
    res = await call('POST', `/api/statements/${st.statement.id}/post`, {});
    expect(res.status).toBe(400);
    res = await call('PATCH', `/api/statements/${st.statement.id}/lines/${line.id}`, { amount: -620 });
    expect(res.body.statement.problems.map((p) => p.code)).not.toContain('total_mismatch');
  });

  it('flags a second statement for the same period', async () => {
    const res = await call('POST', '/api/statements', { text: STATEMENT.map((r) => (Array.isArray(r) ? r.join('   ') : r)).join('\n') });
    expect(res.status).toBe(201);
    expect(res.body.statement.problems.map((p) => p.code)).toContain('duplicate');
    expect((await call('PATCH', `/api/statements/${res.body.statement.id}`, { status: 'rejected' })).body.statement.status).toBe('rejected');
  });

  it('posts to the ledger in each owning entity, once', async () => {
    const res = await call('POST', `/api/statements/${st.statement.id}/post`, {});
    expect(res.status).toBe(200);
    expect(res.body.posted).toBe(6);
    expect(res.body.statement.status).toBe('posted');
    const ledger = (await call('GET', '/api/ledger')).body.filter((l) => l.source === 'agent-statement');
    expect(ledger).toHaveLength(6);
    expect(ledger.filter((l) => l.entity_id === company.id).reduce((s, l) => s + l.amount, 0)).toBeCloseTo(609.8);
    expect((await call('POST', `/api/statements/${st.statement.id}/post`, {})).status).toBe(409);
    expect((await call('PATCH', `/api/statements/${st.statement.id}/lines/${st.lines[0].id}`, { amount: 1 })).status).toBe(409);
    expect((await call('DELETE', `/api/statements/${st.statement.id}`)).status).toBe(409);
  });

  it('lists statements with totals', async () => {
    const list = (await call('GET', '/api/statements')).body;
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.id === st.statement.id)).toMatchObject({ status: 'posted', line_count: 6, total: 803 });
  });

  it('uses the AI reader when asked, sending only text and property names', async () => {
    const res = await call('POST', '/api/statements', { text: 'Rent 950.00', parser: 'ai' });
    expect(res.status).toBe(201);
    expect(res.body.statement.parser).toBe('ai');
    expect(res.body.lines[0]).toMatchObject({ property_id: oak.id, amount: 950, category: 'Rent' });
    expect(aiCalls[0].url).toBe('http://ai.test/v1/chat/completions');
    expect(aiCalls[0].body.model).toBe('test-model');
    expect(aiCalls[0].body.messages[1].content).toContain('12 Oak Street');
    expect((await call('DELETE', `/api/statements/${res.body.statement.id}`)).status).toBe(200);
  });

  it('rejects files that are not PDFs', async () => {
    const boundary = 'B';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\nContent-Type: application/pdf\r\n\r\nhello\r\n--${boundary}--\r\n`;
    const res = await call('POST', '/api/statements', payload, { 'content-type': `multipart/form-data; boundary=${boundary}` });
    expect(res.status).toBe(400);
  });
});
