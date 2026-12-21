// Pure Gantt chart scheduling, dependency validation, critical path (CPM),
// column configuration, and SVG arrow routing helpers.

const DAY_MS = 86400000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export const GANTT_STORAGE_KEY = 'nectaros:gantt_settings';

export const GANTT_COLUMNS = [
  { id: 'name', label: 'Task', width: 220, required: true, defaultVisible: true },
  { id: 'status', label: 'Status', width: 96, defaultVisible: true },
  { id: 'assignee', label: 'Assignee', width: 112, defaultVisible: true },
  { id: 'due_on', label: 'Due date', width: 84, defaultVisible: true },
  { id: 'start_on', label: 'Start date', width: 84, defaultVisible: false },
  { id: 'duration', label: 'Duration', width: 68, defaultVisible: false },
  { id: 'priority', label: 'Priority', width: 84, defaultVisible: false },
  { id: 'stage', label: 'Stage', width: 110, defaultVisible: false },
  { id: 'checklist', label: 'Checklist', width: 76, defaultVisible: false },
  { id: 'project', label: 'Project', width: 132, multiProjectOnly: true, defaultVisible: false },
];

export const GANTT_COLUMN_BY_ID = Object.fromEntries(GANTT_COLUMNS.map((c) => [c.id, c]));

export const DEFAULT_GANTT_COLUMNS = GANTT_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id);

export const GANTT_SCALES = [
  { id: 'day', label: 'Day', dayWidth: 36 },
  { id: 'week', label: 'Week', dayWidth: 20 },
  { id: 'month', label: 'Month', dayWidth: 9 },
];

export const GANTT_SCALE_BY_ID = Object.fromEntries(GANTT_SCALES.map((s) => [s.id, s]));

export const DEFAULT_GANTT_SETTINGS = {
  showCriticalPath: false,
  showDependencies: true,
  showBarLabels: true,
  columns: DEFAULT_GANTT_COLUMNS,
  scale: 'day',
};

/** Normalises Gantt settings and guarantees 'name' stays visible. */
export function normalizeGanttSettings(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const validCols = [];
  const seen = new Set();
  const inputCols = Array.isArray(src.columns) ? src.columns : DEFAULT_GANTT_COLUMNS;
  for (const id of inputCols) {
    if (GANTT_COLUMN_BY_ID[id] && !seen.has(id)) {
      seen.add(id);
      validCols.push(id);
    }
  }
  if (!seen.has('name')) validCols.unshift('name');
  return {
    showCriticalPath: Boolean(src.showCriticalPath),
    showDependencies: src.showDependencies !== false,
    showBarLabels: src.showBarLabels !== false,
    columns: validCols,
    scale: GANTT_SCALE_BY_ID[src.scale] ? src.scale : 'day',
  };
}

export function loadGanttSettings() {
  try {
    const raw = localStorage.getItem(GANTT_STORAGE_KEY);
    return normalizeGanttSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeGanttSettings(null);
  }
}

