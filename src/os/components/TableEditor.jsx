// Make or change a data table: its name and columns. Also the "Which table?" choice used by recipe steps.
import { useState } from 'react';
import { Button, IconButton, Modal, Select, TextInput } from '../../components/ui.jsx';
import { COLUMN_TYPES, MAX_COLUMNS, NEW_COLUMNS, cleanColumns } from '../../lib/dataTables.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { OwnerField } from './RecordOwner.jsx';

/** `table` is null for a new one. onSaved(table) gets what was saved. */
export default function TableEditor({ table = null, onSaved, onClose }) {
  const [name, setName] = useState(table?.name || '');
  // `row` keeps each line's place while columns are moved.
  const [columns, setColumns] = useState(() => (table?.columns || NEW_COLUMNS).map((c, row) => ({ ...c, row })));
  const [next, setNext] = useState(100);
  const [owner, setOwner] = useState(table ? table.owner_user_id ?? null : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const patch = (i, change) => setColumns((all) => all.map((c, j) => (j === i ? { ...c, ...change } : c)));
  const move = (i, by) => setColumns((all) => { const list = [...all]; [list[i], list[i + by]] = [list[i + by], list[i]]; return list; });
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { name, columns: cleanColumns(columns), owner_user_id: owner };
      if (table && owner && owner !== table.owner_user_id) await api.put(`/api/record-owners/tables/${table.id}`, { owner_user_id: owner });
      onSaved(await (table ? api.patch(`/api/tables/${table.id}`, body) : api.post('/api/tables', body)));
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Modal open title={table ? 'Edit table' : 'New table'} onClose={onClose} footer={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
    </>}>
      <div className="space-y-3 sm:space-y-4">
        <TextInput label="Name" placeholder="Roof quotes" value={name} onChange={setName} />
        <div className="space-y-2" role="group" aria-label="Columns">
          {columns.map((c, i) => (
            <div key={c.row} className="flex items-end gap-1.5">
              <TextInput className="min-w-0 flex-1" label={i ? undefined : 'Column'} aria-label={`Column ${i + 1}`} placeholder="Start date" value={c.label} onChange={(label) => patch(i, { label })} />
              <Select className="w-28 sm:w-32" label={i ? undefined : 'Holds'} aria-label={`What column ${i + 1} holds`} value={c.type} onChange={(type) => patch(i, { type })} options={COLUMN_TYPES} />
              <IconButton icon="up" label={`Move ${c.label || 'column'} up`} disabled={!i} onClick={() => move(i, -1)} />
              <IconButton icon="close" label={`Remove ${c.label || 'column'}`} disabled={columns.length === 1} onClick={() => setColumns(columns.filter((_, j) => j !== i))} />
            </div>
          ))}
          <Button size="sm" disabled={columns.length >= MAX_COLUMNS} onClick={() => { setColumns([...columns, { label: '', type: 'text', row: next }]); setNext(next + 1); }}>Add column</Button>
        </div>
        <OwnerField value={owner} onChange={setOwner} />
        <p className="text-xs text-muted">Every row also says who it is from and when it was added. AI uses the column names to know what to look for, so “Price including VAT” works better than “Cost”.</p>
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

const NEW = '__new__';

/** Pick a table, or make one without leaving the recipe. onChange(table or null). */
export function TablePick({ label = 'Which table?', none = 'Choose a table', value, name, hint, onChange }) {
  const load = useLoad(() => api.get('/api/tables'), 'data-tables');
  const [making, setMaking] = useState(false);
  const tables = load.data || [];
  return (
    <>
      <Select label={label} hint={hint} value={value || ''} onChange={(id) => (id === NEW ? setMaking(true) : onChange(tables.find((t) => t.id === id) || null))}
        options={[{ value: '', label: none }, ...tables.map((t) => ({ value: t.id, label: t.name })),
          ...(value && !tables.some((t) => t.id === value) ? [{ value, label: load.data ? 'A table that was deleted' : name || 'Loading…' }] : []), { value: NEW, label: 'New table' }]} />
      <ErrorNotice error={load.error} onRetry={load.reload} />
      {making && <TableEditor onClose={() => setMaking(false)} onSaved={(t) => { setMaking(false); load.reload(); onChange(t); }} />}
    </>
  );
}
