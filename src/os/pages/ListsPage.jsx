// Contacts > Smart lists: every list in one table, and each list as a table of what is on it now.
// Both tables have columns you choose, kept with your account (F-550, F-557, F-568).
import { useState } from 'react';
import { BackLink, Button, Card, Input, Notice, Select } from '../../components/ui.jsx';
import { fieldsFor, recordHref } from '../../lib/dataAutomation.js';
import { ENROL_RECORD_BY_KEY, ENROL_RECORD_TYPES, enrolOperator } from '../../lib/recipeEnrolment.js';
import { navigate, useNewLink } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import ColumnEditor from '../components/ColumnEditor.jsx';
import EnrolRecords from '../components/EnrolRecords.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty, Table, TableHeader } from '../components.jsx';
import { money } from '../fields.js';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';
import { showToast } from '../toast.js';
import { RuleEditor, initial } from './DataAutomationPage.jsx';

const BASE = '/api/data-automation';
const INDEX = 'index';
const NAME = { key: 'name', label: 'Name' };
const INDEX_COLUMNS = [
  { key: 'type', label: 'Kind' }, { key: 'count', label: 'On the list' }, { key: 'rules', label: 'Who gets on it' },
  { key: 'enter', label: 'Recipe on joining' }, { key: 'leave', label: 'Recipe on leaving' },
  { key: 'checked', label: 'Last checked' }, { key: 'updated', label: 'Last edited' },
];
const INDEX_STANDARD = ['type', 'count', 'rules', 'enter', 'leave', 'checked'];
const MOST = 200;

const typeLabel = (type) => ENROL_RECORD_BY_KEY[type]?.label || type;
const stamp = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** The rule in words: "Kind equals agent and Tags contains hot". */
function inWords(list, fields) {
  const say = (c) => [fields.find((f) => f.key === c.field)?.label || c.field, enrolOperator(c.op)?.label, enrolOperator(c.op)?.needsValue ? c.value : ''].filter((x) => x !== '' && x != null).join(' ');
  const join = list.spec.match === 'any' ? ' or ' : ' and ';
  const not = (list.spec.exclusions || []).map(say);
  return (list.spec.conditions || []).map(say).join(join) + (not.length ? `, except ${not.join(' or ')}` : '');
}

/** A saved value as a person would write it. */
function shown(value, label) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return '—';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(value)) return dayMonth(String(value).slice(0, 10));
  if (typeof value === 'number' && /£|price|rent$/i.test(label)) return `${value < 0 ? '−' : ''}${money(Math.abs(value))}`;
  if (typeof value === 'number') return value.toLocaleString('en-GB');
  return String(value);
}

function useColumns(id, all, standard) {
  const session = useSession();
  const saved = session.preferences?.listColumns?.[id];
  const keys = (saved || standard).filter((k) => all.some((c) => c.key === k));
  const save = (next) => {
    const { [id]: _, ...rest } = session.preferences?.listColumns || {};
    return session.updatePreferences({ listColumns: next ? { ...rest, [id]: next } : rest });
  };
  return { keys, columns: keys.map((k) => all.find((c) => c.key === k)), save };
}

/** Saving, deleting and checking lists, shared by both pages. */
function useLists(reload) {
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try { return await fn(); } catch (e) { setError(e); return null; } finally { setBusy(false); }
  };
  const save = (value) => act(async () => {
    if ((value.spec.enter || value.spec.leave) && !(await confirmDialog({
      title: 'Start recipes from this list?', message: 'Anything that joins or leaves from now on starts the recipe. What is on the list already stays as it is.', confirmLabel: 'Save list',
    }))) return;
    const result = await api.post(`${BASE}/rules`, value);
    showToast(`List saved with ${result.count} on it.`, { tone: 'success' });
    setEditing(null);
    await reload();
  });
  const remove = (list) => act(async () => {
    if (!(await confirmDialog({ title: `Delete ${list.name}?`, message: 'This can’t be undone. What is on the list is not deleted, and recipes already running carry on.', confirmLabel: 'Delete', danger: true }))) return false;
    await api.del(`${BASE}/rules/${encodeURIComponent(list.id)}`);
    return true;
  });
  const refresh = () => act(async () => {
    const { started } = await api.post(`${BASE}/refresh`, {});
    showToast(started ? `Lists checked. ${started} ${started === 1 ? 'recipe' : 'recipes'} started.` : 'Lists checked.', { tone: 'success' });
    await reload();
  });
  const edit = (list) => setEditing({ ...list, spec: { ...initial('list', list.record_type).spec, ...list.spec } });
  return { editing, setEditing, edit, busy, error, act, save, remove, refresh };
}

