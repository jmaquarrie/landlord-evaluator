// Data > Tables: every data table, and each one as rows with your own columns. Recipes fill them in,
// and you can add or correct a row by hand.
import { useState } from 'react';
import { BackLink, Button, Card, IconButton, Input, Modal, Notice, Picker, Select, Tag, TextArea, TextButton, TextInput, RefreshButton } from '../../components/ui.jsx';
import { COLUMN_TYPES, MAX_COLUMNS, cleanColumns, showValue, sortRows, tableCsv } from '../../lib/dataTables.js';
import { navigate, useNewLink } from '../../router.js';
import { api, saveBlob, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import ColumnEditor from '../components/ColumnEditor.jsx';
import TableEditor from '../components/TableEditor.jsx';
import { useColumns } from '../components/useColumns.js';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty, Table, TableHeader } from '../components.jsx';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';
import { showToast } from '../toast.js';

const MOST = 200;
const YES_NO = [{ value: '', label: 'Not said' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];

async function removeTable(table) {
  if (!(await confirmDialog({ title: `Delete ${table.name}?`, message: 'The table and its rows go. This can’t be undone. A recipe that uses it will stop until you choose another table.', confirmLabel: 'Delete', danger: true }))) return false;
  await api.del(`/api/tables/${table.id}`);
  return true;
}

function AllTables() {
  const load = useLoad(() => api.get('/api/tables'), 'data-tables');
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  useNewLink('table', () => setEditing({}));
  const rows = (load.data || []).filter((t) => t.name.toLowerCase().includes(search.trim().toLowerCase()));
  const newTable = () => setEditing({});
  return (
    <>
      <PageHeader title="Tables" info="Keep answers side by side. A recipe can add a row for each reply it gets, with AI filling in the columns, and email you the table." main={{ label: 'New table', onClick: newTable }} />
      <ErrorNotice error={error || load.error} onRetry={load.error ? load.reload : undefined} />
      {!load.data ? !load.error && <Loading /> : (
        <Card padded={false}>
          <TableHeader title="Your tables" subtitle={`${rows.length} ${rows.length === 1 ? 'table' : 'tables'}`} actions={
            <Input size="sm" type="search" aria-label="Find a table" placeholder="Find a table" value={search} onChange={(e) => setSearch(e.target.value)} className="w-36 sm:w-48" />} />
          <Table rows={rows} onRowClick={(t) => navigate(`/recipes/tables/${t.id}`)}
            empty={<div className="p-3 sm:p-4"><SectionEmpty title={search ? 'No table has that name' : 'No tables yet'} body={search ? undefined : 'Make one for things you compare, such as quotes. Then choose it in a recipe.'} action={search ? undefined : <Button size="sm" onClick={newTable}>New table</Button>} /></div>}
            columns={[
              { key: 'name', label: 'Name', render: (t) => <span className="font-medium text-ink">{t.name}</span> },
              { key: 'columns', label: 'Columns', render: (t) => <span className="block max-w-[360px] truncate">{t.columns.map((c) => c.label).join(', ')}</span> },
              { key: 'count', label: 'Rows', align: 'right' },
              { key: 'changed', label: 'Last changed', render: (t) => dayMonth(String(t.changed_at).slice(0, 10)) },
              { key: 'actions', label: '', align: 'right', render: (t) => <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                <ActionsMenu icon="more" label={`Actions for ${t.name}`} items={[
                  { label: 'Edit', onClick: () => setEditing(t) },
                  { label: 'Delete', danger: true, onClick: async () => { try { if (await removeTable(t)) load.reload(); } catch (e) { setError(e); } } },
                ]} />
              </div> },
            ]} />
        </Card>
      )}
      {editing && <TableEditor table={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); if (editing.id) load.reload(); else navigate(`/recipes/tables/${t.id}`); }} />}
    </>
  );
}

/** The box for one value, by what its column holds. */
function ValueBox({ type, label, value, onChange }) {
  if (type === 'yesno') return <Select label={label} value={value} onChange={onChange} options={YES_NO} />;
  if (type === 'text' && String(value).length > 60) return <TextArea label={label} rows={3} value={value} onChange={onChange} />;
  return <TextInput label={type === 'money' ? `${label} (£)` : label} type={type === 'date' ? 'date' : 'text'} inputMode={['money', 'number'].includes(type) ? 'decimal' : undefined} value={value} onChange={onChange} />;
}

