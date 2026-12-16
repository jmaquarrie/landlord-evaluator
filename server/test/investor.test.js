import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { today } from '../src/domain/ids.js';
import { retagProperties } from '../src/domain/freeagentMirror.js';
import { changesSince } from '../../src/state/changes.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX } from '../../src/lib/defaults.js';

let db, app;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const deal = (id) => ({
  id,
  address: id + ' Sample Street',
  askingPrice: 105000,
  purchasePrice: 100000,
  stage: 'Accepted',
  rent: 1200,
  arv: 175000,
  refurbCost: 15000,
  monthsToRefi: 6,
});
const call = async (method, url, payload, status = 200) => {
  const response = await app.inject({ method, url, payload });
  expect(response.statusCode, method + ' ' + url + ' ' + response.body.slice(0, 250)).toBe(status);
  return response.json();
};
const add = (kind, data) => call('POST', '/api/' + kind, data, 201);
const state = () => call('GET', '/api/state');
const post = (path, body, status) => call('POST', '/api/investor/' + path, body, status);
const edit = (path, body, status) => call('PATCH', '/api/' + path, body, status);
const template_id = 'tpl-brr-purchase-to-let-v1';
const start = (id, extra = {}, status) =>
  post(
    'start',
    {
      name: 'Project ' + id,
      deal_id: id,
      entity_id: 'company',
      template_id,
      ...extra,
    },
    status,
  );
