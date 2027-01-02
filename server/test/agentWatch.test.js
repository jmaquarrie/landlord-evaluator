// Letting agent watchdog: fixed rules, false alarms avoided, and nothing sent without approval.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { FULL_ACCESS } from '../src/domain/access.js';
import { decide } from '../src/domain/approvals.js';
import { coordinateAgents, agentWatch, decideFinding, draftQuestions, findQuestions, rentOn, saveAgentTerms, scanAgents } from '../src/domain/agentWatch.js';
import { dueItems } from '../src/domain/attention.js';
import { runChasers } from '../src/domain/chasers.js';

const ON = '2026-12-22';
let db; let app; let n;
const q = (sql, p) => db.query(sql, p);
const month = (m) => [`2026-${m}-01`, new Date(Date.UTC(2026, Number(m), 0)).toISOString().slice(0, 10)];

/** One posted month: lines are [property, category, description, amount]. */
async function statement(m, lines, { status = 'posted', agent = 'ag', period = month(m) } = {}) {
  const id = `s${++n}`;
  await q('INSERT INTO statements (id, agent_contact_id, period_start, period_end, received_on, status) VALUES ($1,$2,$3,$4,$4,$5)', [id, agent, ...period, status]);
  for (const [i, [p, cat, desc, amount]] of lines.entries()) await q('INSERT INTO statement_lines (id, statement_id, position, property_id, category, description, amount) VALUES ($1,$2,$3,$4,$5,$6,$7)', [`${id}-${i}`, id, i, p, cat, desc, amount]);
  return id;
}
const good = (p = 'p1', rent = 1000) => [[p, 'Rent', 'Rent', rent], [p, 'Letting agent fees', 'Management fee', -rent * 0.12]];
const kinds = async (on = ON) => (await findQuestions(db, { on })).filter((f) => f.fresh).map((f) => f.kind);
const find = async (kind, on = ON) => (await findQuestions(db, { on })).find((f) => f.kind === kind);

beforeEach(async () => {
  n = 0;
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'watch-')), agent: { notify: null, askAi: null, env: {} } });
  await q("INSERT INTO entities (id, name, kind) VALUES ('e1', 'Example Homes Ltd', 'ltd_company')");
  await q("INSERT INTO contacts (id, name, kind, email) VALUES ('ag', 'Sam Sample', 'Letting agent', 'sam@example.com')");
  await q("INSERT INTO properties (id, name, entity_id, postcode, status, letting_agent_id) VALUES ('p1', '12 Sample Street', 'e1', 'ZZ1 1AA', 'let', 'ag')");
  await q("INSERT INTO tenancies (id, property_id, status, start_on, rent, rent_frequency) VALUES ('t1', 'p1', 'periodic', '2024-01-01', 1000, 'monthly')");
});
afterEach(async () => { await app.close(); await db.close?.(); });

