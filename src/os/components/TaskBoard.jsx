import { canDragCards } from '../../lib/holdToDrag.js';
import { BlockedBy } from './TaskChain.jsx';
import EventLink from '../components/EventLink.jsx';
// Reusable Kanban task board for single-project (ProjectPage) or multi-project (TasksPage) views.
import { useState } from 'react';
import { Avatar, Dot, Heading, cx, IconButton, Glyph } from '../../components/ui.jsx';
import { groupBy, priorities, states, statusDot, statusOf } from '../../lib/taskWorkspace.js';
import { StatusBox } from './TaskField.jsx';
import { dayMonth, daysUntil } from '../format.js';

const FLAGS = {
  urgent: 'text-rose-700',
  high: 'text-amber-700',
  normal: 'text-muted',
  low: 'text-muted',
};

function FlagIcon() {
  return <Glyph name="flag" className="h-3.5 w-3.5" />;
}

export default function TaskBoard({
  tasks = [],
  allTasks = tasks,
  projectById = new Map(),
  propertyById = new Map(),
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

  return (
    <div className="grid grid-cols-1 border-y border-line max-sm:divide-y max-sm:divide-line sm:grid-cols-2 sm:divide-x sm:divide-line xl:grid-cols-4">
      {Object.entries(states).map(([key, label]) => {
        const items = tasks.filter((t) => statusOf(t) === key);
        const late = items.filter(due).length;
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
            className={cx('flex min-h-32 flex-col', dragId && 'bg-paper/60')}
          >
            <div className="flex min-h-[40px] items-center gap-1.5 px-3 py-1.5">
              <Dot tone={statusDot[key]} />
              <Heading as="h2" size="label" className="flex items-center gap-1.5"><span className="text-sm text-ink">{label}</span> <span className="tabular-nums">{items.length}</span></Heading>
              <span className="flex-1" />
              {onAddTask && key !== 'done' && <EventLink/>}
              {onAddTask && key !== 'done' && (
                <IconButton icon="add" label={`Add to ${label}`} onClick={() => onAddTask(key)} />
              )}
            </div>
            <div className="flex-1 px-2">
            {items.map((t) => {
              const project = projectById.get(t.project_id);
              const writable = project ? canWriteProject(project) : false;
              const nested = children.get(t.id) || [];
              const who = person(t);
              return (
                <article
                  key={t.id}
                  draggable={writable && canDragCards()}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', t.id);
                    setDragId(t.id);
                  }}
                  onDragEnd={() => setDragId(null)}
                  className="panel mb-2 p-3 sm:p-4 hover:border-edge"
                >
                  <button type="button" className="block w-full space-y-2 text-left" onClick={() => onTaskClick?.(t)}>
                    <span className="block break-words text-xs text-muted">
                      {(projectById.size > 1
                        ? [project?.name, propertyById.get(project?.property_id)?.name, byId.get(t.parent_id)?.name]
                        : [byId.get(t.parent_id)?.name || t.stage || project?.name]).filter(Boolean).join(' · ')}
                    </span>
                    <span className="block break-words text-sm font-semibold">{t.name}</span>
                    <span className="inline-flex flex-wrap items-center gap-1 text-2xs font-normal text-muted">
                      <BlockedBy task={t} byId={byId} />
                      {t.checklist?.length > 0 && (
                        <span>
                          <Glyph name="check" className="mr-0.5 inline !h-3 !w-3" />{t.checklist.filter((c) => c.done).length}/{t.checklist.length}
                        </span>
                      )}
                      {t.tags?.map((tag) => (
                        <span key={tag} className="rounded-md bg-violet-50 px-1.5 py-0.5 text-violet-800">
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
                      <span className={cx('inline-flex items-center gap-1 text-xs tabular-nums', due(t) ? 'font-semibold text-rose-700' : 'text-muted')}>
                        <Glyph name="calendar" className="!h-3 !w-3" />{t.due_on ? (daysUntil(t.due_on) === 0 ? 'Today' : dayMonth(t.due_on)) : '—'}
                      </span>
                    </span>
                  </button>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-line pt-2">
                    <span title={who || 'Unassigned'} className="flex min-w-0 items-center gap-1.5 text-xs">
                      <Avatar name={who} />
                      <span className="truncate">{who?.split(' ')[0] || 'Unassigned'}</span>
                    </span>
                    <div className="flex items-center gap-1">
                      {renderTaskMenu?.(t, project)}
                      <StatusBox task={t} disabled={busy || !writable} onChange={(next) => onStatusChange?.(t, next)} />
                    </div>
                  </div>
                </article>
              );
            })}
            {!items.length && <p className="py-4 text-center text-xs text-muted">No tasks</p>}
            </div>
            <p className="border-t border-line px-3 py-2 text-xs text-muted">{late > 0 ? <span className="font-medium text-rose-700">{late} overdue</span> : `${items.filter((t) => t.due_on && !t.done_at).length} with a date`}</p>
          </section>
        );
      })}
    </div>
  );
}