export function saveGanttSettings(settings) {
  const clean = normalizeGanttSettings(settings);
  try {
    localStorage.setItem(GANTT_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
  return clean;
}

/** Converts YYYY-MM-DD (or ISO string) into a UTC day integer. */
export function isoToDay(iso) {
  if (!iso) return null;
  const m = String(iso).match(ISO_RE);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
}

/** Converts a UTC day integer back into YYYY-MM-DD. */
export function dayToIso(day) {
  if (!Number.isFinite(day)) return null;
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function addIsoDays(iso, delta) {
  const d = isoToDay(iso);
  if (d === null) return null;
  return dayToIso(d + Math.round(Number(delta) || 0));
}

export function diffIsoDays(startIso, endIso) {
  const a = isoToDay(startIso);
  const b = isoToDay(endIso);
  if (a === null || b === null) return null;
  return b - a;
}

/** Resolves a task's start/end dates on the Gantt chart without inventing spans. */
export function resolveTaskSpan(task) {
  const s = isoToDay(task?.start_on);
  const e = isoToDay(task?.due_on);
  if (s !== null && e !== null) {
    const startDay = Math.min(s, e);
    const endDay = Math.max(s, e);
    return {
      scheduled: true,
      startDay,
      endDay,
      start: dayToIso(startDay),
      end: dayToIso(endDay),
      durationDays: endDay - startDay + 1,
    };
  }
  if (e !== null) {
    return {
      scheduled: true,
      startDay: e,
      endDay: e,
      start: dayToIso(e),
      end: dayToIso(e),
      durationDays: 1,
    };
  }
  if (s !== null) {
    return {
      scheduled: true,
      startDay: s,
      endDay: s,
      start: dayToIso(s),
      end: dayToIso(s),
      durationDays: 1,
    };
  }
  return {
    scheduled: false,
    startDay: null,
    endDay: null,
    start: null,
    end: null,
    durationDays: 0,
  };
}

/**
 * Computes the resulting { start_on, due_on } after moving or resizing a bar.
 * @param {object} task
 * @param {'move'|'resize-start'|'resize-end'} mode
 * @param {number} deltaDays
 */
export function shiftTaskSpan(task, mode, deltaDays) {
  const span = resolveTaskSpan(task);
  if (!span.scheduled) return null;
  const delta = Math.round(Number(deltaDays) || 0);
  let nextStart = span.startDay;
  let nextEnd = span.endDay;
  if (mode === 'move') {
    nextStart += delta;
    nextEnd += delta;
  } else if (mode === 'resize-start') {
    nextStart = Math.min(span.endDay, span.startDay + delta);
  } else if (mode === 'resize-end') {
    nextEnd = Math.max(span.startDay, span.endDay + delta);
  }
  return {
    start_on: dayToIso(nextStart),
    due_on: dayToIso(nextEnd),
    startDay: nextStart,
    endDay: nextEnd,
    durationDays: nextEnd - nextStart + 1,
  };
}

/** Returns true if making `dependentId` depend on `dependencyId` would create a cycle. */
export function wouldCreateCycle(tasks, dependentId, dependencyId) {
  if (!dependentId || !dependencyId) return false;
  if (dependentId === dependencyId) return true;
  const byId = new Map((tasks || []).map((t) => [t.id, t]));
  const stack = [dependencyId];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === dependentId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const t = byId.get(id);
    if (!t) continue;
    if (t.parent_id) stack.push(t.parent_id);
    for (const dep of t.depends_on || []) stack.push(dep);
  }
  return false;
}

/**
 * Resolves a ClickUp-style bar-to-bar drag gesture into a dependency update.
 * - Dragging from the RIGHT ('end') handle of A onto B: B depends on A (A -> B).
 * - Dragging from the LEFT ('start') handle of B onto A: B depends on A (A -> B).
 */
export function resolveDependencyLink({ tasks, sourceTask, sourceEnd, targetTask }) {
  if (!sourceTask || !targetTask) return { ok: false, reason: 'Drop onto a task bar to link.' };
  if (sourceTask.id === targetTask.id) return { ok: false, reason: 'A task cannot depend on itself.' };
  if (sourceTask.project_id !== targetTask.project_id) {
    return { ok: false, reason: 'Dependencies can only link tasks in the same project.' };
  }
  const dependent = sourceEnd === 'start' ? sourceTask : targetTask;
  const dependency = sourceEnd === 'start' ? targetTask : sourceTask;
  const existing = Array.isArray(dependent.depends_on) ? dependent.depends_on : [];
  if (existing.includes(dependency.id)) {
    return { ok: false, reason: `"${dependent.name}" already depends on "${dependency.name}".` };
  }
  if (wouldCreateCycle(tasks, dependent.id, dependency.id)) {
    return { ok: false, reason: 'That link would create a circular dependency.' };
  }
  return {
    ok: true,
    dependent,
    dependency,
    dependentId: dependent.id,
    dependencyId: dependency.id,
    nextDependsOn: [...existing, dependency.id],
  };
}

/**
 * Computes the Critical Path Method (CPM) per project over scheduled tasks.
 * Highlights tasks with zero slack (total float <= 0) and tight dependency edges
 * driving the project's finish date.
 */
export function computeCriticalPath(tasks) {
  const criticalTaskIds = new Set();
  const criticalEdges = new Set();
  const slackById = new Map();
  const byProject = new Map();

  for (const t of tasks || []) {
    const span = resolveTaskSpan(t);
    if (!span.scheduled) continue;
    const pid = t.project_id || '__default__';
    if (!byProject.has(pid)) byProject.set(pid, []);
    byProject.get(pid).push({ task: t, span });
  }

  for (const entries of byProject.values()) {
    const nodeMap = new Map();
    for (const { task, span } of entries) {
      nodeMap.set(task.id, {
        id: task.id,
        startDay: span.startDay,
        endDay: span.endDay,
        duration: span.durationDays,
        preds: [],
        succs: [],
      });
    }

    for (const { task } of entries) {
      const node = nodeMap.get(task.id);
      for (const depId of task.depends_on || []) {
        if (depId !== task.id && nodeMap.has(depId)) {
          node.preds.push(depId);
          nodeMap.get(depId).succs.push(task.id);
        }
      }
    }

    // Kahn's topological order (safely handles any unexpected cycles by skipping cyclic nodes)
    const inDeg = new Map();
    const queue = [];
    for (const node of nodeMap.values()) {
      inDeg.set(node.id, node.preds.length);
      if (node.preds.length === 0) queue.push(node.id);
    }
    const order = [];
    while (queue.length) {
      const id = queue.shift();
      order.push(id);
      for (const succId of nodeMap.get(id).succs) {
        const nextDeg = inDeg.get(succId) - 1;
        inDeg.set(succId, nextDeg);
        if (nextDeg === 0) queue.push(succId);
      }
    }
    if (!order.length) continue;

    // Forward pass
    const es = new Map();
    const ef = new Map();
    let projectFinish = -Infinity;
    for (const id of order) {
      const node = nodeMap.get(id);
      let earliestStart = node.startDay;
      for (const pId of node.preds) {
        if (ef.has(pId)) {
          earliestStart = Math.max(earliestStart, ef.get(pId) + 1);
        }
      }
      const earliestFinish = earliestStart + node.duration - 1;
      es.set(id, earliestStart);
      ef.set(id, earliestFinish);
      if (earliestFinish > projectFinish) projectFinish = earliestFinish;
    }

    // Backward pass
    const ls = new Map();
    const lf = new Map();
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const id = order[i];
      const node = nodeMap.get(id);
      let latestFinish = projectFinish;
      for (const sId of node.succs) {
        if (ls.has(sId)) {
          latestFinish = Math.min(latestFinish, ls.get(sId) - 1);
        }
      }
      const latestStart = latestFinish - node.duration + 1;
      lf.set(id, latestFinish);
      ls.set(id, latestStart);

      const slack = latestStart - es.get(id);
      slackById.set(id, slack);
      if (slack <= 0) criticalTaskIds.add(id);
    }

    // Critical edges: both endpoints critical and predecessor tightly drives successor
    for (const id of order) {
      if (!criticalTaskIds.has(id)) continue;
      const node = nodeMap.get(id);
      for (const pId of node.preds) {
        if (criticalTaskIds.has(pId) && ef.get(pId) + 1 >= es.get(id)) {
          criticalEdges.add(`${pId}->${id}`);
        }
      }
    }
  }

  return { criticalTaskIds, criticalEdges, slackById };
}

/** Computes padded [startDay, endDay] bounds for the Gantt timeline. */
export function computeTimelineBounds(tasks, todayIsoStr) {
  const todayDay = isoToDay(todayIsoStr) ?? Math.floor(Date.now() / DAY_MS);
  let minDay = Infinity;
  let maxDay = -Infinity;

  for (const t of tasks || []) {
    const span = resolveTaskSpan(t);
    if (!span.scheduled) continue;
    if (span.startDay < minDay) minDay = span.startDay;
    if (span.endDay > maxDay) maxDay = span.endDay;
  }

  if (!Number.isFinite(minDay) || !Number.isFinite(maxDay)) {
    minDay = todayDay - 7;
    maxDay = todayDay + 35;
  } else {
    minDay = Math.min(minDay - 7, todayDay - 5);
    maxDay = Math.max(maxDay + 14, minDay + 42, todayDay + 14);
  }

  return {
    startDay: minDay,
    endDay: maxDay,
    totalDays: maxDay - minDay + 1,
    todayDay,
  };
}

/** Builds a clean orthogonal SVG path from (x1, y1) to (x2, y2). */
export function buildDependencyPath({ x1, y1, x2, y2, rowHeight = 40 }) {
  const stub = 12;
  if (x2 >= x1 + stub * 2) {
    const midX = Math.round(x1 + (x2 - x1) / 2);
    return `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`;
  }
  // When successor starts before or close to predecessor's finish, route neatly around the row gap
  const dir = y2 >= y1 ? 1 : -1;
  const midY = Math.round(y1 + dir * (rowHeight / 2));
  const outX = Math.round(x1 + stub);
  const inX = Math.round(x2 - stub);
  return `M ${x1} ${y1} H ${outX} V ${midY} H ${inX} V ${y2} H ${x2}`;
}
