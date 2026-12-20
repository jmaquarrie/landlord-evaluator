import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { REPORT_OBJECTS } from '../src/domain/reportBuilder.js';

const API_TOKEN = 'test-report-builder-token';

describe('Custom Report Builder', () => {
  let db;
  let app;
  let dir;

  const inject = (method, url, payload, headers = {}) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${API_TOKEN}`, ...headers },
      ...(payload !== undefined ? { payload } : {}),
    });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-rb-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: dir, apiToken: API_TOKEN, runRecipes: false });

    // Seed sample entities, properties, deals, contacts, companies, ledger, tasks, custom field
    await db.query(`INSERT INTO entities (id, name, kind, color) VALUES ('e1', 'Alpha Ltd', 'ltd_company', '#0F8A6C'), ('e2', 'Beta Holdings', 'ltd_company', '#3B82F6')`);
    await db.query(`INSERT INTO properties (id, entity_id, name, postcode, status, strategy, purchase_price, acquired_on, custom)
      VALUES ('p1', 'e1', '10 Oak Road', 'M1 1AA', 'let', 'single_let', 200000, '2025-05-01', '{"epc":"C","units":2}'),
             ('p2', 'e2', '22 Pine Close', 'B1 2BB', 'refurb', 'hmo', 150000, '2026-01-15', '{"epc":"D","units":1}')`);
    await db.query(`INSERT INTO deals (id, entity_id, property_id, stage, data)
      VALUES ('d1', 'e1', 'p1', 'Offer', '{"address":"10 Oak Road","strategy":"BRR","askingPrice":210000,"purchasePrice":200000,"score":82,"sample":false}'),
             ('d2', 'e1', NULL, 'Lead', '{"address":"14 Elm Ave","strategy":"Flip","askingPrice":180000,"score":65,"sample":false}'),
             ('d3', 'e2', NULL, 'Refinanced', '{"address":"22 Pine Close","strategy":"BTL","askingPrice":160000,"purchasePrice":150000,"score":90,"sample":false}')`);
    await db.query(`INSERT INTO field_definitions (id, record_type, key, label, type, options, required, position, archived, starred)
      VALUES ('fd1', 'property', 'epc', 'EPC Rating', 'select', '["A","B","C","D"]', false, 0, false, false),
             ('fd2', 'property', 'units', 'Units', 'number', '[]', false, 1, false, false)`);
    await db.query(`INSERT INTO companies (id, name, kind) VALUES ('co1', 'North Build Ltd', 'contractor')`);
    await db.query(`INSERT INTO contacts (id, name, kind, company_id, email, trades)
      VALUES ('c1', 'Sam Taylor', 'contractor', 'co1', 'sam@example.test', ARRAY['plumbing','heating'])`);
    await db.query(`INSERT INTO projects (id, entity_id, property_id, name, stage) VALUES ('pr1', 'e1', 'p1', 'Oak Refurb', 'active')`);
    await db.query(`INSERT INTO tasks (id, project_id, name, stage, work_state, priority, due_on)
      VALUES ('t1', 'pr1', 'Fix boiler', 'doing', 'active', 'high', '2026-12-22'),
             ('t2', 'pr1', 'Paint hall', 'todo', 'todo', 'low', '2026-12-28')`);
    await db.query(`INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source, description)
      VALUES ('l1', 'e1', 'p1', '2026-06-01', 1200, 'Rent', 'revenue', 'manual', 'June rent'),
             ('l2', 'e1', 'p1', '2026-06-05', -300, 'Repairs', 'revenue', 'manual', 'Boiler service'),
             ('l3', 'e2', 'p2', '2026-07-01', 950, 'Rent', 'revenue', 'manual', 'July rent')`);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('returns schema for all object types including custom fields and associations', async () => {
    const res = await inject('GET', '/api/report-builder/schema');
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.objects.length).toBe(Object.keys(REPORT_OBJECTS).length);
    const props = body.objects.find((o) => o.id === 'properties');
    expect(props.fields.some((f) => f.key === 'custom.epc' && f.source === 'custom')).toBe(true);
    expect(props.fields.some((f) => f.key === 'entity.name' && f.source === 'associated')).toBe(true);
    expect(body.templates.length).toBeGreaterThanOrEqual(10);
  });

  it('runs table and aggregate queries cleanly across every single object type', async () => {
    for (const objectId of Object.keys(REPORT_OBJECTS)) {
      const aggRes = await inject('POST', '/api/report-builder/run', {
        object_type: objectId,
        config: { chartType: 'bar', metrics: [{ field: 'id', agg: 'count' }] },
      });
      expect(aggRes.statusCode, `${objectId} aggregate failed: ${aggRes.body}`).toBe(200);

      const tblRes = await inject('POST', '/api/report-builder/run', {
        object_type: objectId,
        config: { chartType: 'table', limit: 10 },
      });
      expect(tblRes.statusCode, `${objectId} table failed: ${tblRes.body}`).toBe(200);
    }
  });

  it('executes cross-object joins, custom fields, filters, breakdowns, and date bucketing', async () => {
    const res = await inject('POST', '/api/report-builder/run', {
      object_type: 'properties',
      config: {
        chartType: 'stacked_bar',
        groupBy: 'entity.name',
        breakDownBy: 'custom.epc',
        metrics: [
          { field: 'purchase_price', agg: 'sum', label: 'Purchase value' },
          { field: 'custom.units', agg: 'sum', label: 'Total units' },
        ],
        filters: [{ field: 'purchase_price', op: 'gte', value: 100000 }],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.mode).toBe('breakdown');
    expect(body.totals.totalRecords).toBe(2);
    expect(body.totals.metric_0).toBe(350000);
    expect(body.totals.metric_1).toBe(3);
    expect(body.series.map((s) => s.key).sort()).toEqual(['C', 'D']);

    const dealRes = await inject('POST', '/api/report-builder/run', {
      object_type: 'deals',
      config: {
        chartType: 'donut',
        groupBy: 'strategy',
        metrics: [{ field: 'asking_price', agg: 'sum' }],
        filters: [{ field: 'sample', op: 'is_false' }],
      },
    });
    expect(dealRes.statusCode).toBe(200);
    const deals = JSON.parse(dealRes.body);
    expect(deals.totals.metric_0).toBe(550000);
    expect(deals.rows.find((r) => r.dimension === 'BRR').metric_0).toBe(210000);

    const ledgerRes = await inject('POST', '/api/report-builder/run', {
      object_type: 'ledger',
      config: {
        chartType: 'area',
        groupBy: 'date',
        dateBucket: 'month',
        metrics: [{ field: 'amount', agg: 'sum' }],
        dateRange: { preset: 'custom', field: 'date', from: '2026-06-01', to: '2026-07-31' },
        sortBy: 'dimension',
        sortDir: 'asc',
      },
    });
    expect(ledgerRes.statusCode).toBe(200);
    const led = JSON.parse(ledgerRes.body);
    expect(led.rows).toEqual([
      { dimension: '2026-06', metric_0: 900 },
      { dimension: '2026-07', metric_0: 950 },
    ]);
  });

  it('supports CRUD, duplicate, dashboard pinning, CSV export, and member scoping', async () => {
    const createRes = await inject('POST', '/api/report-builder/reports', {
      name: 'Pipeline by stage',
      description: 'Active deals',
      object_type: 'deals',
      pinned_to_dashboard: true,
      config: { chartType: 'bar', groupBy: 'stage', metrics: [{ field: 'id', agg: 'count' }] },
    });
    expect(createRes.statusCode).toBe(201);
    const created = JSON.parse(createRes.body);
    expect(created.owner_only).toBe(true);

    const pinnedRes = await inject('GET', '/api/report-builder/reports?pinned=true');
    expect(pinnedRes.statusCode).toBe(200);
    expect(JSON.parse(pinnedRes.body).some((r) => r.id === created.id)).toBe(true);

    const runSaved = await inject('POST', `/api/report-builder/reports/${created.id}/run`, {});
    expect(runSaved.statusCode).toBe(200);
    expect(JSON.parse(runSaved.body).result.totals.totalRecords).toBe(3);

    const dupRes = await inject('POST', `/api/report-builder/reports/${created.id}/duplicate`, {});
    expect(dupRes.statusCode).toBe(201);
    const dup = JSON.parse(dupRes.body);
    expect(dup.name).toBe('Pipeline by stage (copy)');
    expect(dup.pinned_to_dashboard).toBe(false);

    const patchRes = await inject('PATCH', `/api/report-builder/reports/${created.id}`, {
      name: 'Pipeline stages',
      pinned_to_dashboard: false,
    });
    expect(patchRes.statusCode).toBe(200);
    expect(JSON.parse(patchRes.body).name).toBe('Pipeline stages');

    const csvRes = await inject('POST', '/api/report-builder/export.csv', {
      name: 'contacts-list',
      object_type: 'contacts',
      config: { chartType: 'table', columns: ['name', 'company.name', 'email'] },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('North Build Ltd');

    // Member access scoping: create member with read access ONLY to e1
    await db.query(`INSERT INTO users (id, email, name, role, password_hash) VALUES ('u-mem', 'mem@example.test', 'Member', 'member', 'x')`);
    await db.query(`INSERT INTO user_entity_access (user_id, entity_id, level) VALUES ('u-mem', 'e1', 'read')`);
    await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (encode(sha256('mem-tok'::bytea), 'hex'), 'u-mem', now() + interval '1 day')`);

    const memSchema = await app.inject({ method: 'GET', url: '/api/report-builder/schema', headers: { authorization: 'Bearer mem-tok' } });
    expect(memSchema.statusCode).toBe(200);
    expect(JSON.parse(memSchema.body).objects.some((o) => o.id === 'deals')).toBe(false);

    const memProps = await app.inject({
      method: 'POST',
      url: '/api/report-builder/run',
      headers: { authorization: 'Bearer mem-tok' },
      payload: { object_type: 'properties', config: { chartType: 'table', columns: ['name'] } },
    });
    expect(memProps.statusCode).toBe(200);
    const mp = JSON.parse(memProps.body);
    expect(mp.totals.totalRecords).toBe(1);
    expect(mp.rows[0].name).toBe('10 Oak Road');

    const del1 = await inject('DELETE', `/api/report-builder/reports/${created.id}`);
    const del2 = await inject('DELETE', `/api/report-builder/reports/${dup.id}`);
    expect(del1.statusCode).toBe(200);
    expect(del2.statusCode).toBe(200);
  });
});
