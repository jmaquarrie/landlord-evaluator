import { useState } from 'react';
import { Button, Modal, Select, Tag, TextArea, TextInput, cx, TextButton, Heading, Segmented, Input } from '../../components/ui.jsx';
import { calendarDay } from '../../lib/calendar.js';
import { locationName } from '../../lib/floorPlan.js';
import { api } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { useSession } from '../session.jsx';
import { NewProjectModal } from '../pages/ProjectsPage.jsx';

export const endpoint = (id) => '/api/properties/' + id + '/floor-plan';
const dateLabel = (value) =>
  new Date(value).toLocaleDateString('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const planUrl = (loc) =>
  '#/property/' +
  loc.propertyId +
  '/floor-plan?floor=' +
  encodeURIComponent(loc.floorId) +
  '&spot=' +
  encodeURIComponent(loc.key);

export function TaskDialog({ property, projects, location, revision, close, refresh }) {
  const { entities } = useSession();
  const [projectId, setProject] = useState(projects[0]?.id || '');
  const [newProject, setNewProject] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function create() {
    setBusy(true);
    try {
      await api.post(endpoint(property.id) + '/tasks', {
        ...location,
        revision,
        projectId,
        name,
        description,
        due_on: due || null,
      });
      close();
      refresh();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  if (newProject)
    return (
      <NewProjectModal
        entities={entities.filter((e) => e.id === property.entity_id)}
        defaultEntity={property.entity_id}
        defaults={{ property_id: property.id, name: 'Maintenance · ' + property.name }}
        onClose={() => setNewProject(false)}
        onSaved={(project) => {
          setNewProject(false);
          setProject(project.id);
          refresh();
        }}
      />
    );
  return (
    <Modal
      open
      title="New maintenance task"
      onClose={() => !busy && close()}
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !name.trim() || !projectId} onClick={create}>
            Create task
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <p className="text-sm text-muted">
          {property.name} · {location.label}
        </p>
        <TextInput
          autoFocus
          label="What needs fixing?"
          value={name}
          onChange={setName}
          maxLength={300}
          placeholder="Replace leaking radiator valve"
        />
        <Select
          label="Project"
          value={projectId}
          onChange={setProject}
          options={[
            { value: '', label: 'Choose a project' },
            ...projects.map((p) => ({ value: p.id, label: p.name + (p.property_id ? '' : ' · General') })),
          ]}
        />
        <TextButton onClick={() => setNewProject(true)}>
          New project
        </TextButton>
        <TextArea style={{minHeight:80}} label="Instructions" rows={3} value={description} onChange={setDescription} />
        <TextInput label="Due date (optional)" type="date" value={due} onChange={setDue} />
      </div>
    </Modal>
  );
}

function FixDialog({ item, close, refresh }) {
  const [notes, setNotes] = useState(item.notes || item.fix_notes || '');
  const [date, setDate] = useState(item.fixed_on || calendarDay(Date.now()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function save() {
    setBusy(true);
    try {
      if (item.fixed_on)
        await api.patch(endpoint(item.location.propertyId) + '/repairs/' + item.id, { fixed_on: date, notes });
      else
        await api.patch('/api/tasks/' + item.id, {
          done_at: date === calendarDay(Date.now()) ? new Date().toISOString() : date + 'T12:00:00Z',
          fix_notes: notes,
        });
      close();
      refresh();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={item.fixed_on ? 'Edit maintenance log' : 'Mark fixed'}
      onClose={() => !busy && close()}
      footer={
        <Button variant="primary" disabled={!date || busy} onClick={save}>
          {item.fixed_on ? 'Save log' : 'Complete task'}
        </Button>
      }
    >
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Heading>{item.title || item.name}</Heading>
        <TextInput label="Date fixed" type="date" value={date} max={calendarDay(Date.now())} onChange={setDate} />
        <TextArea
          style={{minHeight:88}}
          label="Repair notes (optional)"
          rows={4}
          value={notes}
          onChange={setNotes}
          placeholder="Work carried out, materials, contractor or warranty…"
        />
      </div>
    </Modal>
  );
}

export function Maintenance({ data, canWrite, refresh, spot }) {
  const placed = (loc) => {
    const floor = data.floors.find((f) => f.id === loc.floorId);
    return !!floor && !!locationName(floor, loc.key);
  };
  const [edit, setEdit] = useState(null);
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const matches = (loc) => !spot || (loc?.floorId === spot.floorId && loc.key === spot.key);
  // On its own page each job is one line, and a task's subtasks stay inside it (F-335). A place on the plan lists its own tasks.
  const jobs = spot ? [] : data.jobs || [];
  const inJob = new Set(jobs.map((j) => j.id));
  const listed = new Set(data.tasks.map((t) => t.id));
  const tasks = spot ? data.tasks : data.tasks.filter((t) => !inJob.has(t.project_id) && !listed.has(t.parent_id));
  const isFixed = (j) => j.total > 0 && j.done === j.total;
  const pending = [...jobs.filter((j) => !isFixed(j) && !j.archived_at), ...tasks.filter((t) => !t.done_at && matches(t.plan_location))];
  const completed = [
    ...jobs.filter(isFixed),
    ...data.repairs.filter((r) => matches(r.location) && !inJob.has(r.project_id)),
    ...tasks.filter((t) => !t.plan_location && t.done_at && !spot),
  ].sort((a, b) => Date.parse(b.fixed_on || b.done_at) - Date.parse(a.fixed_on || a.done_at));
  const groups = [
    ['Open', pending],
    ['Fixed', completed],
  ];
  return (
    <div className="min-w-0 space-y-3">
      {!spot && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented size="sm" label="Show" value={filter} onChange={setFilter} options={['All', 'Open', 'Fixed'].map((value) => ({ value, label: value }))} />
          <Input
            type="search"
            className="min-w-0"
            placeholder="Search repairs and notes"
            aria-label="Search repairs and notes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}
      {groups.map(([group, rows]) => {
        if (filter !== 'All' && group !== filter) return null;
        const items = rows.filter((t) =>
          [t.name, t.title, t.notes, t.description, t.project_name, (t.location || t.plan_location)?.label]
            .join(' ')
            .toLowerCase()
            .includes(query.toLowerCase()),
        );
        return (
          <section key={group}>
            <Heading size="label" className="mb-1">
              {group} · {items.length}
            </Heading>
            {!items.length && !spot && (
              <p className="py-4 text-sm text-muted">
                {query
                  ? 'No matches'
                  : group === 'Open'
                    ? 'No outstanding maintenance.'
                    : 'Completed repairs will appear here.'}
              </p>
            )}
            {items.map((item) => {
              const loc = item.location || item.plan_location;
              const job = item.total !== undefined;
              const taskId = item.fixed_on ? item.task_id : item.id;
              const title = item.title || item.name;
              const created = item.fixed_on ? item.task_created_at : item.created_at;
              return (
                <article
                  key={item.id}
                  className={cx(
                    'flex flex-wrap items-center justify-between gap-2 border-t border-line py-3 text-sm',
                    !spot && 'sm:gap-4',
                  )}
                >
                  <div className="min-w-0 flex-1 basis-44 break-words">
                    {job ? (
                      <a className="font-semibold hover:text-brand hover:underline" href={'#/project/' + item.id}>
                        {title}
                      </a>
                    ) : taskId && item.project_id && !item.archived_at ? (
                      <a
                        className="font-semibold hover:text-brand hover:underline"
                        href={'#/tasks/' + item.project_id + '/' + taskId}
                      >
                        {title}
                      </a>
                    ) : (
                      <strong>{title}</strong>
                    )}
                    <p className="text-xs text-muted">
                      {job ? (item.total ? `${item.done} of ${item.total} tasks done · ` : 'No tasks yet · ') : item.project_name}
                      {item.archived_at ? (job ? 'Archived' : ' · Archived') : ''}
                      {created && (item.project_name || (job && item.archived_at) ? ' · ' : '') + 'Created ' + dateLabel(created)}
                    </p>
                    {!spot && loc && (
                      <a className="text-xs font-medium text-brand hover:underline" href={planUrl(loc)}>
                        {loc.label}
                      </a>
                    )}
                    {!spot && loc && !placed(loc) && (
                      <p className="text-xs text-amber-800">
                        {group === 'Open' ? 'Not placed: removed from the plan' : 'Since removed from the plan'}
                      </p>
                    )}
                    {(item.notes || item.description) && (
                      <p className="mt-1 whitespace-pre-wrap break-words">{item.notes || item.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {group === 'Fixed' ? (
                      <Tag tone="success">{dateLabel(item.fixed_on || item.done_at)}</Tag>
                    ) : (
                      item.due_on && <Tag>Due {dateLabel(item.due_on)}</Tag>
                    )}
                    {canWrite && loc && (item.fixed_on || !item.archived_at) && (
                      <Button size="sm" onClick={() => setEdit(item)}>
                        {item.fixed_on ? 'Edit log' : 'Mark fixed'}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
      {edit && <FixDialog item={edit} close={() => setEdit(null)} refresh={refresh} />}
    </div>
  );
}
