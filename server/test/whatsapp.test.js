// Tests for WhatsApp phone normalisation, webhook security, deduplication, contact matching,
// approval-gated sending (n8n and Cloud API), and manager area access.
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { decide } from '../src/domain/approvals.js';
import { runAppExecutor } from '../src/domain/executors.js';
import { normalisePhone, parseMetaWebhook, proposeWhatsappReply } from '../src/domain/whatsapp.js';

const PASSWORD = 'a-long-enough-password';
let db, app, dir, owner, member, mailManager, workManager, contactId, propertyId;
const outboundCalls = [];

const call = async (method, url, payload, token, headers = {}) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* plain text */ }
  return { status: res.statusCode, body };
};

const env = { WHATSAPP_APP_SECRET: 'meta-app-secret', WHATSAPP_ACCESS_TOKEN: 'meta-access-token' };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'wa-test-'));
  app = await buildApp({
    db,
    attachmentsDir: dir,
    agent: { notify: null, askAi: null, env },
    fetchImpl: async (url, init) => {
      outboundCalls.push({ url: String(url), headers: init?.headers || {}, body: JSON.parse(init?.body || '{}') });
      if (String(url).includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.cloud-out-1' }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, wa_message_id: 'wamid.n8n-out-1' }), { status: 200 });
    },
  });

  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'member@example.test', name: 'Member', password: PASSWORD, role: 'member' }, owner);
  member = (await call('POST', '/api/auth/login', { email: 'member@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'mail@example.test', name: 'Mail Mgr', password: PASSWORD, role: 'manager', areas: ['email'] }, owner);
  mailManager = (await call('POST', '/api/auth/login', { email: 'mail@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'work@example.test', name: 'Work Mgr', password: PASSWORD, role: 'manager', areas: ['work'] }, owner);
  workManager = (await call('POST', '/api/auth/login', { email: 'work@example.test', password: PASSWORD })).body.token;

  const ent = (await call('POST', '/api/entities', { name: 'Sample Holdings Ltd', kind: 'ltd_company' }, owner)).body;
  const c = (await call('POST', '/api/contacts', { name: 'Priya Agent', phone: '07700 900123' }, owner)).body;
  contactId = c.id;
  const p = (await call('POST', '/api/properties', { entity_id: ent.id, name: '12 Sample Street', letting_agent_id: contactId }, owner)).body;
  propertyId = p.id;
}, 60000);

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('whatsapp domain helpers', () => {
  it('normalises UK and international phone numbers to E.164', () => {
    expect(normalisePhone('07700 900123')).toBe('+447700900123');
    expect(normalisePhone('whatsapp:+44 (0)7700-900123')).not.toBe('');
    expect(normalisePhone('00447700900123')).toBe('+447700900123');
    expect(normalisePhone('447700900123')).toBe('+447700900123');
    expect(normalisePhone('+447700900123')).toBe('+447700900123');
    expect(normalisePhone('not a phone')).toBe('');
  });

  it('parses Meta Cloud API webhook payloads', () => {
    const msgs = parseMetaWebhook({
      entry: [{
        changes: [{
          value: {
            metadata: { display_phone_number: '447700900999' },
            contacts: [{ wa_id: '447700900123', profile: { name: 'Priya' } }],
            messages: [{ id: 'wamid.1', from: '447700900123', timestamp: '1700000000', type: 'text', text: { body: 'Boiler checked' } }],
          },
        }],
      }],
    });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ direction: 'in', wa_message_id: 'wamid.1', from: '+447700900123', sender_name: 'Priya', body: 'Boiler checked' });
  });
});

describe('whatsapp webhook, threads, approvals, and access control', () => {
  it('verifies Meta webhook challenge and rejects wrong tokens or unsigned POSTs', async () => {
    await call('PUT', '/api/whatsapp/config', {
      enabled: true,
      mode: 'n8n',
      n8n_outbound_url: 'https://n8n.example.test/webhook/wa',
      cloud_phone_number_id: '123456',
      verify_token: 'my-verify-token',
      webhook_secret: 'my-shared-secret',
    }, owner);

    const badVerify = await call('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc');
    expect(badVerify.status).toBe(403);
    const okVerify = await call('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=my-verify-token&hub.challenge=challenge-123');
    expect(okVerify.status).toBe(200);
    expect(okVerify.body).toBe('challenge-123');

    const unsigned = await call('POST', '/api/whatsapp/webhook', { from: '07700900123', body: 'Hi' });
    expect(unsigned.status).toBe(403);

    // Valid n8n shared secret ingests and deduplicates, auto-matching contact & property.
    const payload = { wa_message_id: 'wa-in-1', from: '07700 900123', body: 'Tenant paid rent early', sender_name: 'Priya' };
    const first = await call('POST', '/api/whatsapp/webhook', payload, null, { 'x-webhook-secret': 'my-shared-secret' });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ ok: true, inserted: 1, skipped: 0 });
    const dup = await call('POST', '/api/whatsapp/webhook', payload, null, { 'x-webhook-secret': 'my-shared-secret' });
    expect(dup.body).toEqual({ ok: true, inserted: 0, skipped: 1 });

    // Valid Meta X-Hub-Signature-256 also works.
    const metaBody = JSON.stringify({
      entry: [{
        changes: [{
          value: {
            contacts: [{ wa_id: '447700900123', profile: { name: 'Priya Agent' } }],
            messages: [{ id: 'wamid.meta-2', from: '447700900123', type: 'text', text: { body: 'Key ready' } }],
          },
        }],
      }],
    });
    const sig = `sha256=${createHmac('sha256', env.WHATSAPP_APP_SECRET).update(metaBody).digest('hex')}`;
    const metaRes = await app.inject({
      method: 'POST',
      url: '/api/whatsapp/webhook',
      payload: metaBody,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
    });
    expect(metaRes.statusCode).toBe(201);
    expect(JSON.parse(metaRes.body).inserted).toBe(1);

    const threads = (await call('GET', '/api/whatsapp/threads', undefined, owner)).body;
    expect(threads).toHaveLength(1);
    const messages = await call('GET', '/api/whatsapp/threads?messages=true&property_id=' + propertyId, undefined, owner);
    expect(messages.body).toHaveLength(2);
    const target = { type: 'whatsapp', id: threads[0].thread_phone };
    expect((await call('POST','/api/agent/activity/note',{...target,text:'Follow up tomorrow'},owner)).status).toBe(201);
    expect(JSON.stringify((await call('POST','/api/agent/activity',target,owner)).body)).toContain('Follow up tomorrow');
    expect(threads[0]).toMatchObject({ thread_phone: '+447700900123', contact_id: contactId, property_id: propertyId, unread_count: 2 });
  });

  it('queues replies in Approvals and sends via n8n or Cloud API only after approval', async () => {
    expect((await call('PUT', '/api/message-approval', { ways: { direct_whatsapp: 'ask' } }, owner)).status).toBe(200);
    const queued = await call('POST', '/api/whatsapp/reply', { to_phone: '07700 900123', body: 'Thanks, received!' }, owner);
    expect(queued.status).toBe(201);
    expect(queued.body.kind).toBe('message');
    expect(queued.body.executor).toBe('app');
    expect(outboundCalls).toHaveLength(0); // never sends before approval

    await db.query("INSERT INTO whatsapp_messages (id,thread_phone,direction,body) VALUES ('later','+447700900123','in','A separate question')");
    const approved = await decide(db, queued.body.id, { decision: 'approve' }, { actor: 'owner', place: 'app' });
    const done = await runAppExecutor(db, approved, {
      env,
      fetchImpl: async (url, init) => {
        outboundCalls.push({ url: String(url), headers: init?.headers || {}, body: JSON.parse(init?.body || '{}') });
        return new Response(JSON.stringify({ wa_message_id: 'wamid.n8n-out-1' }), { status: 200 });
      },
    });
    expect(done.status).toBe('done');
    expect((await db.query("SELECT status FROM whatsapp_messages WHERE id='later'")).rows[0].status).toBe('new');
    expect(outboundCalls).toHaveLength(1);
    expect(outboundCalls[0].url).toBe('https://n8n.example.test/webhook/wa');
    expect(outboundCalls[0].body.to).toBe('+447700900123');

    // Switch to Cloud API mode and verify Graph API call.
    await call('PUT', '/api/whatsapp/config', { mode: 'cloud' }, owner);
    const queued2 = (await call('POST', '/api/whatsapp/reply', { to_phone: '+447700900123', body: 'See you Tuesday.' }, owner)).body;
    const approved2 = await decide(db, queued2.id, { decision: 'approve' }, { actor: 'owner', place: 'app' });
    const done2 = await runAppExecutor(db, approved2, {
      env,
      fetchImpl: async (url, init) => {
        outboundCalls.push({ url: String(url), headers: init?.headers || {}, body: JSON.parse(init?.body || '{}') });
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.cloud-out-1' }] }), { status: 200 });
      },
    });
    expect(done2.status).toBe('done');
    expect(outboundCalls[1].url).toContain('graph.facebook.com/v21.0/123456/messages');
    expect(outboundCalls[1].body.to).toBe('447700900123');

    const thread = (await call('GET', `/api/whatsapp/threads/${encodeURIComponent('+447700900123')}`, undefined, owner)).body;
    expect(thread.messages.filter((m) => m.direction === 'out')).toHaveLength(2);
    expect(thread.unread_count).toBe(1); // the first inbound message still has no reply
  });

  it('sends through n8n at home with its own certificate, and shows why n8n could not send', async () => {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/c`, '-days', '2', '-subj', '/CN=n8n'], { stdio: 'ignore' });
    const seen = [];
    let answer = [200, { ok: true, wa_message_id: 'wamid.home-1' }];
    const n8n = https.createServer({ key: readFileSync(`${dir}/k`), cert: readFileSync(`${dir}/c`) }, (req, res) => {
      seen.push(req.headers['x-webhook-secret']);
      req.resume().on('end', () => res.writeHead(answer[0]).end(JSON.stringify(answer[1])));
    });
    await new Promise((r) => { n8n.listen(0, '127.0.0.1', r); });
    // Pressing Send sends it, unless Settings › Message approval says to ask first.
    expect((await call('PUT', '/api/message-approval', { ways: { direct_whatsapp: 'send' } }, owner)).status).toBe(200);
    const send = async (body) => runAppExecutor(db, await proposeWhatsappReply(db, { to_phone: '07700 900123', body }, { actor: 'owner', by: { way: 'direct_whatsapp', place: 'app' } }), { env });
    try {
      await call('PUT', '/api/whatsapp/config', { mode: 'n8n', n8n_outbound_url: `https://127.0.0.1:${n8n.address().port}/webhook/nectaros/whatsapp-send` }, owner);
      expect(await send('On my way')).toMatchObject({ status: 'done', result: { wa_message_id: 'wamid.home-1' } });
      expect(seen).toEqual(['my-shared-secret']);
      answer = [502, { error: 'Access token has expired' }];
      expect(await send('Still coming')).toMatchObject({ status: 'failed', result: { error: 'Access token has expired' } });
      await call('PUT', '/api/whatsapp/config', { n8n_outbound_url: 'n8n/webhook' }, owner);
      expect((await send('Hello')).result.error).toContain('not a full web address');
    } finally { n8n.close(); }
  });

  it.each(['n8n-whatsapp-receive.json', 'n8n-whatsapp-send.json'])('ships %s, which only joins nodes that exist and holds no sign-in', (file) => {
    const w = JSON.parse(readFileSync(new URL(`../../connectors/hermes-workshop/${file}`, import.meta.url)));
    const names = new Set(w.nodes.map((n) => n.name));
    for (const [from, { main }] of Object.entries(w.connections)) for (const t of [{ node: from }, ...main.flat()]) expect(names.has(t.node)).toBe(true);
    expect(w.nodes.some((n) => n.credentials)).toBe(false);
  });

  it('enforces manager area and member restrictions and hides config from non-owners', async () => {
    expect((await call('GET', '/api/whatsapp/threads', undefined, mailManager)).status).toBe(200);
    expect((await call('GET', '/api/whatsapp/config', undefined, mailManager)).status).toBe(403);
    expect((await call('GET', '/api/whatsapp/threads', undefined, workManager)).status).toBe(403);
    expect((await call('GET', '/api/whatsapp/threads', undefined, member)).status).toBe(403);
    expect((await call('GET', '/api/config/settings', undefined, member)).body.whatsapp).toBeUndefined();
  });
});

