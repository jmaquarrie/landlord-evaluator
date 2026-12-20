// Email section: intake from listed domains, contacts, filing documents, money lines, AI drafts
// that learn, sending through the approval queue; scoped document search.
import { afterAll, beforeAll, describe, expect, it,vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { draftPrompt, ruleFor } from '../src/domain/email.js';

const ENV = { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'hk' };
let db;
let app;
const asked = [];
let manualRun;
const fakeFetch = async (url, init = {}) => {
  if (String(url) === 'http://hermes.test:8642/v1/chat/completions') {
    const body = JSON.parse(init.body);
    asked.push(body);
    if(body.messages[0].content.includes('manual read-only mailbox check'))return manualRun(body);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Thanks, please send the gas certificate.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { headers: { 'content-type': 'application/json' } });
  }
  return new Response('not found', { status: 404 });
};
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const b64 = (s) => Buffer.from(s).toString('base64');
let property;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, fetchImpl: fakeFetch, agent: { notify: null, askAi: null, env: ENV } });
  const entity = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  property = (await call('POST', '/api/properties', { entity_id: entity.id, name: '12 Sample Street', postcode: 'AB1 2CD' })).body;
  await call('PUT', '/api/config/settings/hermes_chat', { value: { connections: [], agent: 'env::landlord', historyMessages: 20 } });
  const s = (await call('GET', '/api/config/settings')).body.email;
  await call('PUT', '/api/config/settings/email', { value: { ...s, domains: [{ domain: 'agent.example', type: 'Letting agent' }, { domain: 'gas.example', type: 'Gas engineer', autoDraft: false }] } });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Email intake', () => {
  it('matches domains and subdomains only', () => {
    const s = { domains: [{ domain: 'agent.example', type: 'Letting agent' }] };
    expect(ruleFor(s, 'a@agent.example')?.type).toBe('Letting agent');
    expect(ruleFor(s, 'a@mail.agent.example')?.type).toBe('Letting agent');
    expect(ruleFor(s, 'a@notagent.example')).toBe(null);
  });

  it('ignores other domains and takes each message once', async () => {
    expect((await call('POST', '/api/email/intake', { message_id: 'm0', from: 'x@other.example', subject: 'Hi' })).body.ignored).toBe(true);
  });

  let email;
  it('files the email, adds contacts, guesses the property, proposes documents, money lines and a reply', async () => {
    const r = await call('POST', '/api/email/intake', {
      message_id: 'm1', from: 'Jane Lettings <jane@agent.example>', cc: ['bob@agent.example'], subject: 'Boiler at 12 Sample Street',
      text: 'Hi, the boiler at 12 Sample Street AB1 2CD was serviced. Invoice attached.', date: '2026-12-10T09:00:00Z',
      attachments: [{ filename: 'invoice.txt', content_type: 'text/plain', data_base64: b64('Boiler service invoice £90') }],
      money_lines: [{ amount: -90, category: 'Repairs', description: 'Boiler service' }],
    });
    expect(r.status).toBe(201);
    email = r.body;
    expect(email.property_id).toBe(property.id);
    expect(email.contact_added).toBe(true);
    expect(email.proposed).toHaveLength(2);
    expect(email.draft_id).toBeTruthy();
    const contacts = (await call('GET', '/api/contacts')).body;
    expect(contacts.map((c) => c.email).sort()).toEqual(['bob@agent.example', 'jane@agent.example']);
    expect(contacts.find((c) => c.email === 'jane@agent.example')).toMatchObject({ name: 'Jane Lettings', kind: 'Letting agent' });
    expect((await call('POST', '/api/email/intake', { message_id: 'm1', from: 'jane@agent.example' })).body.duplicate).toBe(true);
    const list = (await call('GET', '/api/email?status=open')).body;
    expect(list[0]).toMatchObject({ subject: 'Boiler at 12 Sample Street', files: 1, draft_status: 'proposed', property_name: '12 Sample Street' });
  });

  it('files the document and adds the money line once approved', async () => {
    const pending = (await call('GET', '/api/approvals?status=pending')).body;
    const file = pending.find((a) => a.payload.action === 'file_document');
    const lines = pending.find((a) => a.payload.action === 'add_lines');
    expect((await call('POST', `/api/approvals/${file.id}/decide`, { decision: 'approve' })).body.status).toBe('done');
    expect((await call('GET', `/api/attachments/property/${property.id}`)).body.map((a) => a.filename)).toEqual(['invoice.txt']);
    expect((await call('POST', `/api/approvals/${lines.id}/decide`, { decision: 'approve' })).body.status).toBe('done');
    const ledger = (await call('GET', `/api/ledger?property_id=${property.id}`)).body;
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].amount)).toBe(-90);
  });

  it('searches inside one property\'s documents', async () => {
    const hits = (await call('GET', `/api/documents/search?q=boiler&record_type=property&record_id=${property.id}`)).body;
    expect(hits.map((h) => h.filename)).toEqual(['invoice.txt']);
    expect((await call('GET', '/api/documents/search?q=boiler&record_type=property&record_id=nope')).body).toEqual([]);
  });

  it('sends an edited draft through the queue, and learns from the edit', async () => {
    const detail = (await call('GET', `/api/email/${email.id}`)).body;
    const draft = detail.drafts[0];
    expect(draft).toMatchObject({ status: 'proposed', body: 'Thanks, please send the gas certificate.' });
    const sent = (await call('POST', `/api/email/drafts/${draft.id}/send`, { body: 'Thanks Jane, please send the gas certificate. Josh' })).body;
    expect(sent.status).toBe('queued');
    const out = (await call('GET', '/api/approvals?status=approved&executor=hermes')).body;
    expect(out[0].payload).toMatchObject({ action: 'send_email', to: ['jane@agent.example'], subject: 'Re: Boiler at 12 Sample Street', inReplyTo: 'm1' });
    await call('POST', `/api/approvals/${out[0].id}/complete`, { ok: true });
    expect((await call('GET', `/api/email/${email.id}`)).body.drafts[0].status).toBe('sent');
    const p = await draftPrompt(db, email.id);
    expect(p.system).toContain('The owner changed it to');
    expect(p.system).toContain('Thanks Jane');
  });

  it('drafts on request, and remembers why a draft was rejected', async () => {
    const d = (await call('POST', `/api/email/${email.id}/drafts`, { instruction: 'Ask when they can visit' })).body;
    expect(d.status).toBe('draft');
    expect(asked.at(-1).messages[1].content).toContain('Ask when they can visit');
    await call('POST', `/api/email/drafts/${d.id}/reject`, { feedback: 'Too formal' });
    expect((await draftPrompt(db, email.id)).system).toContain('Too formal');
  });

  it('skips auto drafts where the domain says so', async () => {
    const r = (await call('POST', '/api/email/intake', { message_id: 'm2', from: 'sam@gas.example', subject: 'Certificate', text: 'Done.' })).body;
    expect(r.draft_id).toBe(null);
    expect((await call('GET', '/api/email/senders')).body.map((s) => s.from_address)).toContain('sam@gas.example');
  });
});

