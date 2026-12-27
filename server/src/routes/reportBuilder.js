// HubSpot-style Custom Report Builder API routes.
//   GET    /api/report-builder/schema
//   POST   /api/report-builder/run   with drill: { group, split } for the records behind one bar (F-585)
//   POST   /api/report-builder/export.csv
//   GET    /api/report-builder/reports[?pinned=true|false&dashboard_id=id|__none__]
//   POST   /api/report-builder/reports
//   GET    /api/report-builder/reports/:id
//   PATCH  /api/report-builder/reports/:id
//   POST   /api/report-builder/reports/:id/duplicate
//   POST   /api/report-builder/reports/:id/run
//   DELETE /api/report-builder/reports/:id
//   GET    /api/report-builder/dashboards
//   POST   /api/report-builder/dashboards
//   GET    /api/report-builder/dashboards/:id
//   PATCH  /api/report-builder/dashboards/:id
//   POST   /api/report-builder/dashboards/:id/duplicate
//   DELETE /api/report-builder/dashboards/:id
//   POST   /api/report-builder/dashboards/:id/reports
//   PATCH  /api/report-builder/dashboards/:id/layout
//   DELETE /api/report-builder/dashboards/:id/reports/:reportId
import { badRequest } from '../domain/errors.js';
import { accessOf } from './records.js';
import {
  addReportToDashboard,
  createCustomDashboard,
  createCustomReport,
  deleteCustomDashboard,
  deleteCustomReport,
  duplicateCustomDashboard,
  duplicateCustomReport,
  getCustomDashboard,
  getCustomReport,
  getReportSchema,
  listCustomDashboards,
  listCustomReports,
  removeReportFromDashboard,
  setReadyMadeDashboards,
  runCustomReport,
  updateCustomDashboard,
  updateCustomReport,
  updateDashboardLayout,
} from '../domain/reportBuilder.js';

const csvCell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join('; ') : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