/** One row, to add or correct by hand. A field the table hasn't got yet can be added on the way (F-596). */
function RowEditor({ table, row, onSaved, onClose }) {
  const [label, setLabel] = useState(row.label || '');
  const [values, setValues] = useState(() => Object.fromEntries(table.columns.map((c) => {
    const v = row.values?.[c.key];
    return [c.key, c.type === 'yesno' ? { true: 'yes', false: 'no' }[v] || '' : v ?? ''];
  })));
  const [added, setAdded] = useState([]); // fields to make when this is saved
  const patchField = (id, change) => setAdded((all) => all.map((f) => (f.id === id ? { ...f, ...change } : f)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const path = `/api/tables/${table.id}/rows`;
  const act = async (fn) => { setBusy(true); setError(null); try { onSaved(await fn()); } catch (e) { setError(e); setBusy(false); } };
  const set = (key) => (v) => setValues((all) => ({ ...all, [key]: v }));
  const save = async () => {
    let all = values;
    let made = [];
    if (added.length) {
      const columns = cleanColumns([...table.columns, ...added.map(({ label: name, type }) => ({ label: name, type }))]);
      made = columns.slice(table.columns.length);
      all = { ...values, ...Object.fromEntries(made.map((c, i) => [c.key, added[i].value])) };
      await api.patch(`/api/tables/${table.id}`, { columns });
    }
    await (row.id ? api.patch(`${path}/${row.id}`, { label, values: all }) : api.post(path, { label, values: all }));
    return made.map((c) => c.key);
  };
  return (
    <Modal open title={row.id ? 'Edit row' : 'Add row'} onClose={onClose} footer={(
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        {row.id ? <ActionsMenu label="Actions" items={[
          row.source?.kind === 'reply' && { label: 'Read the reply again', disabled: busy, onClick: () => act(async () => { await api.post(`${path}/${row.id}/read`, {}); showToast('AI is reading it again.'); }) },
          { label: 'Delete', danger: true, disabled: busy, onClick: async () => { if (await confirmDialog({ title: 'Delete this row?', message: 'This can’t be undone. The reply it came from is kept.', confirmLabel: 'Delete', danger: true })) act(() => api.del(`${path}/${row.id}`)); } },
        ]} /> : <span />}
        <div className="flex gap-2">
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => act(save)}>{busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    )}>
      <div className="space-y-3">
        {row.status === 'failed' && <Notice tone="warning">AI couldn’t read this one. Fill it in here, or have it read again from Actions.</Notice>}
        <TextInput label="From" placeholder="Who it is from" value={label} onChange={setLabel} />
        {table.columns.map((c) => <ValueBox key={c.key} type={c.type} label={c.label} value={values[c.key]} onChange={set(c.key)} />)}
        {added.map((f) => (
          <div key={f.id} role="group" aria-label="New field" className="space-y-3 rounded-lg border border-line p-3">
            <div className="flex items-end gap-1.5">
              <TextInput autoFocus className="min-w-0 flex-1" label="New field" placeholder="Start date" value={f.label} onChange={(name) => patchField(f.id, { label: name })} />
              <Select className="w-28 sm:w-32" label="Holds" value={f.type} onChange={(type) => patchField(f.id, { type, value: '' })} options={COLUMN_TYPES} />
              <IconButton icon="close" label={`Remove ${f.label || 'new field'}`} onClick={() => setAdded(added.filter((x) => x.id !== f.id))} />
            </div>
            <ValueBox type={f.type} label="In this row" value={f.value} onChange={(value) => patchField(f.id, { value })} />
          </div>
        ))}
        <Button size="sm" disabled={table.columns.length + added.length >= MAX_COLUMNS} onClick={() => setAdded([...added, { id: (added.at(-1)?.id || 0) + 1, label: '', type: 'text', value: '' }])}>New field</Button>
        {row.source?.emailId && <a href={`#/email/${encodeURIComponent(row.source.emailId)}`} className="inline-block text-sm font-medium text-brand hover:underline">Open the email</a>}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

function OneTable({ id }) {
  const load = useLoad(() => api.get(`/api/tables/${encodeURIComponent(id)}`), `data-table:${id}`);
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [row, setRow] = useState(null);
  const [search, setSearch] = useState('');
  const [runId, setRunId] = useState('');
  const [sort, setSort] = useState({ key: 'added', down: false });
  const [limit, setLimit] = useState(MOST);
  const [error, setError] = useState(null);
  const table = load.data?.table;
  const all = table?.columns || [];
  const { keys, columns, save } = useColumns(id, all, all.map((c) => c.key));
  if (load.error) return <><BackLink href="#/recipes/tables">Tables</BackLink><ErrorNotice error={load.error} onRetry={load.reload} /></>;
  if (!table) return <Loading />;
  const words = search.trim().toLowerCase();
  const rows = sortRows(load.data.rows.filter((r) => (!runId || r.run_id === runId)
    && (!words || [r.label, ...all.map((c) => showValue(c.type, r.values[c.key]))].join(' ').toLowerCase().includes(words))), sort.key, sort.down);
  const reading = load.data.rows.some((r) => r.status === 'reading');
  const head = (key, label) => (
    <TextButton className="font-inherit text-inherit" aria-label={`Sort by ${label}`} onClick={() => setSort({ key, down: sort.key === key && !sort.down })}>
      {label}{sort.key === key ? (sort.down ? ' (high to low)' : ' (low to high)') : ''}
    </TextButton>
  );
  return (
    <>
      <PageHeader title="Tables" />
      <BackLink href="#/recipes/tables">Tables</BackLink>
      <ErrorNotice error={error} />
      <Card padded={false}>
        <TableHeader title={table.name} subtitle={`${rows.length} ${rows.length === 1 ? 'row' : 'rows'}${reading ? ' · AI is reading a reply' : ''}`} actions={<>
          <Input size="sm" type="search" aria-label="Find in this table" placeholder="Find" value={search} onChange={(e) => setSearch(e.target.value)} className="w-28 sm:w-40" />
          {load.data.runs.length > 0 && <Picker size="sm" aria-label="Which run" value={runId} onChange={(e) => setRunId(e.target.value)} className="max-w-[180px]">
            <option value="">Every run</option>
            {load.data.runs.map((r) => <option key={r.id} value={r.id}>{r.name}, {dayMonth(String(r.started_at).slice(0, 10))}</option>)}
          </Picker>}
          {reading && <RefreshButton onClick={load.reload} />}
          <Button onClick={() => setEditing(true)}>Edit columns</Button>
          <ActionsMenu label="Actions" items={[
            { label: 'Show or hide columns', onClick: () => setChoosing(true) },
            { label: 'Export CSV', disabled: !rows.length, onClick: () => saveBlob(new Blob(['\ufeff', tableCsv(columns, rows)], { type: 'text/csv' }), `${table.name}.csv`) },
            { label: 'Delete', danger: true, onClick: async () => { try { if (await removeTable(table)) navigate('/recipes/tables'); } catch (e) { setError(e); } } },
          ]} />
          <Button onClick={() => setRow({})}>Add row</Button>
        </>} />
        <Table rows={rows.slice(0, limit)} onRowClick={setRow}
          empty={<div className="p-3 sm:p-4"><SectionEmpty title={words || runId ? 'Nothing matches' : 'No rows yet'} body={words || runId ? undefined : 'In a recipe, open Wait for a reply and choose this table under “Save each reply to a table”.'} /></div>}
          columns={[
            { key: 'from', label: head('from', 'From'), render: (r) => <span className="flex items-center gap-1.5"><span className="max-w-[220px] truncate font-medium text-ink">{r.label || '—'}</span>
              {r.status === 'reading' && <Tag>Reading</Tag>}{r.status === 'failed' && <Tag tone="warning">Couldn’t read</Tag>}</span> },
            ...columns.map((c) => ({ key: c.key, label: head(c.key, c.label), align: ['money', 'number'].includes(c.type) ? 'right' : undefined,
              render: (r) => <span className="inline-block max-w-[280px] truncate align-middle" title={c.type === 'text' ? r.values[c.key] || undefined : undefined}>{showValue(c.type, r.values[c.key])}</span> })),
            { key: 'added', label: head('added', 'Added'), render: (r) => dayMonth(String(r.created_at).slice(0, 10)) },
          ]} />
        {rows.length > limit && <div className="p-3"><Button size="sm" onClick={() => setLimit(limit + MOST)}>Show more</Button></div>}
      </Card>
      {editing && <TableEditor table={table} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load.reload(); }} />}
      {choosing && <ColumnEditor ownFields={false} all={all} shown={keys} standard={all.map((c) => c.key)} onSave={save} onClose={() => setChoosing(false)} />}
      {row && <RowEditor table={table} row={row} onClose={() => setRow(null)} onSaved={(made = []) => { setRow(null); if (Array.isArray(made) && made.length) save([...keys, ...made]).catch(setError); load.reload(); }} />}
    </>
  );
}

export default function TablesPage({ id }) {
  const { isOwner } = useSession();
  return (
    <RequireServer title="Tables">
      {!isOwner ? <Notice>Only an owner can see tables.</Notice> : id ? <OneTable key={id} id={id} /> : <AllTables />}
    </RequireServer>
  );
}