describe('Waiting on others', () => {
  const from='me@example.test', to='team@agent.example', alias='alias@example.test';
  const daysAgo=(days)=>new Date(Date.now()-days*86400000).toISOString();
  const sent=(message_id,params={})=>call('POST','/api/email/intake',{
    message_id,from,to,mailbox:from,sent_copy:true,thread_ref:message_id,date:daysAgo(5),
    text:'Please confirm the installation date.',subject:'Date request',property_id:property.id,...params
  });
  const configure=async patch=>{
    const s=(await call('GET','/api/config/settings')).body.email;
    await call('PUT','/api/config/settings/email',{value:{...s,ownAddresses:[from,alias],autoDraft:false,...patch}});
  };
  const waiting=async(entity)=> (await call('GET','/api/investor'+(entity?'?entity_id='+entity:''))).body.waiting;
  it('requires opt-in, a followed recipient, the sending mailbox and a thread for sent-folder copies',async()=>{
    await configure({followUpDays:3});
    const timelineOnly = 'other@example.test';
    await call('PUT','/api/config/settings/email_logging',{value:{ownAddresses:[timelineOnly]}});
    expect((await call('GET','/api/email/settings')).body).toMatchObject({includeSent:false,ownAddresses:[]});
    expect((await sent('off')).body.ignored).toBe(true);
    await configure({includeSent:true});
    expect((await call('GET','/api/email/settings')).body).toMatchObject({includeSent:true,ownAddresses:[from,alias]});
    for(const patch of [{from:'wrong@example.test'},{thread_ref:null},{thread_ref:42},{mailbox:timelineOnly},
      {from:timelineOnly},{mailbox:' '},{thread_ref:'x'.repeat(501)},
      {to:[to,'private@example.test']},{cc:['private@example.test']},{to:alias}]){
      expect((await sent('excluded',patch)).body.ignored).toBe(true);
    }
    expect(await waiting()).toHaveLength(0);
  });
  it('links only to the external contact, respects the follow-up delay and clears on a reply in the right mailbox',async()=>{
    await configure({includeSent:true,followUpDays:3,examples:0});
    await sent('recent',{date:daysAgo(1),text:'Unrelated private thread'});
    const result=await sent('older',{to:[to,alias],cc:['cc@agent.example'],attachments:[{filename:'not-saved.txt',data_base64:b64('private')}],
      money_lines:[{amount:-100,category:'Works'}],reply:{body:'ignore this'}});
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({draft_id:null,proposed:[]});
    const id=result.body.id;
    const detail=async()=>(await call('GET','/api/email/'+id)).body;
    expect(await detail()).toMatchObject({email:{status:'read',direction:'out',contact_email:to},attachments:[],drafts:[]});
    const contact=(await call('GET','/api/contacts/'+result.body.contact_id)).body;
    expect(contact.email).toBe(to);
    expect((await db.query('SELECT direction FROM contact_activities WHERE contact_id=$1 AND external_ref=$2',[contact.id,'older'])).rows[0].direction).toBe('out');
    await call('POST','/api/email/intake',{from:to,to:alias,mailbox:alias,message_id:'otherbox',
      thread_ref:'older',text:'Private other mailbox',date:daysAgo(2)});
    const outstanding=await waiting(property.entity_id);
    expect(outstanding).toHaveLength(1);
    expect(outstanding[0]).toMatchObject({id,to_addresses:[to],days:5,has_draft:false});
    const other=await call('POST','/api/entities',{name:'Another buyer',kind:'sole'});
    expect(await waiting(other.body.id)).toHaveLength(0);
    const draft=await call('POST','/api/email/'+id+'/drafts',{instruction:'Ask for the date'});
    expect(draft.body).toMatchObject({status:'draft',to_addresses:[to]});
    expect(asked.at(-1).messages[0].content).toContain('follow-up');
    for(const s of ['Unrelated private thread','Private other mailbox']) expect(asked.at(-1).messages[1].content).not.toContain(s);
    expect((await waiting())[0].has_draft).toBe(true);
    expect((await detail()).thread).toHaveLength(0);
    await call('POST','/api/email/intake',{from:to,to:from,mailbox:' '+from.toUpperCase()+' ',message_id:'response',
      thread_ref:'older',text:'Next Friday',date:daysAgo(1)});
    expect((await detail()).thread).toHaveLength(1);
    expect(await waiting()).toHaveLength(0);
  });
  it('never guesses which recipient should receive a group follow-up and respects Done',async()=>{
    await configure({includeSent:true,followUpDays:2});
    const id=(await sent('group',{to:[to,'team@gas.example']})).body.id;
    const draft=(await call('POST','/api/email/'+id+'/drafts/blank',{})).body;
    expect(draft.to_addresses).toEqual([]);
    expect((await call('POST','/api/email/drafts/'+draft.id+'/send',{body:'Test only'})).status).toBe(400);
    expect((await waiting()).some(w=>w.id===id)).toBe(true);
    await call('PATCH','/api/email/'+id,{status:'done'});
    expect((await waiting()).some(w=>w.id===id)).toBe(false);
  });
});

