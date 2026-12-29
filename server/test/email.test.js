// Email section: intake from listed domains, contacts, filing documents, money lines, AI drafts
// that learn, sending through the approval queue; scoped document search.
import { afterAll, beforeAll, describe, expect, it,vi } from 'vitest';
import { mkdtemp, readFile } from 'node:fs/promises';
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
    if(body.messages[0].content.includes("sort a UK property investor")){
      const subject=JSON.parse(body.messages[1].content).email.subject;
      const verdict=/roof/i.test(subject)?{property:true,needs_attention:true,urgent:true,reason:'Roof leak at a let property'}:{property:false,reason:'Shopping receipt'};
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(verdict)}}],usage:{prompt_tokens:10,completion_tokens:5}}),{headers:{'content-type':'application/json'}});
    }
    const file = body.messages[0].content.includes('You read one document') ? { type: 'Invoice', is_invoice: true, summary: 'Damp works.',
      fields: [{ label: 'Total', value: '£1,245.00' }, { label: 'VAT', value: '£207.50' }, { label: 'Empty', value: '' }], actions: ['Pay by 1 January'] }
      : body.messages[0].content.includes('You extract supplier invoice details') ? { supplier: 'Sample Damp Co Ltd', amount: 1245, lines:[{description:'Labour',amount:1000},{description:'Materials',amount:245}], date: '2026-12-18' } : null;
    if (file) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(file) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { headers: { 'content-type': 'application/json' } });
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
  it('files the email without adding contacts, guesses the property, proposes documents, money lines and a reply', async () => {
    const r = await call('POST', '/api/email/intake', {
      message_id: 'm1', from: 'Jane Lettings <jane@agent.example>', cc: ['bob@agent.example'], subject: 'Boiler at 12 Sample Street',
      text: 'Hi, the boiler at 12 Sample Street AB1 2CD was serviced. Invoice attached.', date: '2026-12-10T09:00:00Z',
      attachments: [{ filename: 'invoice.txt', content_type: 'text/plain', data_base64: b64('Boiler service invoice £90') }],
      money_lines: [{ amount: -90, category: 'Repairs', description: 'Boiler service' }],
    });
    expect(r.status).toBe(201);
    email = r.body;
    expect(email.property_id).toBe(property.id);
    expect(email.contact_id).toBe(null);
    expect(email.proposed).toHaveLength(2);
    const decisions = (await call('GET','/api/approvals?status=pending&record_id='+email.id)).body;
    expect(decisions.some(a=>a.payload.action==='add_lines')).toBe(true);
    expect((await call('GET','/api/approvals?record_id=nonexistent')).body).toEqual([]);
    const waiting = async filter=>(await call('GET','/api/email/counts?waiting=true&'+filter)).body;
    expect(await waiting('property_id='+property.id)).toEqual({emails:1,calls:0});
    expect(await waiting('entity_id=unrelated')).toEqual({emails:0,calls:0});
    expect((await call('GET','/api/email?status=unread&property_id='+property.id)).body.map(e=>e.id)).toEqual([email.id]);
    expect(email.draft_id).toBeTruthy();
    // Nobody joins Contacts by themselves: not the sender, not people in copy.
    expect((await call('GET', '/api/contacts')).body).toEqual([]);
    expect((await call('POST', '/api/email/intake', { message_id: 'm1', from: 'jane@agent.example' })).body.duplicate).toBe(true);
    const list = (await call('GET', '/api/email?status=open')).body;
    expect(list[0]).toMatchObject({ subject: 'Boiler at 12 Sample Street', files: 1, draft_status: 'proposed', property_name: '12 Sample Street' });
  });

  it('adds the sender with Add Contact, and brings their earlier emails and files with them', async () => {
    const before = (await call('GET', `/api/email/${email.id}`)).body;
    expect(before.email).toMatchObject({ known_contact: null, counterpart: 'jane@agent.example' });
    expect(before.attachments[0]).toMatchObject({ record_type: 'email', record_id: email.id });
    expect((await app.inject({ url: `/api/attachments/file/${before.attachments[0].id}` })).body).toContain('Boiler service');
    expect((await call('GET', '/api/documents/library?type=email')).body[0]).toMatchObject({ filename: 'invoice.txt', label: 'Email · Boiler at 12 Sample Street' });

    const added = await call('POST', `/api/email/${email.id}/contact`, { name: 'Jane Lettings', company: 'Agent Ltd', phone: '01632 960000' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ contact_added: true, company_name: 'Agent Ltd', linked: 1 });
    const contacts = (await call('GET', '/api/contacts')).body;
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ name: 'Jane Lettings', kind: 'Letting agent', email: 'jane@agent.example', phone: '01632 960000' });

    const known = { id: contacts[0].id, name: 'Jane Lettings' };
    const after = (await call('GET', `/api/email/${email.id}`)).body;
    expect(after.email).toMatchObject({ contact_id: known.id, known_contact: known });
    expect(after.attachments[0]).toMatchObject({ record_type: 'contact', record_id: known.id });
    expect((await call('GET', '/api/email?status=open')).body[0].known_contact).toEqual(known);
    expect((await call('GET', `/api/contact-activities?contact_id=${known.id}`)).body).toHaveLength(1);
    // Pressing it twice changes nothing.
    expect(await call('POST', `/api/email/${email.id}/contact`, {})).toMatchObject({ status: 200, body: { contact_added: false, contact_id: known.id } });

    // Archived contacts are no longer known.
    await call('DELETE', `/api/contacts/${known.id}`);
    expect((await call('GET', `/api/email/${email.id}`)).body.email.known_contact).toBe(null);
    await call('POST', `/api/contacts/${known.id}/restore`);
  });

  it('links earlier emails when the contact is added in Contacts instead', async () => {
    const m = (await call('POST', '/api/email/intake', { message_id: 'pre-1', from: 'sam@gas.example', subject: 'Certificate' })).body;
    expect(m.contact_id).toBe(null);
    const c = (await call('POST', '/api/contacts', { name: 'Sam Gas', email: 'sam@gas.example' })).body;
    expect((await call('GET', `/api/email/${m.id}`)).body.email).toMatchObject({ contact_id: c.id, known_contact: { id: c.id, name: 'Sam Gas' } });
    await call('PATCH', `/api/email/${m.id}`, { status: 'done' });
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
    await call('POST','/api/contacts',{name:'Agent team',email:to});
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
    // Once one of them has written back, that is who the follow-up is to (F-444).
    await call('POST','/api/email/intake',{from:'team@gas.example',to:from,mailbox:from,message_id:'group-reply',thread_ref:'group',text:'Tuesday',date:daysAgo(1)});
    expect((await call('GET','/api/email/'+id)).body.email.answer_to).toEqual(['team@gas.example']);
    expect((await call('POST','/api/email/'+id+'/drafts/blank',{})).body.to_addresses).toEqual(['team@gas.example']);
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

describe('instant inbox',()=>{
  it('screens a personal inbox without storing misses or using AI, and reuses the followed contacts',async()=>{
    const before=asked.length;
    await call('PUT','/api/config/settings/email',{value:{autoDraft:true,domains:[{domain:'example.test'}],
      propertyPhrases:'mortgage offer, buy to let', propertyInbox:'owner+property@gmail.com'}});
    const sender='agent@independent.test';
    const person=(await call('POST','/api/contacts',{name:'Sample Agent',email:sender})).body;
    const url='/api/email/follow/'+person.id;
    const screen=(data={})=>call('POST','/api/email/n8n-ingest',{from:sender,subject:'Hello',messageId:'direct',checkOnly:true,...data});
    expect((await screen()).body.ignored).toBe(true);
    expect((await call('PUT',url,{address:'other@invalid.test',follow:true})).status).toBe(400);
    expect((await call('PUT',url,{address:sender,follow:true})).body[0].follow).toBe(true);
    expect((await screen()).body.matched_by).toContain('followed_contact');
    expect((await screen({from:'agent@example.test <x@personal.test>'})).body.ignored).toBe(true);
    expect((await screen({from:'x@sub.example.test'})).body.matched_by).toContain('followed_domain');
    expect((await screen({from:'x@personal.test',subject:'My mortgage offer'})).body.matched_by).toContain('property_phrase');
    expect((await screen({from:'x@personal.test',to:'owner+property@gmail.com'})).body.matched_by).toContain('property_inbox');
    expect((await screen({from:'x@personal.test',subject:'12 Sample Street'})).body.matched_by).toContain('property');
    expect((await db.query("SELECT id FROM emails WHERE message_id='direct'")).rows).toHaveLength(0);
    const stored=await screen({checkOnly:false});
    expect(stored.status).toBe(201);
    expect(stored.body.draft_id).toBeNull();
    expect((await screen()).body.duplicate).toBe(true);
    expect((await call('PUT',url,{address:sender,follow:false})).body[0].follow).toBe(false);
    expect((await screen({messageId:'direct2'})).body.ignored).toBe(true);
    expect(asked.length).toBe(before);
  });
});

describe('mailbox conversations',()=>{
  const mailbox='home@owner.test', dedicated='lettings@owner.test';
  const other='colleague@independent.test';
  const post=(messageId,extra={})=>call('POST','/api/email/n8n-ingest',{from:other,messageId,mailbox,...extra});
  const detail=async id=>(await call('GET','/api/email/'+id)).body.email;
  const change=(id,patch)=>call('PATCH','/api/email/'+id,patch);
  beforeAll(async()=>{
    await call('PUT','/api/config/settings/email',{value:{domains:[{domain:'letting.test'}],
      ownAddresses:[mailbox,dedicated],includeSent:true,dedicatedMailbox:dedicated,followUpDays:2}});
  });
  it('follows one conversation across senders, honours the entire References chain and isolates mailboxes',async()=>{
    const before=asked.length;
    const initial=await post('<initial>',{from:'alice@letting.test',threadId:'gmail',property_id:property.id});
    const id=initial.body.id;
    expect((await post('miss',{threadId:'gmail'})).body.ignored).toBe(true);
    expect((await change(id,{following:true})).body.email.conversation_status).toBe('Active');
    const headers={references:'<old> <initial> <missing>',inReplyTo:'<missing>'};
    expect((await post('reply',{...headers,mailbox:'elsewhere@owner.test'})).body.ignored).toBe(true);
    expect((await post('reply',{...headers,checkOnly:true})).body.matched_by).toContain('conversation');
    const reply=await post('reply',headers);
    expect(reply.status).toBe(201);
    expect(await detail(reply.body.id)).toMatchObject({thread_ref:'gmail',property_id:property.id,following:true});
    expect((await post('reply',{mailbox:dedicated})).status).toBe(201);
    expect((await post('reply',headers)).body.duplicate).toBe(true);
    await change(id,{resolved:true});
    expect((await detail(reply.body.id)).conversation_status).toBe('Resolved');
    expect((await post('late',{inReplyTo:'reply'})).body.ignored).toBe(true);
    await change(id,{resolved:false});
    expect((await post('late',{inReplyTo:'reply'})).status).toBe(201);
    await change(id,{following:false});
    expect((await post('later',{threadId:'gmail'})).body.ignored).toBe(true);
    expect(asked.length).toBe(before);
  });
  it('screens sent copies, skips spam and keeps auto-replies out of real reply counts',async()=>{
    const sent={from:mailbox,to:other,sent_copy:true};
    expect((await post('private',sent)).body.ignored).toBe(true);
    expect((await post('spam',{mailbox:dedicated,labelIds:['SPAM']})).body.ignored).toBe(true);
    expect((await post('dedicated',{...sent,from:dedicated,mailbox:dedicated})).status).toBe(201);
    const result=await post('sent',{...sent,to:'alice@letting.test',date:new Date(Date.now()-4*86400000).toISOString()});
    const id=result.body.id;
    expect((await detail(id)).conversation_status).toBe('Follow-up overdue');
    const waiting=async()=> (await call('GET','/api/investor')).body.waiting.some(w=>w.id===id);
    await post('ooo',{inReplyTo:'sent',headers:{'Auto-Submitted':'Auto-Submitted: auto-replied'}});
    expect(await waiting()).toBe(true);
    await post('failed',{inReplyTo:'sent',from:'mailer-daemon@independent.test'});
    expect((await detail(id)).conversation_status).toBe('Delivery failed');
    await post('human',{inReplyTo:'sent'});
    expect((await detail(id)).conversation_status).toBe('Reply received');
    expect(await waiting()).toBe(false);
  });
});

it('queues contact email only from a configured mailbox to an address on the contact',async()=>{
  const mailbox='landlord@owner.test',to='plumber@suppliers.test';
  await call('PUT','/api/config/settings/email',{value:{ownAddresses:[mailbox],sendVia:'hermes'}});
  const c=await call('POST','/api/contacts',{name:'Plumber',email:to});
  const send=patch=>call('POST','/api/email/compose',{contactId:c.body.id,mailbox,to,subject:'Availability',body:'When can you visit?',...patch});
  expect((await send({to:'someone@else.test'})).status).toBe(400);
  expect((await send({mailbox:'unknown@else.test'})).status).toBe(400);
  const queued=await send({});
  expect(queued.body).toMatchObject({status:'queued'});
  expect((await db.query('SELECT * FROM approvals WHERE id=$1',[queued.body.id])).rows[0]).toMatchObject({status:'approved',payload:{mailbox,to:[to]}});
});

describe('email accounts and AI triage',()=>{
  const ingest=(messageId,extra={})=>call('POST','/api/email/n8n-ingest',{from:'shop@store.test',subject:'Your order',bodyText:'Thanks',messageId,mailbox:'me@owner.test',...extra});
  const triageCalls=()=>asked.filter(b=>b.messages[0].content.includes('sort a UK property investor')).length;
  it('reads older address settings as accounts and exposes them once',async()=>{
    await call('PUT','/api/config/settings/email',{value:{ownAddresses:['me@owner.test','Lettings@Owner.test'],dedicatedMailbox:'lettings@owner.test',includeSent:true}});
    const s=(await call('GET','/api/email/settings')).body;
    expect(s.accounts.map(({last_email,...a})=>a)).toEqual([
      {address:'me@owner.test',label:'',importAll:false,sent:true},
      {address:'lettings@owner.test',label:'',importAll:true,sent:true},
    ]);
    expect(s).toMatchObject({includeSent:true,ownAddresses:['me@owner.test','lettings@owner.test'],aiTriage:false});
  });
  it('imports everything for an import-all account, by mailbox or alias, and only reads Sent where asked',async()=>{
    await call('PUT','/api/config/settings/email',{value:{accounts:[
      {address:'me@owner.test',sent:false},{address:'me+property@owner.test',importAll:true},{address:'lettings@owner.test',importAll:true,sent:true},
    ]}});
    expect((await ingest('acc-1',{checkOnly:true})).body.ignored).toBe(true);
    expect((await ingest('acc-2',{checkOnly:true,mailbox:'lettings@owner.test'})).body.matched_by).toContain('dedicated_mailbox');
    expect((await ingest('acc-3',{checkOnly:true,to:'me+property@owner.test'})).body.matched_by).toContain('property_inbox');
    const sentCopy={from:'me@owner.test',to:'x@agent.example',sent_copy:true,threadRef:'t1'};
    expect((await ingest('acc-4',{...sentCopy,checkOnly:true})).body.ignored).toBe(true);
    expect((await ingest('acc-5',{...sentCopy,from:'lettings@owner.test',mailbox:'lettings@owner.test',checkOnly:true})).body.matched_by).toContain('sent');
  });
  it('receives mail one of my accounts sent to another, and still skips what an account sent itself',async()=>{
    await call('PUT','/api/config/settings/email',{value:{accounts:[
      {address:'me@owner.test',importAll:true,sent:true},{address:'lettings@owner.test',importAll:true,sent:true},
    ]}});
    const mail={from:'me@owner.test',to:'lettings@owner.test',mailbox:'lettings@owner.test',threadRef:'own-1'};
    expect((await ingest('own-1',{...mail,checkOnly:true})).body).toMatchObject({relevant:true,matched_by:['dedicated_mailbox']});
    const stored=await ingest('own-1',mail);
    expect(stored.status).toBe(201);
    expect((await call('GET','/api/email/'+stored.body.id)).body.email).toMatchObject({direction:'in',status:'new',received_by:'lettings@owner.test'});
    expect((await ingest('own-1',mail)).body.duplicate).toBe(true);
    const skipped=async(id,extra)=>(await ingest(id,{...mail,checkOnly:true,...extra})).body;
    expect(await skipped('own-2',{mailbox:'me@owner.test'})).toMatchObject({ignored:true,reason:expect.stringContaining('same email account')});
    expect(await skipped('own-3',{mailbox:'me@owner.test',sent_copy:true})).toMatchObject({ignored:true,reason:expect.stringContaining('Track sent mail')});
    expect((await skipped('own-4',{to:'x@agent.example'})).ignored).toBe(true);
  });
  it('lets AI decide for mail the rules miss, once per message, and keeps the skipped list for review',async()=>{
    await call('PUT','/api/config/settings/email',{value:{accounts:[{address:'me@owner.test'}],aiTriage:true,triageNotes:'I also run a short-let',
      domains:[{domain:'agent.example',type:'Letting agent'}],ignoreDomains:['spam.test']}});
    const before=triageCalls();
    expect((await ingest('ai-1',{checkOnly:true})).body).toMatchObject({ignored:true,reason:'Shopping receipt'});
    expect((await ingest('ai-1')).body.ignored).toBe(true);
    expect(triageCalls()).toBe(before+1);
    const roof={from:'neighbour@home.test',subject:'Roof leaking next door',bodyText:'Water is coming through the ceiling'};
    expect((await ingest('ai-2',{...roof,checkOnly:true})).body.matched_by).toEqual(['ai']);
    const stored=await ingest('ai-2',roof);
    expect(stored.status).toBe(201);
    expect(triageCalls()).toBe(before+2);
    const email=(await call('GET','/api/email/'+stored.body.id)).body.email;
    expect(email).toMatchObject({needs_attention:true,attention_level:'urgent',attention_reason:'Roof leak at a let property'});
    expect(email.tags).toContain('via-ai');
    expect(JSON.parse(asked.at(-1).messages[1].content).owner_notes).toBe('I also run a short-let');
    expect((await ingest('ai-3',{from:'deals@spam.test',subject:'Roof offer'})).body.ignored).toBe(true);
    expect(triageCalls()).toBe(before+2);
    const skipped=(await call('GET','/api/email/skipped')).body;
    expect(skipped[0]).toMatchObject({message_id:'ai-1',from_address:'shop@store.test',subject:'Your order',method:'ai'});
    expect(skipped[0].body_text).toBeUndefined();
    await call('POST','/api/email/follow-address',{address:'shop@store.test'});
    expect((await ingest('ai-4',{checkOnly:true})).body.matched_by).toContain('followed_contact');
    expect((await call('POST','/api/email/follow-address',{address:'nope'})).status).toBe(400);
  });
  it('marks mail urgent by what it says, and lets a listed sender count too (F-416)',async()=>{
    const settings=(domains,aiTriage)=>call('PUT','/api/config/settings/email',{value:{accounts:[{address:'me@owner.test',importAll:true}],aiTriage,domains,ignoreSenders:['quiet@council.example']}});
    const read=async(id,from,bodyText='Just saying hello',subject='Hello')=>{const r=await ingest(id,{from,subject,bodyText});return (await call('GET','/api/email/'+r.body.id)).body.email;};
    const listed='clerk@housing.council.example',other='someone@else.example';
    const urgent={needs_attention:true,attention_level:'urgent'},normal={needs_attention:true,attention_level:'normal'},quiet={needs_attention:false};
    await settings([{domain:'council.example',type:'Other'},{domain:'*'}],false);
    expect(await read('urgent-1',listed)).toMatchObject({...normal,attention_reason:'From council.example, a sender on your list'});
    expect(await read('urgent-2',other)).toMatchObject(quiet); // "*" lets mail in, no more
    expect(await read('urgent-3','quiet@council.example')).toMatchObject(quiet);
    expect(await read('urgent-4',other,'Water is leaking through the kitchen ceiling')).toMatchObject({...urgent,attention_reason:'It says leaking'});
    expect(await read('urgent-5',listed,'Here is the remortgage quote you asked for')).toMatchObject({...normal,attention_reason:'It mentions quote'});
    // Softer words are enough from someone on the list, and not from anyone else.
    expect(await read('urgent-6',listed,'Please reply by Friday')).toMatchObject({...urgent,attention_reason:'From council.example, and it says by friday'});
    expect(await read('urgent-7',other,'Please reply by Friday')).toMatchObject(quiet);
    // The small print under ordinary mail, and an address, are not emergencies.
    expect(await read('urgent-8',other,'The flat at 4 Victoria Court looks good.\n\nLegal notice: if you are not the intended recipient, tell us immediately.')).toMatchObject(quiet);
    // AI judges the words, is told who is on the list, and never drops them from what needs you.
    await settings([{domain:'council.example',type:'Other'}],true);
    expect(await read('urgent-9',listed)).toMatchObject(normal);
    expect(JSON.parse(asked.at(-1).messages[1].content).sender_on_owners_list).toBe(true);
    expect(await read('urgent-10',listed,'Slates are off','Roof damage')).toMatchObject({...urgent,attention_reason:'Roof leak at a let property'});
    await settings([],true);
    expect(await read('urgent-11','clerk@council.example')).toMatchObject(quiet);
  });
});

describe('inbox housekeeping',()=>{
  const from='news@agent.example';
  const receive=async(message_id,sender=from)=>(await call('POST','/api/email/intake',{message_id,from:sender,subject:'Weekly note '+message_id,text:'Hello'})).body;
  const ids=async(query)=>(await call('GET','/api/email?limit=500&'+query)).body.map(e=>e.id);
  const soon=()=>new Date(Date.now()+3600e3).toISOString();
  beforeAll(()=>call('PUT','/api/config/settings/email',{value:{autoDraft:false,domains:[{domain:'agent.example',type:'Letting agent'}]}}));

  it('archives several emails at once and can be undone',async()=>{
    const a=(await receive('bulk-1')).id,b=(await receive('bulk-2')).id;
    const out=await call('POST','/api/email/bulk',{ids:[a,b,a,'missing'],action:'archive'});
    expect(out.body.updated).toBe(2);
    expect(await ids('status=open')).not.toContain(a);
    expect(await ids('status=done')).toEqual(expect.arrayContaining([a,b]));
    await call('POST','/api/email/bulk',{action:'restore',items:out.body.previous});
    expect(await ids('status=new')).toEqual(expect.arrayContaining([a,b]));
  });

  it('keeps outgoing replies out of To do but includes them in Sent', async () => {
    const outgoing = (await call('POST', '/api/email/intake', { message_id: 'out-check', from, subject: 'Outgoing check', text: 'Hello' })).body.id;
    await db.query("UPDATE emails SET direction='out', status='read' WHERE id=$1", [outgoing]);
    expect(await ids('status=open')).not.toContain(outgoing);
    expect(await ids('status=sent')).toContain(outgoing);
  });

  it('archives a whole conversation, leaves ignored mail alone and undoes exactly that',async()=>{
    const add=async(message_id,thread_ref,mailbox='me@home.example')=>(await call('POST','/api/email/intake',{message_id,from,subject:'Boiler',text:'Hello',mailbox,to:[mailbox],thread_ref})).body.id;
    const a=await add('conv-1','conv-a'),b=await add('conv-2','conv-a'),c=await add('conv-3','conv-a');
    const other=await add('conv-4','conv-b'),elsewhere=await add('conv-5','conv-a','other@home.example');
    await call('PATCH','/api/email/'+c,{status:'ignored'});
    const out=await call('POST','/api/email/bulk',{ids:[a],action:'archive',conversation:true});
    expect(out.body.updated).toBe(2);
    const done=await ids('status=done');
    expect(done).toEqual(expect.arrayContaining([a,b]));
    for (const id of [c,other,elsewhere]) expect(done).not.toContain(id);
    expect((await call('GET','/api/email/'+c)).body.email.status).toBe('ignored');
    expect((await call('GET','/api/email/'+a+'?timeline=1')).body.timeline.filter(m=>m.status==='done').length).toBe(2);
    await call('POST','/api/email/bulk',{action:'restore',items:out.body.previous});
    expect(await ids('status=done')).not.toContain(a);
    await call('POST','/api/email/bulk',{ids:[a],action:'archive',conversation:true});
    expect((await call('POST','/api/email/bulk',{ids:[b],action:'reopen',conversation:true})).body.updated).toBe(2);
    // One email on its own still archives alone.
    expect((await call('POST','/api/email/bulk',{ids:[a],action:'archive'})).body.updated).toBe(1);
    expect(await ids('status=done')).not.toContain(b);
  });

  it('lists a conversation once, says what any of its emails needs, and counts it once',async()=>{
    const before=(await call('GET','/api/email/counts')).body;
    const me='rows@home.example';
    const add=async(message_id,extra)=>{
      const id=(await call('POST','/api/email/intake',{message_id,from,subject:'Documents needed',text:'Hello',mailbox:me,to:[me],thread_ref:'row-a',...extra})).body.id;
      await db.query("UPDATE emails SET needs_attention=false,status='read' WHERE id=$1",[id]);
      return id;
    };
    const first=await add('row-1',{date:'2026-12-20T09:00:00Z'});
    const auto=await add('row-2',{date:'2026-12-20T10:12:00Z'});
    // What you sent in the same second as the automatic reply.
    const sent=await add('row-3',{date:'2026-12-20T10:12:00Z'});
    await db.query("UPDATE emails SET direction='out',following=true,from_address=$2,to_addresses=$3 WHERE id=$1",[sent,me,[from]]);
    await db.query("UPDATE emails SET reply_kind='automatic',following=true WHERE id=$1",[auto]);
    await db.query("UPDATE emails SET needs_attention=true,attention_level='urgent',attention_reason='Boiler',tags='{boiler}' WHERE id=$1",[first]);
    // A reply sent from another of your addresses starts a thread there. The draft joins the two.
    const other=await add('row-4',{date:'2026-12-20T11:00:00Z',mailbox:'second@home.example',to:['second@home.example'],thread_ref:'row-b'});
    const list=async q=>(await call('GET','/api/email?limit=500&conversations=true&'+q)).body;
    const mine=rows=>rows.filter(r=>r.ids.some(id=>[first,auto,sent,other].includes(id)));
    expect(mine(await list('status=open')).length).toBe(2);
    await db.query(`INSERT INTO email_drafts (id,email_id,to_addresses,subject,body,status,sent_email_id) VALUES ('row-draft',$1,$2,'Re','Hi','sent',$3)`,[first,[from],other]);
    const [row,...rest]=mine(await list('status=open'));
    expect(rest).toEqual([]);
    expect(row).toMatchObject({id:other,ids:[other,auto,sent,first],attention_ids:[first],needs_attention:true,attention_level:'urgent',attention_reason:'Boiler',tags:['boiler'],conversation_status:'Awaiting reply'});
    expect((await call('GET','/api/email/counts')).body).toMatchObject({open:before.open+1,attention:before.attention+1});
    // Only the emails that match are in the row, and without the switch every email is a row of its own, as other pages use it.
    expect(mine(await list('status=sent'))[0].ids).toEqual([sent]);
    expect((await ids('status=open')).filter(id=>[first,auto,sent,other].includes(id)).length).toBe(4);
    // The limit is on conversations.
    const [top]=(await call('GET','/api/email?limit=1&conversations=true&q=Documents')).body;
    expect(top.ids.length).toBe(4);
    // The row is named after whoever wrote its newest email, never a contact from further down.
    await call('POST','/api/contacts',{name:'Row Contact',email:from});
    await db.query("UPDATE emails SET from_address='stranger@agent.example' WHERE id=$1",[other]);
    expect(mine(await list('status=open'))[0].known_contact).toBe(null);
    // Archiving the row by its newest email takes all of it.
    expect((await call('POST','/api/email/bulk',{ids:[row.id],action:'archive',conversation:true})).body.updated).toBe(4);
    expect(mine(await list('status=open'))).toEqual([]);
    // An ignored email picked by itself is still archived.
    await db.query("UPDATE emails SET status='ignored' WHERE id=ANY($1)",[[first,auto,sent,other]]);
    expect((await call('POST','/api/email/bulk',{ids:[auto],action:'archive',conversation:true})).body.updated).toBe(1);
  });

  it('hides an email until its reminder, then brings it back to To do and the bell',async()=>{
    const {id}=await receive('later-1');
    const before=(await call('GET','/api/email/counts')).body;
    expect((await call('POST','/api/email/bulk',{ids:[id],action:'later',remind_at:soon()})).body.updated).toBe(1);
    expect(await ids('status=open')).not.toContain(id);
    expect(await ids('status=later')).toContain(id);
    expect((await call('GET','/api/email/counts')).body).toMatchObject({open:before.open-1,later:before.later+1});
    await db.query("UPDATE emails SET remind_at=now()-interval '1 minute', needs_attention=false WHERE id=$1",[id]);
    expect((await ids('status=open'))).toContain(id);
    expect(await ids('status=later')).not.toContain(id);
    const bell=(await call('GET','/api/notifications')).body;
    expect(JSON.stringify(bell)).toContain('email_reminder:'+id);
    await call('PATCH','/api/email/'+id,{status:'done'});
    expect((await call('GET','/api/email/'+id)).body.email.remind_at).toBe(null);
  });

  it('reopens an archived email when a reminder is set, and refuses bad requests',async()=>{
    const {id}=await receive('later-2');
    await call('PATCH','/api/email/'+id,{status:'done'});
    expect((await call('PATCH','/api/email/'+id,{remind_at:soon()})).body.email.status).toBe('read');
    for(const body of [{ids:[],action:'archive'},{ids:[id],action:'delete'},{ids:[id],action:'later'},{ids:[id],action:'later',remind_at:'2020-01-01'}])
      expect((await call('POST','/api/email/bulk',body)).status).toBe(400);
  });

  it('always ignores a sender: now, for later mail and over a followed domain, until turned off',async()=>{
    const old=(await receive('mute-1','promo@agent.example')).id;
    const out=(await call('POST','/api/email/ignore-address',{address:'Promo@agent.example'})).body;
    expect(out.previous.map(e=>e.id)).toEqual([old]);
    const next=await receive('mute-2','promo@agent.example');
    expect(next).toMatchObject({always_ignored:true,proposed:[],draft_id:null});
    const todo=await ids('status=open');
    expect(todo).not.toContain(old);
    expect(todo).not.toContain(next.id);
    expect(await ids('status=ignored')).toEqual(expect.arrayContaining([old,next.id]));
    expect((await call('GET','/api/email/settings')).body.ignoreSenders).toEqual(['promo@agent.example']);
    await call('POST','/api/email/ignore-address',{address:'promo@agent.example',ignore:false});
    const back=await receive('mute-3','promo@agent.example');
    expect(await ids('status=open')).toContain(back.id);
    expect((await call('POST','/api/email/ignore-address',{address:'nope'})).status).toBe(400);
  });
});

describe('Email property links and reply accounts', () => {
  const from = 'agent@scope.test';
  const first = 'personal@owner.test';
  const second = 'lettings@owner.test';
  const emailId = 'target-test';
  const url = '/api/email/' + emailId;
  it('switches one email between real property, pipeline, inbox and unlinked states', async () => {
    await db.query("INSERT INTO emails(id,message_id,thread_ref,mailbox,from_address) VALUES ($1,'target-msg','source-thread',$2,$3)", [emailId,first,from]);
    await db.query("INSERT INTO deals(id,data) VALUES ('pipeline-test',$1)",[JSON.stringify({address:'Sample Avenue'})]);
    for (const status of ['new','shortlisted','dismissed','converted']) {
      await db.query('INSERT INTO deal_candidates(id,listing_keys,listing,status) VALUES($1,$2,$3,$4)',
        ['test-'+status,[status],JSON.stringify({address:'Example '+status}),status]);
    }
    const options=(await call('GET','/api/email/property-options')).body;
    expect(options.properties.some(p=>p.id===property.id)).toBe(true);
    expect(options.deals).toContainEqual(expect.objectContaining({name:'Sample Avenue'}));
    expect(options.candidates.filter(p=>p.id.startsWith('test-')).map(p=>p.id).sort()).toEqual(['test-new','test-shortlisted']);
    const patch=body=>call('PATCH',url,body);
    expect((await patch({property_id:property.id})).body.email.property_id).toBe(property.id);
    expect((await patch({deal_id:'pipeline-test'})).body.email).toMatchObject({property_id:null,deal_id:'pipeline-test',property_name:'Sample Avenue'});
    expect((await patch({candidate_id:'test-new'})).body.email).toMatchObject({deal_id:null,candidate_id:'test-new',property_name:'Example new'});
    for(const bad of [{deal_id:'unknown'},{candidate_id:'test-dismissed'},{property_id:property.id,deal_id:'pipeline-test'}])
      expect((await patch(bad)).status).toBe(400);
    expect((await patch({add_tag:'sample'})).body.email.candidate_id).toBe('test-new');
    expect((await patch({property_id:null})).body.email).toMatchObject({candidate_id:null,property_id:null,deal_id:null});
  });

  it('persists and validates the sender, keeps approval in sync and records delivery against the new account', async () => {
    await call('PUT','/api/config/settings/email',{value:{accounts:[first,second],sendVia:'hermes'}});
    await call('PATCH',url,{deal_id:'pipeline-test'});
    const {proposeDraft}=await import('../src/domain/email.js');
    const draft=await proposeDraft(db,emailId,{body:'Please confirm.'},{actor:'test'});
    const path='/api/email/drafts/'+draft.id;
    expect((await call('PATCH',path,{mailbox:'bad@other.test'})).status).toBe(400);
    const saved=await call('PATCH',path,{mailbox:second,body:'Please confirm the date.'});
    expect(saved.body.from_mailbox,JSON.stringify(saved.body)).toBe(second);
    const approval=async()=> (await db.query('SELECT * FROM approvals WHERE id=$1',[draft.approval_id])).rows[0];
    expect((await approval()).payload).toMatchObject({account:second,mailbox:second,inReplyTo:'target-msg',body:'Please confirm the date.'});
    expect((await call('POST',path+'/send',{mailbox:'bad@other.test'})).status).toBe(400);
    expect((await call('POST',path+'/send',{})).body.status).toBe('queued');
    expect((await approval()).payload.mailbox).toBe(second);
    const timeline = async id => (await call('GET','/api/email/'+id+'?timeline=1')).body.timeline;
    expect(await timeline(emailId)).toContainEqual(expect.objectContaining({draft_id:draft.id,draft_status:'queued'}));
    await call('POST','/api/approvals/'+draft.approval_id+'/complete',{ok:true,result:{messageId:'new-sent',threadId:'new-thread'}});
    expect((await db.query("SELECT * FROM emails WHERE message_id='new-sent'")).rows[0]).toMatchObject({mailbox:second,thread_ref:'new-thread',deal_id:'pipeline-test'});
    expect((await call('GET',url)).body.email).toMatchObject({mailbox:first,thread_ref:'source-thread'});
    const sent=(await timeline(emailId)).filter(row=>row.draft_id===draft.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({body_text:'Please confirm the date.',direction:'out',mailbox:second});
    expect((await timeline(sent[0].id)).map(row=>row.id)).toContain(emailId);
    await db.query(`INSERT INTO emails(id,message_id,thread_ref,mailbox,from_address,received_at,body_text)
      SELECT 'part-'||n,'msg-'||n,'new-thread',CASE WHEN n=0 THEN 'unrelated@test.invalid' ELSE $1 END,
        $2,now()+n*interval '1 minute',repeat('x',512) FROM generate_series(0,12) n`,[second,from]);
    const all=await timeline(emailId);
    expect(all).toHaveLength(14);
    expect(all[0].id).toBe('part-12');
    expect(all[0].body_text).toHaveLength(512);
    expect(all.map(row=>row.id)).not.toContain('part-0');
    expect(await timeline('part-1')).toEqual(all);
  });
});

describe('Inboxes and files on an email (F-289, F-290)', () => {
  const file = async (name) => (await readFile(new URL(`./fixtures/${name}`, import.meta.url))).toString('base64');
  let other;
  beforeAll(async () => {
    const entity = (await call('GET', '/api/entities')).body[0];
    other = (await call('POST', '/api/properties', { entity_id: entity.id, name: '7 Example Terrace', postcode: 'ZZ9 9ZZ' })).body;
    await call('PUT', '/api/config/settings/email', { value: { accounts: [
      { address: 'lets@owner.test', label: 'Lets', propertyId: other.id }, { address: 'me@owner.test' }, { address: 'old@owner.test', propertyId: 'gone' },
    ], domains: [{ domain: 'agent.example', type: 'Letting agent', autoDraft: false }] } });
  });
  const intake = async (id, extra) => (await call('POST', '/api/email/intake', { message_id: id, from: 'a@agent.example', subject: id, text: 'Hello', ...extra })).body;
  const subjects = async (inbox) => (await call('GET', `/api/email?status=all&domain=agent.example&inbox=${encodeURIComponent(inbox)}`)).body.map((e) => e.subject).filter((x) => x.startsWith('inbox-')).sort();

  it('links the default property of the inbox only when the email names no other', async () => {
    expect((await intake('inbox-1', { to: ['lets@owner.test'], mailbox: 'lets@owner.test' })).property_id).toBe(other.id);
    expect((await intake('inbox-2', { to: ['lets@owner.test'], mailbox: 'lets@owner.test', text: 'About 12 Sample Street' })).property_id).toBe(property.id);
    expect((await intake('inbox-3', { to: ['me@owner.test'], mailbox: 'me@owner.test' })).property_id).toBe(null);
    expect((await intake('inbox-4', { to: ['old@owner.test'], mailbox: 'old@owner.test' })).property_id).toBe(null);
    expect((await call('GET', '/api/email/settings')).body.inboxes.slice(0, 2)).toEqual([{ address: 'lets@owner.test', label: 'Lets' }, { address: 'me@owner.test', label: '' }]);
  });

  it('filters by the inbox an email was sent to, matching the address shown on it', async () => {
    // Sent to two inboxes: each mailbox has its own copy.
    await intake('inbox-5', { to: ['me@owner.test', 'lets@owner.test'], mailbox: 'lets@owner.test' });
    // Forwarded in, and addressed to an alias NectarOS does not know.
    await intake('inbox-6', { to: ['alias@elsewhere.test'], mailbox: 'Me <Me@Owner.test>' });
    await intake('inbox-7', { to: ['x@elsewhere.test'], cc: ['ME@owner.test'], mailbox: 'lets@owner.test' });
    expect(await subjects('lets@owner.test')).toEqual(['inbox-1', 'inbox-2', 'inbox-5']);
    expect(await subjects('me@owner.test')).toEqual(['inbox-3', 'inbox-6', 'inbox-7']);
    const all = (await call('GET', '/api/email?status=all&limit=500')).body;
    for (const inbox of new Set(all.map((e) => e.received_by).filter(Boolean))) {
      const got = (await call('GET', `/api/email?status=all&limit=500&inbox=${encodeURIComponent(inbox)}`)).body.map((e) => e.id).sort();
      expect(got).toEqual(all.filter((e) => e.received_by === inbox).map((e) => e.id).sort());
    }
  });

  it('reads Word and Excel files, and finds the property inside them', async () => {
    const mail = await intake('files-1', { mailbox: 'me@owner.test', attachments: [
      { filename: 'invoice.docx', content_type: 'application/octet-stream', data_base64: await file('sample-invoice.docx') },
      { filename: 'quote.xlsx', data_base64: await file('sample-quote.xlsx') },
      { filename: 'old.doc', data_base64: b64('binary') },
      { filename: 'broken.docx', data_base64: b64('not a zip at all, only some words') },
    ] });
    expect(mail.property_id).toBe(property.id);
    const files = (await call('GET', `/api/email/${mail.id}`)).body.attachments;
    const text = async (name) => (await call('GET', `/api/email/${mail.id}/files/${files.find((f) => f.filename === name).id}/text`)).body;
    const doc = await text('invoice.docx');
    expect(doc.text).toContain('Damp proof course & replaster    1    £1,150.00');
    expect(doc.text.match(/Sample Damp Co Ltd/g)).toHaveLength(1);
    expect((await text('quote.xlsx')).text).toMatch(/Date {3}2026-12-18\nWorks {3}1150\.5\nTotal {3}2301/);
    expect(await text('old.doc')).toMatchObject({ text: '', problem: expect.stringContaining('older Office file') });
    expect(await text('broken.docx')).toMatchObject({ text: '', status: 'failed', problem: expect.stringContaining('could not be opened') });
    expect((await call('GET', '/api/documents/search?q=replaster')).body.map((r) => r.filename)).toContain('invoice.docx');
    // A file belongs to one email.
    expect((await call('GET', `/api/email/${(await intake('files-2', {})).id}/files/${files[0].id}/text`)).status).toBe(404);
  });

  it('keeps the AI details of a file, marks values the file does not contain, and offers it as an invoice', async () => {
    const mail = await intake('files-3', { mailbox: 'me@owner.test', attachments: [{ filename: 'invoice.docx', data_base64: await file('sample-invoice.docx') }] });
    const [att] = (await call('GET', `/api/email/${mail.id}`)).body.attachments;
    // A file that arrived before Word files could be read is read when it is opened.
    await db.query("UPDATE attachments SET text_content = NULL, text_status = 'no_text' WHERE id = $1", [att.id]);
    const before = asked.length;
    const url = `/api/email/${mail.id}/files/${att.id}/details`;
    const out = (await call('POST', url)).body;
    expect(out.details).toMatchObject({ type: 'Invoice', invoice: true, actions: ['Pay by 1 January'] });
    expect(out.details.fields).toEqual([{ label: 'Total', value: '£1,245.00', found: true }, { label: 'VAT', value: '£207.50', found: false }]);
    expect(JSON.parse(asked[before].messages[1].content).text).toContain('Total due: £1,245.00');
    expect((await call('POST', url)).body.details.read_at).toBe(out.details.read_at);
    expect(asked.length).toBe(before + 1);
    expect((await call('GET', `/api/email/${mail.id}`)).body.attachments[0].details.type).toBe('Invoice');
    const invoice = (await call('POST', `/api/email/${mail.id}/extract-invoice`, { attachment_id: att.id })).body;
    const saved = (await call('POST',`/api/email/${mail.id}/confirm-invoice`,invoice.proposed)).body;
    expect(saved.invoice.items.map(i=>i.price)).toEqual([1000,245]);
    expect(saved.invoice).toMatchObject({source_attachment_id:att.id,source_email_id:mail.id});
    const invoices = (await call('GET','/api/freeagent/invoices')).body;
    expect(invoices.find(i=>i.id===saved.invoice.id).files).toEqual([{filename:att.filename,id:att.id}]);
    expect((await call('GET',`/api/email/${mail.id}`)).body.invoices[0].id).toBe(saved.invoice.id);
    expect(invoice).toMatchObject({ unread: [], proposed: { supplier: 'Sample Damp Co Ltd', amount: 1245, property_id: property.id, attachment_id: att.id } });
  });

  it('reads an agent rent statement sent as an invoice as money in, and takes back a bill saved by mistake', async () => {
    const mail = await intake('files-4', { mailbox: 'me@owner.test', attachments: [{ filename: 'invoice.docx', data_base64: await file('sample-invoice.docx') }] });
    const [att] = (await call('GET', `/api/email/${mail.id}`)).body.attachments;
    const invoice = (await call('POST', `/api/email/${mail.id}/extract-invoice`, { attachment_id: att.id })).body;
    const saved = (await call('POST', `/api/email/${mail.id}/confirm-invoice`, invoice.proposed)).body.invoice;
    const out = await call('POST', `/api/email/${mail.id}/extract-statement`, { attachment_id: att.id, replace_invoice: true });
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({ invoicesRemoved: 1, statement: { attachment_id: att.id, status: 'draft' } });
    expect((await db.query('SELECT 1 FROM invoices WHERE id = $1', [saved.id])).rows).toHaveLength(0);
    expect((await db.query("SELECT before FROM audit_log WHERE record_id = $1 AND action = 'delete'", [saved.id])).rows[0].before.id).toBe(saved.id);
    // Asking again opens the same statement.
    expect((await call('POST', `/api/email/${mail.id}/extract-statement`, { attachment_id: att.id })).body.alreadyExists).toBe(true);
    expect((await call('POST', `/api/email/${mail.id}/extract-statement`, { attachment_id: 'nope' })).status).toBe(404);
  });
});
