import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { assertCan } from './access.js';
import { getRecord, resource } from './records.js';

// Move a task, with all of its subtasks, to another project (F-255).
// The moved task becomes top level in its new project. Links that would cross projects are dropped:
// dependencies on tasks left behind, and tasks left behind that depended on a moved one.
export async function moveTask(db, id, projectId, { access }) {
  if (!projectId || typeof projectId !== 'string') throw badRequest('Choose a project to move the task to.');
  const task = await getRecord(db, 'tasks', id, { access, internal: true });
  if (task.project_id === projectId) return { task, moved: 0 };
  await assertCan(db, resource('tasks'), access, task, 'write');
  const from = await getRecord(db, 'projects', task.project_id, { access, internal: true });
  const to = await getRecord(db, 'projects', projectId, { access, internal: true });
  if (to.deleted_at) throw badRequest('That project is archived. Restore it first.');
  await assertCan(db, resource('projects'), access, to, 'write');
  // Lock both projects in a fixed order so concurrent moves cannot deadlock or form loops.
  for (const pid of [from.id, to.id].sort()) await db.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [pid]);

  const { rows } = await db.query('SELECT * FROM tasks WHERE project_id=$1', [from.id]);
  const moving = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of rows) {
      if (t.parent_id && moving.has(t.parent_id) && !moving.has(t.id)) {
        moving.add(t.id);
        grew = true;
      }
    }
  }
  for (const t of rows) {
    if (!moving.has(t.id) || !t.plan_location) continue;
    if (to.entity_id !== from.entity_id || (to.property_id && to.property_id !== t.plan_location.propertyId))
      throw badRequest('Floor plan tasks must stay with their property and owner.');
  }

  // The (project_id, parent_id) key is checked row by row, so unhook subtasks, move, then re-link them.
  const movingRows = rows.filter((t) => moving.has(t.id));
  const nested = movingRows.filter((t) => t.parent_id);
  if (nested.length) await db.query('UPDATE tasks SET parent_id = NULL WHERE id = ANY($1)', [nested.map((t) => t.id)]);
  const changed = [];
  for (const t of rows) {
    const isMoving = moving.has(t.id);
    const depends = (t.depends_on || []).filter((d) => moving.has(d) === isMoving);
    const parent = isMoving && t.id !== id ? t.parent_id : isMoving ? null : t.parent_id;
    if (!isMoving && depends.length === (t.depends_on || []).length) continue;
    const { rows: [after] } = await db.query(
      'UPDATE tasks SET project_id = $2, depends_on = $3, updated_at = now() WHERE id = $1 RETURNING *',
      [t.id, isMoving ? to.id : t.project_id, depends],
    );
    changed.push({ before: t, after, parent });
  }
  const toReparent = changed.filter((c) => c.parent && c.after.parent_id !== c.parent);
  if (toReparent.length) {
    const { rows: updatedRows } = await db.query(
      `UPDATE tasks t SET parent_id = v.parent_id
       FROM unnest($1::text[], $2::text[]) AS v(id, parent_id)
       WHERE t.id = v.id RETURNING t.*`,
      [toReparent.map((c) => c.after.id), toReparent.map((c) => c.parent)],
    );
    const byId = new Map(updatedRows.map((row) => [row.id, row]));
    for (const c of toReparent) {
      if (byId.has(c.after.id)) c.after = byId.get(c.after.id);
    }
  }
  for (const c of changed) {
    await audit(db, { actor: access.actor, action: 'update', recordType: 'tasks', recordId: c.after.id, before: c.before, after: c.after });
  }
  const moved = changed.find((c) => c.after.id === id).after;
  return { task: moved, moved: moving.size };
}