function Editor({ data, lists }) {
  const { editing, setEditing, busy, act, save } = lists;
  return (
    <div className="space-y-3 sm:space-y-4">
      {!editing.id && <Select className="max-w-xs" label="What the list holds" value={editing.record_type} options={ENROL_RECORD_TYPES.map((t) => ({ value: t.key, label: t.label }))}
        onChange={(type) => setEditing({ ...initial('list', type), name: editing.name })} />}
      <RuleEditor key={editing.record_type} value={editing} set={setEditing} save={save} data={data} act={act} busy={busy} />
    </div>
  );
}

function AllLists() {
  const load = useLoad(() => api.get(BASE), 'smart-lists');
  const lists = useLists(load.reload);
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState('');
  const { keys, columns, save } = useColumns(INDEX, INDEX_COLUMNS, INDEX_STANDARD);
  useNewLink('list', () => lists.setEditing(initial('list', 'contact')));
  const data = load.data;
  const rows = (data?.rules || []).filter((r) => r.kind === 'list' && r.name.toLowerCase().includes(search.trim().toLowerCase()));
  const recipe = (id) => (id ? data.recipes.find((r) => r.id === id)?.name || 'Recipe not found' : '—');
  const cell = {
    type: (r) => typeLabel(r.record_type),
    count: (r) => r.count,
    rules: (r) => <span className="line-clamp-2 min-w-[220px]">{inWords(r, fieldsFor(r.record_type, data.rules))}</span>,
    enter: (r) => recipe(r.spec.enter),
    leave: (r) => recipe(r.spec.leave),
    checked: (r) => (r.last_error ? <span className="text-rose-700">{r.last_error}</span> : stamp(r.checked_at)),
    updated: (r) => stamp(r.updated_at),
  };
  const newList = <Button size="sm" variant="primary" onClick={() => lists.setEditing(initial('list', 'contact'))}>New list</Button>;
  return (
    <>
      <PageHeader title="Smart lists" info="A list fills itself from the rules you set. It is checked every minute, and can start a recipe when something joins or leaves."
        actions={!lists.editing && <>
          <Button size="sm" disabled={lists.busy} onClick={lists.refresh}>{lists.busy ? 'Checking…' : 'Check now'}</Button>
          {newList}
        </>} />
      <ErrorNotice error={lists.error || load.error} onRetry={load.error ? load.reload : undefined} />
      {!data ? !load.error && <Loading /> : lists.editing ? <Editor data={data} lists={lists} /> : (
        <Card padded={false}>
          <TableHeader title="Lists" subtitle={`${rows.length} ${rows.length === 1 ? 'list' : 'lists'}`} actions={<>
            <Input size="sm" type="search" aria-label="Find a list" placeholder="Find a list" value={search} onChange={(e) => setSearch(e.target.value)} className="w-36 sm:w-48" />
            <Button onClick={() => setChoosing(true)}>Edit columns</Button>
          </>} />
          <Table rows={rows} onRowClick={(r) => navigate(`/lists/${encodeURIComponent(r.id)}`)}
            empty={<div className="p-3 sm:p-4"><SectionEmpty title={search ? 'No list has that name' : 'No smart lists yet'} body={search ? undefined : 'Say who or what belongs, and the list keeps itself up to date.'} action={search ? undefined : newList} /></div>}
            columns={[
              { ...NAME, render: (r) => <span className="font-medium text-ink">{r.name}</span> },
              ...columns.map((c) => ({ ...c, align: c.key === 'count' ? 'right' : undefined, wrap: c.key === 'rules' || c.key === 'checked', render: cell[c.key] })),
              { key: 'actions', label: '', align: 'right', render: (r) => <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                <ActionsMenu icon="more" label={`Actions for ${r.name}`} items={[
                  { label: 'Edit', onClick: () => lists.edit(r) },
                  { label: 'Delete', danger: true, onClick: async () => { if (await lists.remove(r)) load.reload(); } },
                ]} />
              </div> },
            ]} />
        </Card>
      )}
      {choosing && <ColumnEditor all={INDEX_COLUMNS} shown={keys} standard={INDEX_STANDARD} onSave={save} onClose={() => setChoosing(false)} />}
    </>
  );
}

