// Records keep a link to the email they were made from (F-360), sent email has its own list (F-342),
// and a property's floor plan lists one line per maintenance job (F-335).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db, app, dir, token, member, email, entity;
const call = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const from = async (type, id) => (await call('GET', `/api/email/from/${type}/${id}`)).body.emails.map((e) => e.id);

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'record-emails-'));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'automation', agent: { env: {} } });
  token = (await call('POST', '/api/auth/setup', { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' }, 'automation')).body.token;
  entity = (await call('POST', '/api/entities', { name: 'Sample Ltd', kind: 'ltd_company' })).body;
  await call('POST', '/api/users', { email: 'member@sample.example', name: 'Sample Member', password: 'another long password', role: 'member', access: [{ entity_id: entity.id, level: 'write' }] });
  member = (await call('POST', '/api/auth/login', { email: 'member@sample.example', password: 'another long password' })).body.token;
  const add = (id, direction, at) => db.query(`INSERT INTO emails (id, message_id, thread_ref, direction, from_address, from_name, subject, body_text, received_at)
    VALUES ($1, $1, $1, $2, 'agent@sample.example', 'Sample Agent', $3, 'A house you may like.', $4)`, [id, direction, `Subject ${id}`, at]);
  await add('in-1', 'in', '2026-12-20T09:00:00Z');
  await add('out-1', 'out', '2026-12-19T09:00:00Z');
  await add('out-2', 'out', '2026-12-21T09:00:00Z');
  email = 'in-1';
});
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

describe('records made from an email', () => {
  it('links a deal and an event both ways, once each', async () => {
    const deal = (await call('POST', `/api/deals?from_email=${email}`, { id: 'deal-1', data: { address: '12 Sample Street' } })).body;
    const event = (await call('POST', `/api/viewings?from_email=${email}`, { deal_id: deal.id, scheduled_for: '2027-01-05T10:00:00Z', title: 'Look round' })).body;
    expect(await from('deals', deal.id)).toEqual([email]);
    expect(await from('viewings', event.id)).toEqual([email]);
    const seen = (await call('GET', `/api/email/${email}`)).body;
    expect(seen.records.map((r) => r.type).sort()).toEqual(['deals', 'viewings']);
    expect(seen.records.every((r) => r.path && r.label)).toBe(true);
    expect((await db.query('SELECT deal_id FROM emails WHERE id = $1', [email])).rows[0].deal_id).toBe(deal.id);
  });

  it('links a task and a maintenance job made from the email', async () => {
    const project = (await call('POST', '/api/projects', { name: 'Buying', entity_id: entity.id })).body;
    const task = await call('POST', `/api/email/${email}/task`, { name: 'Ring the agent', project_id: project.id });
    expect(task.status).toBe(201);
    const mail = await call('GET', '/api/email?project_id=' + project.id);
    expect(mail.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: email })]));
    expect((await call('GET', '/api/email/' + email)).body.maintenance.projects).toEqual([]);
    expect(await from('tasks', task.body.task?.id || task.body.id)).toEqual([email]);
    const home = (await call('POST', '/api/properties', { name: '14 Sample Street', entity_id: entity.id })).body;
    const job = await call('POST', `/api/email/${email}/maintenance`, { property_id: home.id, name: 'Leak' });
    expect(job.status).toBe(201);
    expect((await call('GET', '/api/email/' + email)).body.maintenance.projects).toHaveLength(1);
    expect(await from('projects', job.body.project?.id || job.body.id)).toEqual([email]);
  });

  it('says so when the email has gone, and makes nothing', async () => {
    const before = (await db.query('SELECT count(*)::int AS n FROM projects')).rows[0].n;
    expect((await call('POST', '/api/projects?from_email=missing', { name: 'Lost', entity_id: entity.id })).status).toBe(400);
    expect((await db.query('SELECT count(*)::int AS n FROM projects')).rows[0].n).toBe(before);
  });

  it('returns a private calendar sync receipt without exposing it to members', async () => {
    const receipt = await call('POST', '/api/calendar/sync-inbound', { background: true });
    expect(receipt.body.pending).toBe(true);
    const url = '/api/calendar/sync-status/' + receipt.body.job;
    expect((await call('GET', url, undefined, member)).status).toBe(403);
    let state;
    for (let i = 0; i < 30; i++) {
      state = await call('GET', url);
      if (!state.body.pending) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(state.body).toMatchObject({ pending: false, result: { skipped: 'disabled' } });
  });

  it('keeps email links for the owner', async () => {
    expect((await call('GET', '/api/email/from/deals/deal-1', undefined, member)).status).toBe(403);
    const made = await call('POST', `/api/projects?from_email=${email}`, { name: 'Member project', entity_id: entity.id }, member);
    expect(made.status < 300 ? await from('projects', made.body.id) : []).toEqual([]);
  });
});

it('lists what you sent, newest first', async () => {
  const { body } = await call('GET', '/api/email?status=sent');
  const rows = body.items || body.emails || body.rows || body;
  expect(rows.map((e) => e.id)).toEqual(['out-2', 'out-1']);
});

it('gives a property one line for each maintenance job', async () => {
  const home = (await call('POST', '/api/properties', { name: '12 Sample Street', entity_id: entity.id })).body;
  const job = (await call('POST', '/api/projects', { name: 'Damp', entity_id: entity.id, property_id: home.id, data: { type: 'maintenance' } })).body;
  for (const name of ['Get quote', 'Book visit']) await call('POST', '/api/tasks', { name, project_id: job.id });
  await db.query("UPDATE tasks SET done_at = now() WHERE name = 'Get quote'");

  const plan = (await call('GET', `/api/properties/${home.id}/floor-plan`)).body;
  expect(plan.jobs).toHaveLength(1);
  expect(plan.jobs[0]).toMatchObject({ id: job.id, name: 'Damp', total: 2, done: 1 });
});