describe('what it asks about', () => {
  it('says nothing when everything is right', async () => {
    for (const m of ['09', '10', '11']) await statement(m, good());
    expect(await findQuestions(db, { on: ON })).toEqual([]);
  });

  it('adds up short rent, and forgets it when the tenant catches up', async () => {
    await statement('09', good());
    await statement('10', good('p1', 600));
    expect(await find('rent')).toMatchObject({ amount: 400, property_id: 'p1' });
    await statement('11', [['p1', 'Rent', 'Rent and arrears', 1400], ['p1', 'Letting agent fees', 'Management fee', -168]]);
    expect(await kinds()).toEqual([]);
  });

  it('notices a property with no rent at all, but not one still being checked', async () => {
    await statement('10', good());
    await statement('11', [['p1', 'Repairs', 'Tap washer', -40]], { status: 'draft' });
    expect(await kinds()).toEqual([]);
    await q("UPDATE statements SET status = 'posted'");
    expect((await find('rent')).amount).toBe(1000);
  });

  it('counts a tenancy that starts or ends part way through by the day', async () => {
    await q("UPDATE tenancies SET start_on = '2026-10-16'");
    await statement('10', good('p1', 516.13));
    await statement('11', good());
    expect(await kinds()).toEqual([]);
  });

  it('uses the rent that applied at the time of an increase', async () => {
    await q("UPDATE tenancies SET rent = 1100");
    await q("INSERT INTO tenancy_requests (id, tenancy_id, kind, status, data) VALUES ('r1', 't1', 'rent', 'done', '{\"from\": 1000, \"rent\": 1100, \"starts_on\": \"2026-11-01\"}')");
    await statement('10', good());
    await statement('11', good('p1', 1100));
    expect(await kinds()).toEqual([]);
    const steps = [{ from: 900, starts_on: '2025-11-01' }, { from: 1000, starts_on: '2026-11-01' }];
    expect(['2025-01-01', '2026-01-01', '2026-12-01'].map((d) => rentOn({ rent: 1100, rent_frequency: 'monthly' }, d, steps))).toEqual([900, 1000, 1100]);
  });

  it('checks the management fee on its own, and lists other fees separately', async () => {
    await statement('10', good());
    await statement('11', [['p1', 'Rent', 'Rent', 1000], ['p1', 'Letting agent fees', 'Management fee', -150], ['p1', 'Letting agent fees', 'Renewal fee', -90]]);
    expect(await find('fee')).toMatchObject({ amount: 30 });
    expect(await find('extra_fee')).toMatchObject({ amount: 90 });
    await q("INSERT INTO agent_terms (contact_id, fee_percent) VALUES ('ag', 15)");
    expect(await kinds()).toEqual(['extra_fee']);
  });

  it('says to check the agreement when the fee is always the same higher rate', async () => {
    for (const m of ['10', '11']) await statement(m, [['p1', 'Rent', 'Rent', 1000], ['p1', 'Letting agent fees', 'Management fee', -144]]);
    expect((await find('fee')).detail).toMatch(/check your agreement/);
  });

  it('spots a charge made twice, but not a regular one', async () => {
    await statement('09', [...good(), ['p1', 'Cleaning', 'Communal clean', -30]]);
    await statement('10', [...good(), ['p1', 'Cleaning', 'Communal clean', -30], ['p1', 'Repairs', 'Fix boiler', -80]]);
    await statement('11', [...good(), ['p1', 'Cleaning', 'Communal clean', -30], ['p1', 'Repairs', 'Fix boiler', -80]]);
    expect((await findQuestions(db, { on: ON })).map((f) => [f.kind, f.amount])).toEqual([['duplicate', 80]]);
  });

  it('asks for a missing month and a late statement', async () => {
    await statement('08', good());
    await statement('10', good());
    expect(await kinds('2026-12-01')).toContain('statement');
    expect((await find('statement', '2026-12-01')).ask).toMatch(/1 September 2026 to 30 September 2026/);
    const late = (await findQuestions(db, { on: ON })).filter((f) => f.kind === 'statement').map((f) => f.title);
    expect(late).toEqual(['Statement missing', 'Statement late']);
  });

  it('asks about a repair that has stalled, only while it is waiting for the agent', async () => {
    await q("INSERT INTO projects (id, name, entity_id, property_id, data) VALUES ('j1', 'Leaking roof', 'e1', 'p1', '{\"type\": \"maintenance\"}')");
    await q("INSERT INTO tasks (id, project_id, name, data) VALUES ('k1', 'j1', 'Get a quote', '{\"key\": \"quote\"}')");
    await q("INSERT INTO maintenance_jobs (project_id, created_at) VALUES ('j1', '2026-12-10')");
    expect(await kinds()).toEqual([]);
    await q("UPDATE maintenance_jobs SET created_at = '2026-11-12'");
    expect((await find('slow_repair')).detail).toBe('Leaking roof: 40 days and still waiting for a quote.');
    await q("UPDATE maintenance_jobs SET needs = 'Choose a quote'");
    expect(await kinds()).toEqual([]);
  });

  it('compares the rent with real adverts for the same number of bedrooms', async () => {
    const advert = (id, beds, rent, key = null) => q("INSERT INTO rent_comparables (id, source, listing_key, postcode, sector, beds, rent_monthly, seen_on) VALUES ($1, 'portal', $2, 'ZZ1 1AB', 'ZZ1 1', $3, $4, '2026-11-01')", [id, key || id, beds, rent]);
    for (const [i, r] of [1250, 1300, 1350].entries()) await advert(`a${i}`, 2, r);
    await advert('avg', 2, 5000, 'ons-voa:x');
    expect(await kinds()).toEqual([]); // no bedroom count
    await q('UPDATE properties SET beds = 2');
    expect(await find('low_rent')).toMatchObject({ amount: 3600 });
    await q('UPDATE properties SET beds = 3');
    expect(await kinds()).toEqual([]);
    await q('UPDATE properties SET beds = 2');
    // Too soon to raise it by law, so it isn't raised here either.
    await q("UPDATE tenancies SET start_on = '2026-11-01'");
    expect(await kinds()).toEqual([]);
  });
});

