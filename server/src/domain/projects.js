// Turns a project template version into tasks with due dates.
import { badRequest } from './errors.js';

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
