// ClickUp-style interactive Gantt chart for projects & tasks.
// Supports:
//  - Dragging bars to reschedule (start_on & due_on)
//  - Resizing either edge of a bar to adjust start_on or due_on
//  - Dragging from either end connector dot to another bar to create dependencies
//  - Clicking dependency arrows to inspect or remove links
//  - Clicking any bar (or task name) to open the task edit popup modal
//  - Clicking an unscheduled task's timeline row to schedule it on that date, for one day
//  - Clicking the empty space below the rows (or a project's own row) to add a one-day task there
//  - Settings popover: highlight critical path (CPM), toggle dependency arrows/bar labels,
//    and configure left-hand columns
//  - Full-screen mode (Esc to exit) and Day / Week / Month zoom scales.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Info, Segmented, Tag, Toggle, cx } from '../../components/ui.jsx';
import {
  DEFAULT_GANTT_SETTINGS,
  GANTT_COLUMNS,
  GANTT_COLUMN_BY_ID,
  GANTT_SCALES,
  GANTT_SCALE_BY_ID,
  buildDependencyPath,
  computeCriticalPath,
  computeTimelineBounds,
  dayToIso,
  loadGanttSettings,
  resolveDependencyLink,
  resolveTaskSpan,
  saveGanttSettings,
  shiftTaskSpan,
} from '../../lib/gantt.js';
import { useDragSort } from '../useDragSort.js';
import { rankOf, reorderRanks } from '../../lib/reorder.js';
import { outline, priorities, states, statusOf } from '../../lib/taskWorkspace.js';
import { dayMonth, daysUntil, initials, todayIso } from '../format.js';

const ROW_HEIGHT = 40;
const GROUP_ROW_HEIGHT = 34;
const HEADER_HEIGHT = 54;
const BLANK_HEIGHT = ROW_HEIGHT * 2;
const ROW_HINT = 'pointer-events-none sticky left-3 md:left-[calc(var(--pane)+12px)] top-1/2 hidden -translate-y-1/2 rounded bg-white/90 px-2 py-0.5 text-[11px] font-medium text-brand shadow-sm ring-1 ring-brand/20 group-hover/row:inline-block';
const DRAG_THRESHOLD_PX = 4;

const STATUS_BAR_CLS = {
  done: 'bg-emerald-600/90 text-white border-emerald-700/40',
  active: 'bg-brand text-white border-brand/40',
  waiting: 'bg-amber-500 text-white border-amber-600/40',
  todo: 'bg-ink/85 text-white border-ink/40',
};

const STATUS_BADGE_CLS = {
  todo: 'bg-slate-100 text-slate-700',
  active: 'bg-sky-100 text-sky-800',
  waiting: 'bg-amber-100 text-amber-900',
  done: 'bg-emerald-50 text-emerald-700',
};

const PRIORITY_TONE = {
  urgent: 'text-rose-600 font-semibold',
  high: 'text-orange-600 font-medium',
  normal: 'text-muted',
  low: 'text-muted/70',
};

const MONTH_FMT = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const DAY_SHORT_FMT = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow', timeZone: 'UTC' });

function formatShortRange(startIso, endIso) {
  if (!startIso && !endIso) return 'Unscheduled';
  if (!startIso || startIso === endIso) return dayMonth(endIso || startIso);
  return `${dayMonth(startIso)} → ${dayMonth(endIso)}`;
}

/**
 * @param {object} props
 * @param {Array<{p: object, tasks: Array<object>}>} props.cards   projects with their visible tasks
 * @param {Map<string, string>} props.people                       contact_id -> name
 * @param {(project: object) => boolean} props.canWriteProject     write permission check
 * @param {(task: object) => void} props.onTaskClick               opens task popup modal
 * @param {(task: object, patch: object) => Promise<void>} props.onUpdateTask
 * @param {(project: object, dates: {start_on, due_on}) => void} [props.onAddTask]  new task on a clicked day
 * @param {boolean} [props.singleProject]                          true inside ProjectPage
 */
