import { z } from 'zod';
import { assertCan } from '../domain/access.js';
import { audit } from '../domain/audit.js';
import { badRequest, conflict, notFound } from '../domain/errors.js';
import { parseFloors } from '../domain/floorPlan.js';
import { createRecord, getRecord, ownerOn, resource } from '../domain/records.js';
import { locationName, withOpeningIds } from '../../../src/lib/floorPlan.js';
import { calendarDay } from '../../../src/lib/calendar.js';

const path = '/api/properties/:id/floor-plan';
const taskInput = z.object({
  projectId: z.string().min(1),
  floorId: z.string(),
  key: z.string(),
  revision: z.number().int(),
  name: z.string().trim().min(1).max(300),
  description: z.string().max(5000).default(''),
  due_on: z.string().date().nullable().optional(),
});
const placeInput = z.object({ floorId: z.string(), key: z.string(), revision: z.number().int() });
const logInput = z.object({ fixed_on: z.string().date(), notes: z.string().max(5000) });
const stale = () => conflict('The plan has changed in another window. Reload the property before editing.');
async function property(db, req, write = false) {
  const { id } = req.params;
  if (write) await db.query('SELECT id FROM properties WHERE id=$1 FOR UPDATE', [id]);
  const p = await getRecord(db, 'properties', id, { access: req.access });
  if (write) await assertCan(db, resource('properties'), req.access, p, 'write');
  return p;
}
async function plan(db, id) {
  const { rows } = await db.query('SELECT revision,floors FROM property_plans WHERE property_id=$1', [id]);
  return rows[0] ? { ...rows[0], floors: withOpeningIds(rows[0].floors) } : { revision: 0, floors: [] };
}
async function entries(db, p) {
  const args = [p.id, p.entity_id];
  const tasks = await db.query(
    `SELECT t.id,t.name,t.description,t.fix_notes,t.due_on,t.done_at,t.created_at,t.plan_location,t.parent_id,
    t.project_id,j.name AS project_name,j.deleted_at AS archived_at
    FROM tasks t JOIN projects j ON j.id=t.project_id
    WHERE j.entity_id=$2 AND (t.plan_location->>'propertyId'=$1
      OR (j.property_id=$1 AND j.data->>'type'='maintenance' AND t.plan_location IS NULL))
    ORDER BY t.created_at DESC`,
    args,
  );
  const repairs = await db.query(
    `SELECT r.*,t.created_at AS task_created_at,j.id AS project_id,j.deleted_at AS archived_at FROM property_repairs r
    LEFT JOIN tasks t ON t.id=r.task_id LEFT JOIN projects j ON j.id=t.project_id AND j.entity_id=r.entity_id
    WHERE r.property_id=$1 AND r.entity_id=$2 ORDER BY r.fixed_on DESC,r.created_at DESC`,
    args,
  );
  // One line per maintenance job: its tasks are on the job's own page (F-335).
  const jobs = await db.query(
    `SELECT j.id,j.name,j.created_at,j.deleted_at AS archived_at,count(t.id)::int AS total,
    count(t.done_at)::int AS done,min(t.due_on) FILTER (WHERE t.done_at IS NULL) AS due_on,max(t.done_at) AS done_at
    FROM projects j LEFT JOIN tasks t ON t.project_id=j.id
    WHERE j.property_id=$1 AND j.entity_id=$2 AND j.data->>'type'='maintenance'
    GROUP BY j.id ORDER BY j.created_at DESC`,
    args,
  );
  return { tasks: tasks.rows, repairs: repairs.rows, jobs: jobs.rows };
}

