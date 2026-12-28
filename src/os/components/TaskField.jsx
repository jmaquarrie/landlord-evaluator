// One value of a task, shown as text that turns into its control when clicked (F-336).
import { useEffect, useRef, useState } from 'react';
import { Dot, Glyph, Input, Picker, cx } from '../../components/ui.jsx';
import { assigneePatch, assigneeTop, assigneeValue, datePatch, priorities, statusOf, statusPatch, states, statusDot } from '../../lib/taskWorkspace.js';
import { useSession } from '../session.jsx';

const NAMES = { status: 'Status', assignee: 'Assignee', priority: 'Priority', due_on: 'Due date', start_on: 'Start date' };

/**
 * A task's status as a small grey box with a coloured dot. The list itself is invisible on top of it, because phones
 * zoom the page for any list with small text (F-374).
 */
export function StatusBox({ task, disabled, onChange, className }) {
  const value = statusOf(task);
  return (
    <span className={cx('relative inline-flex items-center justify-between gap-1.5 rounded-md bg-paper px-1.5 py-0.5 text-2xs font-medium text-ink focus-within:ring-2 focus-within:ring-brand sm:py-1', disabled && 'opacity-60', className)}>
      <Dot tone={statusDot[value]} />
      <span className="min-w-0 flex-1 truncate" aria-hidden="true">{states[value]}</span>
      <Glyph name="down" className="!h-3 !w-3 shrink-0 text-muted" />
      <Picker look="bare" aria-label={`Status of ${task.name}`} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default">
        {Object.entries(states).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </Picker>
    </span>
  );
}

/**
 * @param {object} props
 * @param {'status'|'assignee'|'priority'|'due_on'|'start_on'} props.field
 * @param {object} props.task
 * @param {Map<string,string>} [props.people]  contact id to name, for the assignee
 * @param {boolean} props.canWrite
 * @param {(task: object, patch: object) => void} props.onSave
 */
export default function TaskField({ field, task, people, canWrite, onSave, className, children }) {
  const { me } = useSession();
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState('');
  const control = useRef(null);
  const keyed = useRef(false); // typing, so the date may not be finished
  useEffect(() => {
    if (!editing) return;
    control.current?.focus();
    try { control.current?.showPicker?.(); } catch { /* Some browsers only open the list on a second click. */ }
  }, [editing]);
  const original = task[field] || '';
  const typed = field.endsWith('_on') && editing && date !== original;
  useEffect(() => {
    if (!typed || (date && date < '2000')) return undefined;
    const timer = setTimeout(() => { setEditing(false); onSave(task, datePatch(task, field, date)); }, 1200);
    return () => clearTimeout(timer);
  }, [typed, date]);
  if (!canWrite) return children;
  const label = `${NAMES[field]} of ${task.name}`;
  const isDate = field.endsWith('_on');
  if (!editing) {
    return (
      <button type="button" aria-label={`Change ${NAMES[field].toLowerCase()} of ${task.name}`} title={`Change ${NAMES[field].toLowerCase()}`}
        className={cx('-mx-1 flex min-w-0 max-w-full items-center rounded-md px-1 py-0.5 text-left hover:bg-brand-soft/60', className)}
        onClick={(e) => { e.stopPropagation(); keyed.current = false; setDate(original); setEditing(true); }}>
        {children}
      </button>
    );
  }
  // A day picked with a mouse is saved, and any question about the tasks behind it asked, at once. Typing gets time to finish the year, and a phone's wheel to stop.
  const save = (patch) => { setEditing(false); onSave(task, patch); };
  if (isDate) {
    const done = () => (typed && (!date || date >= '2000') ? save(datePatch(task, field, date)) : setEditing(false));
    return <Input ref={control} type="date" aria-label={label} className="w-full min-w-0" value={date} onClick={(e) => e.stopPropagation()}
      onChange={(e) => { const next = e.target.value; if (next && next !== original && !keyed.current && window.matchMedia?.('(pointer: fine)').matches) save(datePatch(task, field, next)); else setDate(next); }} onBlur={done}
      onKeyDown={(e) => { keyed.current = true; if (e.key === 'Enter') done(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); } }} />;
  }
  const value = field === 'status' ? statusOf(task) : field === 'priority' ? task.priority || 'normal' : assigneeValue(task, me?.user);
  const pick = (next) => {
    if (next === value) return setEditing(false);
    save(field === 'status' ? statusPatch(task, next) : field === 'priority' ? { priority: next } : assigneePatch(task, next, me.user));
  };
  return (
    <Picker ref={control} aria-label={label} className="w-full min-w-0" value={value} onClick={(e) => e.stopPropagation()}
      onChange={(e) => pick(e.target.value)} onBlur={() => setEditing(false)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); } }}>
      {field === 'assignee' ? <>
        {assigneeTop(me?.user).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {[...(people || [])].filter(([id]) => id !== me?.user?.contact_id).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </> : Object.entries(field === 'status' ? states : priorities).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </Picker>
  );
}
