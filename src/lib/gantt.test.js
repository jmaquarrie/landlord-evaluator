import { describe, expect, it } from 'vitest';
import {
  buildDependencyPath,
  computeCriticalPath,
  computeTimelineBounds,
  normalizeGanttSettings,
  resolveDependencyLink,
  resolveTaskSpan,
  shiftTaskSpan,
  wouldCreateCycle,
} from './gantt.js';

describe('gantt scheduling & span helpers', () => {
  it('resolves scheduled spans honestly without inventing durations', () => {
    expect(resolveTaskSpan({ start_on: '2026-12-01', due_on: '2026-12-05' })).toMatchObject({
      scheduled: true,
      start: '2026-12-01',
      end: '2026-12-05',
      durationDays: 5,
    });
    expect(resolveTaskSpan({ due_on: '2026-12-10' })).toMatchObject({
      scheduled: true,
      start: '2026-12-10',
      end: '2026-12-10',
      durationDays: 1,
    });
    expect(resolveTaskSpan({ start_on: null, due_on: null })).toMatchObject({
      scheduled: false,
      durationDays: 0,
    });
  });

  it('shifts and resizes bars while keeping start_on <= due_on', () => {
    const task = { id: 't1', start_on: '2026-12-10', due_on: '2026-12-14' };
    expect(shiftTaskSpan(task, 'move', 3)).toMatchObject({
      start_on: '2026-12-13',
      due_on: '2026-12-17',
      durationDays: 5,
    });
    expect(shiftTaskSpan(task, 'resize-start', 2)).toMatchObject({
      start_on: '2026-12-12',
      due_on: '2026-12-14',
      durationDays: 3,
    });
    // Clamping start edge past end date produces a 1-day bar on due_on
    expect(shiftTaskSpan(task, 'resize-start', 20)).toMatchObject({
      start_on: '2026-12-14',
      due_on: '2026-12-14',
      durationDays: 1,
    });
    // Clamping end edge before start date produces a 1-day bar on start_on
    expect(shiftTaskSpan(task, 'resize-end', -20)).toMatchObject({
      start_on: '2026-12-10',
      due_on: '2026-12-10',
      durationDays: 1,
    });
  });
});

describe('gantt dependency drag linking & cycle detection', () => {
  const tasks = [
    { id: 'a', project_id: 'p1', name: 'Strip out', depends_on: [] },
    { id: 'b', project_id: 'p1', name: 'First fix', depends_on: ['a'] },
    { id: 'c', project_id: 'p1', name: 'Plaster', depends_on: [] },
    { id: 'other', project_id: 'p2', name: 'Other project', depends_on: [] },
  ];

  it('links right-end drag of source onto target as target depends on source', () => {
    const res = resolveDependencyLink({
      tasks,
      sourceTask: tasks[1],
      sourceEnd: 'end',
      targetTask: tasks[2],
    });
    expect(res.ok).toBe(true);
    expect(res.dependentId).toBe('c');
    expect(res.dependencyId).toBe('b');
    expect(res.nextDependsOn).toEqual(['b']);
  });

  it('links left-end drag of source onto target as source depends on target', () => {
    const res = resolveDependencyLink({
      tasks,
      sourceTask: tasks[2],
      sourceEnd: 'start',
      targetTask: tasks[1],
    });
    expect(res.ok).toBe(true);
    expect(res.dependentId).toBe('c');
    expect(res.dependencyId).toBe('b');
    expect(res.nextDependsOn).toEqual(['b']);
  });

  it('blocks circular, duplicate, self, and cross-project links', () => {
    expect(wouldCreateCycle(tasks, 'a', 'b')).toBe(true);
    expect(wouldCreateCycle(tasks, 'c', 'b')).toBe(false);

    const cycle = resolveDependencyLink({ tasks, sourceTask: tasks[1], sourceEnd: 'end', targetTask: tasks[0] });
    expect(cycle.ok).toBe(false);
    expect(cycle.reason).toContain('circular');

    const dup = resolveDependencyLink({ tasks, sourceTask: tasks[0], sourceEnd: 'end', targetTask: tasks[1] });
    expect(dup.ok).toBe(false);

    const cross = resolveDependencyLink({ tasks, sourceTask: tasks[0], sourceEnd: 'end', targetTask: tasks[3] });
    expect(cross.ok).toBe(false);
    expect(cross.reason).toContain('same project');
  });
});

describe('critical path (CPM), settings & routing', () => {
  it('identifies zero-slack tasks and critical dependency edges per project', () => {
    const tasks = [
      { id: 'a', project_id: 'p1', name: 'Strip', start_on: '2026-12-01', due_on: '2026-12-05', depends_on: [] },
      { id: 'b', project_id: 'p1', name: 'Rewire', start_on: '2026-12-06', due_on: '2026-12-10', depends_on: ['a'] },
      { id: 'c', project_id: 'p1', name: 'Paint', start_on: '2026-12-01', due_on: '2026-12-03', depends_on: [] },
    ];
    const cpm = computeCriticalPath(tasks);
    expect(cpm.criticalTaskIds.has('a')).toBe(true);
    expect(cpm.criticalTaskIds.has('b')).toBe(true);
    expect(cpm.criticalTaskIds.has('c')).toBe(false);
    expect(cpm.criticalEdges.has('a->b')).toBe(true);
    expect(cpm.slackById.get('c')).toBeGreaterThan(0);
  });

  it('normalises settings and always keeps the Task name column pinned', () => {
    const clean = normalizeGanttSettings({
      showCriticalPath: true,
      columns: ['due_on', 'unknown_col', 'assignee', 'due_on'],
      scale: 'week',
    });
    expect(clean.showCriticalPath).toBe(true);
    expect(clean.columns).toEqual(['name', 'due_on', 'assignee']);
    expect(clean.scale).toBe('week');
  });

  it('computes timeline bounds and SVG dependency paths cleanly', () => {
    const bounds = computeTimelineBounds(
      [{ id: 'a', start_on: '2026-12-10', due_on: '2026-12-20' }],
      '2026-12-15',
    );
    expect(bounds.totalDays).toBeGreaterThanOrEqual(42);
    expect(buildDependencyPath({ x1: 100, y1: 20, x2: 200, y2: 60 })).toContain('M 100 20');
    expect(buildDependencyPath({ x1: 200, y1: 20, x2: 120, y2: 60 })).toContain('M 200 20');
  });
});
