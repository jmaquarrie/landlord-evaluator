import { runAutopilotJob } from '../src/domain/autopilot.js';
// Sign-in, users and per-entity access.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const tokens = {};
const ids = {};

const call = async (method, url, payload, who) => {
  const headers = who ? { authorization: `Bearer ${tokens[who] ?? who}` } : {};
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), apiToken: 'automation-secret' });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('first run and sign-in', () => {
  it('starts with no users and needs sign-in once an automation token is set', async () => {
    expect((await call('GET', '/api/auth/status')).body.usersExist).toBe(false);
    expect((await call('GET', '/api/entities')).status).toBe(401);
  });

  it('creates the first owner once only', async () => {
    const short = await call('POST', '/api/auth/setup', { email: 'owner@example.com', name: 'Owner', password: 'short' });
    expect(short.status).toBe(400);
    const res = await call('POST', '/api/auth/setup', { email: 'Owner@Example.com', name: 'Owner', password: 'correct horse battery' });
    expect(res.status).toBe(201);
    expect(res.body.user.password_hash).toBeUndefined();
    tokens.owner = res.body.token;
    expect((await call('POST', '/api/auth/setup', { email: 'x@example.com', name: 'X', password: 'another long one' })).status).toBe(409);
  });

  it('signs in with email and password', async () => {
    expect((await call('POST', '/api/auth/login', { email: 'owner@example.com', password: 'wrong password!' })).status).toBe(401);
    const ok = await call('POST', '/api/auth/login', { email: 'OWNER@example.com', password: 'correct horse battery' });
    expect(ok.status).toBe(200);
    const me = await call('GET', '/api/auth/me', null, ok.body.token);
    expect(me.body).toMatchObject({ isOwner: true, actor: 'owner@example.com' });
    await call('POST', '/api/auth/logout', null, ok.body.token);
    expect((await call('GET', '/api/auth/me', null, ok.body.token)).status).toBe(401);
  });

  it('lets automation in with the API token and records its name', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/people', payload: { name: 'Spouse' },
      headers: { authorization: 'Bearer automation-secret', 'x-actor': 'hermes' },
    });
    expect(res.statusCode).toBe(201);
    const log = await call('GET', '/api/audit?record_type=people', null, 'owner');
    expect(log.body[0].actor).toBe('hermes');
  });
});

