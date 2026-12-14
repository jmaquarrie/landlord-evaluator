import { createRecord, deleteRecord, getRecord, listRecords, transferProperty, updateRecord } from '../domain/records.js';
import { incomeTaxSplit, lookThrough, validateShares } from '../domain/ownership.js';
import { scheduleTemplate } from '../domain/projects.js';
import { badRequest, notFound } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import { today } from '../domain/ids.js';

export const actorOf = (req) => req.headers['x-actor'] || 'owner';

export default async function recordRoutes(app, { db }) {
  // Ownership view: shares in force, tax split and look-through for an entity on a date.
  app.get('/api/entities/:id/ownership', async (req) => {
    const at = req.query.at || today();
    const entity = await getRecord(db, 'entities', req.params.id);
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
    transferProperty(db, req.params.id, req.body || {}, { actor: actorOf(req) }));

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
    }, { actor: actorOf(req) });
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
  app.get('/api/:type', async (req) => listRecords(db, req.params.type, req.query));
  app.get('/api/:type/:id', async (req) => getRecord(db, req.params.type, req.params.id));
  app.post('/api/:type', async (req, reply) => {
    reply.code(201);
    return createRecord(db, req.params.type, req.body || {}, { actor: actorOf(req) });
  });
  app.patch('/api/:type/:id', async (req) =>
    updateRecord(db, req.params.type, req.params.id, req.body || {}, { actor: actorOf(req) }));
  app.delete('/api/:type/:id', async (req) =>
    deleteRecord(db, req.params.type, req.params.id, { actor: actorOf(req) }));
}
