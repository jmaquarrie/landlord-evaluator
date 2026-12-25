import { it,expect } from 'vitest';
import { assigneePatch, assigneeTop, assigneeValue, datePatch, outline, statusOf, statusPatch } from './taskWorkspace.js';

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
it('hands a task to a contact, to you or to nobody without losing its other details', () => {
  const me = {id:'u1',name:'Sample Owner'};
  const mine = {data:{ownerUserId:'u1',owner:'Sample Owner',emails:['e1']}};
  expect(assigneePatch({},'c1',me)).toEqual({owner_contact_id:'c1'});
  expect(assigneePatch({data:{emails:['e1']}},'me',me)).toEqual({owner_contact_id:null,data:{emails:['e1'],ownerUserId:'u1',owner:'Sample Owner'}});
  expect(assigneePatch(mine,'',me)).toEqual({owner_contact_id:null,data:{emails:['e1'],ownerUserId:null,owner:''}});
});
it('never leaves a task due before it starts', () => {
  const task = {start_on:'2027-01-10',due_on:'2027-01-20'};
  expect(datePatch(task,'due_on','2027-01-15')).toEqual({due_on:'2027-01-15'});
  expect(datePatch(task,'due_on','2027-01-05')).toEqual({due_on:'2027-01-05',start_on:'2027-01-05'});
  expect(datePatch(task,'start_on','2027-02-01')).toEqual({start_on:'2027-02-01',due_on:'2027-02-01'});
  expect(datePatch(task,'due_on','')).toEqual({due_on:null});
});

it('gives a task to you as a contact, or to a role with no name yet (F-516)', () => {
  const me = { id: 'u1', name: 'Sample Owner', contact_id: 'c1' };
  expect(assigneeTop(me).map((o) => o.label)).toEqual(['Unassigned', 'Me', 'Letting agent', 'Tradesperson', 'Broker']);
  const task = { data: { note: 'kept' }, owner_contact_id: 'c9' };
  const role = { ...task, ...assigneePatch(task, 'role:Broker', me) };
  expect(role).toEqual({ owner_contact_id: null, data: { note: 'kept', ownerUserId: null, owner: 'Broker' } });
  expect(assigneeValue(role, me)).toBe('role:Broker');
  const mine = { ...role, ...assigneePatch(role, 'me', me) };
  expect([mine.owner_contact_id, assigneeValue(mine, me)]).toEqual(['c1', 'me']);
  expect(assigneeValue({ ...mine, ...assigneePatch(mine, 'c9', me) }, me)).toBe('c9');
});
