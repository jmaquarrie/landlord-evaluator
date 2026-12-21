import { badRequest } from './errors.js';

// Task writes run in a transaction. Serialise link changes within one project
// so concurrent moves cannot turn two valid trees into a cycle.
export async function checkTaskLinks(db, task, before) {
  if (before && before.project_id !== task.project_id) throw badRequest('Tasks must stay in their original project.');
  if (!task.name?.trim()) throw badRequest('Give the task a name.');
  if (!['todo','active','waiting'].includes(task.work_state ?? 'todo') ||
      !['urgent','high','normal','low'].includes(task.priority ?? 'normal')) throw badRequest('Unknown task status or priority.');
  if (task.checklist !== undefined && (!Array.isArray(task.checklist) ||
    task.checklist.some(item => typeof item?.text !== 'string' || !item.text.trim() || typeof item.done !== 'boolean')))
    throw badRequest('Each checklist item needs text and a completion flag.');
  if (task.tags !== undefined && (!Array.isArray(task.tags) || task.tags.some(tag => typeof tag !== 'string')))
    throw badRequest('Use a list of tags.');
  if (task.start_on && task.due_on && String(task.start_on).slice(0, 10) > String(task.due_on).slice(0, 10))
    throw badRequest('Start date cannot be after due date.');
  if (!task.parent_id && !task.depends_on?.length) return;
  if (task.depends_on && !Array.isArray(task.depends_on)) throw badRequest('Choose tasks as dependencies.');
  await db.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [task.project_id]);
  const {rows} = await db.query('SELECT id,parent_id,depends_on FROM tasks WHERE project_id=$1', [task.project_id]);
  const links = new Map(rows.map(row => [row.id, row]));
  const pending = [task.parent_id, ...(task.depends_on || [])].filter(Boolean);
  const seen = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (id === task.id) throw badRequest('This parent or dependency would create a loop.');
    if (seen.has(id)) continue;
    seen.add(id);
    const other = links.get(id);
    if (!other) throw badRequest('Choose a parent and dependencies from this project.');
    if (other.parent_id) pending.push(other.parent_id);
    pending.push(...other.depends_on);
  }
}

export async function checkTaskDeletion(db, task) {
  await db.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [task.project_id]);
  const {rows} = await db.query('SELECT id FROM tasks WHERE project_id=$1 AND (parent_id=$2 OR $2=ANY(depends_on)) LIMIT 1',
    [task.project_id, task.id]);
  if (rows.length) throw badRequest('Move subtasks and remove dependencies before deleting this task.');
}
