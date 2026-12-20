import { it,expect } from 'vitest';
import { outline,statusOf,statusPatch } from './taskWorkspace.js';

it('keeps nested tasks together through sorting, collapse and filters', () => {
  const tasks = [{id:'c',parent_id:'b'},{id:'a'},{id:'d'},{id:'b',parent_id:'a'}];
  expect(outline(tasks,new Set()).map(r=>[r.task.id,r.depth])).toEqual([['a',0],['b',1],['c',2],['d',0]]);
  expect(outline(tasks,new Set(['a'])).map(r=>r.task.id)).toEqual(['a','d']);
  expect(outline(tasks.slice(0,1),new Set())[0].depth).toBe(0);
});
it('uses legacy completion timestamps and supports reopening', () => {
  const task = {done_at:'2026-02-01T00:00:00Z',work_state:'active'};
  expect(statusOf(task)).toBe('done');
  expect(statusPatch(task,'done').done_at).toBe(task.done_at);
  expect(statusPatch(task,'waiting')).toEqual({done_at:null,work_state:'waiting'});
});
