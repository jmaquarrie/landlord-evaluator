// End-to-end API tests against an in-memory Postgres (PGlite). No database server needed.
// To run them against a real, EMPTY Postgres instead: TEST_DATABASE_URL=postgres://... npm run test:server
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;

const call = async (method, url, payload, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')) });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('migrations and config', () => {
  it('runs migrations once', async () => {
    expect(await migrate(db)).toEqual([]);
  });

  it('prevents new duplicate migration numbers', async () => {
    const LEGACY_DUPLICATES = new Set(['047', '048', '052', '079', '103']);
    const dir = new URL('../migrations/', import.meta.url);
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const counts = new Map();
    for (const f of files) {
      const m = f.match(/^(\d+)_/);
      expect(m, `Migration ${f} must start with digits and an underscore`).not.toBeNull();
      counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    }
    for (const [num, count] of counts) {
      if (LEGACY_DUPLICATES.has(num)) expect(count, `Duplicate migration ${num}`).toBeLessThanOrEqual(2);
      else expect(count, `Migration number ${num} is used more than once`).toBe(1);
    }
  });

  it('serves seeded lists, settings and templates', async () => {
    const lists = await call('GET', '/api/config/lists');
    expect(lists.body.trades).toContain('Plumber');
    const settings = await call('GET', '/api/config/settings');
    expect(settings.body.approval_limits.repairGbp).toBe(500);
    const tpls = await call('GET', '/api/config/templates?kind=project');
    expect(tpls.body.map((t) => t.id)).toContain('tpl-brr-purchase-to-let-v1');
  });

  it('versions templates instead of overwriting them', async () => {
    const v2 = await call('POST', '/api/config/templates', { kind: 'project', name: 'BRR purchase to let', body: { stages: [] } });
    expect(v2.status).toBe(201);
    expect(v2.body.version).toBe(2);
    const latest = await call('GET', '/api/config/templates?kind=project');
    expect(latest.body.find((t) => t.name === 'BRR purchase to let').version).toBe(2);
    const all = await call('GET', '/api/config/templates?kind=project&all=true');
    expect(all.body.filter((t) => t.name === 'BRR purchase to let')).toHaveLength(2);
  });

  it('applies settings from their effective date', async () => {
    await call('PUT', '/api/config/settings/letting_agent_fee', { value: { percentOfRent: 10 }, effective_from: '2027-04-01' });
    expect((await call('GET', '/api/config/settings?at=2027-03-31')).body.letting_agent_fee.percentOfRent).toBe(12);
    expect((await call('GET', '/api/config/settings?at=2027-04-01')).body.letting_agent_fee.percentOfRent).toBe(10);
  });

  it('round-trips the whole configuration', async () => {
    const exp = await call('GET', '/api/config/export');
    expect(exp.body.lists.length).toBeGreaterThan(0);
    const imp = await call('POST', '/api/config/import', exp.body);
    expect(imp.status).toBe(200);
    expect(imp.body.templates).toBe(exp.body.templates.length);
  });
});