it('pages equal timestamps, counts unread across pages and keeps previous property links intact', async () => {
  const phone = '+447700900777';
  const url = '/api/whatsapp/threads/' + encodeURIComponent(phone);
  await db.query(`INSERT INTO whatsapp_messages(id,thread_phone,direction,body,received_at)
    SELECT 'sample-'||i,$1,'in','Update','2026-01-01' FROM generate_series(1,105) i`, [phone]);
  const first = (await call('GET', url, undefined, owner)).body;
  expect(first.messages).toHaveLength(100);
  expect(first.unread_count).toBe(105);
  expect((await call('PATCH', url, { tags: ['#Repair', 'repair'] }, owner)).status).toBe(200);
  const tagged = await call('GET', '/api/whatsapp/threads', undefined, owner);
  expect(tagged.body.find((t) => t.thread_phone === phone).tags).toEqual(['repair']);
  const next = (await call('GET', url + '?before=' + first.messages[0].id, undefined, owner)).body;
  expect(new Set([...first.messages, ...next.messages].map((m) => m.id)).size).toBe(105);
  expect((await call('PATCH', url, { property_id: propertyId }, owner)).status).toBe(200);
  expect((await db.query('SELECT id FROM whatsapp_messages WHERE thread_phone=$1 AND property_id=$2', [phone, propertyId])).rows)
    .toEqual([{ id: first.messages.at(-1).id }]);
});

