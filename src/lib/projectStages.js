// The stages of a project, in the owner's order. Stages come from the project's template and its
// tasks; project.data.stageOrder keeps the order they were dragged into. A stage missing from
// that list (added later) goes at the end.
import { moveItem } from './reorder.js';

const clean = (s) => String(s || '').trim();

/** Heading for a task's stage. Tasks without one share a group. */
export const stageLabel = (task) => (clean(task?.stage) ? task.stage : 'No stage');

export function projectStages({ order = [], template = null, tasks = [] } = {}) {
  const known = [...new Set([...(template?.body?.stages || []).map((s) => s.name), ...tasks.map((t) => t.stage)].filter((s) => clean(s)))];
  const first = [...new Set(Array.isArray(order) ? order : [])].filter((s) => known.includes(s));
  return [...first, ...known.filter((s) => !first.includes(s))];
}

/**
 * Stage order after dragging one of the stages on screen. `shown` can be a part of `all` (the
 * task list hides stages with no tasks); hidden stages keep their place next to their neighbours.
 */
export function moveStage(all, shown, from, to) {
  if (from === to) return all;
  const name = shown[from];
  const after = moveItem(shown, from, to);
  const rest = all.filter((s) => s !== name);
  const at = to > 0 ? rest.indexOf(after[to - 1]) + 1 : rest.indexOf(after[1]);
  return [...rest.slice(0, at), name, ...rest.slice(at)];
}

/** Existing stages that match what is typed, and the name to create when none is the same. */
export function stageMatches(stages, typed) {
  const q = clean(typed).toLowerCase();
  const exact = stages.find((s) => clean(s).toLowerCase() === q) || null;
  const matches = q ? stages.filter((s) => s.toLowerCase().includes(q)) : stages;
  return { matches, exact, create: q && !exact ? clean(typed) : null };
}
