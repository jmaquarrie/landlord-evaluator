// "Do the same for the whole project" after one of its tasks is put off, on Today and in the bell (F-584).
import { can } from './areaRules.js';
import { attentionScope } from './attention.js';

const TASK = /^task_due:(.+)$/;

/** The other open tasks, parents and subtasks alike, in the project of the task an alert is about, or null. */
export async function otherTasks(db, itemKey, { access }) {
  const id = TASK.exec(itemKey || '')?.[1];
  if (!id || !can(access, 'work')) return null;
  const ids = attentionScope(access);
  const { rows } = await db.query(
    `SELECT t.id, t.name, p.id AS project_id, p.name AS project_name
       FROM tasks me JOIN projects p ON p.id = me.project_id JOIN tasks t ON t.project_id = p.id
      WHERE me.id = $1 AND t.id <> me.id AND t.done_at IS NULL AND p.deleted_at IS NULL AND ($2::text[] IS NULL OR p.entity_id = ANY($2))
      ORDER BY t.id`, [id, ids]);
  return rows.length ? { id: rows[0].project_id, name: rows[0].project_name, tasks: rows.map((t) => ({ key: `task_due:${t.id}`, name: t.name })) } : null;
}

/** What the screen needs to ask the question. */
export const projectOffer = (p) => p && { id: p.id, name: p.name, tasks: p.tasks.length };
