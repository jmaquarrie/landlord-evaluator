// Whose record it is (DECISIONS 187): who a new record belongs to, who may change that, and that it is shown.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const PASSWORD = 'a-long-enough-password';
let db, app;
const tokens = {};
const users = {};
const call = async (who, method, url, payload) => {
  const res = await app.inject({ method, url, payload, headers: tokens[who] ? { authorization: `Bearer ${tokens[who]}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const made = async (who, url, body) => { const r = await call(who, 'POST', url, body); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'owners-')), apiToken: 'test-automation-token', agent: { notify: null, askAi: null, env: {} }, fetchImpl: async () => new Response('{}') });
  const first = await call('nobody', 'POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD });
  tokens.owner = first.body.token;
  users.owner = first.body.user.id;
  for (const [who, extra] of [['manager', {}], ['trusted', { can_change_owner: true }]]) {
    users[who] = (await made('owner', '/api/users', { email: `${who}@example.test`, name: who, password: PASSWORD, role: 'manager', areas: ['contacts', 'calendar', 'recipes', 'work'], ...extra })).id;
    tokens[who] = (await call('nobody', 'POST', '/api/auth/login', { email: `${who}@example.test`, password: PASSWORD })).body.token;
  }
}, 60000);
afterAll(async () => { await app.close(); await db.close(); });

const VIEWING = { title: 'Boiler visit', scheduled_for: '2027-01-05T10:00:00Z' };
const RECIPE = { name: 'Sample recipe', trigger: { kind: 'manual' }, steps: [{ id: 's1', type: 'log', name: 'Log', config: { text: 'x' } }] };

describe('record owners', () => {
  it('lists the accounts by name, without their emails', async () => {
    const { body } = await call('manager', 'GET', '/api/record-owners');
    expect(body.map((u) => u.name)).toEqual(['Owner', 'manager', 'trusted']);
    expect(JSON.stringify(body)).not.toContain('@');
  });

  it('gives a new record to whoever made it', async () => {
    for (const who of ['owner', 'manager']) {
      expect((await made(who, '/api/contacts', { name: `By ${who}` })).owner_user_id).toBe(users[who]);
      expect((await made(who, '/api/viewings', VIEWING)).owner_user_id).toBe(users[who]);
      expect((await made(who, '/api/recipes', { ...RECIPE, owner_user_id: users[who] })).owner_user_id).toBe(users[who]);
    }
  });

  it('lets an owner choose someone else, at the start or later', async () => {
    const v = await made('owner', '/api/viewings', { ...VIEWING, owner_user_id: users.manager });
    expect(v.owner_user_id).toBe(users.manager);
    const later = await call('owner', 'PATCH', `/api/viewings/${v.id}`, { owner_user_id: users.trusted });
    expect(later.body.owner_user_id).toBe(users.trusted);
    const r = await made('owner', '/api/recipes', { ...RECIPE, owner_user_id: users.manager });
    expect(r.owner_user_id).toBe(users.manager);
    expect((await call('owner', 'PUT', `/api/record-owners/recipes/${r.id}`, { owner_user_id: users.owner })).body.owner_user_id).toBe(users.owner);
    const [log] = (await db.query("SELECT before, after FROM audit_log WHERE record_id = $1 AND action = 'update' ORDER BY id DESC LIMIT 1", [r.id])).rows;
    expect([log.before.owner_user_id, log.after.owner_user_id]).toEqual([users.manager, users.owner]);
  });

  it('stops an account that has not been allowed, and makes nothing', async () => {
    const count = async () => (await db.query('SELECT (SELECT count(*) FROM contacts) + (SELECT count(*) FROM recipes) AS n')).rows[0].n;
    const before = await count();
    expect((await call('manager', 'POST', '/api/contacts', { name: 'Not mine', owner_user_id: users.owner })).status).toBe(403);
    expect((await call('manager', 'POST', '/api/recipes', { ...RECIPE, owner_user_id: users.owner })).status).toBe(403);
    expect(await count()).toBe(before);
    const c = await made('manager', '/api/contacts', { name: 'Mine' });
    expect((await call('manager', 'PATCH', `/api/contacts/${c.id}`, { owner_user_id: users.owner })).status).toBe(403);
    // A form that sends back the owner it was shown still saves.
    expect((await call('manager', 'PATCH', `/api/contacts/${c.id}`, { name: 'Renamed', owner_user_id: users.manager })).body.name).toBe('Renamed');
    expect((await call('manager', 'PATCH', `/api/contacts/${c.id}`, { name: 'Again', owner_user_id: '' })).body).toMatchObject({ name: 'Again', owner_user_id: users.manager });
  });

  it('lets an account that has been allowed, until that is switched off', async () => {
    const c = await made('trusted', '/api/contacts', { name: 'For the owner', owner_user_id: users.owner });
    expect(c.owner_user_id).toBe(users.owner);
    expect((await call('trusted', 'PATCH', `/api/contacts/${c.id}`, { owner_user_id: users.manager })).status).toBe(200);
    await call('owner', 'PATCH', `/api/users/${users.trusted}`, { can_change_owner: false });
    expect((await call('trusted', 'PATCH', `/api/contacts/${c.id}`, { owner_user_id: users.owner })).status).toBe(403);
    await call('owner', 'PATCH', `/api/users/${users.trusted}`, { can_change_owner: true });
  });

  it('turns away an account that does not exist or is switched off', async () => {
    expect((await call('owner', 'POST', '/api/contacts', { name: 'X', owner_user_id: 'nobody' })).status).toBe(400);
    await call('owner', 'PATCH', `/api/users/${users.trusted}`, { disabled: true });
    expect((await call('owner', 'POST', '/api/contacts', { name: 'X', owner_user_id: users.trusted })).status).toBe(400);
  });
});
