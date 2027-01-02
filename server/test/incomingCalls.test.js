// Calls to the Telnyx number: they ring in open browsers, then go to Vapi.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { keepMissedCalls, numberRung, tidyLines } from '../src/domain/incomingCalls.js';
import { vapiCaller } from '../src/domain/recipes/transcript.js';

const TOKEN = 'test-automation-token';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUBLIC = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const VAPI = 'sip:sample-line@sip.vapi.ai';
const LAPTOP = 'device-laptop'; const DESK = 'device-desk-pc';
let db; let app; let owner; let asked = []; let made = 0; let sid = 0;
const fetchImpl = async (url, init = {}) => {
  if (String(url).endsWith('/v2/messages')) {
    asked.push(JSON.parse(init.body));
    return new Response(JSON.stringify({data:{id:'mock-sent'}}), {status:200});
  }
  asked.push(`${init.method} ${url}`);
  if (init.method === 'DELETE') return new Response('{}', { status: 200 });
  if (String(url).endsWith('/token')) return new Response('header.payload.signature', { status: 201 });
  if (String(url).endsWith('/telephony_credentials')) { made += 1; return new Response(JSON.stringify({ data: { id: `cred-${made}`, sip_username: `gencred${made}` } }), { status: 201 }); }
  return new Response('{}', { status: 404 });
};
const send = async (method, url, payload, token = owner) => {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }), headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.json() };
};
const ok = async (...args) => { const r = await send(...args); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };
const telnyx = (url, fields, { at = Date.now(), key = privateKey, body = new URLSearchParams(fields).toString() } = {}) => {
  const time = String(Math.floor(at / 1000));
  return app.inject({ method: 'POST', url, payload: body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'telnyx-timestamp': time,
    'telnyx-signature-ed25519': sign(null, Buffer.from(`${time}|${new URLSearchParams(fields)}`), key).toString('base64') } });
};
const call = (over = {}) => { sid += 1; return telnyx('/webhooks/telnyx/voice', { CallSid: `sid-${sid}`, From: '+447700900200', To: '+441632960000', ...over }); };
const nextUrl = (res) => new URL(/action="([^"]+)"/.exec(res.body)[1]).pathname;
const settings = (over = {}) => ok('PUT', '/api/settings/incoming-calls', { on: true, seconds: 15, vapiAddress: VAPI, publicKey: PUBLIC, ...over });
const join = async (device) => { await ok('POST', '/api/incoming-calls/line', { device }); return ok('POST', '/api/incoming-calls/line/here', { device }); };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'nectar-in-')), apiToken: TOKEN, fetchImpl, agent: { env: { PUBLIC_URL: 'https://app.sample.example' }, askAi: null } });
  owner = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' } })).json().token;
  await ok('PUT', '/api/settings/direct-calls', { apiKey: 'KEY-secret', connectionId: '1234567890', fromNumber: '01632 960000' });
});
beforeEach(async () => { asked = []; await db.query('DELETE FROM phone_lines'); });

describe('settings', () => {
  it('says what is missing, only sends calls to Vapi, and is for a signed-in owner', async () => {
    expect((await ok('GET', '/api/settings/incoming-calls')).missing).toEqual(['the Telnyx public key', 'your Vapi SIP address']);
    expect((await send('PUT', '/api/settings/incoming-calls', { vapiAddress: 'sip:me@elsewhere.example' })).status).toBe(400);
    expect((await send('PUT', '/api/settings/incoming-calls', { publicKey: 'nope' })).status).toBe(400);
    expect((await send('PUT', '/api/settings/incoming-calls', { seconds: 90 })).status).toBe(400);
    const s = await settings({ vapiAddress: 'sample-line@sip.vapi.ai' });
    expect(s).toMatchObject({ ready: true, vapiAddress: VAPI, webhook: 'https://app.sample.example/webhooks/telnyx/voice' });
    expect(s.fallback).toContain(`<Sip>${VAPI}</Sip>`);
    expect((await send('PUT', '/api/settings/incoming-calls', { vapiAddress: '' })).status).toBe(400);
    expect((await send('PUT', '/api/settings/incoming-calls', { on: false }, TOKEN)).status).toBe(403);
    expect((await send('PUT', '/api/config/settings/incoming_calls', { value: { on: false } }, TOKEN)).status).toBe(403);
    for (const url of ['/api/incoming-calls/line', '/api/incoming-calls/line/here', '/api/incoming-calls/ringing', '/api/incoming-calls/x/answer']) {
      expect((await send('POST', url, { device: LAPTOP }, TOKEN)).status).toBe(403);
    }
  });
});