describe('agencies (F-430)', () => {
  it('judges an agency as one, whichever person there is named', async () => {
    await q("INSERT INTO contacts (id, name, kind, email, created_at) VALUES ('ag2', 'Pat Sample', 'Letting agent', 'pat@example.com', now() + interval '1 day')");
    // Statements that arrive from two people at the same agency are one run of months, not two with gaps.
    await statement('08', good());
    await statement('09', good(), { agent: 'ag2' });
    await statement('10', good());
    await statement('11', good(), { agent: 'ag2' });
    await q("UPDATE properties SET letting_agent_id = 'ag2'");
    expect(await findQuestions(db, { on: ON })).toEqual([]);
    const { agents } = await agentWatch(db, { on: ON });
    expect(agents.map((a) => [a.id, a.company, a.email])).toEqual([['ag', 'example.com', 'sam@example.com']]);
  });

  it('keeps one agreed fee, and what you had already dealt with', async () => {
    await statement('09', good());
    await statement('10', good('p1', 600));
    await scanAgents(db, { on: ON });
    const [f] = (await agentWatch(db, { on: ON })).agents[0].items;
    await decideFinding(db, f.id, 'dismissed', { actor: 'test' });
    // Someone who was there first is added: they stand for the agency from now on.
    await q("INSERT INTO contacts (id, name, kind, email, created_at) VALUES ('first', 'Ali Sample', 'Letting agent', 'ali@example.com', now() - interval '1 day')");
    await saveAgentTerms(db, 'ag', { fee_percent: 10 }, { actor: 'test' });
    await scanAgents(db, { on: ON });
    const { agents } = await agentWatch(db, { on: ON });
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ id: 'first', fee_percent: 10 });
    expect(agents[0].items.filter((i) => i.kind === 'rent').map((i) => [i.id, i.status])).toEqual([[f.id, 'dismissed']]);
  });
});