const bought = {
  name: '12 Sample Street',
  entity_id: 'company',
  acquired_on: day(-2),
  purchase_price: 96000,
  status: 'refurb',
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({
    db,
    attachmentsDir: await mkdtemp(path.join(tmpdir(), 'nectar-investor-')),
    agent: { env: {}, notify: null, askAi: null },
    freeagent: null,
    statementAi: null,
    fetchImpl: async () => {
      throw Error('No external calls');
    },
  });
  await add('entities', {
    id: 'company',
    kind: 'ltd_company',
    name: 'Sample Homes Ltd',
    cash_balance: 90000,
    cash_balance_on: today(),
  });
  await add('entities', { id: 'other', kind: 'sole', name: 'Other buyer' });
  await add('contacts', { id: 'solicitor', name: 'Sample legal team' });
  await call('PUT', '/api/state', {
    deals: ['one', 'two', 'three', 'legacy', 'dropped', 'sync', 'lead']
      .map(deal)
      .map((d) => (d.id === 'dropped' ? { ...d, stage: 'Dropped' } : d)),
    assumptions: DEFAULT_ASSUMPTIONS,
    buyBox: DEFAULT_BUY_BOX,
    settings: { inactiveFrom: 'Offered' },
  });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('two browser tabs and background intake', () => {
  it('keeps a server price cut, merges local notes and rejects concurrent changes to the same field', async () => {
    const first = await state();
    const update = (changes) =>
      changesSince(first, { ...first, deals: first.deals.map((d) => (d.id === 'sync' ? { ...d, ...changes } : d)) });
    await edit('deals/sync', { data: { ...deal('sync'), askingPrice: 97000 } });
    const fresh = await edit('state', update({ notes: 'Viewing booked' }));
    expect(fresh.deals.find((d) => d.id === 'sync')).toMatchObject({ askingPrice: 97000, notes: 'Viewing booked' });
    await edit('state', update({ askingPrice: 101000, notes: 'Overwrite' }), 409);
    expect((await state()).deals.find((d) => d.id === 'sync').notes).toBe('Viewing booked');
    const settings = changesSince(first, { ...first, settings: { ...first.settings, investorProfile: 'Sample plan' } });
    expect((await edit('state', settings)).settings.investorProfile).toBe('Sample plan');
    await edit('state', { deals: [{ id: 'sync', edits: [{ key: 'propertyId', after: 'other' }] }], values: {} }, 400);
  });
  it('keeps a deal created after another tab opened, even when saving a deletion', async () => {
    const a = await state();
    await call('POST', '/api/import', { deals: [deal('new')] });
    const b = await edit('state', changesSince(a, { ...a, deals: a.deals.filter((d) => d.id !== 'sync') }));
    expect(b.deals.some((d) => d.id === 'sync')).toBe(false);
    expect(b.deals.some((d) => d.id === 'new')).toBe(true);
  });
});

describe('purchase hand-off', () => {
  it('checks stale inputs and rolls the entire project back when assignment fails', async () => {
    await start('one', { investment: { deal: { ...deal('one'), purchasePrice: 1 } } }, 409);
    await start('one', { team: { Solicitor: 'missing' } }, 404);
    await start('one', { start_on: '2026-02-31' }, 400);
    await start('dropped', {}, 400);
    expect(await call('GET', '/api/projects')).toEqual([]);
    expect(await call('GET', '/api/tasks')).toEqual([]);
    expect(await call('GET', '/api/project-budget')).toEqual([]);
    expect(await call('GET', '/api/record-links')).toEqual([]);
  });

  it('saves the agreed plan, team and budget once, keeps the original, then completes with the confirmed buyer', async () => {
    const before = await state();
    const { project, tasks } = await start('one', { team: { Solicitor: 'solicitor' } });
    expect(tasks.find((t) => t.data.key === 'completion').owner_contact_id).toBe('solicitor');
    expect(project.data.baseline.inputs.purchasePrice).toBe(100000);
    expect(project.data.baseline.assumptions.buyer.owners).toBeUndefined();
    expect((await call('GET', '/api/projects/' + project.id + '/budget')).totals.budget).toBe(15000);
    await start('one', {}, 409);
    await edit('projects/' + project.id, { entity_id: 'other' }, 400);
    const patched = await edit('projects/' + project.id, {
      data: { baseline: null, review: { lessons: 'Check access' } },
    });
    expect(patched.data.baseline).toEqual(project.data.baseline);
    const changed = await edit(
      'state',
      changesSince(before, {
        ...before,
        deals: before.deals.map((d) => (d.id === 'one' ? { ...d, purchasePrice: 90000 } : d)),
      }),
    );
    expect(changed.deals.find((d) => d.id === 'one')).toMatchObject({ buyerId: 'company', projectId: project.id });
    expect((await call('GET', '/api/projects/' + project.id)).data.baseline.inputs.purchasePrice).toBe(100000);
    await edit('state', changesSince(changed, { ...changed, deals: changed.deals.filter((d) => d.id !== 'one') }), 409);
    for (const patch of [{ entity_id: 'other' }, { acquired_on: null }, { acquired_on: day(1) }, { purchase_price: 0 }])
      await post('complete', { dealId: 'one', property: { ...bought, ...patch } }, 400);
    expect(await call('GET', '/api/properties')).toHaveLength(0);
    const f = await call('GET', '/api/investor?entity_id=company');
    expect(f.forecasts[0].committed).toBeCloseTo(project.data.baseline.brr.cashIn);
    const p = await post('complete', { dealId: 'one', projectId: project.id, property: bought });
    await post('complete', { dealId: 'one', property: bought }, 409);
    expect((await state()).deals.find((d) => d.id === 'one')).toMatchObject({ propertyId: p.id, stage: 'Refurb' });
    const activity = await call('GET', '/api/investor/history/' + p.id);
    expect(activity.team).toContainEqual(expect.objectContaining({ role: 'Solicitor', id: 'solicitor' }));
    expect(activity.projects[0].id).toBe(project.id);
    expect(activity.deals[0].id).toBe('one');
    const done = await call('GET', '/api/tasks/' + project.id + ':completion');
    expect(done.done_at.slice(0, 10)).toBe(bought.acquired_on);
    await edit('tasks/' + project.id + ':refi-complete', { done_at: today() });
    await edit('tasks/' + project.id + ':refi-complete', { done_at: null });
    expect((await state()).deals.find((d) => d.id === 'one').stage).toBe('Refinanced');
    expect((await call('GET', '/api/audit?record_id=' + project.id)).some((r) => r.action === 'create_tasks')).toBe(
      true,
    );
  });

  it('links an existing portfolio entry or a legacy project without creating duplicates', async () => {
    const p = await post('complete', { dealId: 'two', property: { ...bought, name: 'Second home' } });
    const { project, tasks } = await start('two', { property_id: p.id, team: { Solicitor: 'solicitor' } });
    expect(project.property_id).toBe(p.id);
    expect(tasks.find((t) => t.data.key === 'completion').done_at.slice(0, 10)).toBe(bought.acquired_on);
    await post('complete', { dealId: 'three', property_id: p.id, entity_id: 'company' }, 409);
    const prop = await add('properties', { ...bought, name: 'Existing home' });
    const j = await add('projects', { name: 'Legacy', entity_id: 'company', deal_id: 'legacy' });
    await edit('deals/legacy', { data: { ...deal('legacy'), propertyId: prop.id } });
    expect((await state()).deals.find((d) => d.id === 'legacy').needsPropertyLink).toBe(true);
    await post('complete', { dealId: 'legacy', entity_id: 'company', projectId: j.id, property_id: prop.id });
    expect((await call('GET', '/api/projects/' + j.id)).property_id).toBe(prop.id);
    expect((await state()).deals.find((d) => d.id === 'legacy').needsPropertyLink).toBeUndefined();
    expect(await call('GET', '/api/properties')).toHaveLength(3);
  });

  it('allocates only a matching mirror line, confirms refunds, and clears a changed mapping', async () => {
    const p = await add('properties', { ...bought, name: 'Refurb house' });
    const j = await add('projects', { name: 'Kitchen', entity_id: 'company', property_id: p.id });
    const other = await add('projects', { name: 'Other', entity_id: 'other' });
    const base = { property_id: p.id, date: today(), category: 'Kitchen', amount: -8000 };
    const local = await add('ledger', base);
    await call('POST', '/api/ledger', { ...base, source: 'freeagent' }, 400);
    await call('POST', '/api/ledger', { ...base, project_id: other.id }, 400);
    await db.query(
      `INSERT INTO ledger_lines
        (id,entity_id,property_id,date,amount,category,source,external_target)
      VALUES ('cost','company',$1,$2,-2000,'Kitchen','freeagent','old'),
        ('rebate','company',$1,$2,450,'Kitchen','freeagent','old')`,
      [p.id, today()],
    );
    const assign = (line, extra = {}, status) => post('allocate', { project: j.id, line, ...extra }, status);
    await assign(local.id, {}, 400);
    await assign('cost', { project: other.id }, 400);
    await assign('cost');
    await assign('cost', {}, 400);
    await assign('rebate', {}, 400);
    await assign('rebate', { refund: true });
    const budget = () => call('GET', '/api/projects/' + j.id + '/budget');
    expect((await budget()).totals.actual).toBe(1550);
    await edit('ledger/cost', { amount: -1 }, 400);
    await call('DELETE', '/api/ledger/cost', null, 400);
    await assign('rebate', { remove: true });
    expect((await budget()).totals.actual).toBe(2000);
    await retagProperties(db, 'company');
    expect((await budget()).totals.actual).toBe(0);
    expect((await call('GET', '/api/ledger/cost')).project_id).toBeNull();
  });
});
