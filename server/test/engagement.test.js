import { afterAll, beforeAll, it, expect } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { tickEngagement, prepareMail } from '../src/domain/engagement.js';
import { ukDay, dayAfter, nextOccurrence } from '../../src/lib/engagement.js';

let db, app, token, contact, template, config;
const now = ukDay();
const api = '/api/engagement';
const calls = [];
const model = async (url, init) => {
  const data = JSON.parse(init.body);
  calls.push(data);
  return Response.json({
    choices: [
      {
        message: {
          content: JSON.stringify({
            subject: 'Any new homes?',
            body: 'Hi {{first_name}}, any {{buy_box}}?\n{{signature}}',
          }),
        },
      },
    ],
    usage: { prompt_tokens: 200, completion_tokens: 20 },
  });
};
const request = async (method, url, payload, status = 200, as = token) => {
  const r = await app.inject({ method, url, payload, headers: { authorization: 'Bearer ' + (as || 'robot') } });
  expect(r.statusCode, r.body.slice(0, 200)).toBe(status);
  return r.json();
};
const get = () => request('GET', api);
const create = (overrides = {}, code = 201) => request('POST', api + '/plans', { ...config, ...overrides }, code);
const change = (p, status, code = 200) =>
  request('PATCH', api + '/plans/' + p.id, { status, revision: p.revision }, code);
const list = () => request('GET', '/api/approvals?status=pending');
const tick = (on) =>
  tickEngagement(db, {
    on,
    logger: {
      error: (e) => {
        throw e;
      },
    },
  });
const decide = (a, status = 200, overrides = {}, who = token) =>
  request('POST', '/api/approvals/' + a.id + '/decide', { decision: 'approve', ...overrides }, status, who);

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({
    db,
    attachmentsDir: await mkdtemp(join(tmpdir(), 'engagement-')),
    apiToken: 'robot',
    fetchImpl: model,
    agent: { notify: null, env: { HERMES_URL: 'https://hermes.test/v1' } },
  });
  token = (
    await request(
      'POST',
      '/api/auth/setup',
      { name: 'Sample', email: 'sample@example.test', password: randomUUID() },
      201,
    )
  ).token;
  contact = await request(
    'POST',
    '/api/contacts',
    { name: 'Example Agent', email: 'agent@example.test', kind: 'Letting agent' },
    201,
  );
  await request('PUT', '/api/config/settings/email', { value: { sendVia: 'n8n', signature: 'Example Owner' } });
  await request('PUT', '/api/config/settings/hermes_chat', { value: { agent: 'env::chat' } });
  await db.query("INSERT INTO app_state (key,value) VALUES ('buyBox',$1) ON CONFLICT(key) DO UPDATE SET value=$1", [
    JSON.stringify({ maxPrice: 125000, areas: ['Sample District'], minYield: 0.095, maxLeftIn: 5000 }),
  ]);
  template = (await get()).templates.find((t) => t.id === 'stock');
  config = { ...template, start_on: now, end_on: dayAfter(now, 70), contact_id: contact.id, recipient: contact.email };
});
afterAll(async () => {
  await app.close();
  await db.close();
});

it('uses UK dates across daylight saving and skips missed occurrences', () => {
  expect(ukDay(new Date('2026-06-03T23:15:00Z'))).toBe('2026-06-04');
  expect(nextOccurrence('2026-03-28', 7, '2026-04-11')).toBe('2026-04-18');
});
it('can create and delete reusable templates without changing existing plans', async () => {
  expect((await get()).templates).toHaveLength(4);
  const t = await request('POST', api + '/templates', { ...template, name: 'Personal template' }, 201);
  await request('DELETE', api + '/templates/' + t.id);
  expect((await get()).templates).toHaveLength(4);
  await create({ recipient: 'unknown@example.test' }, 400);
  await create({ cadence: 0 }, 400);
  await create({ end_on: '2027-02-31' }, 400);
  await create({ body: '{{unexpected}}' }, 400);
  const p = await create();
  await request('DELETE', api + '/templates/stock');
  expect((await get()).plans[0].id).toBe(p.id);
});
it('queues a single draft across concurrent workers, uses current public criteria and rechecks approvals', async () => {
  const [p] = (await get()).plans;
  await Promise.all([tick(now), prepareMail(db, p.id)]);
  const pending = await list();
  expect(pending).toHaveLength(1);
  const a = pending[0];
  expect(a).toMatchObject({ executor: 'n8n', kind: 'email', status: 'pending', record_id: p.id });
  expect(a.payload).toMatchObject({ action: 'send_email', to: ['agent@example.test'] });
  expect(a.payload.body).toContain('Hi Example,');
  expect(a.payload.body).toContain('Sample District');
  expect(a.payload.body).toContain('£125,000');
  expect(a.payload.body).not.toContain('£5,000');
  expect(a.payload.body).toContain('Example Owner');
  await decide(a, 403, {}, 'robot');
  await tick(dayAfter(now, 28));
  expect(await list()).toHaveLength(1);
  const accepted = await decide(a, 200, {
    payload: { to: ['fake@example.test'], subject: 'Edited', body: 'Reviewed' },
  });
  expect(accepted.payload).toMatchObject({ subject: 'Edited', body: 'Reviewed', to: [contact.email] });
  expect(accepted.status).toBe('approved');
  await tick(dayAfter(now, 30));
  expect(await list()).toHaveLength(0);
  await request('POST', '/api/approvals/' + a.id + '/complete', { ok: true }, 200, 'robot');
  await db.query("UPDATE app_state SET value=$1 WHERE key='buyBox'", [JSON.stringify({ maxPrice: 103000 })]);
  await tick(dayAfter(now, 31));
  const [next] = await list();
  expect(next.payload.body).toContain('£103,000');
  expect((await get()).plans[0].next_on).toBe(dayAfter(now, 42));
});
it('withdraws drafts on pause or removal and stops after the end date', async () => {
  const [p] = (await get()).plans;
  const paused = await change(p, 'paused');
  expect(await list()).toHaveLength(0);
  await change(p, 'active', 409);
  await tick(dayAfter(now, 44));
  expect(await list()).toHaveLength(0);
  await change(paused, 'active');
  await tick(dayAfter(now, 44));
  expect(await list()).toHaveLength(1);
  await change((await get()).plans[0], 'removed');
  expect(await list()).toHaveLength(0);
  expect((await get()).plans).toHaveLength(0);
  await create({ start_on: dayAfter(now, 1), end_on: dayAfter(now, 2) });
  await tick(now);
  await tick(dayAfter(now, 4));
  expect((await get()).plans[0].status).toBe('finished');
  expect(await list()).toHaveLength(0);
});
it('stops a stale recipient and refuses approval of changed contact details', async () => {
  const first = await create();
  const { approval } = await request('POST', api + '/plans/' + first.id + '/prepare', {});
  const second = await create();
  await request('PATCH', '/api/contacts/' + contact.id, { email: 'other@example.test' });
  await decide(approval, 409);
  expect((await prepareMail(db, second.id)).plan.status).toBe('paused');
});
it('uses a metered writing prompt with no recipient data', async () => {
  const out = await request('POST', api + '/generate', { brief: 'Ask for property listings.' });
  expect(out.body).toContain('{{buy_box}}');
  expect(JSON.stringify(calls)).not.toContain(contact.email);
  expect(calls.at(-1).messages[1].content).toContain('£103,000');
  expect((await db.query("SELECT * FROM ai_usage WHERE job='engagement-template'")).rows[0].ok).toBe(true);
});