it('shows texts only for a unique property contact and keeps notes private', async () => {
  await db.query("INSERT INTO vapi_sms(id,session_id,phone,direction,body,sent_at,inbox_state) VALUES ('sms-linked','s1','+447700900123','inbound','Keys collected',now(),'new')");
  const url = '/api/calls?media=all&property_id=';
  expect((await call('GET',url+propertyId,undefined,owner)).body).toEqual(expect.arrayContaining([expect.objectContaining({id:'sms-linked'})]));
  expect((await call('GET',url+'unrelated',undefined,owner)).body).toEqual([]);
  const note = { type:'sms', id:'sms-linked', text:'Confirmed by agent' };
  expect((await call('POST','/api/agent/activity/note',note,owner)).status).toBe(201);
  expect((await call('POST','/api/agent/activity/note',note,member)).status).toBe(403);
});

it('snoozes a thread and undoes a batch without changing newer replies', async () => {
  const phone = '+447700900998';
  const url = '/api/whatsapp/threads/' + encodeURIComponent(phone);
  const add = id => db.query("INSERT INTO whatsapp_messages(id,thread_phone,direction,body,received_at) VALUES($1,$2,'in','Update',now())",[id,phone]);
  await add('before-batch');
  const result = await call('PATCH',url,{captureUndo:true,remind_at:'2099-01-01T12:00:00Z'},owner);
  expect(result.body.undo).toHaveLength(1);
  const list = async () => (await call('GET','/api/whatsapp/threads',undefined,owner)).body.find(t=>t.thread_phone===phone);
  expect((await list()).unread_count).toBe(0);
  await add('after-batch');
  expect((await list()).unread_count).toBe(1);
  expect((await call('PATCH',url,result.body,owner)).body.restored).toBe(1);
  expect((await list()).unread_count).toBe(2);
});
