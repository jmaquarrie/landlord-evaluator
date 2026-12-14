import { createRecord, deleteRecord, getRecord, listRecords, resource, transferProperty, updateRecord } from '../domain/records.js';
import { incomeTaxSplit, lookThrough, validateShares } from '../domain/ownership.js';
import { scheduleTemplate } from '../domain/projects.js';
import { badRequest, notFound } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import { today } from '../domain/ids.js';
import { refreshEntity } from '../domain/companiesHouse.js';
import { budgetVsActual } from '../domain/budgets.js';
import { setting } from '../domain/settings.js';

import { FULL_ACCESS, assertCan, requireOwner } from '../domain/access.js';

export const accessOf = (req) => req.access || FULL_ACCESS;
export const actorOf = (req) => accessOf(req).actor;

export default async function recordRoutes(app, { db, companiesHouseKey = process.env.COMPANIES_HOUSE_API_KEY, fetchImpl }) {
  // Company filing dates from Companies House, for one entity or (owner) every company.
  app.post('/api/entities/:id/companies-house', async (req) => {
    const access = accessOf(req);
    const entity = await getRecord(db, 'entities', req.params.id, { access });
    await assertCan(db, resource('entities'), access, entity, 'write');
    return refreshEntity(db, entity, { key: companiesHouseKey, fetchImpl, actor: actorOf(req) });
  });
  app.post('/api/companies-house/refresh', async (req) => {
    requireOwner(accessOf(req));
    const { rows } = await db.query("SELECT * FROM entities WHERE company_number IS NOT NULL AND company_number <> '' AND archived_at IS NULL");
    const results = [];
    for (const e of rows) {
      try {
        const r = await refreshEntity(db, e, { key: companiesHouseKey, fetchImpl, actor: actorOf(req) });
        results.push({ id: e.id, name: e.name, ok: true, accounts_due: r.entity.accounts_due, confirmation_due: r.entity.confirmation_due });
      } catch (err) {
        results.push({ id: e.id, name: e.name, ok: false, error: err.message });
      }
    }
    return results;
  });
  // Budget vs actual for a project: budget lines vs ledger lines tagged with the project.
  app.get('/api/projects/:id/budget', async (req) => {
    const access = accessOf(req);
    const project = await getRecord(db, 'projects', req.params.id, { access });
    const budget = (await db.query('SELECT * FROM project_budget_lines WHERE project_id = $1 ORDER BY position, created_at', [project.id])).rows;
    const ledger = (await db.query('SELECT * FROM ledger_lines WHERE project_id = $1 ORDER BY date', [project.id])).rows
      .filter((l) => access.isOwner || access.read.has(l.entity_id));
    return { project_id: project.id, budget, ledger, ...budgetVsActual(budget, ledger, (await setting(db, 'project_budget')) || {}) };
  });
  app.get('/api/companies-house/config', async () => ({ available: Boolean(companiesHouseKey) }));

  // Ownership view: shares in force, tax split and look-through for an entity on a date.
  app.get('/api/entities/:id/ownership', async (req) => {
    const at = req.query.at || today();
    const entity = await getRecord(db, 'entities', req.params.id, { access: accessOf(req) });
    const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = $1', [entity.id])).rows;
    return {
      at,
      entity,
      problems: validateShares(shares, at),
      lookThrough: lookThrough(shares, at),
      incomeTaxSplit: incomeTaxSplit(entity, shares, at),
    };
  });

  app.post('/api/properties/:id/transfer', async (req) =>
    transferProperty(db, req.params.id, req.body || {}, { access: accessOf(req) }));

  // Start a project from a specific template version: creates the project and its dated tasks.
  app.post('/api/projects/from-template', async (req, reply) => {
    const { template_id, name, start_on = today(), entity_id, property_id, deal_id } = req.body || {};
    if (!template_id || !name) throw badRequest('template_id and name are required');
    const tpl = (await db.query('SELECT * FROM templates WHERE id = $1', [template_id])).rows[0];
    if (!tpl) throw notFound(`Template ${template_id} not found`);
    const planned = scheduleTemplate(tpl.body, start_on);
    const project = await createRecord(db, 'projects', {
      name,
      template_id,
      entity_id,
      property_id,
      deal_id,
      stage: tpl.body.stages?.[0]?.name ?? null,
      data: { startOn: start_on },
    }, { access: accessOf(req) });
    const idFor = (key) => `${project.id}:${key}`;
    for (const t of planned) {
      await db.query(
        `INSERT INTO tasks (id, project_id, name, stage, depends_on, offset_days, due_on, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [idFor(t.key), project.id, t.name, t.stage, (t.dependsOn || []).map(idFor), t.offsetDays || 0, t.dueOn,
          JSON.stringify({ key: t.key, owner: t.owner ?? null, evidence: t.evidence ?? [] })],
      );
    }
    await audit(db, { actor: actorOf(req), action: 'create_tasks', recordType: 'projects', recordId: project.id, after: { tasks: planned.length } });
    const tasks = (await db.query('SELECT * FROM tasks WHERE project_id = $1 ORDER BY due_on, id', [project.id])).rows;
    reply.code(201);
    return { project, tasks };
  });

  app.get('/api/audit', async (req) => {
    requireOwner(accessOf(req));
    const params = [];
    const where = [];
    if (req.query.record_type) where.push(`record_type = $${params.push(req.query.record_type)}`);
    if (req.query.record_id) where.push(`record_id = $${params.push(req.query.record_id)}`);
    const limit = Math.min(Number(req.query.limit) || 200, 2000);
    return (await db.query(
      `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${limit}`,
      params,
    )).rows;
  });

  // Generic CRUD for every type in domain/resources.js.
  app.get('/api/:type', async (req) => listRecords(db, req.params.type, req.query, { access: accessOf(req) }));
  app.get('/api/:type/:id', async (req) => getRecord(db, req.params.type, req.params.id, { access: accessOf(req) }));
  app.post('/api/:type', async (req, reply) => {
    reply.code(201);
    return createRecord(db, req.params.type, req.body || {}, { access: accessOf(req) });
  });
  app.patch('/api/:type/:id', async (req) =>
    updateRecord(db, req.params.type, req.params.id, req.body || {}, { access: accessOf(req) }));
  app.delete('/api/:type/:id', async (req) =>
    deleteRecord(db, req.params.type, req.params.id, { access: accessOf(req) }));
}