function resultToCsv(result) {
  if (result.mode === 'table') {
    const headers = result.columns.map((c) => c.label);
    const rows = [headers, ...result.rows.map((r) => result.columns.map((c) => r[c.key]))];
    return rows.map((row) => row.map(csvCell).join(',')).join('\n');
  }
  if (result.mode === 'kpi') {
    const rows = [['Metric', 'Value'], ['Total records', result.totals.totalRecords]];
    for (const m of result.metrics) rows.push([m.label, result.totals[m.key]]);
    return rows.map((row) => row.map(csvCell).join(',')).join('\n');
  }
  const dimLabel = result.groupBy?.label || 'Group';
  const headers = [dimLabel, ...result.series.map((s) => s.label)];
  if (result.mode === 'breakdown') headers.push('Total');
  const rows = [
    headers,
    ...result.rows.map((r) => {
      const cells = [r.dimension, ...result.series.map((s) => r[s.key])];
      if (result.mode === 'breakdown') cells.push(r.__total);
      return cells;
    }),
  ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

const drillOf = (body) => (body?.drill && typeof body.drill === 'object' ? body.drill : null);

export default async function reportBuilderRoutes(app, { db }) {
  app.get('/api/report-builder/schema', async (req) => {
    return getReportSchema(db, accessOf(req));
  });

  app.post('/api/report-builder/run', async (req) => {
    const access = accessOf(req);
    const objectType = String(req.body?.object_type || '');
    if (!objectType) throw badRequest('object_type is required');
    const entityId = req.body?.entity_id ? String(req.body.entity_id) : null;
    return runCustomReport(db, {
      objectType,
      config: req.body?.config || {},
      access,
      entityId,
      drill: drillOf(req.body),
    });
  });

  app.post('/api/report-builder/export.csv', async (req, reply) => {
    const access = accessOf(req);
    const objectType = String(req.body?.object_type || '');
    if (!objectType) throw badRequest('object_type is required');
    const entityId = req.body?.entity_id ? String(req.body.entity_id) : null;
    const name = String(req.body?.name || objectType).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'report';
    const result = await runCustomReport(db, {
      objectType,
      config: req.body?.config || {},
      access,
      entityId,
      maxRows: 5000,
    });
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${name}.csv"`);
    return resultToCsv(result);
  });

  app.get('/api/report-builder/reports', async (req) => {
    const pinned = req.query.pinned === 'true' ? true : req.query.pinned === 'false' ? false : null;
    const dashboardId = req.query.dashboard_id ? String(req.query.dashboard_id) : null;
    return listCustomReports(db, { access: accessOf(req), pinned, dashboardId });
  });

  app.post('/api/report-builder/reports', async (req, reply) => {
    const created = await createCustomReport(db, req.body || {}, { access: accessOf(req) });
    return reply.code(201).send(created);
  });

  app.get('/api/report-builder/reports/:id', async (req) => {
    return getCustomReport(db, req.params.id, { access: accessOf(req) });
  });

  app.patch('/api/report-builder/reports/:id', async (req) => {
    return updateCustomReport(db, req.params.id, req.body || {}, { access: accessOf(req) });
  });

  app.post('/api/report-builder/reports/:id/duplicate', async (req, reply) => {
    const created = await duplicateCustomReport(db, req.params.id, { access: accessOf(req) });
    return reply.code(201).send(created);
  });

  app.post('/api/report-builder/reports/:id/run', async (req) => {
    const access = accessOf(req);
    const report = await getCustomReport(db, req.params.id, { access });
    const entityId = req.body?.entity_id ? String(req.body.entity_id) : null;
    const config = req.body?.dateRangeOverride
      ? { ...report.config, dateRange: { ...(report.config?.dateRange || {}), ...req.body.dateRangeOverride } }
      : report.config;
    const result = await runCustomReport(db, {
      objectType: report.object_type,
      config,
      access,
      entityId,
      drill: drillOf(req.body),
    });
    return { report, result };
  });

  app.delete('/api/report-builder/reports/:id', async (req) => {
    return deleteCustomReport(db, req.params.id, { access: accessOf(req) });
  });

  // ---- Custom Dashboards ----

  app.put('/api/report-builder/ready-made', async (req) => {
    return setReadyMadeDashboards(db, req.body || {}, { access: accessOf(req) });
  });

  app.get('/api/report-builder/dashboards', async (req) => {
    return listCustomDashboards(db, { access: accessOf(req) });
  });

  app.post('/api/report-builder/dashboards', async (req, reply) => {
    const created = await createCustomDashboard(db, req.body || {}, { access: accessOf(req) });
    return reply.code(201).send(created);
  });

  app.get('/api/report-builder/dashboards/:id', async (req) => {
    return getCustomDashboard(db, req.params.id, { access: accessOf(req) });
  });

  app.patch('/api/report-builder/dashboards/:id', async (req) => {
    return updateCustomDashboard(db, req.params.id, req.body || {}, { access: accessOf(req) });
  });

  app.post('/api/report-builder/dashboards/:id/duplicate', async (req, reply) => {
    const created = await duplicateCustomDashboard(db, req.params.id, { access: accessOf(req) });
    return reply.code(201).send(created);
  });

  app.delete('/api/report-builder/dashboards/:id', async (req) => {
    return deleteCustomDashboard(db, req.params.id, { access: accessOf(req) });
  });

  app.post('/api/report-builder/dashboards/:id/reports', async (req) => {
    return addReportToDashboard(db, req.params.id, req.body || {}, { access: accessOf(req) });
  });

  app.patch('/api/report-builder/dashboards/:id/layout', async (req) => {
    return updateDashboardLayout(db, req.params.id, req.body || {}, { access: accessOf(req) });
  });

  app.delete('/api/report-builder/dashboards/:id/reports/:reportId', async (req) => {
    return removeReportFromDashboard(db, req.params.id, req.params.reportId, { access: accessOf(req) });
  });
}
