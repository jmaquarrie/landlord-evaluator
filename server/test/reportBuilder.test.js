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

  it('gives the records behind one bar, area or figure, with the report’s own columns (F-585)', async () => {
    const run = async (object_type, config, drill) => {
      const res = await inject('POST', '/api/report-builder/run', { object_type, config, drill });
      expect(res.statusCode, res.body).toBe(200);
      return JSON.parse(res.body);
    };
    const count = [{ field: 'id', agg: 'count' }];
    const split = { chartType: 'stacked_bar', groupBy: 'entity.name', breakDownBy: 'custom.epc', metrics: count, columns: ['name', 'purchase_price'] };
    const one = await run('properties', split, { group: 'Alpha Ltd', split: 'C' });
    expect(one.mode).toBe('table');
    expect(one.columns.map((c) => c.key)).toEqual(['name', 'purchase_price']);
    expect(one.rows).toEqual([{ __id: 'p1', name: '10 Oak Road', purchase_price: 200000 }]);
    expect((await run('properties', split, { group: 'Alpha Ltd', split: 'D' })).rows).toEqual([]);
    expect((await run('properties', split, {})).totals.totalRecords).toBe(2);

    // Every bar opens as many records as it says, dates and empty groups included.
    for (const [type, config] of [
      ['ledger', { chartType: 'area', groupBy: 'date', dateBucket: 'month', metrics: count }],
      ['ledger', { chartType: 'bar', groupBy: 'date', dateBucket: 'quarter', metrics: count }],
      ['deals', { chartType: 'donut', groupBy: 'property_id', breakDownBy: 'stage', metrics: count }],
      ['contacts', { chartType: 'hbar', groupBy: 'trades', metrics: count }],
      ['deals', { chartType: 'bar', groupBy: 'sample', metrics: count }],
    ]) {
      const chart = await run(type, config);
      expect(chart.rows.length).toBeGreaterThan(0);
      for (const row of chart.rows) expect([type, row.dimension, (await run(type, config, { group: row.dimension })).rows.length]).toEqual([type, row.dimension, row.metric_0]);
    }

    const saved = JSON.parse((await inject('POST', '/api/report-builder/reports', { name: 'Behind', object_type: 'properties', config: split })).body);
    const res = JSON.parse((await inject('POST', `/api/report-builder/reports/${saved.id}/run`, { drill: { group: 'Beta Holdings' } })).body);
    expect(res.result.rows.map((r) => r.__id)).toEqual(['p2']);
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

  it('the rent roll starter report finds current and rolling tenancies', async () => {
    const { templates } = JSON.parse((await inject('GET', '/api/report-builder/schema')).body);
    const { config, object_type } = templates.find((t) => t.id === 'tpl-rent-roll-by-property');
    const before = JSON.parse((await inject('POST', '/api/report-builder/run', { object_type, config })).body).totals.metric_0;
    const [{ id: property_id }] = JSON.parse((await inject('GET', '/api/properties')).body);
    for (const [status, rent] of [['current', 700], ['periodic', 50], ['ended', 9000]]) {
      expect((await inject('POST', '/api/tenancies', { property_id, tenants: ['Sample Tenant'], status, start_on: '2025-01-01', rent, rent_frequency: 'monthly' })).statusCode).toBeLessThan(300);
    }
    expect(JSON.parse((await inject('POST', '/api/report-builder/run', { object_type, config })).body).totals.metric_0 - before).toBe(750);
  });

  it('counts FreeAgent lines only for a connected entity, like every other finance report', async () => {
    const total = async () => {
      const res = await inject('POST', '/api/report-builder/run', { object_type: 'ledger', config: { chartType: 'kpi', metrics: [{ agg: 'sum', field: 'amount' }] } });
      expect(res.statusCode).toBe(200);
      return Number(res.json().totals.metric_0);
    };
    const before = await total();
    await db.query("INSERT INTO freeagent_connections (entity_id, access_token, refresh_token, expires_at) VALUES ('e1', 'x', 'x', now())");
    await db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source, description) VALUES ('fa1', 'e1', 'p1', '2026-06-02', 1200, 'Rent', 'revenue', 'freeagent', 'June rent')");
    expect(before).toBe(1850);
    expect(await total()).toBe(2150);
    await db.query("DELETE FROM ledger_lines WHERE id = 'fa1'");
    await db.query('DELETE FROM freeagent_connections');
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

  it('supports HubSpot-style custom dashboards CRUD, layout, duplicate, filtering, date override, and member scoping', async () => {
    // Create two dashboards; making B default must unset A.
    const dARes = await inject('POST', '/api/report-builder/dashboards', {
      name: 'Acquisitions',
      description: 'Deal pipeline tracking',
      is_default: true,
    });
    expect(dARes.statusCode).toBe(201);
    const dA = JSON.parse(dARes.body);
    expect(dA.is_default).toBe(true);

    const dBRes = await inject('POST', '/api/report-builder/dashboards', {
      name: 'Portfolio Ops',
      description: 'Properties & tasks',
      is_default: true,
      owner_only: false,
    });
    expect(dBRes.statusCode).toBe(201);
    const dB = JSON.parse(dBRes.body);
    expect(dB.is_default).toBe(true);

    const list1 = JSON.parse((await inject('GET', '/api/report-builder/dashboards')).body);
    expect(list1.find((d) => d.id === dA.id).is_default).toBe(false);
    expect(list1.find((d) => d.id === dB.id).is_default).toBe(true);

    // Rename dashboard A
    const renameRes = await inject('PATCH', `/api/report-builder/dashboards/${dA.id}`, {
      name: 'Acquisitions & Sourcing',
      description: 'Renamed description',
    });
    expect(renameRes.statusCode).toBe(200);
    const renamed = JSON.parse(renameRes.body);
    expect(renamed.name).toBe('Acquisitions & Sourcing');
    expect(renamed.description).toBe('Renamed description');

    // Create a shared (properties) report assigned directly to dashboard B via dashboard_ids
    const repPropsRes = await inject('POST', '/api/report-builder/reports', {
      name: 'Properties by entity',
      object_type: 'properties',
      dashboard_ids: [dB.id],
      config: { chartType: 'bar', groupBy: 'entity.name', metrics: [{ field: 'id', agg: 'count' }], dateRange: { preset: 'all_time', field: 'acquired_on' } },
    });
    expect(repPropsRes.statusCode).toBe(201);
    const repProps = JSON.parse(repPropsRes.body);
    expect(repProps.dashboards.map((d) => d.id)).toEqual([dB.id]);

    // Create an owner-only (deals) report without any dashboard initially
    const repDealsRes = await inject('POST', '/api/report-builder/reports', {
      name: 'Deals by strategy',
      object_type: 'deals',
      config: { chartType: 'donut', groupBy: 'strategy', metrics: [{ field: 'asking_price', agg: 'sum' }] },
    });
    expect(repDealsRes.statusCode).toBe(201);
    const repDeals = JSON.parse(repDealsRes.body);
    expect(repDeals.dashboards).toEqual([]);

    // Filter reports by dashboard_id and __none__
    const onB = JSON.parse((await inject('GET', `/api/report-builder/reports?dashboard_id=${dB.id}`)).body);
    expect(onB.some((r) => r.id === repProps.id)).toBe(true);
    expect(onB.some((r) => r.id === repDeals.id)).toBe(false);

    const unassigned = JSON.parse((await inject('GET', '/api/report-builder/reports?dashboard_id=__none__')).body);
    expect(unassigned.some((r) => r.id === repDeals.id)).toBe(true);
    expect(unassigned.some((r) => r.id === repProps.id)).toBe(false);

    // Attach deals report to dashboard B via POST /:id/reports
    const attachRes = await inject('POST', `/api/report-builder/dashboards/${dB.id}/reports`, {
      report_id: repDeals.id,
      width: 1,
    });
    expect(attachRes.statusCode).toBe(200);
    expect(JSON.parse(attachRes.body).reports.length).toBe(2);

    // Reorder and resize tiles on dashboard B
    const layoutRes = await inject('PATCH', `/api/report-builder/dashboards/${dB.id}/layout`, {
      items: [
        { report_id: repDeals.id, position: 0, width: 2 },
        { report_id: repProps.id, position: 1, width: 1, grid_size: {columns:4,rows:5} },
      ],
    });
    expect(layoutRes.statusCode).toBe(200);
    const laidOut = JSON.parse(layoutRes.body);
    expect(laidOut.reports.map((r) => r.id)).toEqual([repDeals.id, repProps.id]);
    expect(laidOut.reports[0].width).toBe(2);
    expect(laidOut.reports[1].width).toBe(1);
    expect(laidOut.reports[1].grid_size).toEqual({columns:4,rows:5});

    // Run report with dateRangeOverride (must preserve original dateRange.field)
    const runOverride = await inject('POST', `/api/report-builder/reports/${repProps.id}/run`, {
      dateRangeOverride: { preset: 'this_year' },
    });
    expect(runOverride.statusCode).toBe(200);
    const roBody = JSON.parse(runOverride.body);
    expect(roBody.result.config.dateRange.field).toBe('acquired_on');
    expect(roBody.result.config.dateRange.preset).toBe('this_year');

    // Duplicate dashboard B
    const dupDashRes = await inject('POST', `/api/report-builder/dashboards/${dB.id}/duplicate`, {});
    expect(dupDashRes.statusCode).toBe(201);
    const dupDash = JSON.parse(dupDashRes.body);
    expect(dupDash.name).toBe('Portfolio Ops (copy)');
    expect(dupDash.is_default).toBe(false);
    expect(dupDash.reports.map((r) => r.id)).toEqual([repDeals.id, repProps.id]);
    expect(dupDash.reports[0].width).toBe(2);

    // Member access checks (u-mem / mem-tok already created above with read access to e1)
    const memCreate = await app.inject({
      method: 'POST',
      url: '/api/report-builder/dashboards',
      headers: { authorization: 'Bearer mem-tok' },
      payload: { name: 'Forbidden dash' },
    });
    expect(memCreate.statusCode).toBe(403);

    const memDashList = JSON.parse((await app.inject({
      method: 'GET',
      url: '/api/report-builder/dashboards',
      headers: { authorization: 'Bearer mem-tok' },
    })).body);
    const memB = memDashList.find((d) => d.id === dB.id);
    expect(memB).toBeTruthy();
    expect(memB.report_count).toBe(1); // Only sees properties report, not owner-only deals report

    const memBDetail = JSON.parse((await app.inject({
      method: 'GET',
      url: `/api/report-builder/dashboards/${dB.id}`,
      headers: { authorization: 'Bearer mem-tok' },
    })).body);
    expect(memBDetail.reports.map((r) => r.id)).toEqual([repProps.id]);

    // Remove report from dashboard B — underlying report must survive
    const rmRes = await inject('DELETE', `/api/report-builder/dashboards/${dB.id}/reports/${repDeals.id}`);
    expect(rmRes.statusCode).toBe(200);
    expect(JSON.parse(rmRes.body).reports.map((r) => r.id)).toEqual([repProps.id]);
    expect((await inject('GET', `/api/report-builder/reports/${repDeals.id}`)).statusCode).toBe(200);

    // Delete dashboard B — underlying properties report must survive
    const delDashB = await inject('DELETE', `/api/report-builder/dashboards/${dB.id}`);
    expect(delDashB.statusCode).toBe(200);
    expect((await inject('GET', `/api/report-builder/reports/${repProps.id}`)).statusCode).toBe(200);

    // Clean up test fixtures
    await inject('DELETE', `/api/report-builder/dashboards/${dA.id}`);
    await inject('DELETE', `/api/report-builder/dashboards/${dupDash.id}`);
    await inject('DELETE', `/api/report-builder/reports/${repProps.id}`);
    await inject('DELETE', `/api/report-builder/reports/${repDeals.id}`);
  });

  it('holds ready-made reports on a dashboard beside your own', async () => {
    const send = async (method, url, payload) => { const res = await inject(method, `/api/report-builder${url}`, payload); return { status: res.statusCode, body: JSON.parse(res.body) }; };
    const own = (await send('POST', '/reports', { name: 'Mine', object_type: 'properties', config: { chartType: 'kpi' } })).body;
    const dash = (await send('POST', '/dashboards', { name: 'Mixed', report_ids: ['finance:figures', own.id, 'finance:nothing'] })).body;
    expect(dash.reports.map((r) => [r.id, r.name, Boolean(r.ready_made)])).toEqual([['finance:figures', 'Finance figures', true], [own.id, 'Mine', false]]);
    const url = `/dashboards/${dash.id}`;

    // Added one at a time, by ticking several, and from the library
    expect((await send('POST', `${url}/reports`, { report_id: 'finance:pnl/figures', width: 2 })).body.reports.at(-1)).toMatchObject({ id: 'finance:pnl/figures', width: 2, position: 2 });
    expect((await send('POST', `${url}/reports`, { report_id: 'finance:pnl/nothing' })).status).toBe(404);
    expect((await send('PATCH', `${url}/layout`, { report_ids: ['finance:pnl/figures', own.id, 'dashboard:pipeline'] })).body.report_ids).toEqual([own.id, 'finance:pnl/figures', 'dashboard:pipeline']);
    expect((await send('PUT', '/ready-made', { report_id: 'finance:costs', dashboard_ids: [dash.id, 'gone'] })).body.dashboard_ids).toEqual([dash.id]);
    expect((await send('PUT', '/ready-made', { report_id: 'made-up', dashboard_ids: [] })).status).toBe(400);

    // Moved, copied, taken off
    const moved = (await send('PATCH', `${url}/layout`, { items: ['finance:costs', own.id, 'finance:pnl/figures', 'dashboard:pipeline'].map((id, i) => ({ report_id: id, position: i, width: 1 })) })).body;
    expect(moved.report_ids).toEqual(['finance:costs', own.id, 'finance:pnl/figures', 'dashboard:pipeline']);
    const copy = (await send('POST', `${url}/duplicate`, {})).body;
    expect(copy.report_ids).toEqual(moved.report_ids);
    expect((await send('DELETE', `${url}/reports/${encodeURIComponent('finance:pnl/figures')}`)).body.report_ids).toEqual(['finance:costs', own.id, 'dashboard:pipeline']);
    expect((await send('GET', '/dashboards')).body.find((d) => d.id === dash.id).report_count).toBe(3);

    // Deleting your own still takes it off; the ready-made ones stay
    await send('DELETE', `/reports/${own.id}`);
    expect((await send('GET', url)).body.report_ids).toEqual(['finance:costs', 'dashboard:pipeline']);
    for (const d of [dash, copy]) await send('DELETE', `/dashboards/${d.id}`);
  });

  it('starts a new dashboard with four reports, and uses the ones you have next time', async () => {
    const make = async (name) => JSON.parse((await inject('POST', '/api/report-builder/dashboards', { name, starter: true })).body);
    const first = await make('First');
    expect(first.reports.map((r) => r.name)).toEqual(['Rent roll by property', 'Deals by stage', 'Loan balance by lender', 'Late tasks']);
    const second = await make('Second');
    expect(second.reports.map((r) => r.id)).toEqual(first.reports.map((r) => r.id));
    for (const d of [first, second]) await inject('DELETE', `/api/report-builder/dashboards/${d.id}`);
    for (const r of first.reports) await inject('DELETE', `/api/report-builder/reports/${r.id}`);
  });

  it('finds dates that have passed, whichever day it is run', async () => {
    const names = async (filters) => JSON.parse((await inject('POST', '/api/report-builder/run', { object_type: 'tasks', config: { chartType: 'table', columns: ['name'], filters } })).body).rows.map((r) => r.name);
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const project = (await db.query("INSERT INTO projects (id, entity_id, name) SELECT 'late-p', id, 'Late' FROM entities LIMIT 1 RETURNING id")).rows[0].id;
    for (const [id, due] of [['late-a', day(-3)], ['late-b', day(3)], ['late-c', null]]) await db.query('INSERT INTO tasks (id, project_id, name, due_on) VALUES ($1, $2, $1, $3)', [id, project, due]);
    const found = await names([{ field: 'due_on', op: 'has_passed' }]);
    expect(found).toContain('late-a');
    expect(found).not.toContain('late-b');
    expect(found).not.toContain('late-c');
    await db.query("DELETE FROM tasks WHERE project_id = 'late-p'");
    await db.query("DELETE FROM projects WHERE id = 'late-p'");
  });
});
