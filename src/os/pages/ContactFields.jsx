// Contact page: every contact field in one place, HubSpot-style. Starring a custom field shows it on
// every contact's left panel, for every user (the star lives on the field definition).
import { useState } from 'react';
import { Button, Modal, cx } from '../../components/ui.jsx';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { CustomFieldInputs, ErrorNotice, Loading, useFieldDefs } from '../components.jsx';
import { FieldModal } from '../fieldDefs.jsx';

const CORE = [
  ['Name', (c) => c.name], ['Company', (c) => c.company], ['Type', (c) => c.kind], ['Email', (c) => c.email],
  ['Phone', (c) => c.phone], ['Trades', (c) => c.trades?.join(', ')], ['Tags', (c) => c.tags?.join(', ')],
];

export function AllFieldsModal({ contact, canWrite, onClose, onSaved, onEdit }) {
  const session = useSession();
  const defs = useFieldDefs('contact');
  const [custom, setCustom] = useState(contact.custom || {});
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [dirty, setDirty] = useState(false);
  const match = (label) => !q.trim() || label.toLowerCase().includes(q.trim().toLowerCase());
  const active = (defs.data || []).filter((d) => !d.archived && match(d.label));

  const star = async (d) => {
    setError(null);
    try {
      await api.patch(`/api/field-definitions/${d.id}`, { starred: !d.starred });
      defs.setData((list) => list.map((x) => (x.id === d.id ? { ...x, starred: !d.starred } : x)));
    } catch (e) {
      setError(e);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/contacts/${contact.id}`, { custom });
      setDirty(false);
      onSaved();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open wide title="All fields" onClose={onClose}
      footer={<>
        <Button onClick={onClose}>{dirty ? 'Cancel' : 'Close'}</Button>
        {canWrite && <Button variant="primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>}
      </>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" aria-label="Search fields" placeholder="Search fields" value={q} onChange={(e) => setQ(e.target.value)}
            className="h-8 min-w-[160px] flex-1 rounded-md border border-line bg-white px-2.5 text-sm placeholder:text-muted/70" />
          {session.isOwner && <Button size="sm" onClick={() => setAdding(true)}>New field</Button>}
        </div>
        <ErrorNotice error={error || defs.error} />
        <p className="text-xs text-muted">★ = shown on every contact</p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {CORE.filter(([label]) => match(label)).map(([label, get]) => (
            <li key={label} className="group flex items-center gap-3 px-3 py-2 text-sm">
              <span className="w-6 text-center text-ink" title="Always shown">★</span>
              <span className="w-40 shrink-0 text-muted">{label}</span>
              <span className="min-w-0 flex-1 truncate">{get(contact) || '—'}</span>
              {canWrite && onEdit && <button disabled={dirty} title={dirty?'Save custom changes first':'Edit '+label} onClick={onEdit} className="text-brand hover:underline disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100">Edit</button>}
            </li>
          ))}
          {defs.loading ? <li className="p-3"><Loading /></li> : active.map((d) => (
            <li key={d.id} className="flex items-start gap-3 px-3 py-2 text-sm">
              <button type="button" disabled={!session.isOwner} onClick={() => star(d)} aria-pressed={!!d.starred}
                aria-label={d.starred ? `Unstar ${d.label}` : `Star ${d.label}`} title={session.isOwner ? (d.starred ? 'Unstar' : 'Star') : 'Only an owner can change this'}
                className={cx('mt-2 w-6 text-center text-base', d.starred ? 'text-ink' : 'text-line hover:text-muted', !session.isOwner && 'cursor-default')}>★</button>
              <div className="min-w-0 flex-1">
                {canWrite
                  ? <CustomFieldInputs defs={[d]} value={custom} onChange={(v) => { setCustom(v); setDirty(true); }} />
                  : <div className="flex gap-3 py-1"><span className="w-40 shrink-0 text-muted">{d.label}</span><span>{String(custom[d.key] ?? '—')}</span></div>}
              </div>
            </li>
          ))}
          {!defs.loading && active.length === 0 && (
            <li className="px-3 py-3 text-sm text-muted">{q ? 'No custom fields match.' : 'No custom fields yet.'}</li>
          )}
        </ul>
      </div>
      {adding && (
        <FieldModal recordType="contact" position={defs.data?.length || 0} defaultStarred onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); defs.reload(); }} />
      )}
    </Modal>
  );
}