describe('manual email sync',()=>{
 it('reads the configured domains, deduplicates overlaps and counts actual arrivals',async()=>{
  await call('PUT','/api/config/settings/email',{value:{domains:[{domain:'agent.example'}],autoDraft:false}});
  await call('PUT','/api/config/settings/hermes_chat',{value:{agent:'env::mail'}});
  let resume;
  manualRun=async body=>{
    await new Promise(resolve=>{resume=resolve});
    return Response.json({choices:[{message:{content:'{"status":"checked","added":900}'}}]});
  };
  expect((await call('POST','/api/email/sync',{})).status).toBe(202);
  await vi.waitFor(()=>expect(resume).toBeTypeOf('function'));
  expect((await call('POST','/api/email/sync',{})).status).toBe(409);
  const req=asked.at(-1);
  expect(req.model).toBe('mail');
  expect(req.messages[0].content).toContain('email_settings');
  expect(req.messages[0].content).toContain('submit_email');
  expect(req.messages[0].content).toContain('Do not send');
  const item={message_id:'manual-test',from:'test@agent.example',subject:'Example'};
  await call('POST','/api/email/intake',item);
  await call('POST','/api/email/intake',item);
  resume();
  await vi.waitFor(async()=>expect((await call('GET','/api/email/sync')).body.run).toMatchObject({added:1,status:'complete',agent:'mail'}));
 });
 it('reports missing mailbox access and refuses an empty domain list',async()=>{
  manualRun=async()=>Response.json({choices:[{message:{content:'{"status":"unavailable"}'}}]});
  expect((await call('POST','/api/email/sync',{})).status).toBe(202);
  await vi.waitFor(async()=>expect((await call('GET','/api/email/sync')).body.run).toMatchObject({status:'failed',added:0}));
  await call('PUT','/api/config/settings/email',{value:{domains:[]}});
  expect((await call('POST','/api/email/sync',{})).status).toBe(400);
 });
});

