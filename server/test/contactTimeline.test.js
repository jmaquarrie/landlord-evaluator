// A contact's timeline: everything about them in one place, newest first (F-417 to F-420).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';

let db, app, dir, token, member, contact, project;
const call = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const timeline = async (auth) => (await call('GET', `/api/contacts/${contact}/timeline`, undefined, auth)).body;
const mail = (id, at, direction, extra = {}) => {
  const row = { id, message_id: `<${id}@example.com>`, thread_ref: 't1', mailbox: 'me@example.net', direction, from_address: direction === 'in' ? 'sam@example.com' : 'me@example.net',
    to_addresses: direction === 'in' ? ['me@example.net'] : ['sam@example.com'], subject: id, received_at: at, body_text: `text of ${id}`, contact_id: contact, ...extra };
  return db.query(`INSERT INTO emails (${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)})`, Object.values(row));
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'timeline-'));
  app = await buildApp({ db, attachmentsDir: dir, requireAuth: true });
  token = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'owner@example.net', name: 'Owner', password: 'long-enough-pw' } })).json().token;
  const entity = (await call('POST', '/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' })).body.id;
  const other = (await call('POST', '/api/entities', { name: 'Other Ltd', kind: 'ltd_company' })).body.id;
  contact = (await call('POST', '/api/contacts', { name: 'Sam Sample', email: 'sam@example.com', kind: 'Letting agent' })).body.id;
  project = (await call('POST', '/api/projects', { name: 'Kitchen', entity_id: entity })).body.id;
  await call('POST', '/api/users', { email: 'helper@example.net', name: 'Helper', password: 'long-enough-pw', role: 'member', access: [{ entity_id: other, level: 'write' }] });
  member = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'helper@example.net', password: 'long-enough-pw' } })).json().token;

  await mail('first', '2026-12-01T09:00:00Z', 'in');
  await mail('answer', '2026-12-01T10:00:00Z', 'out');
  await mail('second', '2026-12-03T09:00:00Z', 'in');
  await mail('late-answer', '2026-12-10T09:00:00Z', 'out');
  await mail('fresh', '2026-12-04T09:00:00Z', 'out', { thread_ref: 't2', contact_id: null });
  // The import also logs each email on the contact: that copy must not show as well.
  await db.query("INSERT INTO contact_activities (id, contact_id, kind, direction, happened_at, summary, external_ref) VALUES ('copy', $1, 'email', 'in', '2026-12-01T09:00:00Z', 'first', '<first@example.com>')", [contact]);
  await db.query("INSERT INTO contact_activities (id, contact_id, kind, direction, happened_at, summary) VALUES ('met', $1, 'meeting', 'out', '2026-12-05T09:00:00Z', 'Met at the house')", [contact]);
  await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, contact_id, started_at, status, summary)
    VALUES ('c1', 'inbound', 'vapi', 'v1', $1, '2026-12-06T09:00:00Z', 'completed', 'Asked about the boiler')`, [contact]);
  await call('POST', '/api/viewings', { title: 'Boiler visit', scheduled_for: '2026-12-08T09:00:00Z', contact_id: contact });
  await db.query("INSERT INTO tasks (id, project_id, name, owner_contact_id, created_at) VALUES ('t1', $1, 'Quote', $2, '2026-12-07T09:00:00Z')", [project, contact]);
  await db.query("INSERT INTO attachments (id, record_type, record_id, filename, storage, storage_key, email_id, created_at) VALUES ('f1', 'contact', $1, 'cert.pdf', 'link', 'k', 'first', '2026-12-01T09:00:00Z'), ('f2', 'contact', $1, 'lease.pdf', 'link', 'k2', NULL, '2026-12-02T09:00:00Z')", [contact]);
});
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

describe('contact timeline', () => {
  it('puts every kind in one list, newest activity first, with replies beneath the email they answer', async () => {
    const { items, total } = await timeline();
    expect(items.map((i) => i.key)).toEqual(['email:second', 'event:' + items[1].id, 'task:t1', 'call:c1', 'activity:met', 'email:fresh', 'file:f2', 'email:first']);
    expect(total).toBe(8);
    expect(items[0].replies.map((r) => r.id)).toEqual(['late-answer']);
    expect(items.at(-1).replies.map((r) => r.id)).toEqual(['answer']);
    expect(items.at(-1).files.map((f) => f.filename)).toEqual(['cert.pdf']);
    expect(items.find((i) => i.key === 'call:c1').href).toBe('#/calls/c1');
    expect((await call('GET', `/api/contacts/${contact}/timeline?limit=2`)).body).toMatchObject({ total: 8, items: [{ key: 'email:second' }, {}] });
  });

  it('narrows by type and by UK day, and says which types there are (F-450)', async () => {
    const some = async (q) => (await call('GET', `/api/contacts/${contact}/timeline?${q}`)).body;
    const emails = await some('kind=email&limit=1');
    expect(emails).toMatchObject({ total: 3, kinds: ['call', 'email', 'event', 'file', 'meeting', 'task'], items: [{ key: 'email:second' }] });
    expect((await some('from=2026-12-05&to=2026-12-06')).items.map((i) => i.key)).toEqual(['call:c1', 'activity:met']);
    expect((await some('kind=file&from=2026-12-03')).items).toEqual([]);
  });

  it('shows another person only what they may read', async () => {
    const kinds = (await timeline(member)).items.map((i) => i.key);
    expect(kinds).toEqual(expect.arrayContaining(['activity:met', 'file:f2']));
    expect(kinds.filter((k) => /^(call|event|task|email):/.test(k))).toEqual([]);
    expect((await call('DELETE', '/api/email/first?replies=true', undefined, member)).status).toBe(403);
    expect((await call('DELETE', '/api/calls/c1', undefined, member)).status).toBe(403);
  });

  it('puts a card away and shows it again', async () => {
    const url = `/api/contacts/${contact}/timeline`;
    expect((await call('PUT', url, { key: 'call:c1', hidden: true })).status).toBe(200);
    expect((await timeline()).items.find((i) => i.key === 'call:c1').hidden).toBe(true);
    await call('PUT', url, { key: 'call:c1', hidden: false });
    expect((await timeline()).items.find((i) => i.key === 'call:c1').hidden).toBe(false);
  });

  it('removes an email with its replies, and the next import leaves it out', async () => {
    expect((await call('DELETE', '/api/email/first?replies=true')).body).toEqual({ removed: 2 });
    const keys = (await timeline()).items.map((i) => i.key);
    expect(keys).not.toContain('email:first');
    expect(keys).not.toContain('activity:copy');
    expect(keys).toContain('email:second');
    const again = await call('POST', '/api/email/intake', { message_id: '<first@example.com>', from: 'sam@example.com', to: ['me@example.net'], subject: 'first', text: 'x', mailbox: 'me@example.net' });
    expect(again.body.id).toBeUndefined();
    expect((await db.query("SELECT 1 FROM emails WHERE message_id = '<first@example.com>'")).rows).toEqual([]);
    expect(JSON.stringify((await db.query("SELECT before FROM audit_log WHERE action = 'delete' AND record_type = 'emails'")).rows)).not.toContain('text of');
  });

  it('removes a call for good', async () => {
    expect((await call('DELETE', '/api/calls/c1')).status).toBe(200);
    expect((await db.query("SELECT ref FROM removed_imports WHERE kind = 'call'")).rows).toEqual([{ ref: 'vapi:v1' }]);
  });
});