describe('entities, ownership and records', () => {
  let joint;
  let company;
  let house;

  it('models the 95/5 joint holding and the 50/50 company', async () => {
    const josh = (await call('POST', '/api/people', { name: 'Josh' })).body;
    const wife = (await call('POST', '/api/people', { name: 'Spouse' })).body;
    joint = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint', married_couple: true })).body;
    company = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
    await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: wife.id, share: 0.95, effective_from: '2021-01-01' });
    await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: josh.id, share: 0.05, effective_from: '2021-01-01' });
    await call('POST', '/api/entity-shares', { entity_id: company.id, person_id: josh.id, share: 0.5, kind: 'shareholding', effective_from: '2022-01-01' });
    await call('POST', '/api/entity-shares', { entity_id: company.id, person_id: wife.id, share: 0.5, kind: 'shareholding', effective_from: '2022-01-01' });

    const own = (await call('GET', `/api/entities/${joint.id}/ownership?at=2026-06-01`)).body;
    expect(own.problems).toEqual([]);
    expect(own.incomeTaxSplit.map((s) => s.share)).toEqual([0.5, 0.5]);
    expect(own.lookThrough.map((s) => s.share).sort()).toEqual([0.05, 0.95]);
    const co = (await call('GET', `/api/entities/${company.id}/ownership?at=2026-06-01`)).body;
    expect(co.incomeTaxSplit).toEqual([]);
  });

  it('rejects a share over 100%', async () => {
    const res = await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: 'x', share: 1.5, effective_from: '2021-01-01' });
    expect(res.status).toBe(400);
  });

  it('keeps ledger lines in the entity that owned the property on the date', async () => {
    house = (await call('POST', '/api/properties', { entity_id: joint.id, name: '12 Oak St', acquired_on: '2021-03-01' })).body;
    const filled = await call('POST', '/api/ledger', { property_id: house.id, date: '2024-05-01', amount: 750, category: 'Rent' });
    expect(filled.status).toBe(201);
    expect(filled.body.entity_id).toBe(joint.id);
    expect(filled.body.amount).toBe(750);
    expect(filled.body.date).toBe('2024-05-01');
    const wrong = await call('POST', '/api/ledger', { entity_id: company.id, property_id: house.id, date: '2024-05-01', amount: 1, category: 'Rent' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/belonged to entity/);
  });

  it('transfers a property into the company and keeps history', async () => {
    const moved = await call('POST', `/api/properties/${house.id}/transfer`, { entity_id: company.id, date: '2025-04-06' });
    expect(moved.body.entity_id).toBe(company.id);
    const before = await call('POST', '/api/ledger', { property_id: house.id, date: '2025-04-05', amount: 10, category: 'Rent' });
    const after = await call('POST', '/api/ledger', { property_id: house.id, date: '2025-04-06', amount: 10, category: 'Rent' });
    expect(before.body.entity_id).toBe(joint.id);
    expect(after.body.entity_id).toBe(company.id);
    const blocked = await call('PATCH', `/api/properties/${house.id}`, { entity_id: joint.id });
    expect(blocked.status).toBe(400);
    const lines = await call('GET', `/api/ledger?entity_id=${joint.id}`);
    expect(lines.body.every((l) => l.entity_id === joint.id)).toBe(true);
  });

  it('records who changed what', async () => {
    await call('PATCH', `/api/properties/${house.id}`, { postcode: 'S1 1AA' }, { 'x-actor': 'hermes' });
    const log = await call('GET', `/api/audit?record_type=properties&record_id=${house.id}`);
    expect(log.body[0].actor).toBe('hermes');
    expect(log.body[0].before.postcode).toBeNull();
    expect(log.body[0].after.postcode).toBe('S1 1AA');
  });
});

describe('compliance', () => {
  it('works out the next due date from the rule interval', async () => {
    const e = (await call('POST', '/api/entities', { name: 'C', kind: 'sole' })).body;
    const p = (await call('POST', '/api/properties', { entity_id: e.id, name: '3 Sample St' })).body;
    const gas = await call('POST', '/api/compliance', { property_id: p.id, rule_key: 'gas_safety', last_done: '2026-03-10' });
    expect(gas.body.next_due).toBe('2027-03-10');
    const upd = await call('PATCH', `/api/compliance/${gas.body.id}`, { last_done: '2027-03-01' });
    expect(upd.body.next_due).toBe('2028-03-01');
    const manual = await call('POST', '/api/compliance', { property_id: p.id, rule_key: 'eicr', last_done: '2026-01-01', next_due: '2029-01-01' });
    expect(manual.body.next_due).toBe('2029-01-01');
  });
});

