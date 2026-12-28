// Tasks that wait for other tasks (F-488).
const DAY = 86400000;
const plus = (iso, days) => (iso ? new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10) : iso);

/** The unfinished tasks this one waits for. A task that has gone no longer blocks anything. */
export function blockersOf(task, byId) {
  if (task.done_at) return [];
  return (task.depends_on || []).map((id) => byId.get(id)).filter((t) => t && !t.done_at);
}

/** Days the due date moved, or 0 when there was no date before or there is none now. */
export function daysMoved(before, after) {
  if (!before?.due_on || !after?.due_on) return 0;
  return Math.round((Date.parse(`${after.due_on}T00:00:00Z`) - Date.parse(`${before.due_on}T00:00:00Z`)) / DAY);
}

/** Every open task with dates that waits for this one, directly or through another. */
export function waitingOn(taskId, tasks) {
  const found = new Set([taskId]);
  for (let size = 0; size !== found.size;) {
    size = found.size;
    for (const t of tasks) if (t.depends_on?.some((id) => found.has(id))) found.add(t.id);
  }
  return tasks.filter((t) => t.id !== taskId && found.has(t.id) && !t.done_at && (t.due_on || t.start_on));
}

export const movedDates = (task, days) => ({
  ...(task.start_on ? { start_on: plus(task.start_on, days) } : {}),
  ...(task.due_on ? { due_on: plus(task.due_on, days) } : {}),
});

/**
 * The ids of open tasks that can't be started yet: something they wait for isn't done, or they are
 * part of a task that can't be started. Everything else open is ready.
 */
export function waitingIds(tasks, byId = new Map(tasks.map((t) => [t.id, t]))) {
  const held = (t, seen = new Set()) => {
    if (!t || seen.has(t.id)) return false;
    seen.add(t.id);
    return blockersOf(t, byId).length > 0 || held(byId.get(t.parent_id), seen);
  };
  return new Set(tasks.filter((t) => !t.done_at && held(t)).map((t) => t.id));
}
