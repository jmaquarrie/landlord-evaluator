import ObjectActions from './ObjectActions.jsx';
import EventLink from './EventLink.jsx';
import StageInput from './StageInput.jsx';
import { projectStages, stageMatches } from '../../lib/projectStages.js';
// Shared popup modal for creating and editing tasks across TasksPage, ProjectPage,
// ProjectsPage, Calendar, Kanban, and Gantt chart.
import { useEffect, useState } from 'react';
import { Button, Modal, Select, TextArea, TextInput } from '../../components/ui.jsx';
import { priorities, states, statusOf, statusPatch } from '../../lib/taskWorkspace.js';
import { useSession } from '../session.jsx';
import { api, useLoad } from '../api.js';
import { AttachmentsPanel, ErrorNotice } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActivityButton } from './Activity.jsx';

const options = (obj) => Object.entries(obj).map(([value, label]) => ({ value, label }));
const box = 'h-9 min-w-0 rounded-md border border-line bg-white px-2.5 text-sm focus:border-brand';

export default function TaskEditorModal({
  task,
  projects = [],
  rows = [],
  people = new Map(),
  canWrite = false,
  isOwner = false,
  onOneShot = null,
  onClose,
  onSave,
  onDelete,
  onComment,
  onMoved,
}) {
  const session = useSession();
  const {me} = session;
  const self = me?.user;
  const [form, setForm] = useState({
    project_id: task.project_id || projects[0]?.id || '',
    parent_id: task.parent_id || '',
    name: task.name || '',
    stage: task.stage || '',
    owner_contact_id: task.owner_contact_id || (self?.id && task.data?.ownerUserId === self.id ? 'me' : ''),
    start_on: task.start_on || '',
    due_on: task.due_on || '',
    priority: task.priority || 'normal',
    description: task.description || '',
    checklist: task.checklist || [],
    depends_on: task.depends_on || [],
    state: statusOf(task),
    tags: (task.tags || []).join(', '),
  });
  const loc = task.plan_location;
  const [fixNotes, setFixNotes] = useState('');
  const [comments, setComments] = useState(task.comments || []);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // Kept current as emails are linked, so a later save never drops them.
  const [taskData, setTaskData] = useState(task.data || {});
  // Any project the user can write to, so an existing task can move (F-255).
  const movable = useLoad(
    () => (task.id && canWrite ? api.get('/api/projects', { sort: 'name', limit: 500 }) : Promise.resolve(null)),
    'move-targets:' + (task.id || ''),
  );
  const projectChoices = (() => {
    const byId = new Map(projects.map((p) => [p.id, p]));
    for (const p of movable.data || []) if (!byId.has(p.id) && session.canWrite(p.entity_id)) byId.set(p.id, p);
    return [...byId.values()];
  })();
  const moving = Boolean(task.id && form.project_id && form.project_id !== task.project_id);

  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  const same = rows.filter((t) => t.project_id === form.project_id && t.id !== task.id);
  const project = projectChoices.find((p) => p.id === form.project_id);
  const template = useLoad(
    () => (project?.template_id ? api.get(`/api/config/templates/${project.template_id}`).catch(() => null) : Promise.resolve(null)),
    'stage-template:' + (project?.template_id || ''),
  );
  const stages = projectStages({
    order: project?.data?.stageOrder, template: template.data, tasks: rows.filter((t) => t.project_id === form.project_id),
  });
  const field = (key) => ({ value: form[key], onChange: (value) => set({ [key]: value }) });

  async function act(fn) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (form.start_on && form.due_on && form.start_on > form.due_on) {
      setError(new Error('Start date cannot be after due date.'));
      return;
    }
    const { state, tags, ...values } = form;
    const patch = {
      ...values,
      name: values.name.trim(),
      stage: stageMatches(stages, values.stage).exact || values.stage.trim(),
      parent_id: values.parent_id || null,
      start_on: values.start_on || null,
      due_on: values.due_on || null,
      owner_contact_id: values.owner_contact_id === 'me' ? null : values.owner_contact_id || null,
      ...(values.owner_contact_id === 'me' || task.data?.ownerUserId ? {data:{...taskData,
        ownerUserId: values.owner_contact_id === 'me' ? self.id : null,
        owner: values.owner_contact_id === 'me' ? self.name || self.email : ''}} : {}),
      tags: [...new Set(tags.split(',').map((s) => s.trim()).filter(Boolean))],
      checklist: values.checklist.filter((c) => c.text.trim()),
      ...statusPatch(task, state),
      ...(loc && state === 'done' && !task.done_at ? { fix_notes: fixNotes } : {}),
    };
    if (task.id) {
      delete patch.project_id;
      if (moving) {
        delete patch.parent_id;
        delete patch.depends_on;
      }
      for (const key of Object.keys(patch)) {
        if (JSON.stringify(patch[key]) === JSON.stringify(task[key])) delete patch[key];
      }
      if (state === statusOf(task)) {
        delete patch.work_state;
        delete patch.done_at;
      }
    }
    act(async () => {
      if (moving) {
        await api.post(`/api/tasks/${task.id}/move`, { project_id: form.project_id });
        onMoved?.(form.project_id);
      }
      await onSave(patch);
    });
  }

  // The popup steps aside for the question, and comes back if the answer is no.
  async function remove() {
    setAsking(true);
    const yes = await confirmDialog({
      title: 'Delete task',
      message: `Delete “${task.name}” and its comments? This cannot be undone.`,
    });
    setAsking(false);
    if (yes) act(onDelete);
  }

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal
      open={!asking}
      wide
      title={task.id ? 'Task details' : form.parent_id ? 'New subtask' : 'New task'}
      onClose={close}
      footer={
        <>
          {task.id && (canWrite || isOwner) && <ObjectActions>
          {task.id && canWrite && onDelete && (
            <Button className="mr-auto" variant="danger" disabled={busy} onClick={remove}>
              Delete
            </Button>
          )}
          <ActivityButton type="task" id={task.id} />
          {task.id && isOwner && (
            <Button
              disabled={busy}
              onClick={() => window.dispatchEvent(new CustomEvent('nectar:ask-task', { detail: task.id }))}
            >
              Ask Hermes
            </Button>
          )}
          {task.id && isOwner && onOneShot && (
            <Button
              disabled={busy}
              onClick={() => {
                close();
                onOneShot();
              }}
            >
              + 1-shot recipe
            </Button>
          )}
          <EventLink/></ObjectActions>}
          <Button onClick={close}>{canWrite ? 'Cancel' : 'Close'}</Button>
          {canWrite && (
            <Button variant="primary" disabled={busy || !form.name.trim()} onClick={save}>
              {task.id ? 'Save changes' : form.parent_id ? 'Create subtask' : 'Create task'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-left">
        <fieldset disabled={busy || !canWrite} className="min-w-0 space-y-3">
          <TextInput autoFocus label="Task name" placeholder="What needs doing?" {...field('name')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Project"
              value={form.project_id}
              disabled={task.id ? projectChoices.length <= 1 : !!task.parent_id || projects.length <= 1}
              onChange={(id) =>
                set({
                  project_id: id,
                  parent_id: '',
                  depends_on: [],
                  stage: projects.find((p) => p.id === id)?.stage || 'Tasks',
                })
              }
              options={(task.id ? projectChoices : projects).map((p) => ({ value: p.id, label: p.name }))}
            />
            <Select
              label="Parent task"
              {...field('parent_id')}
              options={[{ value: '', label: 'Top level' }, ...same.map((t) => ({ value: t.id, label: t.name }))]}
            />
          </div>
          {moving && (
            <p className="-mt-1 text-xs text-amber-800">
              Saving moves this task and its subtasks to the new project. Links to tasks left behind are removed.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Select label="Status" {...field('state')} options={options(states)} />
            <Select label="Priority" {...field('priority')} options={options(priorities)} />
            <Select
              label="Assignee"
              {...field('owner_contact_id')}
              options={[
                { value: '', label: 'Unassigned' },
                ...(self?.id ? [{value:'me',label:'Me'}] : []),
                ...[...people].map(([value, label]) => ({ value, label })),
              ]}
            />
            <TextInput label="Start date" type="date" {...field('start_on')} />
            <TextInput label="Due date" type="date" {...field('due_on')} />
          </div>
          {loc && <div className="space-y-2 text-sm">
            <a className="font-semibold text-brand" onClick={close} href={'#/property/'+loc.propertyId+'/floor-plan?floor='+encodeURIComponent(loc.floorId)+'&spot='+encodeURIComponent(loc.key)}>{loc.label} →</a>
            {form.state === 'done' && !task.done_at && <TextArea rows={3} label="Repair notes (optional)" value={fixNotes} onChange={setFixNotes}/>}
          </div>}
          <TextArea rows={2} label="Description" placeholder="Add notes or instructions…" {...field('description')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput label="Tags" placeholder="Separate with commas" {...field('tags')} />
            <StageInput {...field('stage')} stages={stages} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm font-semibold">
              Checklist · {form.checklist.filter((i) => i.done).length}/{form.checklist.length}
              {canWrite && (
                <Button size="sm" onClick={() => set({ checklist: [...form.checklist, { text: '', done: false }] })}>
                  + Add item
                </Button>
              )}
            </div>
            {form.checklist.map((item, i) => {
              const change = (patch) =>
                set({ checklist: form.checklist.map((v, j) => (i === j ? { ...v, ...patch } : v)) });
              return (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`Check item ${i + 1}`}
                    checked={item.done}
                    onChange={(e) => change({ done: e.target.checked })}
                  />
                  <input
                    className={`${box} flex-1`}
                    aria-label={`Checklist item ${i + 1}`}
                    value={item.text}
                    onChange={(e) => change({ text: e.target.value })}
                  />
                  <Button
                    variant="ghost"
                    aria-label="Remove item"
                    onClick={() => set({ checklist: form.checklist.filter((_, j) => i !== j) })}
                  >
                    ×
                  </Button>
                </div>
              );
            })}
          </div>
          {same.length > 0 && (
            <details open={form.depends_on.length > 0}>
              <summary className="cursor-pointer text-sm font-semibold">
                Dependencies · {form.depends_on.length}
              </summary>
              <div className="mt-1 max-h-44 overflow-auto">
                {same.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      checked={form.depends_on.includes(t.id)}
                      onChange={(e) =>
                        set({
                          depends_on: e.target.checked
                            ? [...form.depends_on, t.id]
                            : form.depends_on.filter((id) => id !== t.id),
                        })
                      }
                    />
                    {t.name} {t.done_at ? '✓' : ''}
                  </label>
                ))}
              </div>
            </details>
          )}
        </fieldset>
        {task.id && (
          <>
            <section className="space-y-2 border-t border-line pt-3 text-sm">
              <h3 className="font-semibold">Comments</h3>
              {comments.map((c, i) => (
                <div key={i} className="rounded-md bg-paper p-2">
                  <p className="text-xs text-muted">
                    {c.author} · {new Date(c.at).toLocaleString('en-GB')}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{c.text}</p>
                </div>
              ))}
              {canWrite && (
                <div className="flex gap-2">
                  <input
                    className={`${box} flex-1`}
                    aria-label="Comment"
                    placeholder="Write a comment…"
                    value={comment}
                    disabled={busy}
                    onChange={(e) => setComment(e.target.value)}
                  />
                  <Button
                    disabled={busy || !comment.trim()}
                    onClick={() =>
                      act(async () => {
                        const row = await api.post(`/api/tasks/${task.id}/comments`, { text: comment });
                        onComment?.(row);
                        setComments(row.comments);
                        setComment('');
                      })
                    }
                  >
                    Post
                  </Button>
                </div>
              )}
            </section>
            <details open={Boolean(taskData.emails?.length)}>
              <summary className="cursor-pointer text-sm font-semibold">Attachments</summary>
              <AttachmentsPanel recordType="task" recordId={task.id} canWrite={canWrite} />
              {isOwner && (
                <TaskEmails task={task} data={taskData} canWrite={canWrite}
                  onChange={async (emails) => {
                    const saved = await api.patch(`/api/tasks/${task.id}`, { data: { ...taskData, emails } });
                    setTaskData(saved.data || {});
                    onComment?.(saved);
                  }} />
              )}
              <TaskContacts taskId={task.id} canWrite={canWrite} />
            </details>
          </>
        )}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

const pickRow = 'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-paper';
const when = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

/** Search box that shows a short list straight away and searches as you type. */
function usePicker(load, open) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const hits = useLoad(() => (open ? load(term) : Promise.resolve([])), JSON.stringify([open, term]));
  return { q, setQ, hits };
}

/** Emails attached to a task: the five most recent are offered, or search for any (F-254). */
function TaskEmails({ data, canWrite, onChange }) {
  const linked = data.emails || [];
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const { q, setQ, hits } = usePicker(
    (term) => api.get('/api/email', { ...(term ? { q: term } : {}), status: 'all', limit: 5 }),
    open,
  );
  const save = async (next) => {
    setError(null);
    try { await onChange(next); } catch (e) { setError(e); }
  };
  const add = (e) => {
    if (!linked.some((x) => x.id === e.id))
      save([...linked, { id: e.id, subject: e.subject || '(no subject)', from: e.from_name || e.from_address || '', at: e.received_at }]);
    setOpen(false);
    setQ('');
  };
  return (
    <section className="mt-3 border-t border-line pt-3">
      <div className="mb-1.5 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-ink">Emails</h4>
        {canWrite && <Button size="sm" onClick={() => setOpen((v) => !v)}>{open ? 'Close' : '+ Attach email'}</Button>}
      </div>
      <ErrorNotice error={error} />
      {linked.length === 0 && !open && <p className="text-xs text-muted">No emails attached.</p>}
      <ul className="space-y-1">
        {linked.map((e) => (
          <li key={e.id} className="flex items-center gap-2 text-sm">
            <a className="min-w-0 flex-1 truncate font-medium text-brand hover:underline" href={'#/email/' + e.id}>{e.subject}</a>
            <span className="shrink-0 text-xs text-muted">{e.from}{e.at ? ' · ' + when(e.at) : ''}</span>
            {canWrite && <button type="button" aria-label={'Remove ' + e.subject} className="shrink-0 text-xs text-muted hover:text-rose-700" onClick={() => save(linked.filter((x) => x.id !== e.id))}>×</button>}
          </li>
        ))}
      </ul>
      {open && (
        <div className="mt-2 rounded-lg border border-line p-2">
          <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email by subject, sender or text"
            aria-label="Search email" className="mb-1.5 h-8 w-full rounded-md border border-line px-2.5 text-sm" />
          <p className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">{q.trim() ? 'Results' : 'Recent'}</p>
          {hits.loading ? <p className="px-2 py-1 text-xs text-muted">Loading…</p> : (hits.data || []).length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted">No emails found.</p>
          ) : (hits.data || []).map((e) => (
            <button key={e.id} type="button" className={pickRow} onClick={() => add(e)}>
              <span className="min-w-0 truncate">{e.subject || '(no subject)'}</span>
              <span className="shrink-0 text-xs text-muted">{e.from_name || e.from_address} · {when(e.received_at)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Contacts linked to a task, stored as record links like contacts on a project (F-254). */
function TaskContacts({ taskId, canWrite }) {
  const links = useLoad(() => api.get('/api/record-links', { record_type: 'task', record_id: taskId }), 'task-links:' + taskId);
  const ids = (links.data || []).map((l) => l.contact_id);
  const names = useLoad(
    () => (ids.length ? Promise.all(ids.map((id) => api.get('/api/contacts/' + id).catch(() => null))) : Promise.resolve([])),
    ids.join(','),
  );
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const { q, setQ, hits } = usePicker((term) => api.get('/api/contacts', { ...(term ? { q: term } : { sort: 'name' }), limit: 6 }), open);
  const contactOf = (id) => (names.data || []).find((c) => c?.id === id);
  const act = async (fn) => {
    setError(null);
    try { await fn(); links.reload(); } catch (e) { setError(e); }
  };
  return (
    <section className="mt-3 border-t border-line pt-3">
      <div className="mb-1.5 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-ink">Contacts</h4>
        {canWrite && <Button size="sm" onClick={() => setOpen((v) => !v)}>{open ? 'Close' : '+ Attach contact'}</Button>}
      </div>
      <ErrorNotice error={error || links.error} />
      {!links.loading && ids.length === 0 && !open && <p className="text-xs text-muted">No contacts attached.</p>}
      <ul className="space-y-1">
        {(links.data || []).map((l) => {
          const c = contactOf(l.contact_id);
          return (
            <li key={l.id} className="flex items-center gap-2 text-sm">
              <a className="min-w-0 flex-1 truncate font-medium text-brand hover:underline" href={'#/contact/' + l.contact_id}>{c?.name || '…'}</a>
              <span className="shrink-0 text-xs text-muted">{[c?.kind, c?.phone || c?.email].filter(Boolean).join(' · ')}</span>
              {canWrite && <button type="button" aria-label={'Remove ' + (c?.name || 'contact')} className="shrink-0 text-xs text-muted hover:text-rose-700"
                onClick={() => act(() => api.del('/api/record-links/' + l.id))}>×</button>}
            </li>
          );
        })}
      </ul>
      {open && (
        <div className="mt-2 rounded-lg border border-line p-2">
          <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contacts"
            aria-label="Search contacts" className="mb-1.5 h-8 w-full rounded-md border border-line px-2.5 text-sm" />
          {hits.loading ? <p className="px-2 py-1 text-xs text-muted">Loading…</p> : (hits.data || []).filter((c) => !ids.includes(c.id)).length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted">No contacts found.</p>
          ) : (hits.data || []).filter((c) => !ids.includes(c.id)).map((c) => (
            <button key={c.id} type="button" className={pickRow}
              onClick={() => { setOpen(false); setQ(''); act(() => api.post('/api/record-links', { contact_id: c.id, record_type: 'task', record_id: taskId })); }}>
              <span className="min-w-0 truncate">{c.name}</span>
              <span className="shrink-0 text-xs text-muted">{[c.kind, c.company].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