describe('contacts and custom fields', () => {
  it('adds a custom column and filters by trade and core team', async () => {
    const def = await call('POST', '/api/field-definitions', {
      record_type: 'contact', key: 'gas_safe_number', label: 'Gas Safe number', type: 'text',
    });
    expect(def.status).toBe(201);
    expect((await call('POST', '/api/field-definitions', { record_type: 'contact', key: 'Bad Key', label: 'x', type: 'text' })).status).toBe(400);

    await call('POST', '/api/contacts', { name: 'Gail Gas', kind: 'Tradesperson', trades: ['Gas Safe engineer'], core_team: true, custom: { gas_safe_number: '123456' } });
    await call('POST', '/api/contacts', { name: 'Pete Pipes', kind: 'Tradesperson', trades: ['Plumber', 'Gas Safe engineer'] });
    await call('POST', '/api/contacts', { name: 'Ella Sparks', kind: 'Tradesperson', trades: ['Electrician'], core_team: true });

    const gas = await call('GET', '/api/contacts?trades=Gas%20Safe%20engineer&sort=name');
    expect(gas.body.map((c) => c.name)).toEqual(['Gail Gas', 'Pete Pipes']);
    const core = await call('GET', '/api/contacts?core_team=true&sort=name&dir=desc');
    expect(core.body.map((c) => c.name)).toEqual(['Gail Gas', 'Ella Sparks']);
    const byCustom = await call('GET', '/api/contacts?custom.gas_safe_number=123456');
    expect(byCustom.body).toHaveLength(1);
    const bad = await call('POST', '/api/contacts', { name: 'X', custom: { not_a_field: 1 } });
    expect(bad.status).toBe(400);
    expect(bad.body.details.not_a_field).toMatch(/unknown/);
  });

  it('merges custom values on update', async () => {
    const c = (await call('GET', '/api/contacts?q=Gail')).body[0];
    await call('POST', '/api/field-definitions', { record_type: 'contact', key: 'day_rate', label: 'Day rate', type: 'currency' });
    const upd = await call('PATCH', `/api/contacts/${c.id}`, { custom: { day_rate: 250 } });
    expect(upd.body.custom).toEqual({ gas_safe_number: '123456', day_rate: 250 });
  });

  it('archives a deleted contact, restores it, and purges it after the archive period', async () => {
    const c = (await call('POST', '/api/contacts', { name: 'Arch Ive', kind: 'Other' })).body;
    await call('POST', '/api/record-links', { contact_id: c.id, record_type: 'property', record_id: 'p-x', role: 'Builder' });
    expect((await call('DELETE', `/api/contacts/${c.id}?permanent=true`)).status).toBe(400); // archive first
    const archived = await call('DELETE', `/api/contacts/${c.id}`);
    expect(archived.body.deleted_at).toBeTruthy();
    expect((await call('GET', '/api/contacts?q=Arch')).body).toHaveLength(0);
    expect((await call('GET', '/api/contacts?archived=true')).body.map((x) => x.name)).toEqual(['Arch Ive']);
    expect((await call('POST', `/api/contacts/${c.id}/restore`)).body.deleted_at).toBeNull();
    expect((await call('GET', '/api/contacts?q=Arch')).body).toHaveLength(1);
    await call('DELETE', `/api/contacts/${c.id}`);
    // Not yet 90 days: kept. Backdate it: purged, links and all.
    expect((await call('POST', '/api/contacts/purge-archived')).body).toMatchObject({ purged: 0, days: 90 });
    await db.query("UPDATE contacts SET deleted_at = now() - interval '91 days' WHERE id = $1", [c.id]);
    expect((await call('POST', '/api/contacts/purge-archived')).body.purged).toBe(1);
    expect((await call('GET', `/api/contacts/${c.id}`)).status).toBe(404);
    // Deleting for good straight from the archive also works.
    const d = (await call('POST', '/api/contacts', { name: 'Gone Soon' })).body;
    await call('DELETE', `/api/contacts/${d.id}`);
    expect((await call('DELETE', `/api/contacts/${d.id}?permanent=true`)).status).toBe(200);
    expect((await db.query('SELECT count(*)::int AS n FROM audit_log WHERE record_id = $1 AND action = $2', [c.id, 'archive'])).rows[0].n).toBe(2);
  });
});

describe('projects', () => {
  it('starts a project from the BRR template with dated tasks', async () => {
    const res = await call('POST', '/api/projects/from-template', {
      template_id: 'tpl-brr-purchase-to-let-v1', name: '12 Oak St refurb', start_on: '2027-01-04',
    });
    expect(res.status).toBe(201);
    expect(res.body.tasks.length).toBeGreaterThan(20);
    const completion = res.body.tasks.find((t) => t.data.key === 'completion');
    expect(completion.due_on > '2027-01-04').toBe(true);
    expect(completion.depends_on[0]).toBe(`${res.body.project.id}:exchange`);
  });
});

describe('browser app sync and backup import', () => {
  const backup = {
    deals: [
      { id: 'd1', stage: 'Lead', address: '1 High St', price: 90000, createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'd2', stage: 'Offered', address: '2 High St', price: 110000 },
    ],
    assumptions: { ltv: 0.75 },
    buyBox: { maxPrice: 150000 },
    settings: { name: 'x' },
    areaRents: { 'S1 1': 800 },
  };

  it('imports a backup file without deleting anything', async () => {
    const res = await call('POST', '/api/import', backup);
    expect(res.body).toMatchObject({ created: 2, deleted: 0 });
    const again = await call('POST', '/api/import', { deals: [backup.deals[0]] });
    expect(again.body).toMatchObject({ unchanged: 1, deleted: 0 });
    const state = (await call('GET', '/api/state')).body;
    expect(state.deals).toHaveLength(2);
    expect(state.assumptions.ltv).toBe(0.75);
    expect(state.areaRents['S1 1']).toBe(800);
  });

  it('syncs the full state, deleting removed deals', async () => {
    const res = await call('PUT', '/api/state', { ...backup, deals: [{ ...backup.deals[1], stage: 'Accepted' }] });
    expect(res.body).toMatchObject({ updated: 1, deleted: 1 });
    const state = (await call('GET', '/api/state')).body;
    expect(state.deals.map((d) => [d.id, d.stage])).toEqual([['d2', 'Accepted']]);
  });

  it('rejects a file that is not a backup', async () => {
    expect((await call('POST', '/api/import', { hello: 1 })).status).toBe(400);
  });
});

