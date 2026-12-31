import {processCallEvent} from '../src/domain/recipes/calls.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const API_TOKEN = 'test-calls-inbox-token';

describe('Calls Inbox & Vapi Sync', () => {
  let db;
  let app;
  let dir;

  const mockVapiCalls = [
    {
      id: 'vapi-call-1',
      type: 'inboundPhoneCall',
      assistantId: 'asst-1',
      phoneNumberId: 'ph-1',
      customer: { number: '+447700900222' },
      startedAt: '2026-12-21T07:00:00.000Z',
      endedAt: '2026-12-21T07:02:15.000Z',
      endedReason: 'customer-ended-call',
      recordingUrl: 'https://cdn.example.test/rec-1.mp3',
      summary: 'Tenant reported leaking kitchen tap',
      artifact: {
        messages: [
          { role: 'system', message: 'You are an assistant.' },
          { role: 'assistant', message: 'Hello, how can I help?', secondsFromStart: 1 },
          { role: 'user', message: 'The kitchen tap at 10 Oak Road is leaking.', secondsFromStart: 5 },
        ],
      },
      analysis: { structuredData: { urgency: 'urgent', category: 'trade' } },
    },
    {
      id: 'vapi-call-2',
      type: 'outboundPhoneCall',
      assistantId: 'asst-2',
      phoneNumberId: 'ph-1',
      customer: { number: '+447700900999' },
      startedAt: '2026-12-18T10:00:00.000Z',
      endedAt: '2026-12-18T10:01:00.000Z',
      endedReason: 'voicemail',
      summary: 'Left voicemail requesting viewing slot',
      metadata: { initiatedBy: 'owner@example.test', dealId: 'd1' },
    },
  ];

  const fetchImpl = async (url) => {
    if(String(url).includes('/session?'))return {ok:true,json:async()=>({results:[
      {id:'web',messages:[{role:'user',content:'Web chat'}]},
      {id:'sms1',phoneNumberId:'ph-1',customer:{number:'+447700900222'},createdAt:'2026-12-22T07:00:00Z',
        messages:[{role:'system',content:'Private'},{role:'user',message:'Tap fixed',time:1797922800000},{role:'assistant',content:'Thanks',createdAt:'2026-12-22T08:00:00Z'}]}
    ]})};
    const s = String(url);
    if (s.includes('api.vapi.ai/call')) {
      return { ok: true, status: 200, json: async () => mockVapiCalls };
    }
    if (s.includes('api.vapi.ai/assistant')) {
      return {
        ok: true,
        status: 200,
        json: async () => ([
          { id: 'asst-1', name: 'Inbound Reception' },
          { id: 'asst-2', name: 'Booking Assistant' },
        ]),
      };
    }
    if (s.includes('api.vapi.ai/phone-number')) {
      return {
        ok: true,
        status: 200,
        json: async () => ([{ id: 'ph-1', number: '+442079460111' }]),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const inject = (method, url, payload, headers = {}) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${API_TOKEN}`, ...headers },
      ...(payload !== undefined ? { payload } : {}),
    });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-calls-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({
      db,
      attachmentsDir: dir,
      apiToken: API_TOKEN,
      fetchImpl,
      runRecipes: false,
      agent: { env: { VAPI_API_KEY: 'test-vapi-key' } },
    });

    await db.query(`INSERT INTO entities (id, name, kind) VALUES ('e1', 'Oak Ltd', 'ltd_company')`);
    await db.query(`INSERT INTO properties (id, entity_id, name, postcode, status) VALUES ('p1', 'e1', '10 Oak Road', 'M1 1AA', 'let')`);
    await db.query(`INSERT INTO companies (id, name, kind) VALUES ('co1', 'Oak Estates', 'agent')`);
    await db.query(`INSERT INTO contacts (id, name, kind, company_id, phone, email) VALUES ('c1', 'Jordan Ellis', 'tenant', 'co1', '+447700900222', 'jordan@example.test')`);
    await db.query(`INSERT INTO deals (id, entity_id, stage, data) VALUES ('d1', 'e1', 'Offer', '{"address":"14 Elm Avenue","sample":false}')`);
    await db.query(`INSERT INTO projects (id, entity_id, property_id, name, stage) VALUES ('pr1', 'e1', 'p1', 'Oak Repairs', 'active')`);
    await db.query(`INSERT INTO record_links (id, contact_id, record_type, record_id) VALUES ('rl1', 'c1', 'property', 'p1')`);

    // Member for auth check
    await db.query(`INSERT INTO users (id, email, name, role, password_hash) VALUES ('u-mem', 'mem@example.test', 'Member', 'member', 'x')`);
    await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (encode(sha256('mem-calls-tok'::bytea), 'hex'), 'u-mem', now() + interval '1 day')`);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('syncs call history from Vapi, maps assistants & contacts, and preserves state on re-sync', async () => {
    const syncRes = await inject('POST', '/api/calls/sync-vapi', { limit: 50 }, { 'x-actor': 'owner@example.test' });
    expect(syncRes.statusCode).toBe(200);
    const syncBody = JSON.parse(syncRes.body);
    expect(syncBody.added).toBe(2);
    expect(syncBody.updated).toBe(0);

    const list = JSON.parse((await inject('GET', '/api/calls?provider=vapi&sort=recent')).body);
    expect(list.length).toBe(2);

    const inbound = list.find((c) => c.provider_call_id === 'vapi-call-1');
    expect(inbound.contact_name).toBe('Jordan Ellis');
    expect(inbound.company_name).toBe('Oak Estates');
    expect(inbound.property_name).toBe('10 Oak Road');
    expect(inbound.assistant_name).toBe('Inbound Reception');
    expect(inbound.duration_sec).toBe(135);
    expect(inbound.transcript.length).toBe(2);
    expect(inbound.triage.urgency).toBe('urgent');
    expect(inbound.inbox_state).toBe('new');

    const outbound = list.find((c) => c.provider_call_id === 'vapi-call-2');
    expect(outbound.deal_title).toBe('14 Elm Avenue');
    expect(outbound.assistant_name).toBe('Booking Assistant');
    expect(outbound.resolved_initiated_by).toBe('owner@example.test');
    expect(outbound.status).toBe('voicemail');
    expect(outbound.inbox_state).toBe('read');

    // Archive inbound call, then re-sync — archived state must be preserved
    await inject('PATCH', `/api/calls/${inbound.id}`, { inbox_state: 'archived' }, { 'x-actor': 'owner@example.test' });
    const resync = JSON.parse((await inject('POST', '/api/calls/sync-vapi', {})).body);
    expect(resync.added).toBe(0);
    expect(resync.skipped).toBe(2);

    const after = JSON.parse((await inject('GET', `/api/calls/${inbound.id}`)).body);
    expect(after.inbox_state).toBe('archived');
  });

  it('logs device calls with notes, creates linked tasks, updates links, and computes summary KPIs', async () => {
    const logRes = await inject('POST', '/api/calls/log-manual', {
      direction: 'outbound',
      phone: '07700 900222',
      deal_id: 'd1',
      status: 'completed',
      duration_sec: 185,
      summary: 'Confirmed plumber visit window',
      notes: 'Plumber attending at 10am Tuesday.',
    }, { 'x-actor': 'phone-logger' });
    expect(logRes.statusCode).toBe(201);
    const deviceCall = JSON.parse(logRes.body);
    expect(deviceCall.provider).toBe('device');
    expect(deviceCall.contact_name).toBe('Jordan Ellis');
    expect(deviceCall.deal_title).toBe('14 Elm Avenue');
    expect(deviceCall.resolved_initiated_by).toBe('phone-logger');
    expect(deviceCall.note_count).toBe(1);

    // Create linked follow-up task
    const taskRes = await inject('POST', `/api/calls/${deviceCall.id}/task`, {
      project_id: 'pr1',
      name: 'Send access code to plumber',
    });
    expect(taskRes.statusCode).toBe(200);

    // Attach one-shot recipe to call
    const recRes = await inject('POST', '/api/recipes', {
      name: 'Confirm plumber slot',
      is_one_shot: true,
      attached_record_type: 'call',
      attached_record_id: deviceCall.id,
      trigger: { kind: 'manual' },
      inputs: [],
      limits: { maxCallsPerRun: 0, mayCommit: false, maxSpendGBP: 0 },
      steps: [{ id: 'a1', type: 'approval.ask', config: { title: 'Review', summary: 'Check' }, next: null }],
    });
    expect(recRes.statusCode).toBe(201);

    const detail = JSON.parse((await inject('GET', `/api/calls/${deviceCall.id}`)).body);
    expect(detail.linkedTasks.length).toBe(1);
    expect(detail.linkedTasks[0].name).toBe('Send access code to plumber');
    expect(detail.attachedRecipes.length).toBe(1);
    expect(detail.attachedRecipes[0].is_one_shot).toBe(true);

    // Search matches transcript / summary
    const searched = JSON.parse((await inject('GET', '/api/calls?q=kitchen+tap')).body);
    expect(searched.length).toBe(1);
    expect(searched[0].provider_call_id).toBe('vapi-call-1');

    // Summary endpoint KPIs
    const sum = JSON.parse((await inject('GET', '/api/calls/summary')).body);
    expect(sum.total).toBe(3);
    expect(sum.vapi).toBe(2);
    expect(sum.device).toBe(1);
    expect(sum.totalDurationSec).toBe(135 + 60 + 185);
    expect(sum.lastSyncedAt).toBeTruthy();

    // Patch urgency & restore
    const patched = JSON.parse((await inject('PATCH', `/api/calls/${deviceCall.id}`, { urgency: 'urgent' })).body);
    expect(patched.triage.urgency).toBe('urgent');
  });

  it('handles a history-first report once and requires a customer turn for opt-out', async () => {
    let triggers = 0;
    const receive = (id,speaker) => processCallEvent(db,{
      provider:'vapi',providerCallId:id,direction:'inbound',fromNumber:'+447700900222',
      transcript:[{speaker,text:'Stop calling'}],extracted:{doNotCall:true},
    },{onInboundTrigger:async()=>{triggers++}});
    const dnc = async () => (await db.query("SELECT do_not_call FROM contacts WHERE id='c1'")).rows[0].do_not_call;
    await receive('explanation','assistant');
    expect(await dnc()).toBe(false);
    triggers=0;
    expect((await receive('vapi-call-1','caller')).inbox_state).toBe('archived');
    expect((await receive('vapi-call-1','caller')).duplicate).toBe(true);
    expect(triggers).toBe(1);
    expect(await dnc()).toBe(true);
  });

  it('mixes phone texts and calls, filters, snoozes and keeps state on refresh', async()=>{
    const sync=async()=>JSON.parse((await inject('POST','/api/calls/sync-vapi',{includeSms:true})).body);
    expect((await sync()).sms).toEqual({added:2});
    const get=async q=>JSON.parse((await inject('GET','/api/calls?media='+q)).body);
    const texts=await get('sms');
    expect(texts.map(t=>t.summary)).toEqual(['Thanks','Tap fixed']);
    const mixed=await get('all&sort=recent');
    expect(mixed.some(t=>t.provider_call_id==='vapi-call-1')).toBe(true);
    expect(mixed.map(t=>Date.parse(t.started_at))).toEqual(mixed.map(t=>Date.parse(t.started_at)).sort((a,b)=>b-a));
    for(const row of [texts[1],mixed.find(t=>t.provider_call_id==='vapi-call-1')]){
      const path='/api/calls/'+row.id;
      expect((await inject('PATCH',path,{remind_at:'2099-01-01T00:00:00Z'})).statusCode).toBe(200);
      expect((await get('all&inbox=later')).some(t=>t.id===row.id)).toBe(true);
      expect((await inject('PATCH',path,{inbox_state:'archived'})).statusCode).toBe(200);
    }
    expect((await sync()).sms.added).toBe(0);
    expect((await get('sms&inbox=archived'))[0].summary).toBe('Tap fixed');
  });

  it('forbids non-owner members from accessing calls inbox endpoints', async () => {
    for (const [m, url] of [
      ['GET', '/api/calls/summary'],
      ['POST', '/api/calls/sync-vapi'],
      ['POST', '/api/calls/log-manual'],
    ]) {
      const res = await app.inject({ method: m, url, headers: { authorization: 'Bearer mem-calls-tok' }, payload: {} });
      expect(res.statusCode).toBe(403);
    }
  });
});