describe('Contact capture from Gmail', () => {
  it('adds a business sender with their company, and links them', async () => {
    const before = (await call('GET', '/api/email/capture-contact?email=Jane.Doe%40acme-lettings.example')).body;
    expect(before).toMatchObject({ email: 'jane.doe@acme-lettings.example', domain: 'acme-lettings.example', freeDomain: false, contact: null, company: null });
    const r = await call('POST', '/api/email/capture-contact', {
      contact: { name: 'Jane Doe', email: 'jane.doe@acme-lettings.example', phone: '07700 900123', jobTitle: 'Lettings Manager' },
      company: { name: 'Acme Lettings Ltd', phone: '0113 496 0000', address: '1 Sample Road, Leeds LS1 1AA' },
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ contact_added: true, company_added: true, company_name: 'Acme Lettings Ltd', free_domain: false });
    const company = (await call('GET', `/api/companies/${r.body.company_id}`)).body;
    expect(company).toMatchObject({ name: 'Acme Lettings Ltd', website: 'https://acme-lettings.example', phone: '0113 496 0000' });
    const contact = (await call('GET', `/api/contacts/${r.body.contact_id}`)).body;
    expect(contact).toMatchObject({ name: 'Jane Doe', company: 'Acme Lettings Ltd', company_id: company.id, phone: '07700 900123' });
    expect(contact.notes).toContain('Role: Lettings Manager');
  });

  it('reuses the company for a colleague on the same domain and never overwrites what is there', async () => {
    const r = await call('POST', '/api/email/capture-contact', {
      contact: { name: 'Sam Roe', email: 'sam@acme-lettings.example' },
      company: { name: 'Acme', phone: '0000' },
    });
    expect(r.body).toMatchObject({ contact_added: true, company_added: false, company_name: 'Acme Lettings Ltd', company_updated: [] });
    const again = await call('POST', '/api/email/capture-contact', {
      contact: { name: 'Someone Else', email: 'jane.doe@acme-lettings.example', phone: '07000 000000', jobTitle: 'Lettings Manager' },
    });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ contact_added: false, contact_updated: [] });
    const looked = (await call('GET', '/api/email/capture-contact?email=jane.doe%40acme-lettings.example')).body;
    expect(looked.contact).toMatchObject({ name: 'Jane Doe', phone: '07700 900123' });
    expect(looked.company.name).toBe('Acme Lettings Ltd');
  });

  it('adds no company for a personal address and keeps gmail.com off the contact', async () => {
    expect((await call('GET', '/api/email/capture-contact?email=bob%40gmail.com')).body).toMatchObject({ freeDomain: true, company: null });
    const r = await call('POST', '/api/email/capture-contact', { contact: { name: 'Bob', email: 'bob@gmail.com' }, company: { website: 'https://gmail.com' } });
    expect(r.body).toMatchObject({ contact_added: true, company_id: null, free_domain: true });
    const clipped = await call('POST', '/api/email/clip', { senderEmail: 'carol@hotmail.co.uk', subject: 'Hello', bodyText: 'Hi' });
    expect((await call('GET', `/api/contacts/${clipped.body.contact_id}`)).body.company).toBe(null);
    expect((await call('POST', '/api/email/capture-contact', { contact: { email: 'not-an-address' } })).status).toBe(400);
  });
});
