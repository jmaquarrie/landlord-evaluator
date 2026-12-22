import EventLink from '../components/EventLink.jsx';
// Reusable Kanban task board for single-project (ProjectPage) or multi-project (TasksPage) views.
import { useState } from 'react';
import { cx } from '../../components/ui.jsx';
import { groupBy, priorities, states, statusOf } from '../../lib/taskWorkspace.js';
import { dayMonth, daysUntil, initials } from '../format.js';

const TONES = {
  todo: 'bg-slate-100 text-slate-600',
  active: 'bg-sky-100 text-sky-800',
  waiting: 'bg-amber-100 text-amber-900',
  done: 'bg-emerald-50 text-emerald-700',
};

const FLAGS = {
  urgent: 'text-rose-600',
  high: 'text-orange-600',
  normal: 'text-sky-700',
  low: 'text-muted',
};

function FlagIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" fill="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0" />
    </svg>
  );
}

export default function TaskBoard({
  tasks = [],
  allTasks = tasks,
  projectById = new Map(),
  people = new Map(),
  canWriteProject = () => false,
  busy = false,
  onTaskClick,
  onStatusChange,
  onAddTask,
  renderTaskMenu,
}) {
  const [dragId, setDragId] = useState(null);
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const children = groupBy(allTasks, 'parent_id');
  const person = (t) => people.get(t.owner_contact_id) || t.data?.owner;
  const due = (t) => t.due_on && !t.done_at && daysUntil(t.due_on) < 0;
  const blocked = (t) => t.depends_on?.some((id) => !byId.get(id)?.done_at);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {Object.entries(states).map(([key, label]) => {
        const items = tasks.filter((t) => statusOf(t) === key);
        return (
          <section
            key={key}
            aria-label={label}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const dragged = byId.get(dragId);
              if (dragged) onStatusChange?.(dragged, key);
              setDragId(null);
            }}
            className={cx('min-h-32 rounded-xl bg-black/[.035] p-2', dragId && 'ring-1 ring-brand/25')}
          >
            <div className="mb-2 flex items-center gap-2 p-1">
              <h2 className={cx('rounded-md px-2 py-1 text-xs font-semibold', TONES[key])}>{label}</h2>
              <span className="text-xs text-muted">{items.length}</span>
              {onAddTask && key !== 'done' && <EventLink/>}
              {onAddTask && key !== 'done' && (
                <button
                  type="button"
                  className="ml-auto px-2 text-lg text-muted hover:text-ink"
                  aria-label={`Add to ${label}`}
                  onClick={() => onAddTask(key)}
                >
                  +
                </button>
              )}
            </div>
            {items.map((t) => {
              const project = projectById.get(t.project_id);
              const writable = project ? canWriteProject(project) : false;
              const nested = children.get(t.id) || [];
              const who = person(t);
              return (
                <article
                  key={t.id}
                  draggable={writable}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', t.id);
                    setDragId(t.id);
                  }}
                  onDragEnd={() => setDragId(null)}
                  className="mb-2 rounded-lg border border-line bg-white p-3 shadow-sm hover:border-brand/50"
                >
                  <button type="button" className="block w-full space-y-2 text-left" onClick={() => onTaskClick?.(t)}>
                    <span className="block truncate text-xs text-muted">
                      {byId.get(t.parent_id)?.name || t.stage || project?.name}
                    </span>
                    <span className="block break-words text-sm font-semibold">{t.name}</span>
                    <span className="inline-flex flex-wrap items-center gap-1 text-[11px] font-normal text-muted">
                      {blocked(t) && !t.done_at && <span className="text-amber-800">Blocked</span>}
                      {t.checklist?.length > 0 && (
                        <span>
                          ☑ {t.checklist.filter((c) => c.done).length}/{t.checklist.length}
                        </span>
                      )}
                      {t.tags?.map((tag) => (
                        <span key={tag} className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-800">
                          {tag}
                        </span>
                      ))}
                    </span>
                    {nested.length > 0 && (
                      <span className="block text-xs text-muted">
                        {nested.filter((x) => x.done_at).length}/{nested.length} subtasks
                      </span>
                    )}
                    <span className="flex items-center justify-between">
                      <span className={cx('flex items-center gap-1 text-xs font-medium', FLAGS[t.priority || 'normal'])}>
                        <FlagIcon />
                        {priorities[t.priority || 'normal']}
                      </span>
                      <span className={cx('text-xs tabular-nums', due(t) ? 'font-semibold text-rose-700' : 'text-muted')}>
                        {t.due_on ? (daysUntil(t.due_on) === 0 ? 'Today' : dayMonth(t.due_on)) : '—'}
                      </span>
                    </span>
                  </button>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-line pt-2">
                    <span title={who || 'Unassigned'} className="flex min-w-0 items-center gap-1.5 text-xs">
                      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[10px] font-bold text-brand">
                        {who ? initials(who) : '–'}
                      </span>
                      <span className="truncate">{who?.split(' ')[0] || 'Unassigned'}</span>
                    </span>
                    <div className="flex items-center gap-1">
                      {renderTaskMenu?.(t, project)}
                      <select
                        aria-label={`Status of ${t.name}`}
                        disabled={busy || !writable}
                        className={cx('max-w-full rounded-md px-1.5 py-1 text-xs font-semibold', TONES[statusOf(t)])}
                        value={statusOf(t)}
                        onChange={(e) => onStatusChange?.(t, e.target.value)}
                      >
                        {Object.entries(states).map(([sKey, sLabel]) => (
                          <option className="bg-white text-ink" key={sKey} value={sKey}>
                            {sLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </article>
              );
            })}
            {!items.length && <p className="py-4 text-center text-xs text-muted">No tasks</p>}
          </section>
        );
      })}
    </div>
  );
}
