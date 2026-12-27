// Contact page: every contact field in one place, HubSpot-style. Starring a custom field shows it on
// every contact's left panel, for every user (the star lives on the field definition).
import { useState } from 'react';
import { Button, Modal, TextButton, Input, Glyph, StarButton } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { CustomFieldInputs, ErrorNotice, Loading, useFieldDefs } from '../components.jsx';
import FieldHistory from '../components/FieldHistory.jsx';
import { FieldModal } from '../fieldDefs.jsx';

const CORE = [
  ['Name', (c) => c.name, 'name'], ['Company', (c) => c.company, 'company'], ['Type', (c) => c.kind, 'kind'], ['Email', (c) => c.email, 'email'],
  ['Phone', (c) => c.phone, 'phone'], ['Trades', (c) => c.trades?.join(', '), 'trades'], ['Tags', (c) => c.tags?.join(', '), 'tags'],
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

  // Putting a value back changes the contact under these fields, so close and show it.
  const history = { contactId: contact.id, canWrite: canWrite && !dirty, onRestored: () => { onSaved(); onClose(); } };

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
      toastSaved();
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
          <Input type="search" aria-label="Search fields" placeholder="Search fields" value={q} onChange={(e) => setQ(e.target.value)}
            className="min-w-[160px] flex-1" />
          {session.isOwner && <Button size="sm" onClick={() => setAdding(true)}>New field</Button>}
        </div>
        <ErrorNotice error={error || defs.error} />
        <p className="text-xs text-muted">Starred fields show on every contact.</p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {CORE.filter(([label]) => match(label)).map(([label, get, field]) => (
            <li key={label} className="group flex items-center gap-3 px-3 py-2 text-sm">
              <span className="flex w-6 justify-center" title="Always shown"><Glyph name="star" filled className="!h-4 !w-4" /></span>
              <span className="w-40 shrink-0 text-muted">{label}</span>
              <span className="min-w-0 flex-1 truncate">{get(contact) || '—'}</span>
              <FieldHistory {...history} field={field} label={label} />
              {canWrite && onEdit && <TextButton disabled={dirty} title={dirty?'Save custom changes first':'Edit '+label} onClick={onEdit} className="sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100">Edit</TextButton>}
            </li>
          ))}
          {defs.loading ? <li className="p-3"><Loading /></li> : active.map((d) => (
            <li key={d.id} className="group flex items-start gap-3 px-3 py-2 text-sm">
              <StarButton on={!!d.starred} disabled={!session.isOwner} onClick={() => star(d)} label={session.isOwner ? `${d.starred ? 'Unstar' : 'Star'} ${d.label}` : 'Only an owner can change this'} className="mt-2 w-6 justify-center" />
              <div className="min-w-0 flex-1">
                {canWrite
                  ? <CustomFieldInputs defs={[d]} value={custom} onChange={(v) => { setCustom(v); setDirty(true); }} />
                  : <div className="flex gap-3 py-1"><span className="w-40 shrink-0 text-muted">{d.label}</span><span>{String(custom[d.key] ?? '—')}</span></div>}
              </div>
              <FieldHistory {...history} field={`custom.${d.key}`} def={d} label={d.label} />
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