function OneList({ id }) {
  const load = useLoad(() => api.get(`${BASE}/lists/${encodeURIComponent(id)}`), `smart-list:${id}`);
  const centre = useLoad(() => api.get(BASE), 'smart-lists');
  const lists = useLists(load.reload);
  const [choosing, setChoosing] = useState(false);
  const [enrolling, setEnrolling] = useState(null);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(MOST);
  const list = load.data?.list;
  // Start with what the rules look at, then the usual details, so you can see why each one is there.
  const all = (load.data?.fields || []).filter((f) => f.key !== 'name');
  const used = [...new Set((list?.spec.conditions || []).map((c) => c.field))].filter((k) => k !== 'name');
  const usual = all.map((f) => f.key).filter((k) => !used.includes(k) && !k.startsWith('metrics.') && !k.startsWith('custom.') && k !== 'notes');
  const { keys, columns, save } = useColumns(id, all, [...used, ...usual].slice(0, 6));
  if (load.error) return <><BackLink href="#/lists">Smart lists</BackLink><ErrorNotice error={load.error} onRetry={load.reload} /></>;
  if (!list) return <Loading />;
  const words = search.trim().toLowerCase();
  const rows = load.data.rows.filter((r) => !words || [r.name, ...keys.map((k) => shown(r.values[k], ''))].join(' ').toLowerCase().includes(words));
  // The name column says only the name when the record has one, and the whole label when it doesn't.
  const name = (r) => r.values.name || r.values['data.address'] || r.name;
  return (
    <>
      <PageHeader title="Smart lists" />
      <BackLink href="#/lists">Smart lists</BackLink>
      <ErrorNotice error={lists.error} />
      {lists.editing ? (centre.data ? <Editor data={centre.data} lists={lists} /> : <Loading />) : (
        <Card padded={false}>
          <TableHeader title={list.name} subtitle={`${load.data.rows.length} on the list · ${inWords(list, load.data.fields)}`} actions={<>
            <Input size="sm" type="search" aria-label="Find on this list" placeholder="Find" value={search} onChange={(e) => setSearch(e.target.value)} className="w-28 sm:w-48" />
            <Button onClick={() => setChoosing(true)}>Edit columns</Button>
            <ActionsMenu label="Actions" items={[
              { label: rows.length > 100 ? 'Enrol in a recipe (find 100 or fewer first)' : 'Enrol in a recipe', disabled: !rows.length || rows.length > 100, onClick: () => setEnrolling(rows.map((r) => r.id)) },
              { label: 'Edit list', onClick: () => lists.edit(list) },
              { label: 'Delete', danger: true, onClick: async () => { if (await lists.remove(list)) navigate('/lists'); } },
            ]} />
          </>} />
          {list.last_error && <div className="px-3 pb-2 sm:px-3.5"><Notice tone="danger">{list.last_error}</Notice></div>}
          <Table rows={rows.slice(0, limit)} onRowClick={(r) => navigate(recordHref(list.record_type, r))}
            empty={<div className="p-3 sm:p-4"><SectionEmpty title={words ? 'Nothing matches' : 'Nothing on this list'} body={words ? undefined : 'Anything that fits the rules joins by itself.'} /></div>}
            columns={[
              { ...NAME, label: typeLabel(list.record_type), render: (r) => <span className="font-medium text-ink">{name(r)}</span> },
              ...columns.map((c) => ({ ...c, render: (r) => <span className="block max-w-[260px] truncate" title={Array.isArray(r.values[c.key]) ? r.values[c.key].join(', ') : undefined}>{shown(r.values[c.key], c.label)}</span> })),
            ]} />
          {rows.length > limit && <div className="p-3"><Button size="sm" onClick={() => setLimit(limit + MOST)}>Show more</Button></div>}
        </Card>
      )}
      {choosing && <ColumnEditor all={all} shown={keys} standard={[...used, ...usual].slice(0, 6)} onSave={save} onClose={() => setChoosing(false)} />}
      {enrolling && <EnrolRecords recordType={list.record_type} recordIds={enrolling} onClose={() => setEnrolling(null)} />}
    </>
  );
}

export default function ListsPage({ id }) {
  const { isOwner } = useSession();
  return (
    <RequireServer title="Smart lists">
      {!isOwner ? <Notice>Only an owner can manage smart lists.</Notice> : id ? <OneList key={id} id={id} /> : <AllLists />}
    </RequireServer>
  );
}
