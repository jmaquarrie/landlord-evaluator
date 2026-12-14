import { useState } from 'react';
import { Button, Card, Notice, Row, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { AttachmentsPanel, EntityChip, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { RecordModal } from '../records.jsx';
import { dayMonth, daysUntil } from '../format.js';
import { projectProgress } from './ProjectsPage.jsx';

export default function ProjectPage({ id }) {
  return (
    <RequireServer title="Project">
      <Project id={id} />
    </RequireServer>
  );
}

function Project({ id }) {
  const session = useSession();
  const project = useLoad(() => api.get(`/api/projects/${id}`), id);
  const tasks = useLoad(() => api.get('/api/tasks', { project_id: id, sort: 'due_on' }), id);
  const template = useLoad(() => (project.data?.template_id ? api.get(`/api/config/templates/${project.data.template_id}`) : Promise.resolve(null)), project.data?.template_id);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 2000 }), 'contacts');
  const [editingTask, setEditingTask] = useState(null);
  const [error, setError] = useState(null);

  if (project.loading) return <Loading />;
  if (project.error) return <ErrorNotice error={project.error} />;
  const p = project.data;
  const canWrite = session.canWrite(p.entity_id);
  const list = tasks.data || [];
  const prog = projectProgress(list);
  const stageNames = template.data?.body?.stages?.map((s) => s.name) || [...new Set(list.map((t) => t.stage))];
  const stageState = (name) => {
    const ts = list.filter((t) => t.stage === name);
    if (ts.length && ts.every((t) => t.done_at)) return 'Done';
    if (ts.some((t) => t.done_at) || prog.stage === name) return 'In progress';
    return 'Next';
  };
  const contactName = (cid) => contacts.data?.find((c) => c.id === cid)?.name;

  const toggle = async (t) => {
    setError(null);
    try {
      const upd = await api.patch(`/api/tasks/${t.id}`, { done_at: t.done_at ? null : new Date().toISOString() });
      tasks.setData((l) => l.map((x) => (x.id === t.id ? upd : x)));
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <a href="#/projects" className="text-sm text-muted hover:text-ink">← Projects</a>
      <PageHeader
        title={p.name}
        subtitle={`Started ${dayMonth(p.data?.startOn)}${template.data ? ` · template "${template.data.name}" v${template.data.version}` : ''}`}
        switcher={false}
        actions={p.entity_id && <EntityChip id={p.entity_id} />}
      />
      <Card className="mb-5">
        <ol className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.max(stageNames.length, 1)}, minmax(0, 1fr))` }}>
          {stageNames.map((s, i) => {
            const st = stageState(s);
            return (
              <li key={s}>
                <div className={cx('h-1.5 rounded-full', st === 'Done' ? 'bg-teal' : st === 'In progress' ? 'bg-teal/60' : 'bg-line')} />
                <div className="mt-2 text-xs font-semibold text-ink">{i + 1}. {s}</div>
                <div className={cx('text-xs', st === 'Next' ? 'text-muted' : 'text-teal')}>{st}</div>
              </li>
            );
          })}
        </ol>
      </Card>
      {prog.behind > 0 && (
        <div className="mb-5"><Notice tone="warning"><strong>{prog.behind} days behind plan.</strong> {prog.late} task{prog.late > 1 ? 's are' : ' is'} past due.</Notice></div>
      )}
      <ErrorNotice error={error || tasks.error} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          {stageNames.map((s) => {
            const ts = list.filter((t) => t.stage === s);
            if (!ts.length) return null;
            return (
              <Card key={s} title={s} subtitle={`${ts.filter((t) => t.done_at).length} of ${ts.length} done`}>
                <ul className="divide-y divide-line">
                  {ts.map((t) => {
                    const late = !t.done_at && t.due_on && daysUntil(t.due_on) < 0;
                    return (
                      <li key={t.id} className="flex items-center gap-3 py-2.5">
                        <input type="checkbox" checked={!!t.done_at} disabled={!canWrite} onChange={() => toggle(t)} aria-label={`Done: ${t.name}`} className="h-5 w-5 accent-teal" />
                        <button type="button" disabled={!canWrite} onClick={() => setEditingTask(t)} className="min-w-0 flex-1 text-left">
                          <div className={cx('text-sm font-medium', t.done_at && 'text-muted line-through')}>{t.name}</div>
                          {t.data?.evidence?.length > 0 && <div className="text-xs text-muted">Needs: {t.data.evidence.join(', ')}</div>}
                        </button>
                        <span className="hidden text-xs text-muted sm:block">{contactName(t.owner_contact_id) || t.data?.owner || ''}</span>
                        <span className={cx('w-16 text-right text-xs tabular-nums', late ? 'font-semibold text-rose-700' : 'text-ink')}>{dayMonth(t.due_on)}</span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
          {canWrite && (
            <Button onClick={() => setEditingTask({ stage: prog.next?.stage || stageNames[0] })}>+ Add task</Button>
          )}
        </div>
        <div className="space-y-5">
          <Card title="Key dates">
            <Row label="Started" value={dayMonth(p.data?.startOn)} />
            <Row label="Next task due" value={prog.next ? dayMonth(prog.next.due_on) : '—'} />
            <Row label="Planned finish" value={dayMonth(list.map((t) => t.due_on).filter(Boolean).sort().at(-1))} />
            <Row label="Tasks done" value={`${prog.done} of ${prog.total}`} />
          </Card>
          <AttachmentsPanel recordType="project" recordId={p.id} canWrite={canWrite} title="Photos and evidence" />
        </div>
      </div>
      {editingTask && (
        <RecordModal
          title={editingTask.id ? 'Edit task' : 'Add task'}
          path="tasks"
          record={editingTask.id ? editingTask : null}
          defaults={editingTask.id ? { project_id: p.id } : { project_id: p.id, stage: editingTask.stage }}
          fields={[
            { key: 'name', label: 'Task', required: true },
            { key: 'stage', label: 'Stage', type: 'select', options: stageNames.map((s) => ({ value: s, label: s })) },
            { key: 'due_on', label: 'Due', type: 'date' },
            { key: 'owner_contact_id', label: 'Who', type: 'select', options: [{ value: '', label: '—' }, ...(contacts.data || []).map((c) => ({ value: c.id, label: `${c.name}${c.trades?.length ? ` (${c.trades.join(', ')})` : ''}` }))] },
          ]}
          onClose={() => setEditingTask(null)}
          onSaved={() => { setEditingTask(null); tasks.reload(); }}
          onDelete={() => { setEditingTask(null); tasks.reload(); }}
        />
      )}
    </>
  );
}
