// Choose which columns a table shows and their order (F-447).
import { useState } from 'react';
import { Button, Chip, Heading, IconButton, Modal } from '../../components/ui.jsx';
import { ErrorNotice } from '../components.jsx';
import { useSession } from '../session.jsx';

/** all: [{ key, label }]. shown: keys in order. onSave(keys, or null for the standard ones) may be async. */
export default function ColumnEditor({ all, shown, standard, onSave, onClose, ownFields = true }) {
  const { isOwner } = useSession();
  const [keys, setKeys] = useState(shown);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const label = (k) => all.find((c) => c.key === k).label;
  const move = (i, by) => setKeys((now) => { const next = [...now]; [next[i], next[i + by]] = [next[i + by], next[i]]; return next; });
  const save = async () => {
    setBusy(true);
    setError(null);
    try { await onSave(keys.join() === standard.join() ? null : keys); onClose(); } catch (e) { setError(e); setBusy(false); }
  };
  const free = all.filter((c) => !keys.includes(c.key));
  return (
    <Modal open title="Edit columns" onClose={onClose} footer={<>
      <Button variant="ghost" disabled={busy} onClick={() => setKeys(standard)}>Reset</Button>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy} onClick={save}>Save</Button>
    </>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <div>
          <Heading size="label" className="mb-1">Shown</Heading>
          {keys.length ? (
            <ul className="panel-inset divide-y divide-line">
              {keys.map((k, i) => (
                <li key={k} className="flex items-center gap-1 px-2.5 py-1.5 text-sm text-ink">
                  <span className="min-w-0 flex-1 truncate">{label(k)}</span>
                  <IconButton icon="up" label={`Move ${label(k)} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                  <IconButton icon="down" label={`Move ${label(k)} down`} disabled={i === keys.length - 1} onClick={() => move(i, 1)} />
                  <IconButton icon="close" label={`Remove ${label(k)}`} onClick={() => setKeys(keys.filter((x) => x !== k))} />
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">{ownFields ? 'Only the photo and name.' : 'Only who it is from.'}</p>}
        </div>
        <div>
          <Heading size="label" className="mb-1.5">Add a column</Heading>
          <div className="flex flex-wrap gap-1.5">
            {free.map((c) => <Chip key={c.key} onClick={() => setKeys([...keys, c.key])}>{c.label}</Chip>)}
          </div>
          {!free.length && <p className="text-sm text-muted">Every column is shown.</p>}
          {isOwner && ownFields && <p className="mt-2 text-xs text-muted">Need something else? <a href="#/settings/fields" className="text-brand underline">Add your own field</a> and it shows here.</p>}
        </div>
      </div>
    </Modal>
  );
}