export function floorPlanRoutes(app, db) {
  app.get(path, async (req) => {
    const p = await property(db, req);
    if (req.query?.summary === 'repairs') {
      // The tab badge needs counts only. Avoid downloading plans, task notes and repair history.
      const { rows } = await db.query(`WITH jobs AS (
        SELECT id, deleted_at FROM projects WHERE property_id=$1 AND entity_id=$2 AND data->>'type'='maintenance'
      ), listed AS (
        SELECT t.id, t.project_id, t.parent_id, t.done_at
        FROM tasks t JOIN projects j ON t.project_id=j.id
        WHERE j.entity_id=$2 AND (t.plan_location->>'propertyId'=$1 OR
          (t.plan_location IS NULL AND t.project_id IN (SELECT id FROM jobs)))
      )
      SELECT ((SELECT count(*) FROM jobs j WHERE j.deleted_at IS NULL
          AND (NOT EXISTS (SELECT 1 FROM tasks WHERE project_id=j.id)
            OR EXISTS (SELECT 1 FROM tasks WHERE project_id=j.id AND done_at IS NULL)))
        + (SELECT count(*) FROM listed l WHERE l.done_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM jobs WHERE id=l.project_id)
          AND NOT EXISTS (SELECT 1 FROM listed WHERE id=l.parent_id)))::int AS open`, [p.id, p.entity_id]);
      return rows[0];
    }
    const { rows: projects } = await db.query(
      `SELECT id,name,property_id FROM projects
      WHERE entity_id=$1 AND deleted_at IS NULL AND (property_id=$2 OR property_id IS NULL)
      ORDER BY property_id NULLS LAST,name`,
      [p.entity_id, p.id],
    );
    return { ...(await plan(db, p.id)), ...(await entries(db, p)), projects };
  });

  app.put(path, (req) =>
    db.transaction(async (tx) => {
      const p = await property(tx, req, true);
      const before = await plan(tx, p.id);
      if (req.body?.revision !== before.revision) throw stale();
      const floors = parseFloors(req.body.floors);
      const { tasks, repairs } = await entries(tx, p);
      const locations = [...tasks.map((t) => t.plan_location), ...repairs.map((r) => r.location)].filter(Boolean);
      // A wall, door or window can go: its open jobs wait beside the grid until they are placed again.
      for (const loc of locations)
        if (!floors.some((f) => f.id === loc.floorId)) throw badRequest('Keep floors with maintenance records.');
      const after = { floors, revision: before.revision + 1 };
      await tx.query(
        `INSERT INTO property_plans(property_id,revision,floors) VALUES($1,$2,$3)
      ON CONFLICT(property_id) DO UPDATE SET revision=EXCLUDED.revision,floors=EXCLUDED.floors`,
        [p.id, after.revision, JSON.stringify(floors)],
      );
      await audit(tx, {
        actor: req.access.actor,
        action: before.revision ? 'update' : 'create',
        recordType: 'property_plans',
        recordId: p.id,
        before,
        after,
      });
      return after;
    }),
  );

  app.post(path + '/tasks', (req) =>
    db.transaction(async (tx) => {
      const p = await property(tx, req, true);
      const parsed = taskInput.safeParse(req.body);
      if (!parsed.success) throw badRequest('Select a project, location and task name.');
      const { projectId, floorId, key, revision, name, description, due_on } = parsed.data;
      const saved = await plan(tx, p.id);
      if (saved.revision !== revision) throw stale();
      const floor = saved.floors.find((f) => f.id === floorId);
      const label = floor && locationName(floor, key);
      if (!label) throw badRequest('Choose a saved wall or square.');
      await tx.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [projectId]);
      const project = await getRecord(tx, 'projects', projectId, { access: req.access });
      await assertCan(tx, resource('projects'), req.access, project, 'write');
      if (
        project.deleted_at ||
        project.entity_id !== p.entity_id ||
        (project.property_id && project.property_id !== p.id)
      )
        throw badRequest('Choose an active project for this property or its owning entity.');
      const planLocation = { propertyId: p.id, floorId, key, label: floor.name + ' · ' + label };
      return createRecord(
        tx,
        'tasks',
        { project_id: project.id, name, description, due_on, stage: 'Maintenance' },
        { access: req.access, planLocation },
      );
    }),
  );

  // Move an open job to another square, wall, door or window.
  app.patch(path + '/tasks/:taskId', (req) =>
    db.transaction(async (tx) => {
      const p = await property(tx, req, true);
      const parsed = placeInput.safeParse(req.body);
      if (!parsed.success) throw badRequest('Choose where this maintenance task belongs.');
      const { floorId, key, revision } = parsed.data;
      const saved = await plan(tx, p.id);
      if (saved.revision !== revision) throw stale();
      const floor = saved.floors.find((f) => f.id === floorId);
      const label = floor && locationName(floor, key);
      if (!label) throw badRequest('Choose a saved wall, door, window or square.');
      const {
        rows: [before],
      } = await tx.query(`SELECT * FROM tasks WHERE id=$1 AND plan_location->>'propertyId'=$2 FOR UPDATE`, [
        req.params.taskId,
        p.id,
      ]);
      if (!before) throw notFound('Maintenance task not found.');
      const project = await getRecord(tx, 'projects', before.project_id, { access: req.access });
      await assertCan(tx, resource('projects'), req.access, project, 'write');
      if (project.deleted_at || project.entity_id !== p.entity_id) throw notFound('Maintenance task not found.');
      if (before.done_at) throw badRequest('Only open maintenance can move.');
      const location = { propertyId: p.id, floorId, key, label: floor.name + ' · ' + label };
      const {
        rows: [after],
      } = await tx.query('UPDATE tasks SET plan_location=$2,updated_at=now() WHERE id=$1 RETURNING *', [
        before.id,
        JSON.stringify(location),
      ]);
      await audit(tx, {
        actor: req.access.actor,
        action: 'update',
        recordType: 'tasks',
        recordId: before.id,
        before,
        after,
      });
      return after;
    }),
  );

  app.patch(path + '/repairs/:repairId', (req) =>
    db.transaction(async (tx) => {
      const p = await property(tx, req, true);
      const {
        rows: [before],
      } = await tx.query(`SELECT * FROM property_repairs WHERE id=$1 AND property_id=$2 AND entity_id=$3 FOR UPDATE`, [
        req.params.repairId,
        p.id,
        p.entity_id,
      ]);
      if (!before) throw notFound('Repair not found.');
      const input = logInput.safeParse(req.body);
      if (
        !input.success ||
        input.data.fixed_on > calendarDay(Date.now()) ||
        (await ownerOn(tx, p.id, input.data.fixed_on)) !== p.entity_id
      )
        throw badRequest('Choose a past or current date within your ownership.');
      const {
        rows: [after],
      } = await tx.query('UPDATE property_repairs SET fixed_on=$2,notes=$3 WHERE id=$1 RETURNING *', [
        before.id,
        input.data.fixed_on,
        input.data.notes.trim(),
      ]);
      await audit(tx, {
        actor: req.access.actor,
        action: 'update',
        recordType: 'property_repairs',
        recordId: before.id,
        before,
        after,
      });
      return after;
    }),
  );
}
