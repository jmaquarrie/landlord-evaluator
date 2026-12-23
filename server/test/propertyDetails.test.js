// Home details and service charges on a property (F-382, F-384).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { listRecords } from '../src/domain/records.js';
import { tenancyState } from '../../src/lib/tenancyState.js';

let db;
let app;
const call = async (method, url, payload, headers) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
});
afterAll(async () => { await app.close(); await db.close(); });

describe('property details', () => {
  it('keeps what the home is like, and service charges with their files', async () => {
    const entity = (await call('POST', '/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' })).body;
    const flat = (await call('POST', '/api/properties', { name: 'Flat 2, 12 Sample Street', entity_id: entity.id, beds: 2, bathrooms: 1, floor_area: 61.5, council_tax_band: 'B' })).body;
    expect(flat).toMatchObject({ beds: 2, bathrooms: 1, floor_area: 61.5, council_tax_band: 'B' });

    const bad = await call('POST', '/api/service-charges', { property_id: flat.id, charged_by: 'Sample Block Management', amount: 900, period_from: '2026-04-01', period_to: '2026-03-01' });
    expect(bad).toMatchObject({ status: 400, body: { error: 'The period ends before it starts' } });
    const charge = (await call('POST', '/api/service-charges', { property_id: flat.id, charged_by: 'Sample Block Management', amount: 900, due_on: '2026-04-01' })).body;
    expect(charge).toMatchObject({ amount: 900, kind: 'service_charge', paid_on: null });

    const boundary = 'x';
    const file = await call('POST', `/api/attachments/service_charge/${charge.id}`,
      `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="demand.txt"\r\ncontent-type: text/plain\r\n\r\nPlease pay\r\n--${boundary}--\r\n`, { 'content-type': `multipart/form-data; boundary=${boundary}` });
    expect(file.status).toBeLessThan(300);
    expect((await call('GET', `/api/attachments/service_charge/${charge.id}`)).body).toMatchObject([{ filename: 'demand.txt' }]);
    expect((await call('GET', '/api/documents/library?type=service_charge')).body).toMatchObject([{ label: 'Service charge · Sample Block Management' }]);

    const member = (id) => ({ isOwner: false, actor: 'member', read: new Set([id]), write: new Set() });
    expect(await listRecords(db, 'service-charges', {}, { access: member('someone-else') })).toEqual([]);
    expect(await listRecords(db, 'service-charges', {}, { access: member(entity.id) })).toHaveLength(1);
    // A record only: it must not turn up as money spent.
    expect((await db.query('SELECT count(*)::int AS n FROM ledger_lines')).rows[0].n).toBe(0);
  });

  it('says whether a property is let', () => {
    const on = '2026-06-15';
    const old = { status: 'ended', start_on: '2024-01-01', ended_on: '2026-05-01' };
    const next = { status: 'upcoming', start_on: '2026-07-01' };
    const now = { status: 'current', start_on: '2026-05-10' };
    expect(tenancyState([old, now], on)).toEqual({ current: now, next: null, emptySince: null });
    expect(tenancyState([old, next], on)).toEqual({ current: null, next, emptySince: '2026-05-01' });
    expect(tenancyState([], on)).toEqual({ current: null, next: null, emptySince: null });
  });
});

describe('chat history', () => {
  it('opens on the last day and loads older messages 20 at a time', async () => {
    await db.query("INSERT INTO chat_conversations (id, title) VALUES ('c1', 'Boiler')");
    for (let i = 1; i <= 50; i += 1) {
      await db.query("INSERT INTO chat_messages (id, conversation_id, role, content, at) VALUES ($1, 'c1', 'user', $1, now() - make_interval(hours => $2))", [`m${String(i).padStart(2, '0')}`, (50 - i) * 6]);
    }
    const get = async (q) => (await call('GET', `/api/hermes/conversations/c1${q}`)).body;
    const ids = (c) => c.messages.map((m) => m.id);
    const first = await get('?recent=1');
    expect(ids(first)).toEqual(['m47', 'm48', 'm49', 'm50']);
    expect(first.more).toBe(true);
    const older = await get('?before=m47');
    expect(older.messages).toHaveLength(20);
    expect(ids(older).at(-1)).toBe('m46');
    const rest = await get(`?before=${older.messages[0].id}`);
    const last = await get(`?before=${rest.messages[0].id}`);
    expect(ids(last)[0]).toBe('m01');
    expect([rest.more, last.more]).toEqual([true, false]);
    expect((await get('')).messages).toHaveLength(50);
    expect(ids(await get('?before=end')).at(-1)).toBe('m50');
  });
});
