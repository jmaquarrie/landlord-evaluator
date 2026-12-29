// Add note, at the top of every record: a few words kept with it, and a follow-up task if you want one.
import { useState } from 'react';
import { todayIso } from '../format.js';
import { Button, Select, TextArea, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';
import FormModal from './FormModal.jsx';

/**
 * @param {object} props
 * @param {'contact'|'company'|'property'|'project'|'deal'} props.type
 * @param {object} props.record
 * @param {boolean} [props.canWrite]
 * @param {() => void} [props.onSaved]
 * @param {(patch: object) => void} [props.onLocalSave]  a deal, which the page saves itself
 */
export default function QuickNote({ type, record, canWrite = true, ...rest }) {
  const [open, setOpen] = useState(false);
  if (!canWrite || !record?.id) return null;
  return <>
    <Button onClick={() => setOpen(true)}>Add note</Button>
    {open && <NoteModal {...{ type, record, ...rest }} onClose={() => setOpen(false)} />}
  </>;
}

function NoteModal({ type, record, onSaved, onLocalSave, onClose }) {
  const session = useSession();
  const [text, setText] = useState('');
  const [withTask, setWithTask] = useState(false);
  const [projectId, setProjectId] = useState(type === 'project' ? record.id : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const canTask = !onLocalSave && session.can('work');
  // A task lives in a project, so ask which. A property offers its own.
  const projects = useLoad(() => (canTask && withTask && type !== 'project'
    ? api.get('/api/projects', { sort: 'name', limit: 1000, ...(type === 'property' && { property_id: record.id }) }) : Promise.resolve([])), `note-projects:${type}:${record.id}:${withTask}`);
  const note = text.trim();

  const save = async () => {
    setBusy(true);
    setError(null);
    const before = type === 'project' ? record.data?.notes : record.notes;
    const notes = `${before ? `${before}\n` : ''}[${todayIso()}] ${note}`;
    try {
      if (onLocalSave) onLocalSave({ notes });
      else if (type === 'contact') await api.post('/api/contact-activities', { contact_id: record.id, kind: 'note', direction: 'out', summary: note, happened_at: new Date().toISOString() });
      else if (type === 'property') await api.post(`/api/properties/${record.id}/log`, { text: note });
      else if (type === 'project') await api.patch(`/api/projects/${record.id}`, { data: { ...record.data, notes } });
      else await api.patch(`/api/companies/${record.id}`, { notes });
    } catch (e) {
      setError(e);
      setBusy(false);
      return;
    }
    let tasked = false;
    if (withTask) {
      try {
        await api.post('/api/tasks', { project_id: projectId, name: note.slice(0, 120), stage: 'Tasks', work_state: 'todo', description: `From ${type}: ${record.name || record.id}` });
        tasked = true;
      } catch { /* the note is kept, and the message says only that */ }
    }
    toastSaved(tasked ? 'Note and task saved' : withTask ? 'Note saved, but not the task' : 'Note saved');
    onClose();
    onSaved?.();
  };

  return (
    <FormModal title="Add note" onClose={onClose} save={save} busy={busy} error={error || projects.error} needs={[!note && 'a note', withTask && !projectId && 'a project for the task']}>
      <TextArea label="Note" rows={4} value={text} onChange={setText} />
      {canTask && <Toggle label="Also create a task" checked={withTask} onChange={setWithTask} />}
      {withTask && type !== 'project' && (
        <Select label="Project" value={projectId} onChange={setProjectId}
          options={[{ value: '', label: projects.data && !projects.data.length ? 'No project here yet' : 'Choose…' }, ...(projects.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
      )}
    </FormModal>
  );
}
