import ObjectActions from './ObjectActions.jsx';
import EventLink from './EventLink.jsx';
// Shared popup modal for creating and editing tasks across TasksPage, ProjectPage,
// ProjectsPage, Calendar, Kanban, and Gantt chart.
import { useState } from 'react';
import { Button, Modal, Select, TextArea, TextInput } from '../../components/ui.jsx';
import { priorities, states, statusOf, statusPatch } from '../../lib/taskWorkspace.js';
import { useSession } from '../session.jsx';
import { api } from '../api.js';
import { AttachmentsPanel, ErrorNotice } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActivityButton } from './Activity.jsx';

const options = (obj) => Object.entries(obj).map(([value, label]) => ({ value, label }));
const box = 'h-9 min-w-0 rounded-md border border-line bg-white px-2.5 text-sm focus:border-teal';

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
}) {
  const {me} = useSession();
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

  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  const same = rows.filter((t) => t.project_id === form.project_id && t.id !== task.id);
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
      parent_id: values.parent_id || null,
      start_on: values.start_on || null,
      due_on: values.due_on || null,
      owner_contact_id: values.owner_contact_id === 'me' ? null : values.owner_contact_id || null,
      ...(values.owner_contact_id === 'me' || task.data?.ownerUserId ? {data:{...task.data,
        ownerUserId: values.owner_contact_id === 'me' ? self.id : null,
        owner: values.owner_contact_id === 'me' ? self.name || self.email : ''}} : {}),
      tags: [...new Set(tags.split(',').map((s) => s.trim()).filter(Boolean))],
      checklist: values.checklist.filter((c) => c.text.trim()),
      ...statusPatch(task, state),
      ...(loc && state === 'done' && !task.done_at ? { fix_notes: fixNotes } : {}),
    };
    if (task.id) {
      delete patch.project_id;
      for (const key of Object.keys(patch)) {
        if (JSON.stringify(patch[key]) === JSON.stringify(task[key])) delete patch[key];
      }
      if (state === statusOf(task)) {
        delete patch.work_state;
        delete patch.done_at;
      }
    }
    act(() => onSave(patch));
  }

  async function remove() {
    if (
      await confirmDialog({
        title: 'Delete task',
        message: `Delete “${task.name}” and its comments? This cannot be undone.`,
      })
    ) {
      act(onDelete);
    }
  }

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal
      open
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
              disabled={!!task.id || !!task.parent_id || projects.length <= 1}
              onChange={(id) =>
                set({
                  project_id: id,
                  parent_id: '',
                  depends_on: [],
                  stage: projects.find((p) => p.id === id)?.stage || 'Tasks',
                })
              }
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
            />
            <Select
              label="Parent task"
              {...field('parent_id')}
              options={[{ value: '', label: 'Top level' }, ...same.map((t) => ({ value: t.id, label: t.name }))]}
            />
          </div>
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
            <a className="font-semibold text-teal" onClick={close} href={'#/property/'+loc.propertyId+'/floor-plan?floor='+encodeURIComponent(loc.floorId)+'&spot='+encodeURIComponent(loc.key)}>{loc.label} →</a>
            {form.state === 'done' && !task.done_at && <TextArea rows={3} label="Repair notes (optional)" value={fixNotes} onChange={setFixNotes}/>}
          </div>}
          <TextArea rows={2} label="Description" placeholder="Add notes or instructions…" {...field('description')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput label="Tags" placeholder="Separate with commas" {...field('tags')} />
            <TextInput label="Project stage" {...field('stage')} />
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
            <details>
              <summary className="cursor-pointer text-sm font-semibold">Attachments</summary>
              <AttachmentsPanel recordType="task" recordId={task.id} canWrite={canWrite} />
            </details>
          </>
        )}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}