describe('asking', () => {
  it('coordinates once, explains the draft and never lets automated releases through', async()=>{
    expect(await coordinateAgents(db,{on:ON})).toEqual({drafted:1,failed:0});
    expect((await coordinateAgents(db,{on:ON})).drafted).toBe(0);
    const [a]=(await q("SELECT * FROM approvals WHERE way='assistant'")).rows;
    expect(a).toMatchObject({status:'pending',auto_approve_at:null,requested_by:'Maestro'});
    expect(a.summary).toContain('£');
    const response=await app.inject({method:'GET',url:'/api/maestro/work'});
    expect((await app.inject({method:'GET',url:'/api/agent/config'})).json().recentActivity).toHaveProperty('Telnyx SMS');
    expect(response.json()).toMatchObject({pending:[{id:a.id,why:a.summary}]});
    for(const place of [null,'links','telegram'])await expect(decide(db,a.id,{decision:'approve'},{actor:'automation',place})).rejects.toThrow(/Maestro/);
    await decide(db,a.id,{decision:'reject'},{actor:'owner',place:'app'});
    expect((await coordinateAgents(db,{on:ON})).drafted).toBe(0);
  });
  beforeEach(async () => {
    await statement('10', good());
    await statement('11', [['p1', 'Rent', 'Rent', 700], ['p1', 'Letting agent fees', 'Management fee', -84], ['p1', 'Repairs', 'New gutter', -900]]);
    await scanAgents(db, { on: ON });
  });
  const items = async (on = ON) => (await agentWatch(db, { on })).agents[0].items;

  it('drafts one email for approval, shows it on Today, and follows up if there is no answer', async () => {
    const list = await items();
    expect(list.map((i) => i.kind).sort()).toEqual(['rent', 'repair_limit']);
    const due = async (on) => (await dueItems(db, { access: FULL_ACCESS, now: new Date(`${on}T12:00:00Z`) })).filter((i) => i.type === 'agent_watch');
    expect((await due(ON))[0].title).toBe('2 questions for example.com');
    const a = await draftQuestions(db, list.map((i) => i.id), { actor: 'owner', on: ON });
    expect(a).toMatchObject({ status: 'pending', payload: { to: 'sam@example.com' } });
    expect(a.payload.body).toMatch(/Hi Sam,[\s\S]*£900\.00[\s\S]*£300\.00[\s\S]*29 December 2026/);
    expect(a.payload.body).not.toMatch(/\{\{/);
    expect(await due(ON)).toEqual([]);
    await expect(draftQuestions(db, list.map((i) => i.id), { actor: 'owner', on: ON })).rejects.toThrow(/already in an email/);
    await q("UPDATE approvals SET status = 'done', executed_at = '2026-12-22T10:00:00Z' WHERE id = $1", [a.id]);
    expect((await items('2026-12-23')).every((i) => i.state === 'asked' && !i.overdue)).toBe(true);
    expect((await due('2027-01-02'))[0].title).toBe('No answer from example.com');
  });

  it('puts the questions back when the email is refused', async () => {
    const a = await draftQuestions(db, (await items()).map((i) => i.id), { actor: 'owner', on: ON });
    await q("UPDATE approvals SET status = 'rejected' WHERE id = $1", [a.id]);
    expect((await items()).every((i) => i.state === 'open')).toBe(true);
  });

  it('remembers your decision, and drops what is put right', async () => {
    const list = await items();
    await decideFinding(db, list.find((i) => i.kind === 'repair_limit').id, 'dismissed', { actor: 'owner' });
    await q("UPDATE statement_lines SET amount = 1000 WHERE amount = 700");
    await q("UPDATE statement_lines SET amount = -120 WHERE amount = -84");
    await scanAgents(db, { on: ON });
    expect((await items()).map((i) => [i.kind, i.status])).toEqual([['repair_limit', 'dismissed']]);
    expect((await q("SELECT 1 FROM audit_log WHERE record_type = 'agent_finding'")).rows).toHaveLength(1);
  });

  it('does not ask twice about a repair the daily chaser has covered, or the other way round', async () => {
    const run = await runChasers(db, { on: ON });
    expect(run.drafted.filter((d) => d.dedupe_key.startsWith('repair:'))).toHaveLength(1);
    await scanAgents(db, { on: ON });
    expect((await items()).find((i) => i.kind === 'repair_limit').state).toBe('drafted');
    await q("UPDATE approvals SET status = 'rejected'");
    await draftQuestions(db, (await items()).map((i) => i.id), { actor: 'owner', on: ON });
    expect((await runChasers(db, { on: ON })).drafted.filter((d) => d.dedupe_key.startsWith('repair:'))).toHaveLength(0);
  });

  it('keeps every route to the owner', async () => {
    const { rows } = await q("SELECT id FROM agent_findings LIMIT 1");
    const calls = [['GET', '/api/agent-watch'], ['PATCH', `/api/agent-watch/${rows[0].id}`], ['POST', '/api/agent-watch/draft'], ['PUT', '/api/agent-watch/terms/ag']];
    const login = async (email, password) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })).json().token;
    const setup = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'o@home.example', name: 'O', password: 'long enough pass 1' } })).json().token;
    const owner = { authorization: `Bearer ${setup}` };
    await app.inject({ method: 'POST', url: '/api/users', headers: owner, payload: { email: 'm@home.example', name: 'M', password: 'long enough pass 1', role: 'member', access: [{ entity_id: 'e1', level: 'write' }] } });
    const member = { authorization: `Bearer ${await login('m@home.example', 'long enough pass 1')}` };
    for (const [method, url] of calls) {
      const res = await app.inject({ method, url, headers: member, ...(method === 'GET' ? {} : { payload: {} }) });
      expect([url, res.statusCode]).toEqual([url, 403]);
    }
    expect((await app.inject({ method: 'PUT', url: '/api/agent-watch/terms/ag', headers: owner, payload: { fee_percent: 101 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/agent-watch/terms/ag', headers: owner, payload: { fee_percent: 10 } })).statusCode).toBe(200);
  });
});
