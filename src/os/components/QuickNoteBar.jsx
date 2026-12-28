// Compact inline note composer with optional follow-up task creation for record pages.
import { useState } from 'react';
import { Button, Input } from '../../components/ui.jsx';
import { api } from '../api.js';
import { toastSaved } from '../toast.js';

/**
 * @param {object} props
 * @param {'contact'|'company'|'property'|'project'|'deal'} props.type
 * @param {object} props.record
 * @param {boolean} [props.canWrite]
 * @param {() => void} [props.onSaved]
 * @param {(patch: object) => void} [props.onLocalSave]  used by browser-only DealPage
 */
export default function QuickNoteBar({ type, record, canWrite = true, onSaved, onLocalSave }) {
  const [text, setText] = useState('');
  const [createTask, setCreateTask] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!canWrite || !record?.id) return null;

  const submit = async (e) => {
    e.preventDefault();
    const note = text.trim();
    if (!note || busy) return;
    setBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      if (onLocalSave && type === 'deal') {
        const existing = record.notes ? `${record.notes}\n` : '';
        onLocalSave({ notes: `${existing}[${stamp}] ${note}` });
        setText('');
        toastSaved('Note saved');
        return;
      }
      if (type === 'contact') {
        await api.post('/api/contact-activities', {
          contact_id: record.id,
          kind: 'note',
          direction: 'out',
          summary: note,
          happened_at: new Date().toISOString(),
        });
      } else {
        const path = { company: 'companies', property: 'properties', project: 'projects', deal: 'deals' }[type];
        if (path) {
          const existing = record.notes ? `${record.notes}\n` : '';
          await api.patch(`/api/${path}/${record.id}`, { notes: `${existing}[${stamp}] ${note}` });
        }
      }
      if (createTask) {
        const projectId = type === 'project' ? record.id : null;
        let targetProjectId = projectId;
        if (!targetProjectId) {
          const projects = await api.get('/api/projects', { limit: 1 }).catch(() => []);
          targetProjectId = Array.isArray(projects) && projects[0]?.id ? projects[0].id : null;
        }
        if (targetProjectId) {
          await api.post('/api/tasks', {
            project_id: targetProjectId,
            name: note.slice(0, 120),
            stage: 'Tasks',
            work_state: 'todo',
            description: `From ${type}: ${record.name || record.address || record.id}`,
          });
        }
      }
      setText('');
      setCreateTask(false);
      toastSaved(createTask ? 'Note and task saved' : 'Note saved');
      onSaved?.();
    } catch {
      toastSaved('Could not save note');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="no-print flex flex-wrap items-center gap-2 border-y border-line py-2">
      <Input
        aria-label="Quick note"
        placeholder="Add a quick note…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-w-[12rem] flex-1"
      />
      {!onLocalSave && (
        <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={createTask}
            onChange={(e) => setCreateTask(e.target.checked)}
            className="h-4 w-4 accent-brand"
          />
          Also create task
        </label>
      )}
      <Button type="submit" disabled={!text.trim() || busy}>
        Save note
      </Button>
    </form>
  );
}