describe('per-entity access', () => {
  beforeAll(async () => {
    ids.joint = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint', married_couple: true }, 'owner')).body.id;
    ids.company = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' }, 'owner')).body.id;
    ids.houseA = (await call('POST', '/api/properties', { entity_id: ids.joint, name: '1 Sample St' }, 'owner')).body.id;
    ids.houseB = (await call('POST', '/api/properties', { entity_id: ids.company, name: '2 Sample St' }, 'owner')).body.id;
    await call('POST', '/api/ledger', { property_id: ids.houseA, date: '2026-01-01', amount: 700, category: 'Rent' }, 'owner');
    await call('POST', '/api/ledger', { property_id: ids.houseB, date: '2026-01-01', amount: 900, category: 'Rent' }, 'owner');
    ids.project = (await call('POST', '/api/projects', { name: 'Refurb B', entity_id: ids.company }, 'owner')).body.id;
    await call('POST', '/api/tasks', { project_id: ids.project, name: 'Strip out' }, 'owner');

    const acc = await call('POST', '/api/users', {
      email: 'accountant@example.com', name: 'Accountant', password: 'accounts only please',
      access: [{ entity_id: ids.company, level: 'read' }],
    }, 'owner');
    expect(acc.status).toBe(201);
    const sp = await call('POST', '/api/users', {
      email: 'spouse@example.com', name: 'Spouse', password: 'joint holding writer',
      access: [{ entity_id: ids.joint, level: 'write' }, { entity_id: ids.company, level: 'read' }],
    }, 'owner');
    expect(sp.body.access).toHaveLength(2);
    tokens.accountant = (await call('POST', '/api/auth/login', { email: 'accountant@example.com', password: 'accounts only please' })).body.token;
    tokens.spouse = (await call('POST', '/api/auth/login', { email: 'spouse@example.com', password: 'joint holding writer' })).body.token;
  });

  it('limits rent reviews to writable entities and requires a review before applying', async () => {
    const url = '/api/rent-ledger/preview?entity_id=' + ids.company;
    expect((await call('GET', url)).status).toBe(401);
    const readOnly = await call('GET', url, null, 'accountant');
    expect(readOnly.body).toMatchObject({ changes: [], checked: 0 });
    expect(readOnly.body.revision).toBeUndefined();
    expect((await call('POST', '/api/rent-ledger/apply', {}, 'owner')).status).toBe(400);
  });

  it('batches current ownership without exposing other entities, expired shares or notes', async () => {
    const person = (await call('POST', '/api/people', { name: 'Example shareholder' }, 'owner')).body;
    const add = (entity_id, effective_from, effective_to) => call('POST', '/api/entity-shares', {
      entity_id, person_id: person.id, share: 1, effective_from, effective_to, notes: 'private',
    }, 'owner');
    const rows = [await add(ids.joint, '2024-01-01', null),
      await add(ids.company, '2024-01-01', '2024-12-31'),
      await add(ids.company, '2025-01-01', '2025-05-01')];
    try {
      for (const row of rows) expect(row.status).toBe(201);
      const url = '/api/entity-shares?fields=summary&active_on=';
      for (const date of ['2025-01-01', '2025-05-01']) {
        const res = await call('GET', url + date, null, 'accountant');
        expect(res.body.map(s => s.id)).toEqual([rows[2].body.id]);
        expect(res.body[0]).not.toHaveProperty('notes');
      }
      expect((await call('GET', url + '2025-05-02', null, 'accountant')).body).toEqual([]);
    } finally {
      for (const row of rows) if (row.body.id) await call('DELETE', '/api/entity-shares/' + row.body.id, null, 'owner');
      await call('DELETE', '/api/people/' + person.id, null, 'owner');
    }
  });

  it('shows members only their entities', async () => {
    const ents = await call('GET', '/api/entities', null, 'accountant');
    expect(ents.body.map((e) => e.name)).toEqual(['Company B Ltd']);
    const ledger = await call('GET', '/api/ledger', null, 'accountant');
    expect(ledger.body.map((l) => l.amount)).toEqual([900]);
    expect((await call('GET', `/api/properties/${ids.houseA}`, null, 'accountant')).status).toBe(403);
    const tasks = await call('GET', '/api/tasks', null, 'accountant');
    expect(tasks.body).toHaveLength(1);
    const work = who => call('GET','/api/today',null,who);
    expect((await work('accountant')).body).toMatchObject({work:{live:1, tasks:[], viewings:[]}, emails:[], runs:[], notices:[], waiting:null});
    expect((await work('spouse')).body.work.live).toBe(1);
    const restricted = (await call('POST','/api/projects',{name:'Private work',entity_id:ids.joint},'owner')).body;
    await call('POST','/api/tasks',{project_id:restricted.id,name:'Restricted',due_on:'2025-01-01'},'owner');
    expect((await work('accountant')).body.items.filter(i=>i.type==='task_due')).toEqual([]);
    expect((await work('spouse')).body.items.find(i=>i.type==='task_due').title).toBe('Restricted');
    expect((await call('GET','/api/today?entity_id='+ids.joint,null,'accountant')).body.work.live).toBe(0);
  });

  it('lets read-only members read but not write', async () => {
    const res = await call('POST', '/api/ledger', { property_id: ids.houseB, date: '2026-02-01', amount: 1, category: 'Rent' }, 'accountant');
    expect(res.status).toBe(403);
    expect((await call('PATCH', `/api/properties/${ids.houseB}`, { postcode: 'X' }, 'accountant')).status).toBe(403);
    // ID and tax papers are gathered here, so reading the entity is not enough.
    expect((await call('GET', `/api/lender-pack?entity_id=${(await call('GET', `/api/properties/${ids.houseB}`, null, 'accountant')).body.entity_id}`, null, 'accountant')).status).toBe(403);
    expect((await call('POST', '/api/lender-pack/download', { entity_id: 'x', files: [] }, 'accountant')).status).toBe(403);
    expect((await call('POST', '/api/lender-pack/files', { entity_id: 'x' }, 'accountant')).status).toBe(403);
    expect((await call('POST', '/api/contacts', { name: 'New' }, 'accountant')).status).toBe(403);
    // Phone alerts are each person's own: automations can't add a device, and nobody sees another's (brief.test.js).
    expect((await call('GET', '/api/push', null, 'automation-secret')).status).toBe(403);
    expect((await call('POST', '/api/push/devices', {}, 'automation-secret')).status).toBe(403);
    expect((await call('GET', '/api/push', null, 'accountant')).body.devices).toEqual([]);
    expect((await call('GET', '/api/brief')).status).toBe(401);
  });

  it('keeps condition visits to properties the member can see', async () => {
    const visit = (await call('POST', '/api/property-visits', { property_id: ids.houseA, visited_on: '2026-12-01', notes: 'Dry' }, 'owner')).body;
    expect((await call('GET', '/api/property-visits', null, 'accountant')).body).toEqual([]);
    expect((await call('GET', `/api/property-visits/${visit.id}`, null, 'accountant')).status).toBe(403);
    expect((await call('POST', '/api/property-visits', { property_id: ids.houseB, visited_on: '2026-12-01' }, 'accountant')).status).toBe(403);
    expect((await call('GET', '/api/property-visits', null, 'spouse')).body.map((v) => v.id)).toEqual([visit.id]);
  });

  it('lets writers change their own entity only', async () => {
    const ok = await call('POST', '/api/ledger', { property_id: ids.houseA, date: '2026-02-01', amount: 5, category: 'Repairs' }, 'spouse');
    expect(ok.status).toBe(201);
    expect(ok.body.entity_id).toBe(ids.joint);
    const no = await call('POST', '/api/ledger', { property_id: ids.houseB, date: '2026-02-01', amount: 5, category: 'Repairs' }, 'spouse');
    expect(no.status).toBe(403);
    expect((await call('POST', '/api/contacts', { name: 'Plumber Pat' }, 'spouse')).status).toBe(201);
  });

  it('keeps owner-only areas closed to members', async () => {
    expect((await call('POST', '/api/entities', { name: 'Mine', kind: 'sole' }, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/state', null, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/audit', null, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/users', null, 'spouse')).status).toBe(403);
    expect((await call('PUT', '/api/config/lists/trades', { items: [] }, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/config/lists', null, 'spouse')).status).toBe(200);
    expect((await call('POST', `/api/properties/${ids.houseA}/transfer`, { entity_id: ids.company, date: '2026-06-01' }, 'spouse')).status).toBe(403);
    // Invoices, FreeAgent P&L, email maintenance and field stars are owner-only too.
    expect((await call('GET','/api/freeagent/expense-rules',null,'spouse')).status).toBe(403);
    expect((await call('DELETE','/api/freeagent/expense-rules/test',null,'spouse')).status).toBe(403);
    expect((await call('GET', `/api/freeagent/invoices?property_id=${ids.houseA}`, null, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/freeagent/invoices', { property_id: ids.houseA, items: [] }, 'spouse')).status).toBe(403);
    expect((await call('GET', `/api/freeagent/pnl?entity_id=${ids.company}`, null, 'spouse')).status).toBe(403);
    expect((await call('PATCH','/api/email/x',{following:true},'spouse')).status).toBe(403);
    expect((await call('GET','/api/viewings/x/reply',null,'spouse')).status).toBe(403);
    for (const path of ['/api/viewings/x/reply/write','/api/agent/activity/last-call','/api/agent/activity','/api/agent/activity/note','/api/agent/records','/api/email/compose','/api/recipes/project-description','/api/recipes/email-template','/api/feedback/complete']) {
      expect((await call('POST',path,{},'spouse')).status).toBe(403);
    }
    expect((await call("GET","/api/email/property-options",null,"spouse")).status).toBe(403);
    expect((await call("GET","/api/email/x?timeline=1",null,"spouse")).status).toBe(403);
    expect((await call("PATCH","/api/email/drafts/unknown",{mailbox:"invalid"},"automation-secret")).status).toBe(403);
    for (const what of ['archive','restore']) for (const who of ['spouse','automation-secret'])
      expect((await call('POST','/api/email/drafts/unknown/'+what,{},who)).status).toBe(403);
    expect((await call('GET','/api/email/changes',null,'spouse')).status).toBe(403);
    expect((await call('PUT','/api/email/follow/x',{follow:true},'spouse')).status).toBe(403);
    expect((await call('GET','/api/email/follow/x',null,'spouse')).status).toBe(403);
    expect((await call('GET','/api/email/skipped',null,'spouse')).status).toBe(403);
    expect((await call('POST','/api/email/follow-address',{address:'a@b.test'},'spouse')).status).toBe(403);
    expect((await call('POST', '/api/email/x/maintenance', {}, 'spouse')).status).toBe(403);
    for (const who of ['spouse','automation-secret'])for(const method of ['GET','POST'])
      expect((await call(method,'/api/email/sync',undefined,who)).status).toBe(403);
    expect((await call('GET', '/api/email/settings', undefined, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/email/x/drafts/blank', {}, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/email/capture-contact?email=a%40b.example', undefined, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/email/capture-contact', { contact: { email: 'a@b.example' } }, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/field-definitions', { record_type: 'contact', key: 'x', label: 'X', type: 'text', starred: true }, 'spouse')).status).toBe(403);
    // Feedback is the owner's own list.
    expect((await call('POST', '/api/feedback', { page: '#/', body: 'x' }, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/feedback', null, 'spouse')).body).toEqual([]);
    expect((await call('GET', '/api/feedback/export', null, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/feedback/complete', { ids: ['a'] }, 'spouse')).status).toBe(403);
  });

  it('limits engagement schedules and drafts to the signed-in owner',async()=>{
    for(const who of ['spouse','automation-secret'])for(const [method,path] of [['GET',''],['POST','/generate'],['POST','/templates'],['DELETE','/templates/x'],['POST','/plans'],['PATCH','/plans/x'],['POST','/plans/x/prepare']])
      expect((await call(method,'/api/engagement'+path,method==='GET'?undefined:{},who)).status).toBe(403);
  });

  it('keeps agent definitions and publishing for the signed-in owner',async()=>{
    for(const who of ['spouse','automation-secret']) for(const [method,path] of [['GET',''],['POST',''],['PATCH','/x'],['POST','/x/sync']]){
      expect((await call(method,'/api/hermes/workshop'+path,method==='GET'?undefined:{},who)).status).toBe(403);
    }
    expect((await call('GET','/api/hermes/workshop',undefined,'owner')).status).toBe(200);
  });

  it('limits deal searches and inbox actions to the owner, including direct requests', async () => {
    for (const path of ['', '/inbox'])
      expect((await call('GET', '/api/research' + path, null, 'spouse')).status).toBe(403);
    for (const who of ['spouse','automation-secret']) {
      for (const [method, path] of [['POST','searches'],['PATCH','searches/x'],['POST','searches/x/run'],['PATCH','inbox/x']])
        expect((await call(method, '/api/research/' + path, {}, who)).status).toBe(403);
    }
    expect((await call('GET', '/api/research', null, 'owner')).status).toBe(200);
  });

  it('keeps recipes, runs, calls, settings and mock routes owner-only', async () => {
    expect((await call('POST', '/api/runs/run/bookings/event', {}, 'spouse')).status).toBe(403);
    for(const path of ['/api/ai/scan-contact','/api/ai/listing-contact'])
      expect((await call('POST',path,{},'spouse')).status).toBe(403);
    expect((await call('POST', '/api/recipes/email-template', { topic: 'Follow up' }, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/recipes/draft-sequence', { topic: 'Follow up' }, 'spouse')).status).toBe(403);
    for (const path of ['/api/runs/run/run-now', '/api/runs/run/retry-step', '/api/runs/run/continue']) {
      expect((await call('POST', path, { stepRunId: 'step' }, 'spouse')).status).toBe(403);
      // Repeating an action or lifting the call hours takes a person, not an automation.
      expect((await call('POST', path, { stepRunId: 'step' }, 'automation-secret')).status).toBe(403);
    }
    expect((await call('POST', '/api/recipes/any/runs', { rerun: true }, 'automation-secret')).status).toBe(403);
    expect((await call('PUT', '/api/settings/limits', { callAnyTime: true }, 'automation-secret')).status).toBe(403);
    // What may be sent without asking is the owner's to say, signed in (decision 246).
    for (const who of ['automation-secret', 'spouse']) {
      expect((await call('PUT', '/api/message-approval', { ways: { recipe_text: 'send' } }, who)).status).toBe(403);
      expect((await call('PUT', '/api/recipes/any/send-override', { on: true, acknowledged: true }, who)).status).toBe(403);
    }
    expect((await call('POST', '/api/recipes/calls/refine-brief', { brief: 'Ask for a quote' }, 'spouse')).status).toBe(403);
    expect((await call('PUT', '/api/settings/call-routine', { other: 'Be brief' }, 'automation-secret')).status).toBe(403);
    expect((await call('PUT', '/api/settings/call-routine', { other: 'Be brief' }, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/calls/any/details', {}, 'spouse')).status).toBe(403);
    // Repairs: anyone who can read the project can read the job; only the owner, in person, changes the money.
    const repair = (entity_id, property_id) => call('POST', '/api/projects', { entity_id, property_id, name: 'Leak', data: { type: 'maintenance' } }, 'owner');
    const shared = (await repair(ids.joint, ids.houseA)).body.id;
    expect((await call('POST', `/api/maintenance/${shared}`, {}, 'owner')).body.following).toBe(true);
    await call('PATCH', `/api/maintenance/${shared}`, { quote: 90 }, 'owner');
    const seen = (await call('GET', `/api/maintenance/${shared}`, null, 'spouse')).body;
    expect(seen).toMatchObject({ following: true, pending: [], quote: { amount: 90 } });
    expect(seen.quote).not.toHaveProperty('emailId');
    expect((await call('GET', `/api/maintenance/${shared}`, null, 'accountant')).status).toBe(403);
    expect((await call('POST', `/api/maintenance/${shared}`, {}, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/maintenance/run', {}, 'spouse')).status).toBe(403);
    for (const who of ['spouse', 'automation-secret']) expect((await call('PATCH', `/api/maintenance/${shared}`, { quote: 10 }, who)).status).toBe(403);
    expect((await call('POST', '/api/today-notices/one/dismiss', {}, 'spouse')).status).toBe(403);
    for (const path of ['/api/today-notices', '/api/runs/countdowns','/api/recipes/vapi/status', '/api/recipes', '/api/runs', '/api/calls', '/api/settings/kill-switch', '/api/settings/triage', '/api/settings/call-routine', '/api/settings/limits', '/api/settings/providers']) {
      expect((await call('GET', path, null, 'spouse')).status).toBe(403);
    }
    expect((await call('POST', '/api/recipes', { name: 'Test', steps: [{ id: 'a', type: 'notify', config: {} }] }, 'spouse')).status).toBe(403);
    expect((await call('POST', '/api/dev/mock/inbound-call', { scenario: 'urgent' }, 'spouse')).status).toBe(403);
    expect((await call('PUT', '/api/settings/kill-switch', { enabled: true }, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/recipes', null, 'owner')).status).toBe(200);
  });

  it('inherits profiles, captures specific agent promises once and shows their source',async()=>{
    const request = async (method,payload) => call(method,'/api/investor/operations/'+ids.houseA,payload,'owner');
    await db.query("INSERT INTO contacts(id,name,kind) VALUES ('agent-one','Sample Agent','Letting agent')");
    const body={scope:'entity',fields:{track:true,agent:'agent-one',authority:0,chase:3},previous:{}};
    const res=await request('PUT',body);
    expect(res.status,res.body).toBe(200);
    expect((await request('PUT',body)).status).toBe(400);
    await db.query(`INSERT INTO emails(id,message_id,from_address,property_id,contact_id,body_text,received_at)
      VALUES ('promise','sample','agent@example.test',$1,'agent-one','We will send the quote tomorrow','2026-06-11')`,[ids.houseA]);
    const now=new Date('2026-06-12T08:00:00Z');
    for(let i=0;i<2;i++) await runAutopilotJob(db,'daily_events',{now});
    const result=await request('GET');
    expect(result.status,result.body).toBe(200);
    expect(result.body.profile).toMatchObject(body.fields);
    expect(result.body.promises).toMatchObject([{due_on:'2026-06-12',data:{promiseKey:'email:promise'}}]);
  });

  it('keeps investor records, modelling, insights and sync edits owner-only', async () => {
    for (const path of ['', '/search?q=sample', '/history/' + ids.houseA, '/operations/' + ids.houseA])
      expect((await call('GET', '/api/investor' + path, null, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/today/briefing', null, 'spouse')).status).toBe(403);
    for (const path of ['scenario', 'insights', 'start', 'complete', 'allocate'])
      expect((await call('POST', '/api/investor/' + path, {}, 'spouse')).status).toBe(403);
    expect((await call('PATCH', '/api/state', {}, 'spouse')).status).toBe(403);
    for (const path of ['start', 'complete', 'allocate'])
      expect((await call('POST', '/api/investor/' + path, {}, 'automation-secret')).status).toBe(403);
  });

  it('keeps personal appraisal inputs out of shared projects and limits contact links', async () => {
    const d = { id: 'private', address: 'Example Road', purchasePrice: 90000, rent: 950, arv: 155000,
      overrides: { buyer: { owners: [{ name: 'Private owner', income: 43210, share: 1 }] } } };
    await call('POST', '/api/import', { deals: [d] }, 'owner');
    const contact = (await call('POST', '/api/contacts', { name: 'Sample solicitor' }, 'owner')).body;
    for (const token of ['spouse','automation-secret'])
      expect((await call('PUT','/api/investor/operations/'+ids.houseA,{},token)).status).toBe(403);
    const start = await call('POST', '/api/investor/start', {
      entity_id: ids.joint, name: 'Purchase', deal_id: d.id, template_id: 'tpl-brr-purchase-to-let-v1',
      team: { Solicitor: contact.id },
    }, 'owner');
    expect(start.status).toBe(200);
    const p = start.body.project;
    expect(p.data.baseline).toBeTruthy();
    expect(JSON.stringify(p)).not.toContain('43210');
    expect((await call('GET', '/api/deals/private', null, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/deals', null, 'spouse')).body).toEqual([]);
    const member = (await call('GET', '/api/projects/' + p.id, null, 'spouse')).body;
    expect(member.data.baseline).toBeUndefined();
    expect(member.deal_id).toBeNull();
    const patch = await call('PATCH', '/api/projects/' + p.id, { data: { review: { lessons: 'Review' } } }, 'spouse');
    expect(patch.body.data.baseline).toBeUndefined();
    expect((await call('GET', '/api/projects/' + p.id, null, 'owner')).body.data.baseline).toEqual(p.data.baseline);
    const links = '/api/record-links?contact_id=' + contact.id;
    expect((await call('GET', links, null, 'accountant')).body).toEqual([]);
    expect((await call('GET', links, null, 'spouse')).body.map(l => l.record_type)).toEqual(['project']);
    expect((await call('GET', links, null, 'owner')).body).toHaveLength(2);
  });

  it('shows members only their own books, bank lines and dashboards data', async () => {
    const books = (await call('GET', '/api/reports/books?from=2025-04-06&to=2026-04-05', null, 'accountant')).body;
    expect(books.totals.income).toBe(900);
    expect(books.notConnected).toEqual([ids.company]);
    const mine = (await call('GET', `/api/reports/books?from=2025-04-06&to=2026-04-05&entity_id=${ids.joint}`, null, 'accountant')).body;
    expect(mine.totals.income).toBe(0);
    expect((await call('GET', '/api/reports/bank-lines', null, 'accountant')).status).toBe(200);
    expect((await call('GET', `/api/freeagent/${ids.joint}/targets`, null, 'spouse')).status).toBe(403);
    expect((await call('PUT', `/api/freeagent/properties/${ids.houseA}`, { freeagent_ref: 'x' }, 'spouse')).status).toBe(403);
  });

  it('archives contacts only for writers, and keeps purging and Drive picking for owners', async () => {
    const c = (await call('POST', '/api/contacts', { name: 'Archive Me' }, 'owner')).body;
    expect((await call('DELETE', `/api/contacts/${c.id}`, null, 'accountant')).status).toBe(403);
    expect((await call('DELETE', `/api/contacts/${c.id}`, null, 'spouse')).status).toBe(200);
    expect((await call('POST', `/api/contacts/${c.id}/restore`, null, 'accountant')).status).toBe(403);
    expect((await call('POST', `/api/contacts/${c.id}/restore`, null, 'spouse')).status).toBe(200);
    expect((await call('POST', '/api/contacts/purge-archived', null, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/storage/gdrive/picker', null, 'spouse')).status).toBe(403);
    expect((await call('PUT', '/api/storage/gdrive/picker', {}, 'spouse')).status).toBe(403);
    expect((await call('GET', '/api/storage/gdrive/files', null, 'spouse')).status).toBe(403);
    expect((await call('POST', `/api/attachments/property/${ids.houseA}/drive`, { files: [{ id: 'abcdefghijkl' }] }, 'spouse')).status).toBe(403);
  });

  it('applies access to attachments through their record', async () => {
    const boundary = '----x';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhi\r\n--${boundary}--\r\n`;
    const up = (who, id) => app.inject({
      method: 'POST', url: `/api/attachments/property/${id}`, payload,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${tokens[who]}` },
    });
    expect((await up('spouse', ids.houseA)).statusCode).toBe(201);
    expect((await up('spouse', ids.houseB)).statusCode).toBe(403);
    const library = async (as) => (await call('GET', '/api/documents/library?type=property', null, as)).body;
    expect((await library('spouse')).some((x) => x.record_id === ids.houseA)).toBe(true);
    expect((await library('accountant')).some((x) => x.record_id === ids.houseA)).toBe(false);
    expect((await call('GET', `/api/attachments/property/${ids.houseA}`, null, 'accountant')).status).toBe(403);
  });

  it('adds web links to files and renames files only for people who can change the record', async () => {
    const add = (body, who, id = ids.houseA) => call('POST', `/api/attachments/property/${id}/link`, body, who);
    const link = await add({ url: 'example.com/survey', name: 'Sample survey' }, 'spouse');
    expect(link).toMatchObject({ status: 201, body: { filename: 'Sample survey', link_url: 'https://example.com/survey', storage: 'link' } });
    expect((await add({ url: 'https://example.com/x' }, 'accountant')).status).toBe(403);
    expect((await add({ url: 'https://example.com/x' }, 'spouse', ids.houseB)).status).toBe(403);
    for (const url of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'nonsense']) expect((await add({ url }, 'spouse')).status, url).toBe(400);

    const change = (id, body, who) => call('PATCH', `/api/attachments/file/${id}`, body, who);
    expect((await change(link.body.id, { filename: 'Damp survey', tags: ['Survey'] }, 'spouse')).body).toMatchObject({ filename: 'Damp survey', tags: ['Survey'], link_url: 'https://example.com/survey' });
    expect((await change(link.body.id, { filename: ' ' }, 'spouse')).status).toBe(400);
    expect((await change(link.body.id, { filename: 'No' }, 'accountant')).status).toBe(403);
    const text = (await call('GET', `/api/attachments/property/${ids.houseA}`, null, 'spouse')).body.find((f) => f.filename === 'a.txt');
    expect((await change(text.id, { filename: 'Notes' }, 'spouse')).body.filename).toBe('Notes.txt'); // keeps its ending
  });

  it('keeps nested tasks and comments in the right project and respects read-only access', async () => {
    const project = (await call('POST','/api/projects',{name:'Blank project',entity_id:ids.joint},'spouse')).body;
    expect((await call('GET','/api/tasks?project_id='+project.id,null,'spouse')).body).toEqual([]);
    const create = (name, extra={}) => call('POST','/api/tasks',{name,project_id:project.id,...extra},'spouse');
    const patch = (task,fields) => call('PATCH','/api/tasks/'+task.id,fields,'spouse');
    const root = (await create('Prepare')).body;
    expect(root.work_state).toBe('todo');
    const child = (await create('Quotes',{parent_id:root.id,priority:'high',tags:['trade']})).body;
    const leaf = (await create('Call',{parent_id:child.id})).body;
    expect(leaf.parent_id).toBe(child.id);
    expect((await patch(root,{parent_id:leaf.id})).status).toBe(400);
    expect((await patch(root,{depends_on:[leaf.id]})).status).toBe(400);
    expect((await patch(leaf,{work_state:'active',checklist:[{text:'Ask for dates',done:false}]})).body.work_state).toBe('active');
    expect((await call('DELETE','/api/tasks/'+root.id,null,'spouse')).status).toBe(400);
    const foreign = (await call('GET','/api/tasks?project_id='+ids.project,null,'owner')).body[0];
    expect((await create('Other',{parent_id:foreign.id})).status).toBe(400);
    expect((await patch(leaf,{depends_on:[foreign.id]})).status).toBe(400);
    const comment = (task, who) => call('POST','/api/tasks/'+task.id+'/comments',{text:'Confirmed',author:'fake'},who);
    expect((await comment(foreign,'accountant')).status).toBe(403);
    expect((await comment(leaf,'accountant')).status).toBe(403);
    expect((await comment(leaf,'spouse')).body.comments[0]).toMatchObject({text:'Confirmed',author:'spouse@example.com'});
    expect((await patch(leaf,{comments:[]})).status).toBe(400);
    expect((await patch(leaf,{done_at:new Date().toISOString()})).body.done_at).toBeTruthy();
    expect((await patch(leaf,{done_at:null,parent_id:null})).body.parent_id).toBeNull();
    expect((await patch(leaf,{start_on:'2026-12-10',due_on:'2026-12-15'})).body).toMatchObject({start_on:'2026-12-10',due_on:'2026-12-15'});
    expect((await patch(leaf,{start_on:'2026-12-20',due_on:'2026-12-15'})).status).toBe(400);
    expect((await call('DELETE','/api/tasks/'+child.id,null,'spouse')).status).toBe(200);
  });

  it('moves a task with its subtasks to another project the user can write to', async () => {
    const make = async (name) => (await call('POST','/api/projects',{name,entity_id:ids.joint},'spouse')).body;
    const a = await make('Move from'), b = await make('Move to');
    const create = async (name, extra={}) => (await call('POST','/api/tasks',{name,project_id:a.id,...extra},'spouse')).body;
    const stay = await create('Stays');
    const top = await create('Top');
    const sub = await create('Sub',{parent_id:top.id});
    await call('PATCH','/api/tasks/'+top.id,{depends_on:[stay.id]},'spouse');
    const waits = await create('Waits',{depends_on:[sub.id]});
    const move = (task, project_id, who='spouse') => call('POST','/api/tasks/'+task.id+'/move',{project_id},who);
    expect((await move(top, ids.project)).status).toBe(403);
    expect((await move(top, a.id, 'accountant')).status).toBe(403);
    const res = await move(top, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({moved:2, task:{project_id:b.id, depends_on:[]}});
    const inB = (await call('GET','/api/tasks?project_id='+b.id,null,'spouse')).body;
    expect(inB.map((t) => t.name).sort()).toEqual(['Sub','Top']);
    expect(inB.find((t) => t.id === sub.id).parent_id).toBe(top.id);
    const left = (await call('GET','/api/tasks/'+waits.id,null,'spouse')).body;
    expect(left).toMatchObject({project_id:a.id, depends_on:[]});
    expect((await call('PATCH','/api/tasks/'+top.id,{project_id:a.id},'spouse')).status).toBe(400);
  });

  it('hides archived project tasks, restores the tree and reserves permanent deletion for owners',async()=>{
    const project=(await call('POST','/api/projects',{name:'Archive check',entity_id:ids.joint},'owner')).body;
    const path='/api/projects/'+project.id;
    const tasks='/api/tasks?project_id='+project.id;
    const parent=(await call('POST','/api/tasks',{name:'Inspect',project_id:project.id},'owner')).body;
    await call('POST','/api/tasks',{name:'Keys',project_id:project.id,parent_id:parent.id},'owner');
    expect((await call('DELETE',path+'?permanent=true',null,'owner')).status).toBe(400);
    expect((await call('DELETE',path,null,'owner')).body.deleted_at).toBeTruthy();
    expect((await call('GET',tasks,null,'spouse')).body).toEqual([]);
    expect((await call('DELETE',path+'?permanent=true',null,'spouse')).status).toBe(403);
    await call('POST',path+'/restore',{},'owner');
    expect((await call('GET',tasks,null,'owner')).body).toHaveLength(2);
    await call('DELETE',path,null,'owner');
    expect((await call('DELETE',path+'?permanent=true',null,'owner')).status).toBe(200);
    expect((await call('GET',path,null,'owner')).status).toBe(404);
  });

  it('isolates daily Today cards by account',async()=>{
    const financeVisual={enabled:true,hidden:['wealth'],order:['flow','room']};
    expect((await call('PATCH','/api/auth/preferences',{financeVisual},'owner')).status).toBe(200);
    expect((await call('GET','/api/auth/me',null,'owner')).body.preferences.financeVisual).toEqual(financeVisual);
    expect((await call('GET','/api/auth/me',null,'spouse')).body.preferences.financeVisual).toBeUndefined();
    expect((await call('PATCH','/api/auth/preferences',{financeVisual:{enabled:'yes'}},'owner')).status).toBe(400);
    const workspaceFocus = ['build','money'];
    expect((await call('PATCH','/api/auth/preferences',{workspaceFocus},'spouse')).status).toBe(200);
    expect((await call('GET','/api/auth/me',null,'spouse')).body.preferences.workspaceFocus).toEqual(workspaceFocus);
    expect((await call('GET','/api/auth/me',null,'owner')).body.preferences.workspaceFocus).toBeUndefined();
    expect((await call('PATCH','/api/auth/preferences',{workspaceFocus:['bad']},'owner')).status).toBe(400);
    expect((await call('PATCH','/api/auth/preferences',{todayLayout:'original'},'owner')).status).toBe(200);
    expect((await call('PATCH','/api/auth/preferences',{todayLayout:'invalid'},'owner')).status).toBe(400);
    expect((await call('GET','/api/auth/me',null,'owner')).body.preferences.todayLayout).toBe('original');
    expect((await call('GET','/api/auth/me',null,'spouse')).body.preferences.todayLayout).toBeUndefined();
    const todayCards={day:'2026-12-21',hidden:['weekly']};
    expect((await call('PATCH','/api/auth/preferences',{todayCards},'owner')).status).toBe(200);
    expect((await call('GET','/api/auth/me',null,'owner')).body.preferences.todayCards).toEqual(todayCards);
    expect((await call('GET','/api/auth/me',null,'spouse')).body.preferences.todayCards).toBeUndefined();
    expect((await call('PATCH','/api/auth/preferences',{todayCards:{...todayCards,hidden:[{}]}},'owner')).status).toBe(400);
    // How wide each report is, on Today and on the built-in dashboards (F-590).
    const widths={todayCards:{...todayCards,widths:{'finance:costs':1,'focus:health':{columns:8,rows:4}}},reportWidths:{'finance:months':2,'dashboard:pipeline':{columns:4,rows:0}}};
    expect((await call('PATCH','/api/auth/preferences',widths,'owner')).status).toBe(200);
    expect((await call('GET','/api/auth/me',null,'owner')).body.preferences).toMatchObject(widths);
    for (const bad of [{'finance:months':3},'wide']) expect((await call('PATCH','/api/auth/preferences',{reportWidths:bad},'owner')).status).toBe(400);
    const more={...todayCards,removed:[],reports:['finance:months','custom:r1'],order:['weekly','finance:months'],
      boxes:['tasks:overdue'],filters:{'finance:months':{period:'2026Q1',entity:'e1'},'dashboard:cashflow':{months:24}}};
    await call('PATCH','/api/auth/preferences',{todayCards:more},'owner');
    expect((await call('GET','/api/auth/me',null,'owner')).body.preferences.todayCards).toEqual(more);
    expect((await call('PATCH','/api/auth/preferences',{todayCards:{...more,reports:'finance:months'}},'owner')).status).toBe(400);
    expect((await call('PATCH','/api/auth/preferences',{portfolio:{columns:['rent','custom.keys','rent']}},'owner')).body.preferences.portfolio).toEqual({columns:['rent','custom.keys']});
    expect((await call('PATCH','/api/auth/preferences',{portfolio:{columns:'rent'}},'owner')).status).toBe(400);
    for (const bad of [{period:'last week'},{months:0},{entity:7}]) expect((await call('PATCH','/api/auth/preferences',{todayCards:{...more,filters:{x:bad}}},'owner')).status).toBe(400);
  });

  it('snoozes pending decisions for Today only and respects expiry and access', async () => {
    const item = (await call('POST','/api/approvals',{title:'Check draft',expiresInHours:2},'owner')).body;
    const path = '/api/approvals/'+item.id;
    const patch = (until,who='owner') => call('PATCH',path+'/snooze',{until},who);
    const until = new Date(Date.now()+3600000).toISOString();
    for (const who of ['spouse','automation-secret']) expect((await patch(until,who)).status).toBe(403);
    for (const bad of ['invalid','2020-01-01',new Date(Date.now()+10800000).toISOString()])
      expect((await patch(bad)).status).toBe(400);
    const read = async (view='today') => (await call('GET','/api/approvals?status=pending&view='+view,null,'owner')).body.find(x=>x.id===item.id);
    expect((await patch(until)).status).toBe(200);
    expect(await read()).toMatchObject({status:'pending',snoozed_until:until});
    expect(await read('history')).not.toHaveProperty('snoozed_until');
    expect((await patch(null)).status).toBe(200);
    expect((await read()).snoozed_until).toBeNull();
    await patch(until);
    expect((await call('POST',path+'/decide',{decision:'reject'},'owner')).status).toBe(200);
    expect(await read()).toBeUndefined();
    expect((await patch(until)).status).toBe(409);
  });

  it('only an owner in person can open or use the Action window', async () => {
    const item = (await call('POST','/api/approvals',{title:'Check draft',payload:{note:'Hello'}},'owner')).body;
    const path = '/api/approvals/'+item.id;
    for (const who of ['spouse','automation-secret']) {
      expect((await call('GET',path+'/form',null,who)).status).toBe(403);
      expect((await call('POST',path+'/form/suggest',{},who)).status).toBe(403);
      expect((await call('POST',path+'/decide',{decision:'approve',form:{outcome:'approve'}},who)).status).toBe(403);
    }
    expect((await call('GET',path+'/form',null,'owner')).body.outcomes[0].fields[0]).toMatchObject({key:'note',value:'Hello'});
    expect((await call('POST',path+'/decide',{decision:'approve',form:{outcome:'approve',values:{note:'Hi'}}},'owner')).body).toMatchObject({status:'approved',payload:{note:'Hi'}});
  });

  it('gives out only the names of records that person can open', async () => {
    await db.query("INSERT INTO recipes (id, slug, name) VALUES ('names-recipe', 'names-recipe', 'Rent chaser')");
    const hidden = (await call('POST','/api/entities',{name:'Private Holdings Ltd',kind:'ltd_company'},'owner')).body.id;
    const owner = (await call('GET','/api/record-names',null,'owner')).body;
    const spouse = (await call('GET','/api/record-names',null,'spouse')).body;
    expect(owner.some(r=>r.type==='recipe')).toBe(true);
    expect(spouse.filter(r=>['recipe','deal'].includes(r.type))).toEqual([]);
    for (const [path,type] of [['entities','entity'],['properties','property'],['projects','project']]) {
      const open = (await call('GET','/api/'+path,null,'spouse')).body.map(r=>r.id).sort();
      expect(spouse.filter(r=>r.type===type).map(r=>r.id).sort()).toEqual(open);
    }
    expect(owner.map(r=>r.id)).toContain(hidden);
    expect(spouse.map(r=>r.id)).not.toContain(hidden);
  });

  it('stores per-account mobile nav preferences independently and validates input', async () => {
    const ownerPatch = await call('PATCH', '/api/auth/preferences', { mobileNav: ['today', 'portfolio', 'projects', 'finance'] }, 'owner');
    expect(ownerPatch.status).toBe(200);
    expect(ownerPatch.body.preferences.mobileNav).toEqual(['today', 'portfolio', 'projects', 'finance']);

    const ownerMe = await call('GET', '/api/auth/me', null, 'owner');
    expect(ownerMe.body.preferences.mobileNav).toEqual(['today', 'portfolio', 'projects', 'finance']);
    expect(ownerMe.body.user.preferences.mobileNav).toEqual(['today', 'portfolio', 'projects', 'finance']);

    const accPatch = await call('PATCH', '/api/auth/preferences', { mobileNav: ['today', 'portfolio'] }, 'accountant');
    expect(accPatch.status).toBe(200);
    expect(accPatch.body.preferences.mobileNav).toEqual(['today', 'portfolio']);

    const accMe = await call('GET', '/api/auth/me', null, 'accountant');
    expect(accMe.body.preferences.mobileNav).toEqual(['today', 'portfolio']);
    expect((await call('GET', '/api/auth/me', null, 'owner')).body.preferences.mobileNav).toEqual(['today', 'portfolio', 'projects', 'finance']);

    expect((await call('PATCH', '/api/auth/preferences', { mobileNav: [] }, 'owner')).status).toBe(400);
    expect((await call('PATCH', '/api/auth/preferences', { mobileNav: ['today', 'deals', 'projects', 'contacts', 'finance', 'settings'] }, 'owner')).status).toBe(400);
    expect((await call('PATCH', '/api/auth/preferences', { mobileNav: ['nonexistent'] }, 'owner')).status).toBe(400);

    const reset = await call('PATCH', '/api/auth/preferences', { mobileNav: null }, 'owner');
    expect(reset.status).toBe(200);
    expect(reset.body.preferences.mobileNav).toBeUndefined();
    expect((await call('GET', '/api/auth/me', null, 'owner')).body.preferences.mobileNav).toBeUndefined();
  });

  it('saves how the app looks to each person, and only known kinds of choice', async () => {
    const save = (appearance, who = 'accountant') => call('PATCH', '/api/auth/preferences', { appearance }, who);
    expect((await save({ accent: 'blue', background: false, page: 'sunrise', pattern: 'skyline', motion: true, look: 'clean', extra: 'x' })).body.preferences.appearance).toEqual({ accent: 'blue', background: false, page: 'sunrise', pattern: 'skyline', motion: true, look: 'clean' });
    expect((await call('GET', '/api/auth/me', null, 'owner')).body.preferences.appearance).toBeUndefined();
    for (const bad of [{ accent: 'red;}' }, { font: 4 }, [], 'blue']) expect((await save(bad)).status).toBe(400);
    expect((await save(null)).body.preferences.appearance).toBeUndefined();
  });

  it('keeps the pages and records each person pinned, and refuses anything else', async () => {
    const pin = (pinned) => call('PATCH', '/api/auth/preferences', { pinned }, 'accountant');
    expect((await pin([{ path: '/property/a-1', label: ' 12 Sample Street ', extra: 1 }])).body.preferences.pinned).toEqual([{ path: '/property/a-1', label: '12 Sample Street' }]);
    expect((await call('GET', '/api/auth/me', null, 'owner')).body.preferences.pinned).toBeUndefined();
    for (const bad of ['x', [{ path: 'https://x.test', label: 'x' }], [{ path: '/deals', label: '' }], [null], Array(13).fill({ path: '/deals', label: 'x' })]) expect((await pin(bad)).status).toBe(400);
    expect((await pin([])).body.preferences.pinned).toEqual([]);
  });

  it('scopes Notification Center items, settings, and dismissals per user and entity access', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const projJoint = (await call('POST', '/api/projects', { name: 'Joint Notif Project', entity_id: ids.joint }, 'owner')).body.id;
    const taskJoint = (await call('POST', '/api/tasks', { project_id: projJoint, name: 'Joint task due today', due_on: today }, 'owner')).body.id;
    const taskCompany = (await call('POST', '/api/tasks', { project_id: ids.project, name: 'Company task due today', due_on: today }, 'owner')).body.id;
    await db.query(
      `INSERT INTO approvals (id, kind, title, executor, status) VALUES ('notif-auth-approval', 'email', 'Owner-only approval', 'n8n', 'pending')`,
    );

    const ownerNotifs = (await call('GET', '/api/notifications', null, 'owner')).body;
    expect(ownerNotifs.items.some((i) => i.record_id === 'notif-auth-approval')).toBe(true);
    expect(ownerNotifs.items.some((i) => i.record_id === taskJoint)).toBe(true);
    expect(ownerNotifs.items.some((i) => i.record_id === taskCompany)).toBe(true);

    // Accountant only has read access to Company B Ltd and no owner-only items
    const accNotifs = (await call('GET', '/api/notifications', null, 'accountant')).body;
    expect(accNotifs.items.some((i) => i.record_id === 'notif-auth-approval')).toBe(false);
    expect(accNotifs.items.some((i) => i.record_id === taskJoint)).toBe(false);
    expect(accNotifs.items.some((i) => i.record_id === taskCompany)).toBe(true);
    expect(accNotifs.items.find((i) => i.record_id === taskCompany).can_write).toBe(false);

    // Accountant can save their own notification settings and dismiss independently of owner
    const accSettings = await call('PUT', '/api/notifications/settings', { disabledTypes: ['task_due'] }, 'accountant');
    expect(accSettings.status).toBe(200);
    expect((await call('GET', '/api/notifications', null, 'accountant')).body.items.some((i) => i.type === 'task_due')).toBe(false);
    expect((await call('GET', '/api/notifications', null, 'owner')).body.items.some((i) => i.record_id === taskCompany)).toBe(true);

    // Re-enable for accountant and verify per-user dismissal isolation
    await call('PUT', '/api/notifications/settings', { disabledTypes: [] }, 'accountant');
    await call('POST', '/api/notifications/dismiss', { item_key: `task_due:${taskCompany}` }, 'accountant');
    expect((await call('GET', '/api/notifications', null, 'accountant')).body.items.some((i) => i.record_id === taskCompany)).toBe(false);
    expect((await call('GET', '/api/notifications', null, 'owner')).body.items.some((i) => i.record_id === taskCompany)).toBe(true);
    expect((await call('POST', '/api/notifications/urgent', { item_key: `task_due:${taskCompany}`, urgent: true }, 'accountant')).status).toBe(200);
    expect((await call('GET', '/api/notifications', null, 'owner')).body.items.find((i) => i.record_id === taskCompany)?.marked_urgent).toBe(false);
  });

  describe('property plans and location-linked maintenance',()=>{
    const floor={id:'ground',name:'Ground',rooms:[{x:2,y:2,name:'Kitchen'}],
      walls:[{id:'north',a:{x:0,y:0},b:{x:4,y:0},openings:[{id:'front',type:'door',width:0.9,t:0.5}]}],
      notes:{'wall-north':{description:'Eggshell',colour:'#ddaa11'}}};
    it('keeps plans scoped, rejects stale edits and preserves fixes through reopening and project deletion',async()=>{
      const path='/api/properties/'+ids.houseA+'/floor-plan';
      const save={revision:0,floors:[floor]};
      const b='/api/properties/'+ids.houseB+'/floor-plan';
      expect((await call('GET',path,null,'accountant')).status).toBe(403);
      expect((await call('GET',b,null,'accountant')).status).toBe(200);
      for(const [method,suffix] of [['PUT',''],['POST','/tasks'],['PATCH','/repairs/foo']])
        expect((await call(method,b+suffix,save,'accountant')).status).toBe(403);
      const put=await call('PUT',path,save,'spouse');
      expect(put.body.revision,JSON.stringify(put.body)).toBe(1);
      expect((await call('PUT',path,save,'owner')).status).toBe(409);
      expect((await call('GET',path,null,'spouse')).body.floors).toEqual([floor]);
      const pj=(await call('POST','/api/projects',{name:'Touch ups',property_id:ids.houseA},'owner')).body;
      const input={name:'Paint',floorId:'ground',revision:1,key:'wall-north',projectId:pj.id};
      for(const invalid of [{projectId:ids.project},{key:'cell-88-1'},{key:'wall-missing'}])
        expect((await call('POST',path+'/tasks',{...input,...invalid},'owner')).status).toBe(400);
      const badge = async () => (await call('GET',path+'?summary=repairs',null,'spouse')).body.open;
      expect((await call('GET',path+'?summary=repairs',null,'accountant')).status).toBe(403);
      const count = await badge();
      const linked=await call('POST',path+'/tasks',input,'spouse');
      expect(await badge()).toBe(count + 1);
      expect(linked.body.plan_location?.propertyId,JSON.stringify(linked.body)).toBe(ids.houseA);
      expect((await call('POST',path+'/tasks',{...input,key:'cell-2-1'},'spouse')).body.plan_location.key).toBe('cell-2-1');
      expect((await call('PATCH','/api/projects/'+pj.id,{property_id:ids.houseB,entity_id:ids.company},'owner')).status).toBe(400);
      const task='/api/tasks/'+linked.body.id;
      expect((await call('PATCH',task,{done_at:'2099-01-01T12:00:00Z'},'owner')).status).toBe(400);
      expect((await call('PATCH',task,{plan_location:{}},'spouse')).status).toBe(400);
      const fix={done_at:'2025-07-12T23:30:00Z',fix_notes:'Two coats'};
      for(let i=0;i<2;i++) expect((await call('PATCH',task,fix,'spouse')).status).toBe(200);
      const read=async()=> (await call('GET',path,null,'spouse')).body.repairs;
      const repairs=await read();
      expect(repairs).toHaveLength(1);
      expect(repairs[0]).toMatchObject({fixed_on:'2025-07-13',notes:'Two coats',location:{key:'wall-north'}});
      const change={fixed_on:'2025-07-12',notes:'Primer and two coats'};
      expect((await call('PATCH',b+'/repairs/'+repairs[0].id,change,'owner')).status).toBe(404);
      expect((await call('PATCH',path+'/repairs/'+repairs[0].id,change,'spouse')).status).toBe(200);
      await call('PATCH',task,{done_at:null},'spouse');
      await call('PATCH',task,fix,'spouse');
      expect(await read()).toHaveLength(2);
      await call('DELETE','/api/projects/'+pj.id,null,'owner');
      await call('DELETE','/api/projects/'+pj.id+'?permanent=true',null,'owner');
      expect(await read()).toContainEqual(expect.objectContaining({...change,task_id:null}));
      expect((await call('PUT',path,{revision:1,floors:[{...floor,id:'other'}]},'spouse')).status).toBe(400);
    });
    it('keeps open maintenance when its door is removed and places it again, within access',async()=>{
      const path='/api/properties/'+ids.houseA+'/floor-plan';
      const pj=(await call('POST','/api/projects',{name:'Doors',property_id:ids.houseA},'owner')).body;
      const {revision}=(await call('GET',path,null,'spouse')).body;
      const made=(await call('POST',path+'/tasks',{name:'Ease door',floorId:'ground',revision,key:'opening-front',projectId:pj.id},'spouse')).body;
      expect(made.plan_location.label).toContain('Door');
      const put=await call('PUT',path,{revision,floors:[{...floor,walls:[],notes:{}}]},'spouse');
      expect(put.status,JSON.stringify(put.body)).toBe(200);
      const waiting=(await call('GET',path,null,'spouse')).body.tasks.find(t=>t.id===made.id);
      expect(waiting).toMatchObject({done_at:null,plan_location:{key:'opening-front'}});
      expect(waiting.created_at).toBeTruthy();
      const spot={floorId:'ground',key:'cell-3-3',revision:revision+1};
      const move=(body,who='spouse',base=path)=>call('PATCH',base+'/tasks/'+made.id,body,who);
      expect((await move(spot,'accountant')).status).toBe(403);
      expect((await move(spot,'owner','/api/properties/'+ids.houseB+'/floor-plan')).status).not.toBe(200);
      expect((await move({...spot,key:'opening-front'})).status).toBe(400);
      expect((await move({...spot,revision})).status).toBe(409);
      expect((await move(spot)).body.plan_location).toMatchObject({key:'cell-3-3',propertyId:ids.houseA,label:'Ground · Square 4, 4'});
      await call('PATCH','/api/tasks/'+made.id,{done_at:new Date().toISOString()},'spouse');
      expect((await move(spot)).status).toBe(400);
    });
  });

  it('ends sessions when a user is disabled, and stops self-lockout', async () => {
    const list = (await call('GET', '/api/users', null, 'owner')).body;
    const acc = list.find((u) => u.email === 'accountant@example.com');
    await call('PATCH', `/api/users/${acc.id}`, { disabled: true }, 'owner');
    expect((await call('GET', '/api/entities', null, 'accountant')).status).toBe(401);
    const owner = list.find((u) => u.role === 'owner');
    expect((await call('PATCH', `/api/users/${owner.id}`, { role: 'member' }, 'owner')).status).toBe(400);
  });
});

it('keeps data automation reads, changes and AI drafts restricted to signed-in owners',async()=>{
  expect((await call('POST','/api/recipes/example/incoming',{},'spouse')).status).toBe(403);
  for(const who of ['spouse','automation-secret']){
    expect((await call('GET','/api/recipes/marketplace',null,who)).status).toBe(403);
    expect((await call('POST','/api/recipes/marketplace/example/install',{},who)).status).toBe(403);
  }
  const base='/api/data-automation';
  for(const who of ['spouse','automation-secret']) {
    for(const url of ['','/quality','/records?type=property']) expect((await call('GET',base+url,null,who)).status).toBe(403);
    for(const url of ['/preview','/draft','/rules','/start','/apply','/checks','/merge','/undo']) expect((await call('POST',base+url,{},who)).status).toBe(403);
    expect((await call('DELETE',base+'/rules/test',null,who)).status).toBe(403);
  }
  for(const url of ['','/quality','/records?type=property','/records?type=contact&id=sample']) expect((await call('GET',base+url,null,'owner')).status).toBe(200);
});

it('keeps Property Maestro brief, settings, key and speech restricted to owners', async () => {
  for (const url of ['/api/maestro/brief', '/api/maestro/settings']) {
    expect((await call('GET', url, null, 'spouse')).status).toBe(403);
    expect((await call('GET', url, null, 'accountant')).status).toBe(401);
  }
  expect((await call('POST', '/api/maestro/refresh', {}, 'spouse')).status).toBe(403);
  expect((await call('PUT', '/api/maestro/settings', { syncHours: 1 }, 'spouse')).status).toBe(403);
  expect((await call('PUT', '/api/maestro/tts-key', { key: 'x' }, 'spouse')).status).toBe(403);
  for (const who of ['spouse','automation-secret'])
    expect((await call('POST', '/api/maestro/transcribe', {}, who)).status).toBe(403);
  expect((await call('POST', '/api/maestro/speak', { text: 'Hi' }, 'spouse')).status).toBe(403);
  expect((await call('PUT', '/api/maestro/settings', { syncHours: 1 }, 'automation-secret')).status).toBe(403);
  expect((await call('PUT', '/api/maestro/tts-key', { key: 'x' }, 'automation-secret')).status).toBe(403);
  expect((await call('GET', '/api/maestro/brief', null, 'owner')).status).toBe(200);
});
