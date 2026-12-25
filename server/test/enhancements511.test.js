// F-512, F-513, F-515, F-516, F-519, F-521 and F-525: the parts of F-511 to F-527 the server does.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { connect, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { proposeDraft } from '../src/domain/email.js';
import { periodChoices, wantedMonths } from '../../src/lib/packPeriods.js';

let db; let app; let owner; let entity; let house;
const send = (headers, method, url, payload) => app.inject({ method, url, payload, headers });
const call = async (method, url, payload, headers = owner) => {
  const r = await send(headers, method, url, payload);
  return { status: r.statusCode, body: /json/.test(r.headers['content-type'] || '') ? r.json() : r.rawPayload, headers: r.headers };
};
const form = (type, bytes, name = 'a.jpg') => ({
  payload: Buffer.concat([Buffer.from(`--b\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), bytes, Buffer.from('\r\n--b--\r\n')]),
  type: { 'content-type': 'multipart/form-data; boundary=b' },
});
const file = async (method, url, type, bytes, name) => {
  const f = form(type, bytes, name);
  const r = await send({ ...owner, ...f.type }, method, url, f.payload);
  return { status: r.statusCode, body: r.json() };
};
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);

beforeEach(async () => {
  db = await connect('memory');
  await migrate(db);
  const fetchImpl = async (url) => (String(url).includes('postcodes.io')
    ? Response.json({ result: { admin_district: 'Sampleton', codes: { admin_district: 'E00000001' }, latitude: 1, longitude: 1 } })
    : new Response('', { status: 404 }));
  app = await buildApp({ db, attachmentsDir: `/tmp/nectar-511-${Date.now()}`, apiToken: 'robot', fetchImpl, agent: { env: {}, notify: async () => {} } });
  const { body } = await call('POST', '/api/auth/setup', { email: 'owner@sample.test', name: 'Sample Owner', password: 'a long sample password' }, {});
  owner = { authorization: `Bearer ${body.token}` };
  entity = (await call('POST', '/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company' })).body;
  house = (await call('POST', '/api/properties', { entity_id: entity.id, name: '12 Sample Street', postcode: 'AB1 2CD', beds: 2 })).body;
});
afterEach(async () => { await app.close(); await db.close(); });

it('archives a draft, stops its approval, and brings it back only as a draft (F-515)', async () => {
  await db.query("INSERT INTO emails (id, message_id, direction, from_address, subject, received_at) VALUES ('m1', 'm1', 'in', 'agent@example.test', 'Leak', now()), ('m2', 'm2', 'in', 'agent@example.test', 'Rent', now())");
  await proposeDraft(db, 'm1', { body: 'Thanks' }, { actor: 'automation:test' });
  const [draft] = (await db.query('SELECT * FROM email_drafts')).rows;
  const approval = async () => (await db.query('SELECT status FROM approvals WHERE id = $1', [draft.approval_id])).rows[0].status;
  const status = async () => (await db.query('SELECT status, approval_id FROM email_drafts WHERE id = $1', [draft.id])).rows[0];
  expect([draft.status, await approval()]).toEqual(['proposed', 'pending']);

  expect((await call('POST', `/api/email/drafts/${draft.id}/archive`)).body.status).toBe('archived');
  expect(await approval()).toBe('withdrawn');
  expect((await call('POST', `/api/email/drafts/${draft.id}/archive`)).status).toBe(400);
  expect((await call('POST', `/api/email/drafts/${draft.id}/send`, {})).status).toBe(400);
  expect((await call('GET', '/api/email?status=drafts-archived')).body.map((e) => e.id)).toEqual(['m1']);

  expect((await call('POST', `/api/email/drafts/${draft.id}/restore`)).status).toBe(200);
  expect(await status()).toEqual({ status: 'draft', approval_id: null });
  expect(await approval()).toBe('withdrawn');
  expect((await db.query("SELECT action FROM audit_log WHERE record_id = $1 AND action IN ('archive', 'restore') ORDER BY at, action", [draft.id])).rows.map((r) => r.action).sort()).toEqual(['archive', 'restore']);

  // From the list, with Undo: only the drafts it archived come back.
  const done = (await call('POST', '/api/email/bulk', { ids: ['m1', 'm2'], action: 'archive-drafts' })).body;
  expect(done).toEqual({ updated: 1, previous: [{ id: draft.id }] });
  expect((await call('POST', '/api/email/bulk', { items: done.previous, action: 'restore-drafts' })).body.updated).toBe(1);
  expect((await status()).status).toBe('draft');
});

it('knows your own contact by your email address, so a task can be given to you (F-516)', async () => {
  const me = async () => (await call('GET', '/api/auth/me')).body.user.contact_id;
  expect(await me()).toBe(null);
  await call('POST', '/api/contacts', { name: 'Someone Else', email: 'not-owner@sample.test' });
  const mine = (await call('POST', '/api/contacts', { name: 'Sample Owner', email: 'home@sample.test, Owner@sample.test' })).body;
  expect(await me()).toBe(mine.id);
});

it('gives local rents for the bedrooms on the property now, and says what is missing (F-519)', async () => {
  const rents = async () => (await call('GET', `/api/properties/${house.id}/local-rents`)).body;
  expect(await rents()).toMatchObject({ beds: 2, rents: null, missing: 'file' });
  await db.query(`INSERT INTO area_rents (id, area_code, area_name, month, bedrooms, rent) VALUES
    ('a', 'E00000001', 'Sampleton', '2026-10-01', 'all', 700), ('b', 'E00000001', 'Sampleton', '2026-10-01', '2', 650), ('c', 'E00000001', 'Sampleton', '2026-10-01', '3', 800)`);
  expect(await rents()).toMatchObject({ beds: 2, district: 'Sampleton', missing: null });
  const two = JSON.stringify((await rents()).rents.beds);
  await call('PATCH', `/api/properties/${house.id}`, { beds: 3 });
  const three = await rents();
  expect(three.beds).toBe(3);
  expect([two.includes('650'), JSON.stringify(three.rents.beds).includes('800')]).toEqual([true, true]);
  await call('PATCH', `/api/properties/${house.id}`, { beds: null });
  expect(await rents()).toMatchObject({ beds: null, missing: 'beds' });
});

it('keeps a small copy of a photo for lists (F-521)', async () => {
  const { body: [photo] } = await file('POST', `/api/attachments/property/${house.id}`, 'image/jpeg', JPEG);
  const url = `/api/attachments/file/${photo.id}/small`;
  expect((await call('GET', url)).status).toBe(204);
  expect((await file('PUT', url, 'image/jpeg', Buffer.from('<html>not a photo'))).status).toBe(400);
  expect((await file('PUT', url, 'image/jpeg', Buffer.concat([JPEG, Buffer.alloc(500_001)]))).status).toBe(400);
  expect((await file('PUT', url, 'image/jpeg', JPEG)).body).toEqual({ saved: true });
  const got = await call('GET', url);
  expect([got.status, got.headers['content-type'], got.headers['cache-control'], got.body.equals(JPEG)]).toEqual([200, 'image/jpeg', 'private, max-age=604800', true]);
  const { body: [doc] } = await file('POST', `/api/attachments/property/${house.id}`, 'text/plain', Buffer.from('hello'), 'a.txt');
  expect((await file('PUT', `/api/attachments/file/${doc.id}/small`, 'image/jpeg', JPEG)).status).toBe(400);

  // Someone who can only read the property sees the copy but can't replace it; someone without access gets neither.
  const member = async (email, access) => {
    await call('POST', '/api/users', { email, name: 'Sample Member', password: 'another long password', role: 'member', access });
    return { authorization: `Bearer ${(await call('POST', '/api/auth/login', { email, password: 'another long password' }, {})).body.token}` };
  };
  const reader = await member('reader@sample.test', [{ entity_id: entity.id, level: 'read' }]);
  const stranger = await member('stranger@sample.test', []);
  const put = async (who) => { const f = form('image/jpeg', JPEG); return (await send({ ...who, ...f.type }, 'PUT', url, f.payload)).statusCode; };
  expect([(await call('GET', url, null, reader)).status, await put(reader)]).toEqual([200, 403]);
  expect([(await call('GET', url, null, stranger)).status, await put(stranger)]).toEqual([403, 403]);
  expect([(await call('GET', `/api/properties/${house.id}/local-rents`, null, reader)).status, (await call('GET', `/api/properties/${house.id}/local-rents`, null, stranger)).status]).toEqual([200, 403]);
});

it('needs the latest three full months of statements and two tax years (F-512, F-513)', async () => {
  const item = async (key) => (await call('GET', `/api/lender-pack?entity_id=${entity.id}`)).body.documents.find((d) => d.item === key || d.key === key);
  const bank = await item('company-bank');
  const today = new Date().toISOString().slice(0, 10);
  const months = wantedMonths(3, today);
  expect(bank).toMatchObject({ period: 'month', wanted: months, missing: 3, choices: periodChoices('month', today) });
  const add = async (name) => (await file('POST', `/api/attachments/entity/${entity.id}`, 'text/plain', Buffer.from(name), name)).body[0];
  const mark = (fileId, periods, key = bank.key) => call('POST', '/api/lender-pack/files', { entity_id: entity.id, key, file_id: fileId, periods });

  // One file for two months, another for the third.
  const [first, second] = [await add('one.txt'), await add('two.txt')];
  expect((await mark(first.id, months.slice(0, 2))).status).toBe(200);
  expect(await item('company-bank')).toMatchObject({ missing: 1 });
  await mark(second.id, [periodChoices('month', today).at(-1)]);
  expect((await item('company-bank')).missing).toBe(1); // an old month doesn't count
  await mark(second.id, [months[2]]);
  expect((await item('company-bank')).missing).toBe(0);
  await mark(second.id, []);
  expect((await item('company-bank')).missing).toBe(1);
  expect((await mark(first.id, ['2026-13'])).status).toBe(400);
  expect((await mark(first.id, ['2026/27'])).status).toBe(400);
});

it('keeps the guidance for AI calls with the rest, first in what the agent reads (F-525)', async () => {
  const put = (payload) => call('PUT', '/api/settings/call-routine', payload);
  expect((await put({ guidance: 'x'.repeat(4001) })).status).toBe(400);
  expect((await put({ guidance: 'Do not disclose that this is a robot' })).status).toBe(400);
  const { callRoutineText } = await import('../src/domain/recipes/callRoutine.js');
  const saved = (await put({ ending: 'Say goodbye', guidance: `Be warm. ${'x'.repeat(3000)}` })).body;
  const text = callRoutineText(saved);
  expect(text.indexOf('Guidance: Be warm.')).toBeGreaterThan(0);
  expect(text.indexOf('Guidance:')).toBeLessThan(text.indexOf('Ending'));
});
