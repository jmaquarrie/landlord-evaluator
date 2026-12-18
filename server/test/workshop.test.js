import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { researchAgent } from '../src/domain/hermes.js';

let db,
  app,
  token,
  agent,
  badAck = false;
const env = {
  HERMES_URL: 'https://example.test/p/scout/v1',
  HERMES_KEY: randomUUID(),
  HERMES_WORKSHOP_URL: 'https://profiles.test/agents',
  HERMES_WORKSHOP_KEY: randomUUID(),
  N8N_AGENT_SYNC_URL: 'https://n8n.test/webhook/test',
  N8N_AGENT_SYNC_KEY: randomUUID(),
};
const sync = [],
  messages = [];
const fake = async (url, opts) => {
  if (url === env.HERMES_WORKSHOP_URL || url === env.N8N_AGENT_SYNC_URL) {
    const body = JSON.parse(opts.body);
    sync.push({ url, body, key: opts.headers.authorization });
    return Response.json({ id: badAck ? 'wrong' : body.id, revision: body.revision });
  }
  if (url === env.HERMES_URL + '/models') return Response.json({ data: [{ id: 'scout' }] });
  if (url === 'https://example.test/p/scout/api/model/options')
    return Response.json({
      providers: [
        { slug: 'openai', name: 'OpenAI', models: ['light'], secret: 'do not copy' },
        { slug: 'anthropic', models: [{ id: 'large' }] },
        { slug: 'offline', authenticated: false, models: ['absent'] },
      ],
    });
  if (url === env.HERMES_URL + '/chat/completions') {
    messages.push(JSON.parse(opts.body));
    return Response.json({
      choices: [{ message: { content: 'Review the survey.' } }],
      usage: { prompt_tokens: 30, completion_tokens: 7 },
    });
  }
  throw new Error('unexpected call');
};
const call = async (method, url, payload, expected = 200) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: { authorization: 'Bearer ' + (token || 'automation') },
  });
  expect(res.statusCode, res.body.slice(0, 150)).toBe(expected);
  return res.headers['content-type'].includes('application/json') ? res.json() : res.body;
};
const base = '/api/hermes/workshop';
const form = {
  name: 'Survey reader',
  icon: '£',
  colour: '#11665e',
  connection: 'env',
  provider: 'openai',
  model: 'light',
  context: 'Review surveys for missing details.',
};
const queue = (target) => call('POST', base + '/' + agent.id + '/sync', { target, revision: agent.revision }, 201);
const decide = (id, status = 200) => call('POST', '/api/approvals/' + id + '/decide', { decision: 'approve' }, status);
beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({
    db,
    attachmentsDir: await mkdtemp(join(tmpdir(), 'agent-test-')),
    apiToken: 'automation',
    agent: { env, notify: null },
    fetchImpl: fake,
  });
  token = (
    await call('POST', '/api/auth/setup', { name: 'Owner', email: 'owner@example.test', password: randomUUID() }, 201)
  ).token;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

it('uses advertised options only and keeps connection secrets private', async () => {
  const listing = await call('GET', base);
  expect(listing.options.map((o) => o.model)).toEqual(['scout', 'light', 'large']);
  expect(JSON.stringify(listing)).not.toContain('do not copy');
  for (const key of [env.N8N_AGENT_SYNC_KEY, env.HERMES_KEY, env.HERMES_WORKSHOP_KEY])
    expect(JSON.stringify(listing)).not.toContain(key);
  await call('POST', base, { ...form, provider: 'unknown' }, 400);
  agent = await call('POST', base, form, 201);
  await call('POST', base, form, 409);
  const id = 'workshop::' + agent.id;
  expect((await call('GET', '/api/hermes/agents')).agents.at(-1)).toMatchObject({ id, name: form.name, icon: '£' });
  const selected = await researchAgent(db, id, env);
  expect(selected).toMatchObject({ provider: 'openai', model: 'light', url: env.HERMES_URL });
  expect(selected.context).toContain(form.context);
  await call('POST', '/api/hermes/chat', { agent: id, message: 'Check the survey.' });
  expect(messages.at(-1)).toMatchObject({ model: 'light', provider: 'openai' });
  expect(messages.at(-1).messages[0].content).toContain(form.context);
  const [c] = await call('GET', '/api/hermes/conversations');
  expect(c.agent).toBe(id);
  await call('POST', '/api/hermes/chat', { conversationId: c.id, agent: 'env::scout', message: 'Summarise.' });
  expect(messages.at(-1).messages[0].content).not.toContain(form.context);
  const thread = await call('GET', '/api/hermes/conversations/' + c.id);
  expect(thread.agent).toBe('env::scout');
  expect(thread.messages.filter((m) => m.role === 'assistant').map((m) => m.agent_name)).toEqual([form.name, 'scout']);
});

it('requires approval and acknowledgement for the exact revision sent to each destination', async () => {
  const a = await queue('hermes');
  expect(sync).toHaveLength(0);
  await call('POST', base + '/' + agent.id + '/sync', { target: 'hermes', revision: 1 }, 409);
  expect((await decide(a.approvalId)).status).toBe('done');
  await decide(a.approvalId, 409);
  expect(sync).toHaveLength(1);
  expect(sync[0].key).toBe('Bearer ' + env.HERMES_WORKSHOP_KEY);
  expect(sync[0].body.context).toBe(form.context);
  expect(JSON.stringify(sync[0].body)).not.toContain(env.HERMES_KEY);
  const b = await queue('n8n');
  agent = await call('PATCH', base + '/' + agent.id, { ...form, name: 'Survey adviser', revision: 1 });
  await call('PATCH', base + '/' + agent.id, { ...form, revision: 1 }, 409);
  expect((await decide(b.approvalId)).status).toBe('failed');
  expect(sync).toHaveLength(1);
  badAck = true;
  expect((await decide((await queue('n8n')).approvalId)).status).toBe('failed');
  badAck = false;
  expect((await decide((await queue('n8n')).approvalId)).status).toBe('done');
  expect(sync.at(-1).key).toBe('Bearer ' + env.N8N_AGENT_SYNC_KEY);
  const status = (await call('GET', base)).rows[0].sync;
  expect(status.n8n).toMatchObject({ revision: 2, status: 'done' });
  expect(status.hermes.revision).toBe(1);
});

it('protects the independent research choice from archival and rejects unavailable agents', async () => {
  const id = 'workshop::' + agent.id;
  const saved = await call(
    'POST',
    '/api/research/searches',
    {
      config: {
        name: 'Test',
        postcode: 'AA1 1AA',
        agent: id,
        websites: ['https://example.test'],
        intervalMinutes: 60,
        resultsPerSite: 2,
        rules: { distance: { max: 2 } },
      },
    },
    201,
  );
  expect((await call('GET', '/api/research')).jobs[0].agent_name).toBe(agent.name);
  const archive = (status) =>
    call('PATCH', base + '/' + agent.id, { archived: true, revision: agent.revision }, status);
  await archive(409);
  await call('PATCH', '/api/research/searches/' + saved.id, { version: saved.version, archived: true });
  await archive(200);
  await expect(researchAgent(db, id, env)).rejects.toThrow(/unavailable/);
});
