import {normalizeMaestroSettings,refreshMaestroBrief} from '../src/domain/maestro.js';
// Tests for Property Maestro: live fact gathering across PR #177 property operations, rule/AI synthesis,
// Hermes chat virtual agent routing with voiceMode, settings/TTS secret sealing, TTS proxy, and Autopilot scheduling.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { setKey } from '../src/domain/hermes.js';
import { runAutopilotTick } from '../src/domain/autopilot.js';
import { today } from '../src/domain/ids.js';

let db, app, dir;
let mockFetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });

const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* raw */ }
  return { status: res.statusCode, body, headers: res.headers, raw: res.rawPayload };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'maestro-'));
  app = await buildApp({
    db,
    attachmentsDir: path.join(dir, 'files'),
    fetchImpl: (...args) => mockFetch(...args),
    agent: { env: {MAESTRO_LOCAL_URL:'http://speech:8091'}, notify: null, askAi: null },
  });
});

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('Property Maestro', () => {
  it('gathers live portfolio, PR #177 agent commitments, compliance and rent ledger facts', async () => {
    const entity = (await call('POST', '/api/entities', { name: 'Maestro Holdings Ltd', kind: 'ltd_company' })).body;
    const agent = (await call('POST', '/api/contacts', { name: 'Priya Agent', kind: 'letting_agent' })).body;
    const prop = (await call('POST', '/api/properties', {
      name: '12 Sample Street',
      entity_id: entity.id,
      letting_agent_id: agent.id,
      status: 'let',
      purchase_price: 200000,
    })).body;

    // Add a PR #177 agent_commitments overdue task
    const project = (await call('POST', '/api/projects', {
      name: 'Agent commitments',
      entity_id: entity.id,
      property_id: prop.id,
      data: { type: 'agent_commitments' },
    })).body;
    await call('POST', '/api/tasks', {
      project_id: project.id,
      name: 'Check agent promise · send (email)',
      due_on: '2020-01-10',
      owner_contact_id: agent.id,
    });

    // Add overdue compliance certificate
    await call('POST', '/api/compliance', {
      property_id: prop.id,
      rule_key: 'gas_safety',
      next_due: '2020-02-01',
      status: 'expired',
    });

    // Add an open watchdog finding
    await db.query(
      `INSERT INTO agent_findings (id, key, kind, agent_contact_id, property_id, title, detail, ask, amount, status)
       VALUES ('f-1', 'k-1', 'fee', $1, $2, 'Extra fee charged', 'Charged £90', 'Please clarify fee', 90, 'open')`,
      [agent.id, prop.id],
    );

    // Add an overdue rent ledger entry
    const tenancy = (await call('POST', '/api/tenancies', {
      property_id: prop.id,
      tenants: ['Alex Sample'],
      rent: 900,
      start_on: '2025-01-01',
    })).body;
    await db.query(
      `INSERT INTO rent_ledger_entries (id, tenancy_id, property_id, entity_id, period_month, due_on, expected_amount, received_amount, status)
       VALUES ('rl-1', $1, $2, $3, '2026-11', '2026-11-01', 900, 0, 'arrears')`,
      [tenancy.id, prop.id, entity.id],
    );

    await db.query(`INSERT INTO emails (id,message_id,direction,status,from_address,subject,received_at)
      SELECT 'test-' || n, 'mail-' || n, 'in','new','test@example.test','Example',now() FROM generate_series(1,12) n`);
    const briefRes = await call('GET', '/api/maestro/brief');
    expect(briefRes.status).toBe(200);
    expect(briefRes.body).toMatchObject({localConfigured:true, settings:{voiceProvider:'local',localVoice:'bm_george'}});
    const snap = briefRes.body.snapshot;
    expect(snap.facts.inbox.unreadEmails).toBe(12);
    expect(snap.facts.inbox.emails).toHaveLength(10);
    expect(snap.via).toBe('rules');
    expect(snap.facts.portfolio.activeProperties).toBe(1);
    expect(snap.facts.portfolio.withLettingAgent).toBe(1);
    expect(snap.facts.agentManagement.openCommitments).toBe(1);
    expect(snap.facts.agentManagement.overdueCommitments).toBe(1);
    expect(snap.facts.agentManagement.openFindings).toBe(1);
    expect(snap.facts.compliance.expiredCount).toBe(1);
    expect(snap.facts.rentLedger.issueCount).toBe(1);
    expect(snap.headline).toContain('1 rent issue');
    expect(snap.headline).toContain('1 overdue cert');
    expect(snap.headline).toContain('1 overdue agent promise');
  });

  it('refreshes with AI synthesis when assigned agent responds with JSON, and falls back to rules on failure', async () => {
    await call('PUT', '/api/config/settings/hermes_chat', {
      value: { connections: [{ id: 'main', label: 'Hermes', url: 'http://hermes.test:8642' }], agent: 'main::astra-6.3', sendPageContext: true },
    });
    await setKey(db, 'main', 'hermes-secret');
    await call('PUT', '/api/config/settings/agent_defaults', { value: { maestro: 'main::astra-6.3' } });

    mockFetch = async (url) => {
      if (String(url).includes('/chat/completions')) {
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                headline: 'Prioritise 12 Sample Street rent and gas cert.',
                summary: '12 Sample Street has £900 rent in arrears, an expired gas certificate, and an overdue email promise from Priya Agent.',
                topPriorities: ['Chase £900 arrears at 12 Sample Street'],
                agentStatus: 'Priya Agent has 1 overdue promise and 1 open fee finding.',
                watchouts: ['Gas safety expired'],
              }),
            },
          }],
          usage: { prompt_tokens: 120, completion_tokens: 60 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };

    const aiRes = await call('POST', '/api/maestro/refresh', { useAi: true });
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.snapshot.via).toBe('ai');
    expect(aiRes.body.snapshot.headline).toContain('12 Sample Street');
    expect(aiRes.body.backingName).toBe('astra-6.3');

    let requests=0;
    const reused=await refreshMaestroBrief(db,{trigger:'scheduled',useAi:true,fetchImpl:async (...args)=>{requests++;return mockFetch(...args);}});
    expect(reused.synthesis.reused).toBe(true);
    expect(requests).toBe(0);

    // Simulate AI outage -> graceful fallback to rules
    mockFetch = async () => new Response('boom', { status: 502 });
    const fallbackRes = await call('POST', '/api/maestro/refresh', { useAi: true });
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.body.snapshot.via).toBe('rules');
    expect(fallbackRes.body.snapshot.synthesis.aiError).toBeTruthy();
  });

  it('routes chat with agent="maestro" to the assigned agent with brief context and voiceMode instructions', async () => {
    const sentBodies = [];
    mockFetch = async (url, init) => {
      if (String(url).includes('/chat/completions')) {
        sentBodies.push(JSON.parse(init.body));
        const sse = [
          'data: {"choices":[{"delta":{"content":"Focus on 12 Sample Street first."}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":80,"completion_tokens":12}}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response('{}', { status: 404 });
    };

    const cfg = (await call('GET', '/api/hermes/config')).body;
    expect(cfg.maestro.ready).toBe(true);
    expect(cfg.maestro.backingAgent).toBe('main::astra-6.3');

    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/hermes/chat',
      payload: { agent: 'maestro', message: 'What needs me right now?', voiceMode: true },
    });
    expect(chatRes.statusCode).toBe(200);
    expect(chatRes.body).toContain('Property Maestro');
    expect(chatRes.body).toContain('Focus on 12 Sample Street first.');

    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0].model).toBe('astra-6.3');
    expect(sentBodies[0].messages[0].content).toContain('VOICE MODE');
    expect(sentBodies[0].messages[1].content).toContain('12 Sample Street');
  });

  it('saves Maestro settings, seals TTS key without returning it, proxies /speak, and runs in Autopilot', async () => {
    const saved = await call('PUT', '/api/maestro/settings', {
      enabled: true,
      syncHours: 2,
      voiceProvider: 'openai_compatible',
      voiceRate: 1.1,
      ttsUrl: 'http://tts.local:8880/v1',
      ttsModel: 'kokoro',
      ttsVoice: 'bf_emma',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.syncHours).toBe(2);
    expect(saved.body.voiceProvider).toBe('openai_compatible');

    const badUrl = await call('PUT', '/api/maestro/settings', { ttsUrl: 'ftp://bad.local' });
    expect(badUrl.status).toBe(400);

    const keyRes = await call('PUT', '/api/maestro/tts-key', { key: 'super-secret-tts-key' });
    expect(keyRes.status).toBe(200);
    expect(keyRes.body).toEqual({ hasTtsKey: true });
    const getSet = await call('GET', '/api/maestro/settings');
    expect(JSON.stringify(getSet.body)).not.toContain('super-secret-tts-key');
    expect(getSet.body.hasTtsKey).toBe(true);

    let ttsReq = null;
    mockFetch = async (url, init) => {
      if (String(url).includes('/audio/speech')) {
        ttsReq = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
        return new Response(new Uint8Array([0x49, 0x44, 0x33]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
      }
      return new Response('{}', { status: 404 });
    };

    const speakRes = await app.inject({
      method: 'POST',
      url: '/api/maestro/speak',
      payload: { text: 'Hello from Property Maestro.' },
    });
    expect(speakRes.statusCode).toBe(200);
    expect(speakRes.headers['content-type']).toContain('audio/mpeg');
    expect(ttsReq.url).toBe('http://tts.local:8880/v1/audio/speech');
    expect(ttsReq.headers.authorization).toBe('Bearer super-secret-tts-key');
    expect(ttsReq.body).toMatchObject({ model: 'kokoro', voice: 'bf_emma', speed: 1.1 });

    // Confirm autopilot schedules maestro_brief cleanly
    await db.query("DELETE FROM autopilot_runs WHERE job_key = 'maestro_brief'");
    const tickOut = await runAutopilotTick(db, {
      env: {},
      fetchImpl: async () => new Response('offline', { status: 503 }),
      now: new Date(`${today()}T12:00:00Z`),
    });
    expect(tickOut.maestro_brief).toBeTruthy();
    expect(tickOut.maestro_brief.via).toBe('rules');
  });
});

it('uses only the local worker for voice, without forwarding cloud credentials', async () => {
  await call('PUT','/api/config/settings/maestro',{effective_from:today(), value:{voiceProvider:'browser'}});
  const voice = await call('PUT','/api/maestro/settings',{voiceProvider:'local',localVoice:'bm_lewis'});
  expect(voice.body.localVoice).toBe('bm_lewis');
  const requests=[];
  mockFetch=async(url,init)=>{
    requests.push({url,init});
    return url.endsWith('/speak') ? new Response('RIFF0000WAVE') : Response.json({text:'Check my rent'});
  };
  expect((await call('GET','/api/maestro/brief')).body.settings.localVoice).toBe('bm_lewis');
  expect((await call('POST','/api/maestro/speak',{text:'Sample',provider:'local',voice:'bm_george'})).status).toBe(400);
  const audio = await call('POST','/api/maestro/speak',{text:'Sample',provider:'local'});
  expect(audio.headers['content-type']).toContain('audio/wav');
  const input=payload=>app.inject({method:'POST',url:'/api/maestro/transcribe',headers:{'content-type':'application/octet-stream'},payload});
  expect((await input(Buffer.alloc(3))).statusCode).toBe(400);
  expect((await input(Buffer.alloc(1440002))).statusCode).toBe(413);
  expect((await input(Buffer.alloc(32000))).json()).toEqual({text:'Check my rent'});
  expect(requests.map(r=>r.url)).toEqual(['http://speech:8091/speak','http://speech:8091/transcribe']);
  expect(JSON.parse(requests[0].init.body).voice).toBe('bm_lewis');
  for (const r of requests) expect(r.init.headers.authorization).toBeUndefined();
  await call('PUT','/api/maestro/settings',{voiceProvider:'browser'});
  expect((await call('POST','/api/maestro/speak',{text:'Sample',provider:'local'})).status).toBe(400);
  expect((await input(Buffer.alloc(32000))).statusCode).toBe(400);
});

it('limits Maestro personality to a conversational name and supported styles',()=>{
  expect(normalizeMaestroSettings({assistantName:'Morgan',tone:'analytical'})).toMatchObject({assistantName:'Morgan',tone:'analytical'});
  expect(normalizeMaestroSettings({assistantName:'x\ncommand',tone:'anything'})).toMatchObject({assistantName:'Maestro',tone:'direct'});
});
