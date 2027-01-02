import { lazy, Suspense, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { isGeneral } from '../../lib/generalProject.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { toastSaved } from '../toast.js';
import EventLink from './EventLink.jsx';
import QuickNote from './QuickNote.jsx';
import RecordRecipe from './RecordRecipe.jsx';

const TaskEditor = lazy(() => import('./TaskEditorModal.jsx'));

// Keep the note shortcut visible. All other record operations share one menu.
export default function RecordActions({ type, record, canWrite, canNote = canWrite, onSaved, onLocalSave, edit, addTask, children, last, primary }) {
  const session = useSession();
  const [adding, setAdding] = useState(false);
  if (record.deleted_at) return null;
  const task = type === 'task';
  const canTask = !task && canWrite && session.status === 'ready' && session.can('work') && (session.isOwner || session.me?.user?.role === 'manager' || session.me?.write?.length);
  return (
    <>
      {primary}
      {!task && <QuickNote {...{ type, record, canWrite: canNote, onSaved, onLocalSave }} />}
      <RecordRecipe type={type} record={record} last={last} allowRecipe={!task} hideActivity={task} menu={type === 'contact'}>
        {edit}
        {canTask ? (
          <Button role={type === 'contact' ? 'menuitem' : undefined} onClick={addTask || (() => setAdding(true))}>
            Add task
          </Button>
        ) : null}
        {(canWrite || task) && session.isOwner && session.can('calendar') && <EventLink menu={type === 'contact'} />}
        {children}
      </RecordRecipe>
      {adding && (
        <Suspense fallback={<Loading />}>
          <RecordTask {...{ type, record, onSaved }} close={() => setAdding(false)} />
        </Suspense>
      )}
    </>
  );
}

function RecordTask({ type, record, onSaved, close }) {
  const session = useSession();
  const projects = useLoad(
    () => api.get('/api/projects', { limit: 500, sort: 'name', ...(type === 'property' && { property_id: record.id }) }),
    'record-task:' + type + ':' + record.id,
  );
  if (projects.error)
    return (
      <>
        <ErrorNotice error={projects.error} onRetry={projects.reload} />
        <Button onClick={close}>Close</Button>
      </>
    );
  if (!projects.data) return <Loading />;
  const name = record.name || record.address || record.id;
  const entity = record.entity_id || record.entityId || session.entity?.id;
  const choices = projects.data.filter((p) => !isGeneral(p.id) && session.canWrite(p.entity_id) && (!entity || p.entity_id === entity));
  const data = { source: { type, id: record.id }, ...(type === 'deal' && { deal_id: record.id }) };
  return (
    <TaskEditor
      task={{ stage: 'Tasks', description: 'From ' + type + ': ' + name, data }}
      canWrite
      isOwner={session.isOwner}
      projects={[{ id: '', name: 'General' }, ...choices]}
      onClose={close}
      onSave={async (patch) => {
        const task = await api.post('/api/tasks', {
          ...patch,
          project_id: patch.project_id || null,
          entity_id: entity,
          data: { ...patch.data, ...data },
        });
        let message = 'Task saved';
        if (type === 'contact') {
          try {
            await api.post('/api/record-links', { contact_id: record.id, record_type: 'task', record_id: task.id });
          } catch {
            message = 'Task saved, but the contact could not be linked';
          }
        }
        toastSaved(message);
        close();
        onSaved?.();
      }}
    />
  );
}