describe('attachments', () => {
  it('uploads, lists, downloads and deletes a file on a record', async () => {
    const boundary = '----x';
    const payload =
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="gas cert.pdf"\r\n` +
      `Content-Type: application/pdf\r\n\r\n%PDF-1.4 test\r\n--${boundary}--\r\n`;
    const up = await app.inject({
      method: 'POST',
      url: '/api/attachments/property/p1?tags=certificate,gas',
      payload,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(up.statusCode).toBe(201);
    const [att] = JSON.parse(up.body);
    expect(att.tags).toEqual(['certificate', 'gas']);
    const list = await call('GET', '/api/attachments/property/p1');
    expect(list.body).toHaveLength(1);
    const file = await app.inject({ method: 'GET', url: `/api/attachments/file/${att.id}` });
    expect(file.body).toBe('%PDF-1.4 test');
    expect((await call('DELETE', `/api/attachments/file/${att.id}`)).status).toBe(200);
    expect((await call('GET', '/api/attachments/property/p1')).body).toHaveLength(0);
  });

  it('sets a main photo only from that property, and clears it when the file goes', async () => {
    const entity = (await call('POST', '/api/entities', { name: 'Photo Sample Ltd', kind: 'ltd_company' })).body;
    const [own, other] = [
      (await call('POST', '/api/properties', { entity_id: entity.id, name: '14 Sample Street' })).body,
      (await call('POST', '/api/properties', { entity_id: entity.id, name: '16 Sample Street' })).body,
    ];
    const upload = async (id) => {
      const res = await app.inject({
        method: 'POST', url: `/api/attachments/property/${id}?tags=photo`,
        payload: '--x\r\nContent-Disposition: form-data; name="file"; filename="front.jpg"\r\nContent-Type: image/jpeg\r\n\r\njpg\r\n--x--\r\n',
        headers: { 'content-type': 'multipart/form-data; boundary=x' },
      });
      return JSON.parse(res.body)[0].id;
    };
    const [mine, theirs] = [await upload(own.id), await upload(other.id)];
    expect((await call('PATCH', `/api/properties/${own.id}`, { photo_id: theirs })).status).toBe(400);
    expect((await call('PATCH', `/api/properties/${own.id}`, { photo_id: mine })).body.photo_id).toBe(mine);
    await call('DELETE', `/api/attachments/file/${mine}`);
    expect((await call('GET', `/api/properties/${own.id}`)).body.photo_id).toBeNull();
  });

  it('refuses unknown record types', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/attachments/spaceship/1', payload: '', headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    expect(res.statusCode).toBe(400);
  });
});

describe('auth', () => {
  it('requires the token when API_TOKEN is set', async () => {
    const locked = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), apiToken: 'secret' });
    expect((await locked.inject({ url: '/api/people' })).statusCode).toBe(401);
    expect((await locked.inject({ url: '/api/people', headers: { authorization: 'Bearer secret' } })).statusCode).toBe(200);
    expect((await locked.inject({ url: '/api/health' })).statusCode).toBe(200);
    await locked.close();
  });
});

it('automatically cleans only lost and dropped deals after 14 days', async()=>{
  const now = Date.parse('2026-12-20T11:00:00Z');
  const meta = {Completed:{closed:true,deleteFilesAfter14Days:true},Won:{closed:true,won:true},Lost:{closed:true}};
  await db.query("INSERT INTO settings(key,value) VALUES('deal_stage_meta',$1) ON CONFLICT(key,effective_from) DO UPDATE SET value=excluded.value",[JSON.stringify(meta)]);
  const cases = [
    ['expired','Lost',15], ['boundary','Dropped',14], ['recent','Lost',13],
    ['legacy','Completed',30], ['retained','Won',30], ['reopened','Lead',30],
    ['purchased','Dropped',30], ['previousWin','Lost',30], ['closedLost','Closed Lost',21],
  ];
  for (const [id,stage,days] of cases) {
    const data={decisions:[{from:id==='previousWin'?'Won':'Lead',to:stage,at:new Date(now-days*86400000).toISOString()}]};
    if (id==='purchased') data.propertyId='sample-house';
    await db.query('INSERT INTO deals(id,stage,data) VALUES($1,$2,$3)',[id,stage,JSON.stringify(data)]);
    await db.query("INSERT INTO attachments(id,record_type,record_id,filename,storage_key) VALUES($1,'deal',$1,$1,$1)",[id]);
  }
  const {cleanClosedFiles}=await import('../src/domain/dealFiles.js');
  const removed=[];
  await expect(cleanClosedFiles(db,{remove(file) {
    if (file.id === 'expired') throw new Error('Offline');
    removed.push(file.id);
  }},now)).rejects.toThrow('cleanup');
  expect((await db.query('SELECT id FROM pending_file_removals')).rows).toEqual([{id:'expired'}]);
  await cleanClosedFiles(db,{remove:file=>removed.push(file.id)},now);
  expect(removed.sort()).toEqual(['boundary','closedLost','expired']);
  expect((await db.query('SELECT id FROM attachments WHERE id=ANY($1::text[])',[cases.map(c=>c[0])])).rows).toHaveLength(6);
});

describe('list validation and search escaping', () => {
  it('rejects invalid limit and offset with 400', async () => {
    for (const q of ['limit=-1', 'limit=0', 'limit=abc', 'limit=1.5', 'offset=-5', 'offset=xyz']) {
      const r = await call('GET', `/api/contacts?${q}`);
      expect(r.status, `/api/contacts?${q}`).toBe(400);
    }
    for (const q of ['limit=-1', 'limit=0', 'limit=abc', 'limit=1.5']) {
      const r = await call('GET', `/api/audit?${q}`);
      expect(r.status, `/api/audit?${q}`).toBe(400);
    }
  });

  it('escapes % and _ wildcards in q search', async () => {
    await call('POST', '/api/contacts', { name: 'Half Discount 50%', kind: 'other' });
    await call('POST', '/api/contacts', { name: 'Under_score Name', kind: 'other' });
    await call('POST', '/api/contacts', { name: 'Plain Contact', kind: 'other' });

    const pct = await call('GET', `/api/contacts?q=${encodeURIComponent('50%')}`);
    expect(pct.status).toBe(200);
    expect(pct.body.map((c) => c.name)).toEqual(['Half Discount 50%']);

    const under = await call('GET', `/api/contacts?q=${encodeURIComponent('_')}`);
    expect(under.status).toBe(200);
    expect(under.body.map((c) => c.name)).toEqual(['Under_score Name']);
  });
});

it('rejects stale settings writes including two attempts to create the same key',async()=>{
  const path='/api/config/settings/test_settings_revision';
  const first={limit:10}, next={limit:20};
  expect((await call('PUT',path,{previous:null,value:first})).status).toBe(200);
  expect((await call('PUT',path,{previous:null,value:next})).status).toBe(409);
  expect((await call('PUT',path,{previous:first,value:next})).status).toBe(200);
  expect((await call('PUT',path,{previous:first,value:first})).status).toBe(409);
  expect((await call('GET','/api/config/settings')).body.test_settings_revision).toEqual(next);
});

it('assigns unfiled tasks to one budget-free General project per entity and inherits a parent project', async()=>{
  const entity=(await call('POST','/api/entities',{name:'General test Ltd',kind:'ltd_company'})).body;
  const add=async body=>{
    const made=await call('POST','/api/tasks',{name:'Arrange inspection',...body});
    expect(made.status,JSON.stringify(made.body)).toBe(201);
    return made.body;
  };
  const first=await add({entity_id:entity.id});
  const second=await add({entity_id:entity.id});
  expect(first.project_id).toBe(second.project_id);
  expect((await call('GET','/api/projects/'+first.project_id)).body).toMatchObject({name:'General',entity_id:entity.id});
  expect((await call('POST','/api/project-budget',{project_id:first.project_id,amount:100,category:'Test'})).status).toBe(400);
  const project=(await call('POST','/api/projects',{name:'Separate project',entity_id:entity.id})).body;
  const parent=await add({project_id:project.id});
  expect(parent.project_id).toBe(project.id);
  expect((await add({parent_id:parent.id})).project_id).toBe(project.id);
});