export default function GanttChart({
  cards = [],
  people = new Map(),
  canWriteProject = () => false,
  onTaskClick,
  onUpdateTask,
  onAddTask,
  singleProject = false,
}) {
  const [settings, setSettings] = useState(() => loadGanttSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
  const [dragState, setDragState] = useState(null); // { type:'move'|'resize-start'|'resize-end', task, startX, deltaDays, moved }
  const [connectState, setConnectState] = useState(null); // { sourceTask, sourceEnd:'start'|'end', x1, y1, curX, curY, hoverTaskId }
  const [selectedEdge, setSelectedEdge] = useState(null); // { predId, succId, predName, succName, canWrite }
  const [feedback, setFeedback] = useState(null); // { tone:'info'|'error', text }
  const [busyId, setBusyId] = useState(null);

  const scrollRef = useRef(null);
  const timelineBodyRef = useRef(null);
  const settingsRef = useRef(null);
  const initialScrolledRef = useRef(false);

  const updateSettings = useCallback((updater) => {
    setSettings((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      return saveGanttSettings(next);
    });
  }, []);

  // Close settings popover on outside click / Esc, and exit full screen on Esc (when no modal is open)
  useEffect(() => {
    const onPointer = (e) => {
      if (settingsOpen && settingsRef.current && !settingsRef.current.contains(e.target)) {
        setSettingsOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (selectedEdge) {
        setSelectedEdge(null);
        return;
      }
      if (fullScreen && !document.querySelector('[role="dialog"]')) {
        setFullScreen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [settingsOpen, selectedEdge, fullScreen]);

  // Lock body scroll when full screen is active
  useEffect(() => {
    if (!fullScreen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [fullScreen]);

  const showToast = useCallback((text, tone = 'info') => {
    setFeedback({ text, tone });
  }, []);

  useEffect(() => {
    if (!feedback) return undefined;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  const allTasks = useMemo(
    () => cards.flatMap((c) => c.tasks || []),
    [cards],
  );
  const projectById = useMemo(
    () => new Map(cards.map((c) => [c.p.id, c.p])),
    [cards],
  );
  const taskById = useMemo(
    () => new Map(allTasks.map((t) => [t.id, t])),
    [allTasks],
  );

  // Ranks saved by a drag that the server has not answered yet, so rows stay where they were dropped.
  const [pendingRanks, setPendingRanks] = useState(() => new Map());

  // Build ordered display rows (project group headers in multi-project mode, stage/outline rows in single-project mode)
  const buildRows = useCallback((ranks) => {
    const list = [];
    const multi = !singleProject && cards.length > 1;
    const rank = (t) => ranks.get(t.id) ?? rankOf(t);
    for (const { p, tasks: pTasks } of cards) {
      if (multi) {
        list.push({ kind: 'project', id: `proj:${p.id}`, project: p, count: pTasks.length });
        if (collapsedGroups.has(p.id)) continue;
      }
      const visible = new Set(pTasks.map((t) => t.id));
      for (const { task, depth } of outline([...pTasks].sort((a, b) => rank(a) - rank(b)), new Set())) {
        // Rows move among those under the same visible parent.
        const siblings = `${p.id}/${visible.has(task.parent_id) ? task.parent_id : ''}`;
        list.push({ kind: 'task', id: task.id, task, project: p, depth, siblings });
      }
    }
    return list;
  }, [cards, singleProject, collapsedGroups]);
  const restingRows = useMemo(() => buildRows(pendingRanks), [buildRows, pendingRanks]);

  // Each task with its subtasks is one block, in resting position.
  const blockOf = (id) => {
    const at = restingRows.findIndex((r) => r.id === id);
    if (at < 0) return [];
    let end = at + 1;
    while (end < restingRows.length && restingRows[end].kind === 'task' && restingRows[end].depth > restingRows[at].depth) end += 1;
    return restingRows.slice(at, end);
  };
  const siblingsOf = (row) => restingRows.filter((r) => r.kind === 'task' && r.siblings === row.siblings);
  const ranksOf = (peers) => peers.map((r) => pendingRanks.get(r.id) ?? rankOf(r.task));

  // Moving a row keeps its parent and its dates. Only rows whose rank changes are saved.
  const reorder = async (peers, from, to) => {
    const changes = [...reorderRanks(ranksOf(peers), from, to)].map(([i, rank]) => [peers[i].task, rank]);
    if (!changes.length) return;
    setPendingRanks((prev) => new Map([...prev, ...changes.map(([t, rank]) => [t.id, rank])]));
    try {
      for (const [task, ganttOrder] of changes) await onUpdateTask(task, { data: { ...task.data, ganttOrder } });
    } catch (e) {
      showToast(e?.message || 'Could not save the new order.', 'error');
    } finally {
      setPendingRanks((prev) => {
        const next = new Map(prev);
        for (const [t, rank] of changes) if (next.get(t.id) === rank) next.delete(t.id);
        return next;
      });
    }
  };
  const rowSort = useDragSort({
    onDrop: (from, to, ids) => reorder(ids.map((id) => restingRows.find((r) => r.id === id)).filter(Boolean), from, to),
  });
  const startRowDrag = (e, row) => {
    const peers = siblingsOf(row);
    const top = new Map();
    let y = 0;
    for (const r of restingRows) { top.set(r.id, y); y += r.kind === 'project' ? GROUP_ROW_HEIGHT : ROW_HEIGHT; }
    rowSort.start(e, {
      id: row.id,
      ids: peers.map((r) => r.id),
      blocks: peers.map((r) => ({ start: top.get(r.id), size: blockOf(r.id).length * ROW_HEIGHT })),
      scroller: scrollRef.current,
    });
  };
  const nudgeRow = (e, row) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const peers = siblingsOf(row);
    const from = peers.findIndex((r) => r.id === row.id);
    if (peers[from + step]) reorder(peers, from, from + step);
  };

  // While a row is dragged the chart shows the order it would get.
  const rowDrag = rowSort.drag;
  const draggedIds = new Set(rowDrag ? blockOf(rowDrag.id).map((r) => r.id) : []);
  const dragTo = rowDrag?.to;
  const rows = useMemo(() => {
    if (!rowDrag || rowDrag.to === rowDrag.from) return restingRows;
    const peers = rowDrag.ids.map((id) => restingRows.find((r) => r.id === id));
    if (peers.some((r) => !r)) return restingRows;
    const changes = reorderRanks(peers.map((r) => pendingRanks.get(r.id) ?? rankOf(r.task)), rowDrag.from, rowDrag.to);
    return buildRows(new Map([...pendingRanks, ...[...changes].map(([i, rank]) => [peers[i].id, rank])]));
  }, [restingRows, buildRows, pendingRanks, rowDrag?.id, dragTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Apply live drag preview to the task being dragged so critical path & bars update smoothly
  const effectiveTasks = useMemo(() => {
    if (!dragState || !dragState.moved || dragState.deltaDays === 0) return allTasks;
    const preview = shiftTaskSpan(dragState.task, dragState.type, dragState.deltaDays);
    if (!preview) return allTasks;
    return allTasks.map((t) =>
      t.id === dragState.task.id
        ? { ...t, start_on: preview.start_on, due_on: preview.due_on }
        : t,
    );
  }, [allTasks, dragState]);

  const effectiveTaskById = useMemo(
    () => new Map(effectiveTasks.map((t) => [t.id, t])),
    [effectiveTasks],
  );

  const todayStr = todayIso();
  const bounds = useMemo(
    () => computeTimelineBounds(effectiveTasks, todayStr),
    [effectiveTasks, todayStr],
  );

  const scaleCfg = GANTT_SCALE_BY_ID[settings.scale] || GANTT_SCALES[0];
  const dayWidth = scaleCfg.dayWidth;
  const timelineWidth = Math.max(600, bounds.totalDays * dayWidth);

  const cpm = useMemo(
    () => computeCriticalPath(effectiveTasks),
    [effectiveTasks],
  );

  // Columns configuration
  const availableColumns = useMemo(
    () => GANTT_COLUMNS.filter((c) => !c.multiProjectOnly || !singleProject),
    [singleProject],
  );
  const activeColumns = useMemo(() => {
    const allowed = new Set(availableColumns.map((c) => c.id));
    const cols = settings.columns.filter((id) => allowed.has(id)).map((id) => GANTT_COLUMN_BY_ID[id]).filter(Boolean);
    if (!cols.some((c) => c.id === 'name')) cols.unshift(GANTT_COLUMN_BY_ID.name);
    return cols;
  }, [settings.columns, availableColumns]);

  const leftPaneWidth = useMemo(
    () => activeColumns.reduce((sum, c) => sum + c.width, 0),
    [activeColumns],
  );

  // Build day & month header cells
  const { days, months } = useMemo(() => {
    const dayCells = [];
    const monthSpans = [];
    let currentMonthKey = null;

    for (let i = 0; i < bounds.totalDays; i += 1) {
      const dayNum = bounds.startDay + i;
      const d = new Date(dayNum * 86400000);
      const iso = d.toISOString().slice(0, 10);
      const dow = d.getUTCDay(); // 0=Sun, 6=Sat
      const mKey = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
      if (mKey !== currentMonthKey) {
        currentMonthKey = mKey;
        monthSpans.push({ key: mKey, label: MONTH_FMT.format(d), startIdx: i, count: 1 });
      } else {
        monthSpans[monthSpans.length - 1].count += 1;
      }
      dayCells.push({
        dayNum,
        iso,
        dayOfMonth: d.getUTCDate(),
        weekday: DAY_SHORT_FMT.format(d),
        isWeekend: dow === 0 || dow === 6,
        isMonday: dow === 1,
        isToday: dayNum === bounds.todayDay,
        x: i * dayWidth,
      });
    }
    return { days: dayCells, months: monthSpans };
  }, [bounds.startDay, bounds.totalDays, bounds.todayDay, dayWidth]);

  // A chart of one project keeps an empty strip under its rows, where a click adds a task.
  const canAddTo = (project) => Boolean(onAddTask && canWriteProject(project));
  const onlyProject = cards.length === 1 ? cards[0].p : null;
  const blankProject = onlyProject && canAddTo(onlyProject) ? onlyProject : null;

  // Compute vertical y-offsets & bar geometry for every row
  const { rowLayout, barRectById, totalBodyHeight } = useMemo(() => {
    const layout = [];
    const rects = new Map();
    let y = 0;
    for (const r of rows) {
      const h = r.kind === 'project' ? GROUP_ROW_HEIGHT : ROW_HEIGHT;
      let bar = null;
      if (r.kind === 'task') {
        const effTask = effectiveTaskById.get(r.task.id) || r.task;
        const span = resolveTaskSpan(effTask);
        if (span.scheduled) {
          const left = (span.startDay - bounds.startDay) * dayWidth + 2;
          const width = Math.max(dayWidth - 4, span.durationDays * dayWidth - 4);
          const centerY = y + h / 2;
          bar = {
            left,
            right: left + width,
            width,
            top: y + 7,
            height: h - 14,
            centerY,
            span,
          };
          rects.set(r.task.id, { ...bar, task: effTask, project: r.project });
        }
      }
      layout.push({ ...r, y, height: h, bar });
      y += h;
    }
    return { rowLayout: layout, barRectById: rects, totalBodyHeight: Math.max(y + (blankProject ? BLANK_HEIGHT : 0), ROW_HEIGHT * 3) };
  }, [rows, effectiveTaskById, bounds.startDay, dayWidth, Boolean(blankProject)]); // eslint-disable-line react-hooks/exhaustive-deps

  // The table draws rows in resting order, so nothing is remounted mid-drag, at their live position.
  // The dragged block follows the pointer and dropSlot marks where it would land.
  const placed = new Map(rowLayout.map((r) => [r.id, r]));
  const restingTop = rowDrag ? rowDrag.blocks[rowDrag.from].start : 0;
  const slotTop = rowDrag ? placed.get(rowDrag.id)?.y ?? restingTop : 0;
  const leftRows = restingRows.map((r) => {
    const row = placed.get(r.id) || { ...r, y: 0, height: ROW_HEIGHT };
    return draggedIds.has(r.id) ? { ...row, y: row.y - slotTop + restingTop + rowDrag.delta } : row;
  });
  const dropSlot = rowDrag ? { top: slotTop, height: rowDrag.blocks[rowDrag.from].size } : null;

  // Dependency edges between visible scheduled tasks
  const dependencyEdges = useMemo(() => {
    if (!settings.showDependencies) return [];
    const edges = [];
    for (const [succId, succRect] of barRectById.entries()) {
      const deps = succRect.task.depends_on || [];
      for (const predId of deps) {
        const predRect = barRectById.get(predId);
        if (!predRect) continue;
        const edgeKey = `${predId}->${succId}`;
        edges.push({
          key: edgeKey,
          predId,
          succId,
          predName: predRect.task.name,
          succName: succRect.task.name,
          project: succRect.project,
          x1: predRect.right,
          y1: predRect.centerY,
          x2: succRect.left,
          y2: succRect.centerY,
          critical: cpm.criticalEdges.has(edgeKey),
          d: buildDependencyPath({
            x1: predRect.right,
            y1: predRect.centerY,
            x2: succRect.left,
            y2: succRect.centerY,
            rowHeight: ROW_HEIGHT,
          }),
        });
      }
    }
    return edges;
  }, [settings.showDependencies, barRectById, cpm.criticalEdges]);

  const scrollToToday = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    const todayX = (bounds.todayDay - bounds.startDay) * dayWidth;
    const visibleTimeline = Math.max(200, el.clientWidth - leftPaneWidth);
    const target = Math.max(0, todayX + (window.innerWidth<768 ? leftPaneWidth : 0) - visibleTimeline * 0.25);
    if (smooth && typeof el.scrollTo === 'function') {
      el.scrollTo({ left: target, behavior: 'smooth' });
    } else {
      el.scrollLeft = target;
    }
  }, [bounds.todayDay, bounds.startDay, dayWidth, leftPaneWidth]);

  useEffect(() => {
    if (initialScrolledRef.current) return;
    initialScrolledRef.current = true;
    if(window.innerWidth>=768) scrollToToday(false);
  }, [scrollToToday]);

  const dragRef = useRef(null);
  dragRef.current = dragState;
  const dragActive = Boolean(dragState);

  // Pointer handlers for moving / resizing a task bar
  useEffect(() => {
    if (!dragActive) return undefined;

    const onMove = (e) => {
      const cur = dragRef.current;
      if (!cur) return;
      const dx = e.clientX - cur.startX;
      const moved = cur.moved || Math.abs(dx) >= DRAG_THRESHOLD_PX;
      const deltaDays = Math.round(dx / dayWidth);
      if (moved !== cur.moved || deltaDays !== cur.deltaDays) {
        setDragState((prev) => (prev ? { ...prev, moved, deltaDays } : null));
      }
    };

    const onUp = async () => {
      const current = dragRef.current;
      setDragState(null);
      if (!current) return;
      if (!current.moved) {
        onTaskClick?.(current.task);
        return;
      }
      if (current.deltaDays === 0) return;
      const next = shiftTaskSpan(current.task, current.type, current.deltaDays);
      if (!next) return;
      if (next.start_on === current.task.start_on && next.due_on === current.task.due_on) return;
      setBusyId(current.task.id);
      try {
        await onUpdateTask?.(current.task, { start_on: next.start_on, due_on: next.due_on });
      } catch (err) {
        showToast(err?.message || 'Could not update task dates.', 'error');
      } finally {
        setBusyId(null);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragActive, dayWidth, onTaskClick, onUpdateTask, showToast]);

  const connectRef = useRef(null);
  connectRef.current = connectState;
  const connectActive = Boolean(connectState);

  // Pointer handlers for ClickUp-style bar-to-bar dependency connector dragging
  useEffect(() => {
    if (!connectActive) return undefined;

    const getTimelinePoint = (clientX, clientY) => {
      const rect = timelineBodyRef.current?.getBoundingClientRect();
      const cur = connectRef.current;
      if (!rect) return { x: cur?.curX || 0, y: cur?.curY || 0 };
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    };

    const findHoverTaskId = (clientX, clientY) => {
      const el = document.elementFromPoint(clientX, clientY);
      const barEl = el?.closest?.('[data-gantt-task-id]');
      return barEl?.getAttribute('data-gantt-task-id') || null;
    };

    const onMove = (e) => {
      const pt = getTimelinePoint(e.clientX, e.clientY);
      const hoverTaskId = findHoverTaskId(e.clientX, e.clientY);
      setConnectState((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y, hoverTaskId } : null));
    };

    const onUp = async (e) => {
      const current = connectRef.current;
      const hoverTaskId = findHoverTaskId(e.clientX, e.clientY) || current?.hoverTaskId;
      setConnectState(null);
      if (!current || !hoverTaskId || hoverTaskId === current.sourceTask.id) return;
      const targetTask = taskById.get(hoverTaskId);
      const res = resolveDependencyLink({
        tasks: allTasks,
        sourceTask: current.sourceTask,
        sourceEnd: current.sourceEnd,
        targetTask,
      });
      if (!res.ok) {
        showToast(res.reason, 'error');
        return;
      }
      const proj = projectById.get(res.dependent.project_id);
      if (proj && !canWriteProject(proj)) {
        showToast('You have read-only access to this project.', 'error');
        return;
      }
      setBusyId(res.dependentId);
      try {
        await onUpdateTask?.(res.dependent, { depends_on: res.nextDependsOn });
        showToast(`Linked "${res.dependency.name}" → "${res.dependent.name}".`, 'info');
      } catch (err) {
        showToast(err?.message || 'Could not save dependency.', 'error');
      } finally {
        setBusyId(null);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [connectActive, allTasks, taskById, projectById, canWriteProject, onUpdateTask, showToast]);

  const startBarGesture = (e, task, project, type) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const writable = canWriteProject(project);
    if (!writable) {
      if (type === 'move') onTaskClick?.(task);
      return;
    }
    setSelectedEdge(null);
    setDragState({
      type,
      task,
      startX: e.clientX,
      deltaDays: 0,
      moved: false,
    });
  };

  const startDependencyDrag = (e, task, project, sourceEnd, bar) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (!canWriteProject(project)) {
      showToast('Read-only access: cannot link dependencies.', 'error');
      return;
    }
    setSelectedEdge(null);
    const x1 = sourceEnd === 'start' ? bar.left : bar.right;
    const y1 = bar.centerY;
    setConnectState({
      sourceTask: task,
      sourceEnd,
      x1,
      y1,
      curX: x1,
      curY: y1,
      hoverTaskId: null,
    });
  };

  const clickedDay = (e) => {
    const rect = timelineBodyRef.current?.getBoundingClientRect();
    return rect ? dayToIso(bounds.startDay + Math.floor(Math.max(0, e.clientX - rect.left) / dayWidth)) : null;
  };
  const addTaskOn = (e, project) => {
    const iso = clickedDay(e);
    if (iso) onAddTask(project, { start_on: iso, due_on: iso });
  };

  const scheduleUnscheduledTask = async (e, task, project) => {
    if (!canWriteProject(project)) {
      onTaskClick?.(task);
      return;
    }
    const targetIso = clickedDay(e);
    if (!targetIso) return;
    setBusyId(task.id);
    try {
      await onUpdateTask?.(task, { start_on: targetIso, due_on: targetIso });
      showToast(`Scheduled "${task.name}" on ${dayMonth(targetIso)}.`, 'info');
    } catch (err) {
      showToast(err?.message || 'Could not schedule task.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const removeSelectedDependency = async () => {
    if (!selectedEdge) return;
    const succ = taskById.get(selectedEdge.succId);
    if (!succ) {
      setSelectedEdge(null);
      return;
    }
    setBusyId(succ.id);
    try {
      const nextDeps = (succ.depends_on || []).filter((id) => id !== selectedEdge.predId);
      await onUpdateTask?.(succ, { depends_on: nextDeps });
      showToast(`Removed link "${selectedEdge.predName}" → "${selectedEdge.succName}".`, 'info');
      setSelectedEdge(null);
    } catch (err) {
      showToast(err?.message || 'Could not remove dependency.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleColumn = (colId) => {
    if (colId === 'name') return;
    updateSettings((prev) => {
      const exists = prev.columns.includes(colId);
      const nextCols = exists
        ? prev.columns.filter((id) => id !== colId)
        : [...prev.columns, colId];
      // Preserve canonical column order from GANTT_COLUMNS
      const ordered = GANTT_COLUMNS.map((c) => c.id).filter((id) => nextCols.includes(id));
      return { ...prev, columns: ordered };
    });
  };

  const toggleGroup = (projectId) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const connectPreview = useMemo(() => {
    if (!connectState || !connectState.hoverTaskId || connectState.hoverTaskId === connectState.sourceTask.id) {
      return null;
    }
    const targetTask = taskById.get(connectState.hoverTaskId);
    return resolveDependencyLink({
      tasks: allTasks,
      sourceTask: connectState.sourceTask,
      sourceEnd: connectState.sourceEnd,
      targetTask,
    });
  }, [connectState, allTasks, taskById]);

  const todayX = (bounds.todayDay - bounds.startDay) * dayWidth + Math.floor(dayWidth / 2);

  const renderLeftCell = (col, row) => {
    const t = effectiveTaskById.get(row.task.id) || row.task;
    const span = resolveTaskSpan(t);
    const st = statusOf(t);
    const assignee = people.get(t.owner_contact_id) || t.data?.owner || '';
    const isCritical = settings.showCriticalPath && cpm.criticalTaskIds.has(t.id);

    switch (col.id) {
      case 'name':
        return (
          <div
            className="flex min-w-0 items-center gap-1.5"
            style={{ paddingLeft: Math.min(row.depth || 0, 4) * 14 }}
          >
            {isCritical && (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-rose-600"
                title="On critical path"
                aria-label="Critical path"
              />
            )}
            <button
              type="button"
              onClick={() => onTaskClick?.(row.task)}
              title={t.name}
              className={cx(
                'min-w-0 flex-1 truncate text-left text-[12.5px] font-medium hover:text-brand',
                t.done_at ? 'text-muted line-through' : 'text-ink',
              )}
            >
              {t.name}
            </button>
          </div>
        );
      case 'status':
        return (
          <span className={cx('inline-flex truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', STATUS_BADGE_CLS[st] || STATUS_BADGE_CLS.todo)}>
            {states[st] || 'To do'}
          </span>
        );
      case 'assignee':
        return assignee ? (
          <span title={assignee} className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink">
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-soft text-[9.5px] font-bold text-brand">
              {initials(assignee)}
            </span>
            <span className="truncate">{assignee.split(' ')[0]}</span>
          </span>
        ) : (
          <span className="text-[11px] text-muted/60">—</span>
        );
      case 'start_on':
        return (
          <span className="text-[11.5px] tabular-nums text-muted">
            {span.scheduled ? dayMonth(span.start) : '—'}
          </span>
        );
      case 'due_on': {
        const overdue = !t.done_at && t.due_on && daysUntil(t.due_on) < 0;
        return (
          <span className={cx('text-[11.5px] tabular-nums', overdue ? 'font-semibold text-rose-700' : 'text-muted')}>
            {t.due_on ? dayMonth(t.due_on) : '—'}
          </span>
        );
      }
      case 'duration':
        return (
          <span className="text-[11.5px] tabular-nums text-muted">
            {span.scheduled ? `${span.durationDays}d` : '—'}
          </span>
        );
      case 'priority':
        return (
          <span className={cx('text-[11.5px]', PRIORITY_TONE[t.priority || 'normal'])}>
            {priorities[t.priority || 'normal'] || 'Normal'}
          </span>
        );
      case 'stage':
        return <span className="truncate text-[11.5px] text-muted">{t.stage || '—'}</span>;
      case 'checklist':
        return t.checklist?.length ? (
          <span className="text-[11.5px] tabular-nums text-muted">
            {t.checklist.filter((c) => c.done).length}/{t.checklist.length}
          </span>
        ) : (
          <span className="text-[11px] text-muted/60">—</span>
        );
      case 'project':
        return <span className="truncate text-[11.5px] text-muted">{row.project?.name || '—'}</span>;
      default:
        return null;
    }
  };

  const chartContent = (
    <div
      className={cx(
        'flex flex-col bg-white',
        fullScreen
          ? 'fixed inset-0 z-[60] h-[100dvh] w-screen'
          : 'overflow-hidden rounded-xl border border-line shadow-card',
      )}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            size="sm"
            label="Gantt zoom scale"
            value={settings.scale}
            onChange={(scale) => updateSettings({ scale })}
            options={GANTT_SCALES.map((s) => ({ value: s.id, label: s.label }))}
          />
          <Button size="sm" variant="ghost" onClick={() => scrollToToday(true)}>
            Today
          </Button>
          <button
            type="button"
            onClick={() => updateSettings((prev) => ({ ...prev, showCriticalPath: !prev.showCriticalPath }))}
            aria-pressed={settings.showCriticalPath}
            className={cx(
              'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition',
              settings.showCriticalPath
                ? 'border-rose-300 bg-rose-50 text-rose-700'
                : 'border-line bg-white text-muted hover:bg-paper hover:text-ink',
            )}
            title="Highlight tasks and dependency links on the critical path"
          >
            <span
              className={cx(
                'h-2 w-2 rounded-full',
                settings.showCriticalPath ? 'bg-rose-600' : 'bg-muted/50',
              )}
              aria-hidden="true"
            />
            <span>Critical path</span>
            {settings.showCriticalPath && cpm.criticalTaskIds.size > 0 && (
              <span className="rounded-full bg-rose-600 px-1.5 text-[10px] text-white tabular-nums">
                {cpm.criticalTaskIds.size}
              </span>
            )}
          </button>
          <Info>Drag a bar to reschedule it, its edges to resize, or its end dots to link dependencies. Click a bar to edit.</Info>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Gantt settings popover */}
          <div ref={settingsRef} className="relative">
            <Button
              size="sm"
              variant={settingsOpen ? 'primary' : 'secondary'}
              onClick={() => setSettingsOpen((v) => !v)}
              aria-expanded={settingsOpen}
              aria-haspopup="true"
            >
              Gantt settings
            </Button>
            {settingsOpen && (
              <div
                className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-line bg-white p-3.5 text-left shadow-float"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="space-y-3">
                  <div>
                    <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      Display options
                    </div>
                    <div className="space-y-2">
                      <Toggle
                        checked={settings.showCriticalPath}
                        onChange={(v) => updateSettings({ showCriticalPath: v })}
                        label="Highlight critical path"
                        info="Marks zero-slack tasks & driving dependencies in red"
                      />
                      <Toggle
                        checked={settings.showDependencies}
                        onChange={(v) => updateSettings({ showDependencies: v })}
                        label="Show dependency arrows"
                      />
                      <Toggle
                        checked={settings.showBarLabels}
                        onChange={(v) => updateSettings({ showBarLabels: v })}
                        label="Show task names on bars"
                      />
                    </div>
                  </div>

                  <div className="border-t border-line pt-2.5">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        Left-hand columns
                      </span>
                      <button
                        type="button"
                        onClick={() => updateSettings({ columns: DEFAULT_GANTT_SETTINGS.columns })}
                        className="text-[11px] font-medium text-brand hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
                      {availableColumns.map((col) => {
                        const checked = settings.columns.includes(col.id);
                        return (
                          <label
                            key={col.id}
                            className={cx(
                              'flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs',
                              col.required ? 'opacity-70' : 'cursor-pointer hover:bg-paper',
                            )}
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={col.required}
                                onChange={() => toggleColumn(col.id)}
                                className="h-3.5 w-3.5 accent-brand"
                              />
                              <span className="font-medium text-ink">{col.label}</span>
                            </span>
                            {col.required && <span className="text-[10px] text-muted">Pinned</span>}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => setFullScreen((v) => !v)}
            aria-label={fullScreen ? 'Exit full screen' : 'Full screen Gantt chart'}
            title={fullScreen ? 'Exit full screen (Esc)' : 'Full screen'}
          >
            {fullScreen ? 'Exit full screen' : 'Full screen'}
          </Button>
        </div>
      </div>

      {/* Status / selected dependency bar */}
      {(feedback || selectedEdge || connectState) && (
        <div
          role="status"
          className={cx(
            'flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-xs',
            feedback?.tone === 'error'
              ? 'bg-rose-50 text-rose-800'
              : connectState && connectPreview && !connectPreview.ok
                ? 'bg-amber-50 text-amber-900'
                : 'bg-brand-soft/60 text-ink',
          )}
        >
          {connectState ? (
            <span>
              {connectPreview
                ? connectPreview.ok
                  ? `Release to link: "${connectPreview.dependency.name}" → "${connectPreview.dependent.name}"`
                  : connectPreview.reason
                : connectState.sourceEnd === 'end'
                  ? `Dragging from finish of "${connectState.sourceTask.name}" — drop onto a task that depends on it.`
                  : `Dragging from start of "${connectState.sourceTask.name}" — drop onto the task it waits for.`}
            </span>
          ) : selectedEdge ? (
            <>
              <span>
                Dependency: <strong>{selectedEdge.predName}</strong> → <strong>{selectedEdge.succName}</strong>
              </span>
              <div className="flex items-center gap-2">
                {selectedEdge.canWrite && (
                  <Button size="sm" variant="danger" disabled={Boolean(busyId)} onClick={removeSelectedDependency} className="h-6 px-2 text-[11px]">
                    Remove link
                  </Button>
                )}
                <button type="button" onClick={() => setSelectedEdge(null)} className="text-muted hover:text-ink">
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <span>{feedback.text}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-muted hover:text-ink">
                ×
              </button>
            </>
          )}
        </div>
      )}

      {/* Main split scroll container */}
      <div
        ref={scrollRef}
        className={cx(
          'relative flex-1 overflow-auto select-none',
          fullScreen ? 'min-h-0' : 'max-h-[68vh] min-h-[340px]',
        )}
      >
        <div style={{ width: leftPaneWidth + timelineWidth, minWidth: '100%' }}>
          {/* Sticky Header Row */}
          <div className="sticky top-0 z-30 flex border-b border-line bg-paper" style={{ height: HEADER_HEIGHT }}>
            {/* Top-left pinned columns header */}
            <div
              className="md:sticky md:left-0 z-40 flex shrink-0 items-end border-r border-line bg-paper shadow-[2px_0_6px_-4px_rgba(15,26,22,0.16)]"
              style={{ width: leftPaneWidth }}
            >
              {activeColumns.map((col, idx) => (
                <div
                  key={col.id}
                  className={cx(
                    'flex h-full items-center justify-between gap-1 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted',
                    idx > 0 && 'border-l border-line/60',
                  )}
                  style={{ width: col.width }}
                >
                  <span className="truncate">{col.label}</span>
                  {idx === activeColumns.length - 1 && (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      title="Edit visible columns"
                      aria-label="Edit visible columns"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-sm font-bold text-muted hover:bg-white hover:text-brand"
                    >
                      +
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Right timeline date scale header */}
            <div className="relative shrink-0 bg-paper" style={{ width: timelineWidth }}>
              {/* Top row: Months */}
              <div className="flex h-[24px] border-b border-line/80">
                {months.map((m) => (
                  <div
                    key={m.key}
                    className="flex items-center truncate border-r border-line/70 px-2 text-[11px] font-semibold text-ink"
                    style={{ width: m.count * dayWidth }}
                  >
                    {m.label}
                  </div>
                ))}
              </div>
              {/* Bottom row: Days / Week markers */}
              <div className="relative flex h-[30px]">
                {days.map((d) => {
                  const showLabel =
                    settings.scale === 'day' ||
                    (settings.scale === 'week' && (d.isMonday || d.dayOfMonth === 1)) ||
                    (settings.scale === 'month' && (d.dayOfMonth === 1 || d.dayOfMonth === 15));
                  return (
                    <div
                      key={d.iso}
                      className={cx(
                        'flex shrink-0 flex-col items-center justify-center border-r border-line/40 text-[10px] tabular-nums',
                        d.isWeekend && 'bg-ink/[0.03]',
                        d.isToday && 'bg-brand-soft font-bold text-brand',
                      )}
                      style={{ width: dayWidth }}
                    >
                      {settings.scale === 'day' ? (
                        <>
                          <span className="leading-none text-[9px] text-muted">{d.weekday}</span>
                          <span className="leading-tight text-ink">{d.dayOfMonth}</span>
                        </>
                      ) : showLabel ? (
                        <span className="whitespace-nowrap text-[10px] text-muted">{d.dayOfMonth}</span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Body: Left pinned table + Right timeline canvas */}
          {rowLayout.length === 0 && !blankProject ? (
            <div className="px-6 py-12 text-center text-sm text-muted">
              No tasks in this view yet.
            </div>
          ) : (
            <div className="relative flex" style={{ height: totalBodyHeight }}>
              {/* Left sticky table body */}
              <div
                className="relative md:sticky md:left-0 z-20 shrink-0 border-r border-line bg-white shadow-[2px_0_6px_-4px_rgba(15,26,22,0.16)]"
                style={{ width: leftPaneWidth, height: totalBodyHeight }}
              >
                {dropSlot && (
                  <div className="absolute inset-x-0 border-y-2 border-brand bg-brand-soft" style={{ top: dropSlot.top, height: dropSlot.height }} aria-hidden="true" />
                )}
                {leftRows.map((row) =>
                  row.kind === 'project' ? (
                    <div
                      key={row.id}
                      onClick={() => toggleGroup(row.project.id)}
                      className="absolute inset-x-0 flex cursor-pointer items-center gap-2 border-b border-line bg-paper px-2.5 text-xs font-semibold text-ink"
                      style={{ top: row.y, height: row.height }}
                    >
                      <span className="w-4 text-center text-muted" aria-hidden="true">
                        {collapsedGroups.has(row.project.id) ? '▸' : '▾'}
                      </span>
                      <span className="truncate">{row.project.name}</span>
                      <Tag tone="neutral" className="ml-auto shrink-0 tabular-nums">
                        {row.count}
                      </Tag>
                    </div>
                  ) : (
                    <div
                      key={row.id}
                      data-gantt-row={row.id}
                      className={cx(
                        'absolute inset-x-0 flex items-center border-b border-line/70',
                        draggedIds.has(row.id)
                          ? 'z-10 bg-white/95 shadow-float ring-1 ring-brand'
                          : cx('bg-white hover:bg-[#fbfcfd]', rowDrag && 'transition-[top] duration-150'),
                      )}
                      style={{ top: row.y, height: row.height }}
                    >
                      {activeColumns.map((col, idx) => (
                        <div
                          key={col.id}
                          className={cx(
                            'flex h-full min-w-0 items-center px-2.5',
                            idx > 0 && 'border-l border-line/40',
                          )}
                          style={{ width: col.width }}
                        >
                          {idx===0 && onUpdateTask && canWriteProject(row.project) && <button
                            type="button"
                            className={cx('mr-1 shrink-0 touch-none rounded px-1 text-muted hover:text-ink', draggedIds.has(row.id) ? 'cursor-grabbing text-brand' : 'cursor-grab')}
                            aria-label={'Move ' + row.task.name}
                            title="Drag to move this task (or use the up and down keys)"
                            onKeyDown={(e) => nudgeRow(e, row)}
                            onPointerDown={(e) => startRowDrag(e, row)}
                          >⠿</button>}
                          {renderLeftCell(col, row)}
                        </div>
                      ))}
                    </div>
                  ),
                )}
              </div>

              {/* Right timeline grid + bars + SVG dependency layer */}
              <div
                ref={timelineBodyRef}
                className="relative isolate shrink-0 bg-white"
                style={{ width: timelineWidth, height: totalBodyHeight, '--pane': `${leftPaneWidth}px` }}
                onClick={() => setSelectedEdge(null)}
              >
                {/* Background vertical grid lines & weekend shading */}
                <div className="pointer-events-none absolute inset-0 flex">
                  {days.map((d) => (
                    <div
                      key={d.iso}
                      className={cx(
                        'h-full shrink-0 border-r',
                        settings.scale === 'day'
                          ? 'border-line/35'
                          : d.isMonday
                            ? 'border-line/60'
                            : 'border-transparent',
                        d.isWeekend && 'bg-ink/[0.025]',
                      )}
                      style={{ width: dayWidth }}
                    />
                  ))}
                </div>

                {dropSlot && (
                  <div className="pointer-events-none absolute inset-x-0 border-y-2 border-brand bg-brand-soft/60" style={{ top: dropSlot.top, height: dropSlot.height }} aria-hidden="true" />
                )}

                {/* Today vertical indicator line */}
                {bounds.todayDay >= bounds.startDay && bounds.todayDay <= bounds.endDay && (
                  <div
                    className="pointer-events-none absolute bottom-0 top-0 z-10 w-[2px] bg-rose-500/75"
                    style={{ left: todayX }}
                    aria-hidden="true"
                  />
                )}

                {/* Horizontal row dividers + unscheduled click-to-schedule rows */}
                {rowLayout.map((row) =>
                  row.kind === 'project' ? (
                    <div
                      key={`bg-${row.id}`}
                      className={cx('group/row relative border-b border-line bg-paper/45', canAddTo(row.project) && 'cursor-crosshair hover:bg-brand-soft/30')}
                      style={{ height: row.height }}
                      onClick={canAddTo(row.project) ? (e) => addTaskOn(e, row.project) : undefined}
                    >
                      {canAddTo(row.project) && <span className={ROW_HINT}>Click a date to add a task</span>}
                    </div>
                  ) : (
                    <div
                      key={`bg-${row.id}`}
                      className={cx(
                        'group/row relative border-b border-line/60',
                        !row.bar && 'cursor-crosshair hover:bg-brand-soft/20',
                      )}
                      style={{ height: row.height }}
                      onClick={(e) => {
                        if (!row.bar) scheduleUnscheduledTask(e, row.task, row.project);
                      }}
                    >
                      {!row.bar && (
                        <span className={ROW_HINT}>
                          Click a date on this row to schedule “{row.task.name}”
                        </span>
                      )}
                    </div>
                  ),
                )}

                {blankProject && (
                  <div
                    data-gantt-blank
                    className="group/row relative cursor-crosshair hover:bg-brand-soft/20"
                    style={{ height: BLANK_HEIGHT }}
                    onClick={(e) => addTaskOn(e, blankProject)}
                  >
                    <span className={ROW_HINT}>Click a date to add a task</span>
                  </div>
                )}

                {/* Dependency arrows SVG overlay */}
                <svg
                  width={timelineWidth}
                  height={totalBodyHeight}
                  className="pointer-events-none absolute inset-0 z-10 overflow-visible"
                >
                  <defs>
                    <marker id="gantt-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M0,1 L7,4 L0,7 z" fill="#64748b" />
                    </marker>
                    <marker id="gantt-arrow-critical" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M0,1 L7,4 L0,7 z" fill="#e11d48" />
                    </marker>
                    <marker id="gantt-arrow-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M0,1 L7,4 L0,7 z" fill="#C2410C" />
                    </marker>
                  </defs>

                  {dependencyEdges.map((edge) => {
                    const isSelected = selectedEdge?.predId === edge.predId && selectedEdge?.succId === edge.succId;
                    const isCritical = settings.showCriticalPath && edge.critical;
                    const stroke = isSelected ? '#C2410C' : isCritical ? '#e11d48' : '#94a3b8';
                    const marker = isSelected
                      ? 'url(#gantt-arrow-active)'
                      : isCritical
                        ? 'url(#gantt-arrow-critical)'
                        : 'url(#gantt-arrow)';
                    return (
                      <g key={edge.key}>
                        {/* Wide invisible hit target for easy clicking */}
                        <path
                          d={edge.d}
                          fill="none"
                          stroke="transparent"
                          strokeWidth="12"
                          className="pointer-events-auto cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdge({
                              predId: edge.predId,
                              succId: edge.succId,
                              predName: edge.predName,
                              succName: edge.succName,
                              canWrite: canWriteProject(edge.project),
                            });
                          }}
                        />
                        <path
                          d={edge.d}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isSelected || isCritical ? 2.2 : 1.5}
                          strokeLinejoin="round"
                          markerEnd={marker}
                        />
                      </g>
                    );
                  })}

                  {/* Live drag connector preview line */}
                  {connectState && (
                    <path
                      d={`M ${connectState.x1} ${connectState.y1} C ${connectState.x1 + (connectState.sourceEnd === 'end' ? 40 : -40)} ${connectState.y1}, ${connectState.curX + (connectState.sourceEnd === 'end' ? -40 : 40)} ${connectState.curY}, ${connectState.curX} ${connectState.curY}`}
                      fill="none"
                      stroke={connectPreview && !connectPreview.ok ? '#e11d48' : '#C2410C'}
                      strokeWidth="2"
                      strokeDasharray="5 3"
                      markerEnd={connectPreview && !connectPreview.ok ? 'url(#gantt-arrow-critical)' : 'url(#gantt-arrow-active)'}
                    />
                  )}
                </svg>

                {/* Task Bars */}
                {rowLayout.map((row) => {
                  if (row.kind !== 'task' || !row.bar) return null;
                  const { bar, project } = row;
                  const effTask = effectiveTaskById.get(row.task.id) || row.task;
                  const st = statusOf(effTask);
                  const writable = canWriteProject(project);
                  const isCritical = settings.showCriticalPath && cpm.criticalTaskIds.has(row.task.id);
                  const isDragging = dragState?.task?.id === row.task.id && dragState.moved;
                  const isConnectSource = connectState?.sourceTask?.id === row.task.id;
                  const isConnectHover = connectState?.hoverTaskId === row.task.id && !isConnectSource;
                  const hoverValid = isConnectHover && connectPreview?.ok;
                  const hoverInvalid = isConnectHover && connectPreview && !connectPreview.ok;

                  return (
                    <div
                      key={`bar-${row.task.id}`}
                      data-gantt-task-id={row.task.id}
                      style={{
                        left: bar.left,
                        top: bar.top,
                        width: bar.width,
                        height: bar.height,
                      }}
                      className={cx(
                        'group/bar absolute z-20 flex items-center rounded-md border text-xs shadow-sm',
                        rowDrag ? 'transition-[top] duration-150' : 'transition-shadow',
                        draggedIds.has(row.id) && 'ring-2 ring-brand',
                        isCritical
                          ? 'border-rose-700 bg-rose-600 text-white ring-2 ring-rose-300/90'
                          : STATUS_BAR_CLS[st] || STATUS_BAR_CLS.todo,
                        writable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
                        isDragging && 'z-30 shadow-float ring-2 ring-brand',
                        hoverValid && 'z-30 ring-2 ring-brand ring-offset-1',
                        hoverInvalid && 'z-30 ring-2 ring-rose-500 ring-offset-1',
                        busyId === row.task.id && 'opacity-70',
                      )}
                      title={`${effTask.name} (${formatShortRange(bar.span.start, bar.span.end)} · ${bar.span.durationDays}d)${isCritical ? ' · Critical path' : ''}`}
                      onPointerDown={(e) => startBarGesture(e, row.task, project, 'move')}
                    >
                      {/* Left resize handle */}
                      {writable && (
                        <div
                          role="presentation"
                          title="Drag to change start date"
                          onPointerDown={(e) => startBarGesture(e, row.task, project, 'resize-start')}
                          className="absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize rounded-l-md hover:bg-white/25"
                        />
                      )}

                      {/* Bar label */}
                      <div className="pointer-events-none flex min-w-0 flex-1 items-center gap-1 overflow-hidden px-2">
                        {settings.showBarLabels && (
                          <span className="truncate text-[11px] font-medium leading-none">
                            {effTask.name}
                          </span>
                        )}
                      </div>

                      {/* Right resize handle */}
                      {writable && (
                        <div
                          role="presentation"
                          title="Drag to change due date"
                          onPointerDown={(e) => startBarGesture(e, row.task, project, 'resize-end')}
                          className="absolute inset-y-0 right-0 z-10 w-2 cursor-ew-resize rounded-r-md hover:bg-white/25"
                        />
                      )}

                      {/* Left dependency connector handle (ClickUp style) */}
                      {writable && (
                        <button
                          type="button"
                          aria-label={`Link dependency to start of ${effTask.name}`}
                          title="Drag to another task this waits on"
                          onPointerDown={(e) => startDependencyDrag(e, row.task, project, 'start', bar)}
                          className={cx(
                            'absolute -left-2.5 top-1/2 z-30 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-brand bg-white shadow-sm transition',
                            connectState
                              ? 'scale-100 opacity-100'
                              : 'scale-90 opacity-0 group-hover/bar:scale-100 group-hover/bar:opacity-100 hover:!bg-brand',
                          )}
                        />
                      )}

                      {/* Right dependency connector handle (ClickUp style) */}
                      {writable && (
                        <button
                          type="button"
                          aria-label={`Link dependency from finish of ${effTask.name}`}
                          title="Drag to another task that depends on this"
                          onPointerDown={(e) => startDependencyDrag(e, row.task, project, 'end', bar)}
                          className={cx(
                            'absolute -right-2.5 top-1/2 z-30 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-brand bg-white shadow-sm transition',
                            connectState
                              ? 'scale-100 opacity-100'
                              : 'scale-90 opacity-0 group-hover/bar:scale-100 group-hover/bar:opacity-100 hover:!bg-brand',
                          )}
                        />
                      )}

                      {/* Floating date tooltip while moving/resizing */}
                      {isDragging && (
                        <div className="pointer-events-none absolute -top-7 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-0.5 text-[10.5px] font-semibold text-white shadow-float tabular-nums">
                          {formatShortRange(bar.span.start, bar.span.end)} ({bar.span.durationDays}d)
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (fullScreen && typeof document !== 'undefined') {
    return createPortal(chartContent, document.body);
  }
  return chartContent;
}