describe('where a call goes', () => {
  beforeEach(() => settings());
  it('answers only what Telnyx signed, recently and unchanged', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    expect((await telnyx('/webhooks/telnyx/voice', { CallSid: 'x' }, { key: other })).statusCode).toBe(401);
    expect((await telnyx('/webhooks/telnyx/voice', { CallSid: 'x' }, { at: Date.now() - 600000 })).statusCode).toBe(401);
    expect((await telnyx('/webhooks/telnyx/voice', { CallSid: 'x' }, { body: 'CallSid=y' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/webhooks/telnyx/voice', payload: {} })).statusCode).toBe(401);
  });
  it('goes straight to Vapi when no browser is open, or when this is off', async () => {
    const res = await call();
    expect(res.headers['content-type']).toMatch(/application\/xml/);
    expect(res.body).toContain(`callerId="+447700900200"><Sip>${VAPI}</Sip>`);
    expect(res.body).not.toContain('action=');
    await join(LAPTOP);
    await settings({ on: false });
    expect((await call()).body).toContain(VAPI);
  });
  it('rings every open browser, then Vapi when nobody answers', async () => {
    await join(LAPTOP); await join(DESK);
    const res = await call();
    expect(res.body.match(/<Sip>sip:gencred\d+@sip\.telnyx\.com<\/Sip>/g)).toHaveLength(2);
    expect(res.body).toContain('timeout="15"');
    expect(res.body).not.toContain(VAPI);
    // Whatever Telnyx calls it, nobody here said they answered.
    const next = await telnyx(nextUrl(res), { DialCallStatus: 'completed' });
    expect(next.body).toContain(`<Sip>${VAPI}</Sip>`);
    expect(await numberRung(db, { fromNumber: '+447700900200' })).toBe('+441632960000');
  });
  it('leaves out a browser that has gone quiet, and a withheld number', async () => {
    await join(LAPTOP);
    await db.query("UPDATE phone_lines SET seen_at = now() - interval '10 minutes'");
    const res = await call({ From: 'anonymous' });
    expect(res.body).toContain(VAPI);
    expect(res.body).not.toContain('callerId');
  });
});

describe('answering', () => {
  beforeEach(() => settings());
  it('says who is ringing, lets one browser take it, keeps the call and does not pass it on', async () => {
    const contact = await ok('POST', '/api/contacts', { name: 'Sample Agent', phone: '07700 900201', company: 'Sample Lettings' });
    await join(LAPTOP); await join(DESK);
    const res = await call({ From: '+447700900201' });
    const who = await ok('POST', '/api/incoming-calls/ringing', { device: LAPTOP, from: '+447700900201' });
    expect(who).toMatchObject({ who: 'Sample Agent', contactId: contact.id });
    expect((await send('POST', '/api/incoming-calls/ringing', { device: 'someone-else' })).status).toBe(404);
    const { id } = await ok('POST', `/api/incoming-calls/${who.id}/answer`, { device: LAPTOP });
    expect((await send('POST', `/api/incoming-calls/${who.id}/answer`, { device: DESK })).status).toBe(409);
    await ok('POST', `/api/direct-calls/${id}/finish`, { status: 'completed', durationSec: 30 });
    expect(await ok('GET', `/api/calls/${id}`)).toMatchObject({ direction: 'inbound', provider: 'telnyx', status: 'completed', from_number: '+447700900201', contact_id: contact.id, summary: 'They called and you spoke.' });
    expect((await telnyx(nextUrl(res), { DialCallStatus: 'completed' })).body).toContain('<Hangup/>');
  });
  it('keeps a call that rang off as missed, once', async () => {
    await join(LAPTOP);
    await call({ From: '+447700900202' });
    expect(await keepMissedCalls(db)).toBe(0);
    const later = new Date(Date.now() + 60000);
    expect(await keepMissedCalls(db, later)).toBe(1);
    expect(await keepMissedCalls(db, later)).toBe(0);
    const { rows } = await db.query("SELECT * FROM call_records WHERE from_number = '+447700900202'");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: 'inbound', status: 'no_answer', inbox_state: 'new' });
  });
});

describe('browsers', () => {
  it('keeps one sign-in for each, and forgets old ones here and at Telnyx', async () => {
    await settings();
    await join(LAPTOP); await join(LAPTOP);
    expect(asked.filter((a) => a.endsWith('/telephony_credentials'))).toHaveLength(1);
    expect((await ok('POST', '/api/incoming-calls/line/here', { device: 'never-joined' })).known).toBe(false);
    await tidyLines(db, { env: {}, fetchImpl, now: new Date(Date.now() + 40 * 86400000) });
    expect((await db.query('SELECT 1 FROM phone_lines')).rows).toHaveLength(0);
    expect(asked.at(-1)).toMatch(/^DELETE .*cred-\d+$/);
  });
  it('reads a caller who came by SIP', () => {
    expect(vapiCaller({ sipUri: 'sip:+447700900200@sip.telnyx.com' })).toBe('+447700900200');
    expect(vapiCaller({ number: '+441', sipUri: 'sip:+447700900200@x' })).toBe('+441');
    expect(vapiCaller(undefined)).toBeNull();
  });
});

it('accepts signed inbound SMS for the configured number once, even with browser ringing off', async () => {
  await settings({on:false});
  const url = '/webhooks/sms/telnyx';
  const time = String(Math.floor(Date.now()/1000));
  const deliver = (to, kind = 'message.received') => {
    const payload = JSON.stringify({data:{event_type:kind, occurred_at:new Date().toISOString(), payload:{
      id:'sample-text', direction:'inbound', from:{phone_number:'+447700900200'}, to:[{phone_number:to}], text:'Keys delivered',
    }}});
    return app.inject({method:'POST',url,payload,headers:{'content-type':'application/json','telnyx-timestamp':time,
      'telnyx-signature-ed25519':sign(null,Buffer.from(time+'|'+payload),privateKey).toString('base64')}});
  };
  expect((await app.inject({method:'POST',url,payload:{}})).statusCode).toBe(401);
  await deliver('+441632960001');
  await deliver('+441632960000','message.finalized');
  const list = '/api/calls?media=sms&provider=telnyx';
  expect(await ok('GET',list)).toEqual([]);
  for (let i=0;i<2;i++) expect((await deliver('+441632960000')).statusCode).toBe(200);
  expect(await ok('GET',list)).toEqual([expect.objectContaining({provider:'telnyx',summary:'Keys delivered',inbox_state:'new'})]);
  expect(await ok('GET','/api/calls?media=sms&provider=vapi')).toEqual([]);
  const mixed = await ok('GET', '/api/calls?media=all&inbox=new');
  expect(mixed.some(m => m.id === 'sms-telnyx-sample-text')).toBe(true);
  const feed=await ok('GET','/api/notifications');
  expect(feed.items).toContainEqual(expect.objectContaining({type:'sms_new',href:'#/calls/sms-telnyx-sample-text'}));
  const path='/api/calls/sms-telnyx-sample-text';
  const reply={text:'Thank you',from:'+441632960000',requestId:'12345678-1234-4234-8234-123456789012',to:'+441111111111'};
  expect((await send('POST',path+'/reply',{...reply,text:''})).status).toBe(400);
  expect((await send('POST',path+'/reply',reply,TOKEN)).status).toBe(403);
  expect(await ok('POST',path+'/reply',reply)).toMatchObject({status:'accepted'});
  expect((await send('POST',path+'/reply',reply)).status).toBe(400);
  expect(asked).toEqual([{from:reply.from,to:'+447700900200',text:'Thank you'}]);
  expect((await ok('GET',path+'/texts')).messages.map(m=>m.summary)).toEqual(['Keys delivered','Thank you']);
  const before = await ok('GET','/api/calls/summary');
  await ok('PATCH','/api/calls/sms-telnyx-sample-text',{inbox_state:'archived'});
  expect((await ok('GET','/api/calls/summary')).unread).toBe(before.unread-1);
});

it('matches a local number without mixing other sessions and blocks contact opt-outs', async () => {
  const path='/api/calls/sms-test-match';
  await db.query(`INSERT INTO vapi_sms (id,session_id,phone,direction,body,sent_at,inbox_state)
    VALUES ('sms-test-match','inside','+447700900298','inbound','One',now(),'new'),
    ('sms-test-other','outside','+447700900298','inbound','Two',now(),'new')`);
  const contact=await ok('POST','/api/contacts',{name:'Sample caller',phone:'07700 900298'});
  const thread=await ok('GET',path+'/texts');
  expect(thread.contact_id).toBe(contact.id);
  expect(thread.messages.map(x=>x.summary)).toEqual(['One']);
  await ok('PATCH','/api/contacts/'+contact.id,{do_not_call:true});
  const blocked=await send('POST',path+'/reply',{text:'Test',from:thread.from,requestId:'12345678-1234-4234-8234-123456789022'});
  expect(blocked.status).toBe(400);
  expect(asked).toEqual([]);
});

it('sends a new SMS only to the confirmed active contact once',async()=>{
 await settings();
 const c=await ok('POST','/api/contacts',{name:'New recipient',phone:'07700 900269'});
 const body={contactId:c.id,phone:'+447700900269',from:'+441632960000',text:'Hello',requestId:'12345678-1234-4234-8234-123456789088'};
 const url='/api/calls/new-sms';
 expect((await send('POST',url,{...body,phone:'+447700900270'})).status).toBe(400);
 expect(await ok('POST',url,body)).toMatchObject({status:'accepted'});
 expect((await send('POST',url,body)).status).toBe(400);
 expect(asked).toEqual([{from:body.from,to:body.phone,text:body.text}]);
 await ok('PATCH','/api/contacts/'+c.id,{important:true});
 expect((await ok('GET','/api/contacts/'+c.id)).important).toBe(true);
});
