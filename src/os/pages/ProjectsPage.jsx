import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../state/store.jsx';
import { money } from '../fields.js';
import { Button, Modal, Segmented, Select, Tag, TextInput, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, serverConfigured, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { entityFilter, useSession } from '../session.jsx';
import { RefurbHistoryCard } from './ReviewPage.jsx';
import { EntityChip, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty } from '../components.jsx';
import { dayMonth, daysUntil, todayIso } from '../format.js';
import GanttChart from '../components/GanttChart.jsx';
import TaskEditorModal from '../components/TaskEditorModal.jsx';

const DEFAULT_KANBAN_COLUMNS = [
  { id: 'planning', label: 'Planning' },
  { id: 'active', label: 'Active' },
  { id: 'hold', label: 'On hold' },
  { id: 'done', label: 'Done' },
];
const KANBAN_STORAGE_KEY = 'nectaros:project_kanban_columns';
const VIEW_STORAGE_KEY = 'nectaros:projects-view';
const COLUMN_TINTS = [
  'bg-slate-50/80 border-slate-200/80',
  'bg-indigo-50/50 border-indigo-200/70',
  'bg-amber-50/50 border-amber-200/70',
  'bg-emerald-50/50 border-emerald-200/70',
  'bg-sky-50/50 border-sky-200/70',
  'bg-teal-50/50 border-teal-200/70',
  'bg-rose-50/50 border-rose-200/70',
];

function readLocalColumns() {
  try {
    const raw = localStorage.getItem(KANBAN_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length && parsed.every((c) => c?.id && c?.label)) return parsed;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_KANBAN_COLUMNS;
}

function writeLocalColumns(cols) {
  try {
    localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(cols));
  } catch {
    // Ignore storage errors
  }
}

function columnSlug(label, existing) {
  const base = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'col';
  let id = base;
  let n = 2;
  const used = new Set(existing.map((c) => c.id));
  while (used.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

function resolveProjectColumn(p, prog, columns) {
  if (!columns.length) return null;
  const byId = new Map(columns.map((c) => [c.id, c]));
  const explicitId = p.data?.kanbanColumn;
  if (explicitId && byId.has(explicitId)) return explicitId;
  const stageNorm = String(p.stage || '').trim().toLowerCase();
  if (stageNorm) {
    const byStage = columns.find((c) => c.id.toLowerCase() === stageNorm || c.label.toLowerCase() === stageNorm);
    if (byStage) return byStage.id;
  }
  if (prog.total > 0 && prog.done === prog.total && byId.has('done')) return 'done';
  if (prog.done > 0 && byId.has('active')) return 'active';
  return columns[0].id;
}

export default function ProjectsPage() {
  return (
    <RequireServer title="Projects">
      <Projects />
    </RequireServer>
  );
}

/** Progress summary for a project from its tasks. */
export function projectProgress(tasks) {
  const total = tasks.length;
  const done = tasks.filter((t) => t.done_at).length;
  const open = tasks.filter((t) => !t.done_at).sort((a, b) => (a.due_on || '9').localeCompare(b.due_on || '9'));
  const next = open.find(t=>!(t.depends_on||[]).some(id=>open.some(d=>d.id===id))) || open[0] || null;
  const late = open.filter((t) => t.due_on && daysUntil(t.due_on) < 0);
  const behind = late.length ? Math.max(...late.map((t) => -daysUntil(t.due_on))) : 0;
  return { total, done, next, late: late.length, behind, stage: next?.stage ?? (total ? 'Complete' : '—') };
}

function Projects() {
  const session = useSession();
  const { syncNow } = useStore();
  const hasServer = serverConfigured();
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const data = useLoad(async () => {
    const [projects, tasks] = await Promise.all([api.get('/api/projects', filter), api.get('/api/tasks', { limit: 5000 })]);
    return { projects, tasks };
  }, JSON.stringify(filter));
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 2000 }), 'contacts');
  const people = useMemo(() => new Map((contacts.data || []).map((c) => [c.id, c.name])), [contacts.data]);
  const [adding, setAdding] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [type, setType] = useState('');
  const [view, setViewState] = useState(() => {
    try {
      const saved = localStorage.getItem(VIEW_STORAGE_KEY);
      return ['list', 'kanban', 'calendar', 'gantt'].includes(saved) ? saved : 'list';
    } catch {
      return 'list';
    }
  });
  const setView = (next) => {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };
  const [columns, setColumns] = useState(() => readLocalColumns());
  const [colMenu, setColMenu] = useState(null);
  const [colModal, setColModal] = useState(null); // { mode: 'add' | 'rename', col?: {id,label}, label: '' }
  const [dragProjectId, setDragProjectId] = useState(null);
  const [overColId, setOverColId] = useState(null);
  const [actionError, setActionError] = useState(null);

  const templates = useLoad(() => api.get('/api/config/templates', { kind: 'project', all: 'true' }), 'tpl-all');
  const writable = session.entities.filter((e) => session.canWrite(e.id));

  const replaceTask = (saved) => {
    data.setData((prev) =>
      prev
        ? {
            ...prev,
            tasks: prev.tasks.some((x) => x.id === saved.id)
              ? prev.tasks.map((x) => (x.id === saved.id ? saved : x))
              : [saved, ...prev.tasks],
          }
        : prev,
    );
  };

  const saveTask = async (task, patch) => {
    setActionError(null);
    const saved = task.id ? await api.patch(`/api/tasks/${task.id}`, patch) : await api.post('/api/tasks', patch);
    replaceTask(saved);
    if (saved.done_at && session.isOwner && ['completion', 'refi', 'refi-complete'].includes(saved.data?.key)) {
      syncNow().catch(() => {});
    }
    return saved;
  };

  useEffect(() => {
    if (!hasServer || session.status !== 'ready') return undefined;
    let live = true;
    api.get('/api/config/settings')
      .then((all) => {
        if (!live) return;
        const remote = all?.project_kanban_columns;
        if (Array.isArray(remote) && remote.length && remote.every((c) => c?.id && c?.label)) {
          setColumns(remote);
          writeLocalColumns(remote);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hasServer, session.status]);

  const persistColumns = async (nextCols) => {
    setColumns(nextCols);
    writeLocalColumns(nextCols);
    if (hasServer && session.status === 'ready' && session.isOwner) {
      try {
        await api.put('/api/config/settings/project_kanban_columns', { value: nextCols });
      } catch (e) {
        setActionError(e);
      }
    }
  };

  const moveProjectToColumn = async (project, col) => {
    if (!project || !col || !session.canWrite(project.entity_id)) return;
    setActionError(null);
    const nextData = { ...(project.data || {}), kanbanColumn: col.id };
    const optimistic = { ...project, stage: col.label, data: nextData };
    data.setData((prev) =>
      prev ? { ...prev, projects: prev.projects.map((x) => (x.id === project.id ? optimistic : x)) } : prev,
    );
    try {
      const saved = await api.patch(`/api/projects/${project.id}`, { stage: col.label, data: nextData });
      data.setData((prev) =>
        prev ? { ...prev, projects: prev.projects.map((x) => (x.id === project.id ? saved : x)) } : prev,
      );
    } catch (e) {
      setActionError(e);
      data.reload();
    }
  };

  const submitColumnModal = async (e) => {
    e.preventDefault();
    if (!colModal) return;
    const label = colModal.label.trim();
    if (!label) return;
    if (colModal.mode === 'add') {
      const id = columnSlug(label, columns);
      await persistColumns([...columns, { id, label }]);
    } else if (colModal.mode === 'rename' && colModal.col) {
      await persistColumns(columns.map((c) => (c.id === colModal.col.id ? { ...c, label } : c)));
    }
    setColModal(null);
  };

  const shiftColumn = async (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[idx], next[target]] = [next[target], next[idx]];
    await persistColumns(next);
  };

  const removeColumn = async (col) => {
    if (columns.length <= 1) return;
    const fallback = columns.find((c) => c.id !== col.id);
    const affected = cards.filter((c) => c.colId === col.id);
    if (
      !(await confirmDialog({
        title: 'Remove Kanban column',
        message: affected.length
          ? `Remove "${col.label}"? Its ${affected.length} project${affected.length === 1 ? '' : 's'} will move to "${fallback.label}".`
          : `Remove "${col.label}"?`,
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        danger: true,
      }))
    ) {
      return;
    }
    for (const c of affected) {
      await moveProjectToColumn(c.p, fallback);
    }
    await persistColumns(columns.filter((c) => c.id !== col.id));
  };

  // A project's type is its template's name (Maintenance, BRR purchase to let, HMO conversion...).
  const typeOf = (p) => templates.data?.find((t) => t.id === p.template_id)?.name || 'Other';
  const all = data.data?.projects || [];
  const types = [...new Set(all.map(typeOf))].sort();

  const cards = all
    .filter((p) => !type || typeOf(p) === type)
    .map((p) => {
      const pTasks = (data.data?.tasks || []).filter((t) => t.project_id === p.id);
      const prog = projectProgress(pTasks);
      const colId = resolveProjectColumn(p, prog, columns);
      return { p, tasks: pTasks, prog, colId };
    });

  return (
    <div className="w-full" onClick={() => setColMenu(null)}>
      <a href="#/tasks" className="text-sm font-medium text-teal">← Tasks</a>
      <PageHeader
        title="Projects"
        subtitle="Purchases, refurbs and maintenance"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented
              size="sm"
              label="Project view"
              value={view}
              onChange={setView}
              options={[
                { value: 'list', label: 'List' },
                { value: 'kanban', label: 'Kanban' },
                { value: 'calendar', label: 'Calendar' },
                { value: 'gantt', label: 'Gantt' },
              ]}
            />
            {view === 'kanban' && session.isOwner && (
              <Button size="sm" onClick={() => setColModal({ mode: 'add', label: '' })}>
                + Column
              </Button>
            )}
            {writable.length > 0 && <Button size="sm" variant="primary" onClick={() => setAdding(true)}>+ New project</Button>}
          </div>
        }
      />
      <ErrorNotice error={actionError || data.error} onRetry={data.reload} />
      {types.length > 1 && (
        <div className="no-scrollbar mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="Project type">
          {['', ...types].map((t) => (
            <button
              key={t || 'all'}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={cx(
                'shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition',
                type === t ? 'border-ink bg-ink text-white shadow-card' : 'border-line bg-white text-muted hover:text-ink',
              )}
            >
              {t || 'All'}
            </button>
          ))}
        </div>
      )}
      {data.loading ? <Loading /> : cards.length === 0 ? (
        <SectionEmpty title="No projects yet" body="Start with a blank project or choose a template with scheduled tasks." action={writable.length > 0 && <Button variant="primary" onClick={() => setAdding(true)}>New project</Button>} />
      ) : view === 'gantt' ? (
        <GanttChart
          cards={cards}
          people={people}
          canWriteProject={(proj) => session.canWrite(proj.entity_id)}
          onTaskClick={setEditingTask}
          onUpdateTask={(task, patch) => saveTask(task, patch)}
        />
      ) : view === 'calendar' ? (
        <ProjectsCalendar cards={cards} onTask={setEditingTask} />
      ) : view === 'list' ? (
        <div className="w-full space-y-2">
          {cards.map(({ p, prog, colId }) => {
            const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
            const colLabel = columns.find((c) => c.id === colId)?.label || p.stage || prog.stage;
            return (
              <div
                key={p.id}
                onClick={() => navigate(`/project/${p.id}`)}
                className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-3.5 py-2.5 shadow-card transition hover:border-teal/40 hover:shadow-card-hover"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-ink">{p.name}</h3>
                    {colLabel && <Tag tone={pct === 100 ? 'success' : 'neutral'} className="px-1.5 py-0 text-[10.5px]">{colLabel}</Tag>}
                    {p.entity_id && <EntityChip id={p.entity_id} />}
                    {prog.behind > 0 && (
                      <Tag tone="warning" className="px-1.5 py-0 text-[10px] tabular-nums">{prog.behind}d behind</Tag>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                    <span>{typeOf(p)}</span>
                    {prog.next && (
                      <span className="truncate">
                        Next: <span className="font-medium text-ink">{prog.next.name}</span>
                        {prog.next.due_on ? ` · ${dayMonth(prog.next.due_on)}` : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                      <div
                        className={cx('h-full rounded-full transition-all', pct === 100 ? 'bg-emerald-600' : 'bg-teal')}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-12 text-right text-xs font-semibold tabular-nums text-muted">
                      {prog.done}/{prog.total}
                    </span>
                  </div>
                  <a
                    href={`#/tasks/${p.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="text-xs font-medium text-teal hover:underline"
                  >
                    Tasks →
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex w-full gap-2.5 overflow-x-auto pb-2">
          {columns.map((col, idx) => {
            const colCards = cards.filter((c) => c.colId === col.id);
            const tint = COLUMN_TINTS[idx % COLUMN_TINTS.length];
            const isOver = overColId === col.id;
            return (
              <section
                key={col.id}
                aria-label={`${col.label} column`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverColId(col.id);
                }}
                onDragLeave={() => setOverColId((o) => (o === col.id ? null : o))}
                onDrop={(e) => {
                  e.preventDefault();
                  setOverColId(null);
                  const id = e.dataTransfer.getData('text/project') || dragProjectId;
                  const proj = all.find((x) => x.id === id);
                  setDragProjectId(null);
                  if (proj) moveProjectToColumn(proj, col);
                }}
                className={cx(
                  'relative flex min-w-[240px] flex-1 flex-col rounded-xl border p-2.5 transition-colors',
                  isOver ? 'border-teal bg-teal-soft/50 ring-1 ring-teal/30' : tint,
                )}
              >
                <header className="mb-2 flex items-center justify-between gap-1.5 px-0.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-ink">{col.label}</h2>
                    <Tag tone={col.id === 'done' ? 'success' : 'neutral'} className="px-1.5 py-0 text-[10.5px] tabular-nums">
                      {colCards.length}
                    </Tag>
                  </div>
                  {session.isOwner && (
                    <button
                      type="button"
                      aria-label={`Column options for ${col.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setColMenu(colMenu === col.id ? null : col.id);
                      }}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-white/80 hover:text-ink"
                    >
                      ⋯
                    </button>
                  )}
                  {colMenu === col.id && (
                    <div
                      role="menu"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-2 top-8 z-20 w-40 rounded-xl border border-line bg-white py-1 text-[13px] shadow-float"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setColMenu(null);
                          setColModal({ mode: 'rename', col, label: col.label });
                        }}
                        className="block w-full px-3 py-1.5 text-left text-ink hover:bg-paper"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={idx === 0}
                        onClick={() => {
                          setColMenu(null);
                          shiftColumn(idx, -1);
                        }}
                        className="block w-full px-3 py-1.5 text-left text-ink hover:bg-paper disabled:opacity-40"
                      >
                        Move left
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={idx === columns.length - 1}
                        onClick={() => {
                          setColMenu(null);
                          shiftColumn(idx, 1);
                        }}
                        className="block w-full px-3 py-1.5 text-left text-ink hover:bg-paper disabled:opacity-40"
                      >
                        Move right
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={columns.length <= 1}
                        onClick={() => {
                          setColMenu(null);
                          removeColumn(col);
                        }}
                        className="block w-full px-3 py-1.5 text-left text-rose-700 hover:bg-paper disabled:opacity-40"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </header>
                <div className="flex flex-1 flex-col gap-2">
                  {colCards.map(({ p, prog }) => {
                    const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
                    const canWrite = session.canWrite(p.entity_id);
                    return (
                      <article
                        key={p.id}
                        draggable={canWrite}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/project', p.id);
                          e.dataTransfer.effectAllowed = 'move';
                          setDragProjectId(p.id);
                        }}
                        onDragEnd={() => {
                          setDragProjectId(null);
                          setOverColId(null);
                        }}
                        onClick={() => navigate(`/project/${p.id}`)}
                        className={cx(
                          'w-full rounded-xl border border-line bg-white p-2.5 text-left shadow-card transition hover:border-teal/40 hover:shadow-card-hover',
                          canWrite ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="min-w-0 text-[13px] font-semibold leading-snug text-ink">{p.name}</h3>
                          {p.entity_id && <EntityChip id={p.entity_id} />}
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                            <div
                              className={cx('h-full rounded-full transition-all', pct === 100 ? 'bg-emerald-600' : 'bg-teal')}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-muted">
                            {prog.done}/{prog.total}
                          </span>
                        </div>
                        {prog.next && (
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-muted">
                            <span className="min-w-0 truncate">Next: <span className="font-medium text-ink">{prog.next.name}</span></span>
                            {prog.next.due_on && <span className="shrink-0 tabular-nums">{dayMonth(prog.next.due_on)}</span>}
                          </div>
                        )}
                        <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/70 pt-1.5">
                          {prog.behind > 0 ? (
                            <Tag tone="warning" className="px-1.5 py-0 text-[10px] tabular-nums">{prog.behind}d behind</Tag>
                          ) : (
                            <span className="text-[10.5px] text-muted">{typeOf(p)}</span>
                          )}
                          {canWrite && (
                            <select
                              aria-label={`Move ${p.name} to column`}
                              value={col.id}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const targetCol = columns.find((c) => c.id === e.target.value);
                                if (targetCol) moveProjectToColumn(p, targetCol);
                              }}
                              className="h-6 rounded border border-line bg-paper px-1 text-[11px] text-ink"
                            >
                              {columns.map((c) => (
                                <option key={c.id} value={c.id}>{c.label}</option>
                              ))}
                            </select>
                          )}
                        </div>
                      </article>
                    );
                  })}
                  {!colCards.length && <p className="py-4 text-center text-xs text-muted">Drag projects here</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {session.isOwner && <div className="mt-3"><RefurbHistoryCard /></div>}
      {adding && <NewProjectModal entities={writable} defaultEntity={session.entity?.id} onClose={() => setAdding(false)} onSaved={(p) => navigate(`/tasks/${p.id}`)} />}
      {editingTask && (
        <TaskEditorModal
          key={editingTask.id || 'new'}
          task={editingTask}
          projects={all}
          rows={data.data?.tasks || []}
          people={people}
          canWrite={(() => {
            const proj = all.find((x) => x.id === editingTask.project_id);
            return proj ? session.canWrite(proj.entity_id) : false;
          })()}
          isOwner={session.isOwner}
          onOneShot={editingTask.id ? () => navigate('/recipes/new?once=task&target=' + encodeURIComponent(editingTask.id)) : null}
          onClose={() => setEditingTask(null)}
          onSave={async (patch) => {
            if (Object.keys(patch).length) await saveTask(editingTask, patch);
            setEditingTask(null);
          }}
          onDelete={async () => {
            await api.del(`/api/tasks/${editingTask.id}`);
            data.setData((prev) => (prev ? { ...prev, tasks: prev.tasks.filter((t) => t.id !== editingTask.id) } : prev));
            setEditingTask(null);
          }}
          onComment={replaceTask}
        />
      )}
      {colModal && (
        <Modal
          open
          title={colModal.mode === 'add' ? 'Add Kanban column' : 'Rename Kanban column'}
          onClose={() => setColModal(null)}
          footer={
            <>
              <Button onClick={() => setColModal(null)}>Cancel</Button>
              <Button variant="primary" disabled={!colModal.label.trim()} onClick={submitColumnModal}>
                {colModal.mode === 'add' ? 'Add column' : 'Save name'}
              </Button>
            </>
          }
        >
          <form onSubmit={submitColumnModal} className="space-y-3 text-left">
            <TextInput
              autoFocus
              label="Column name"
              placeholder="e.g. Snagging"
              value={colModal.label}
              onChange={(label) => setColModal((m) => ({ ...m, label }))}
            />
          </form>
        </Modal>
      )}
    </div>
  );
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ProjectsCalendar({ cards, onTask }) {
  const today = todayIso();
  const now = new Date();
  const [calMonth, setCalMonth] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [showProjects, setShowProjects] = useState(true);
  const [showTasks, setShowTasks] = useState(true);

  const shiftMonth = (delta) => {
    setCalMonth(({ year, month }) => {
      const d = new Date(Date.UTC(year, month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
  };

  const { year, month } = calMonth;
  const firstDay = new Date(Date.UTC(year, month, 1));
  const startOffset = (firstDay.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const monthLabel = firstDay.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const byDate = new Map();
  const pushItem = (date, item) => {
    if (!date) return;
    const key = date.slice(0, 10);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(item);
  };

  for (const { p, tasks, prog } of cards) {
    if (showProjects) {
      if (p.data?.startOn) {
        pushItem(p.data.startOn, {
          id: `proj-start-${p.id}`,
          kind: 'project',
          label: `Start: ${p.name}`,
          title: `${p.name} — Project start`,
          href: `/project/${p.id}`,
          done: prog.total > 0 && prog.done === prog.total,
        });
      }
      const lastDue = tasks.map((t) => t.due_on).filter(Boolean).sort().at(-1);
      if (lastDue && lastDue.slice(0, 10) !== p.data?.startOn?.slice(0, 10)) {
        pushItem(lastDue, {
          id: `proj-end-${p.id}`,
          kind: 'project',
          label: `Finish: ${p.name}`,
          title: `${p.name} — Planned finish (${prog.done}/${prog.total} done)`,
          href: `/project/${p.id}`,
          done: prog.total > 0 && prog.done === prog.total,
        });
      }
    }
    if (showTasks) {
      for (const t of tasks) {
        if (!t.due_on) continue;
        const overdue = !t.done_at && daysUntil(t.due_on) < 0;
        pushItem(t.due_on, {
          task: t,
          id: `task-${t.id}`,
          kind: 'task',
          label: t.name,
          sublabel: p.name,
          title: `${t.name} — ${p.name}${t.stage ? ` (${t.stage})` : ''}`,
          href: `/project/${p.id}?task=${encodeURIComponent(t.id)}`,
          done: !!t.done_at,
          overdue,
        });
      }
    }
  }

  const cells = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(Date.UTC(year, month, 1 - startOffset + i));
    const iso = d.toISOString().slice(0, 10);
    cells.push({
      iso,
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === month,
      items: byDate.get(iso) || [],
    });
  }

  return (
    <div className="rounded-xl border border-line bg-white p-2.5 shadow-card sm:p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={() => shiftMonth(-1)} aria-label="Previous month">←</Button>
          <h2 className="min-w-[136px] text-center font-display text-sm font-semibold text-ink sm:text-[15px]">{monthLabel}</h2>
          <Button size="sm" onClick={() => shiftMonth(1)} aria-label="Next month">→</Button>
          <Button size="sm" variant="ghost" onClick={() => setCalMonth({ year: now.getFullYear(), month: now.getMonth() })}>Today</Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showProjects}
              onChange={(e) => setShowProjects(e.target.checked)}
              className="h-4 w-4 accent-teal"
            />
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-teal" aria-hidden="true" />
            Projects
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showTasks}
              onChange={(e) => setShowTasks(e.target.checked)}
              className="h-4 w-4 accent-teal"
            />
            <span className="inline-block h-2.5 w-2.5 rounded-sm border border-amber-400 bg-lime" aria-hidden="true" />
            Tasks
          </label>
        </div>
      </div>

      {!showProjects && !showTasks ? (
        <p className="py-5 text-center text-xs text-muted">
          Tick Projects, Tasks, or both to show dates on the calendar.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-7 border-b border-line bg-paper/70 text-center text-[10.5px] font-semibold uppercase tracking-wide text-muted">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {cells.map((cell) => {
                const isToday = cell.iso === today;
                return (
                  <div
                    key={cell.iso}
                    className={cx(
                      'min-h-[76px] border-b border-r border-line p-1 align-top sm:min-h-[88px] [&:nth-child(7n)]:border-r-0',
                      !cell.inMonth && 'bg-paper/45 text-muted/70',
                      isToday && 'bg-teal-soft/25',
                    )}
                  >
                    <div className="mb-0.5 flex items-center justify-between">
                      <span
                        className={cx(
                          'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[10.5px] font-semibold tabular-nums',
                          isToday ? 'bg-teal text-white' : cell.inMonth ? 'text-ink' : 'text-muted',
                        )}
                      >
                        {cell.day}
                      </span>
                      {cell.items.length > 0 && (
                        <span className="text-[10px] font-medium tabular-nums text-muted">{cell.items.length}</span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      {cell.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          title={item.title}
                          onClick={() => item.task && onTask ? onTask(item.task) : navigate(item.href)}
                          className={cx(
                            'block w-full truncate rounded border px-1 py-0.5 text-left text-[10.5px] leading-tight transition',
                            item.kind === 'project'
                              ? 'border-teal/30 bg-teal-soft font-medium text-teal hover:bg-teal/15'
                              : item.done
                                ? 'border-line bg-paper text-muted line-through hover:bg-line/40'
                                : item.overdue
                                  ? 'border-amber-400 bg-amber-100 font-medium text-amber-950 hover:bg-amber-200'
                                  : 'border-lime bg-lime/45 font-medium text-ink hover:bg-lime/70',
                          )}
                        >
                          {item.label}
                          {item.sublabel && (
                            <span className="ml-1 font-normal opacity-75">· {item.sublabel}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function NewProjectModal({ entities, defaultEntity, onClose, onSaved, defaults = {} }) {
  const { syncNow } = useStore();
  const [busy, setBusy] = useState(false);
  const templates = useLoad(() => api.get('/api/config/templates', { kind: 'project' }), 'tpl');
  const [form, setForm] = useState({ template_id: '', name: '', start_on: todayIso(), entity_id: defaultEntity || entities[0]?.id || '', property_id: '', ...defaults });
  const props = useLoad(() => (form.entity_id ? api.get('/api/properties', { entity_id: form.entity_id, sort: 'name' }) : Promise.resolve([])), form.entity_id);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const team=useLoad(()=>defaults.investment?api.get('/api/contacts',{limit:5000,sort:'name'}):Promise.resolve([]),'team');
  const deal = defaults.investment?.deal;
  const preferred = deal && templates.data?.find(t => t.name === (deal.strategy === 'hmo' ? 'HMO conversion' : 'BRR purchase to let'));
  const linked = props.data?.find(p => p.id === form.property_id);
  const tplId = form.template_id || preferred?.id || '';
  const roles=[...new Set(templates.data?.find(t=>t.id===tplId)?.body?.stages?.flatMap(s=>s.tasks?.map(t=>t.owner)||[]).filter(r=>r&&r!=='You')||[])];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!tplId && !defaults.investment) {
        const project = await api.post('/api/projects', {
          entity_id:form.entity_id, property_id:form.property_id || null, name:form.name.trim(),
          data:{startOn:form.start_on},
        });
        return onSaved(project);
      }
      if (deal) await syncNow(false);
      const res = await api.post(form.investment ? '/api/investor/start' : '/api/projects/from-template', { ...form, template_id: tplId, property_id: form.property_id || undefined });
      onSaved(res.project);
    } catch (e) {
      setBusy(false);
      setError(e);
    }
  };
  return (
    <Modal open title={deal ? 'Start purchase' : 'New project'} onClose={busy ? () => {} : onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !form.name.trim() || (!!defaults.investment && !tplId) || !form.start_on || !form.entity_id || (!!form.property_id && !linked)}>{busy ? 'Creating…' : 'Create project'}</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error || templates.error || props.error} />
        {deal && <div className="rounded-md bg-paper p-3 text-sm">
          <div className="font-semibold">{deal.address}</div>
          <div>{money(deal.purchasePrice || deal.askingPrice)} purchase · {money(deal.refurbCost)} works</div>
          <p className="mt-1 text-xs text-muted">This saves the appraisal for the buyer below, schedules tasks and adds the works estimate to the budget.</p>
        </div>}
        <Select label="Owning entity" disabled={!!(deal?.buyerId || defaults.property_id)} value={form.entity_id} onChange={(v) => set({ entity_id: v, property_id: '' })} options={entities.map((e) => ({ value: e.id, label: e.name }))} />
        <Select label="Template" value={tplId} onChange={(v) => set({ template_id: v, team:{} })} options={[{value:'',label:defaults.investment ? 'Select template' : 'Blank project'},...(templates.data||[]).map(t=>({value:t.id,label:t.name+' (v'+t.version+')'}))]} />
        <TextInput label="Name" placeholder="12 Sample Street refurb" value={form.name} onChange={(v) => set({ name: v })} />
        {defaults.investment && <details><summary className="cursor-pointer text-sm font-medium">Assign the purchase team</summary>
          <ErrorNotice error={team.error}/>
          {roles.map(role=><Select key={role} label={role} value={form.team?.[role]||''} onChange={v=>set({team:{...form.team,[role]:v}})}
            options={[{value:'',label:'Choose later'},...(team.data||[]).map(c=>({value:c.id,label:c.name}))]}/>)}
        </details>}
        <TextInput label="Start date" type="date" hint={deal ? "Usually the day the offer was accepted" : undefined} value={form.start_on} onChange={(v) => set({ start_on: v })} />
        <Select label={deal ? 'Already completed on a property?' : 'Property (optional)'} disabled={!!defaults.property_id} value={form.property_id} onChange={(v) => set({ property_id: v })} options={[{ value: '', label: 'Not added yet' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
        {deal && linked && <div className="text-sm text-muted">Link to {linked.name} · {linked.acquired_on || 'Check completion date'} · {money(linked.purchase_price)}. This will also mark completion on the project.</div>}
      </div>
    </Modal>
  );
}
