// Turns a project template version into tasks with due dates.
import { badRequest, notFound } from './errors.js';
import { audit } from './audit.js';
import { today } from './ids.js';
import { createRecord } from './records.js';

const addDays = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

/**
 * Pure scheduling: a task is due `offsetDays` after the latest of its dependencies
 * (or after `startOn` if it has none). Returns tasks in template order.
 */
export function scheduleTemplate(body, startOn) {
  const flat = [];
  for (const stage of body.stages || []) for (const t of stage.tasks || []) flat.push({ ...t, stage: stage.name });
  const byKey = new Map(flat.map((t) => [t.key, t]));
  for (const t of flat) {
    for (const d of t.dependsOn || []) {
      if (!byKey.has(d)) throw badRequest(`Task ${t.key} depends on unknown task ${d}`);
    }
  }
  const due = new Map();
  const visiting = new Set();
  const dueOf = (t) => {
    if (due.has(t.key)) return due.get(t.key);
    if (visiting.has(t.key)) throw badRequest(`Template has a dependency loop at ${t.key}`);
    visiting.add(t.key);
    const base = (t.dependsOn || []).map((d) => dueOf(byKey.get(d))).sort().at(-1) || startOn;
    const d = addDays(base, t.offsetDays || 0);
    visiting.delete(t.key);
    due.set(t.key, d);
    return d;
  };
  return flat.map((t) => ({ ...t, dueOn: dueOf(t) }));
}

/**
 * Start a project from a template: the project row (ownership checked by createRecord) and its
 * scheduled tasks. `data` adds to the project's data (e.g. the email a maintenance job came from).
 */
export async function projectFromTemplate(db, body, { access, purchase = false }) {
  const { template_id, name, start_on = today(), entity_id, property_id, deal_id, data = {}, owner_user_id } = body;
  if (!template_id || !name) throw badRequest('template_id and name are required');
  const tpl = (await db.query('SELECT * FROM templates WHERE id = $1', [template_id])).rows[0];
  if (!tpl) throw notFound(`Template ${template_id} not found`);
  if (tpl.kind !== 'project') throw badRequest('Choose a project template.');
  if (!purchase && data?.baseline) throw badRequest('Use the purchase form to save an appraisal.');
  const planned = scheduleTemplate(tpl.body, start_on);
  if (purchase && !planned.length) throw badRequest('Choose a project template with tasks.');
  const project = await createRecord(db, 'projects', {
    name,
    template_id,
    entity_id,
    property_id,
    deal_id,
    owner_user_id,
    stage: tpl.body.stages?.[0]?.name ?? null,
    data: { ...(data && typeof data === 'object' ? data : {}), ...(tpl.body.type ? { type: tpl.body.type } : {}), startOn: start_on },
  }, { access, purchase });
  const idFor = (key) => `${project.id}:${key}`;
  for (const t of planned) {
    await db.query(
      `INSERT INTO tasks (id, project_id, name, stage, depends_on, offset_days, due_on, data, owner_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [idFor(t.key), project.id, t.name, t.stage, (t.dependsOn || []).map(idFor), t.offsetDays || 0, t.dueOn,
        JSON.stringify({ key: t.key, owner: t.owner ?? null, evidence: t.evidence ?? [] }), project.owner_user_id],
    );
  }
  // A repair that came from an email or call is followed to the paid invoice (maintenance.js).
  if (tpl.body.type === 'maintenance' && project.property_id && (data?.emailId || data?.callId)) {
    await db.query('INSERT INTO maintenance_jobs (project_id) VALUES ($1) ON CONFLICT DO NOTHING', [project.id]);
  }
  await audit(db, { actor: access.actor, action: 'create_tasks', recordType: 'projects', recordId: project.id, after: { tasks: planned.length } });
  const tasks = (await db.query('SELECT * FROM tasks WHERE project_id = $1 ORDER BY due_on, id', [project.id])).rows;
  return { project, tasks };
}

/** The newest version of the project template marked as a given type (e.g. maintenance). */
export async function templateOfType(db, type) {
  return (await db.query(
    "SELECT * FROM templates WHERE kind = 'project' AND (body->>'type' = $1 OR lower(name) = $1) ORDER BY version DESC, created_at DESC LIMIT 1", [type],
  )).rows[0] || null;
}
