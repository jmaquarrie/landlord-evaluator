// Contacts > Smart lists: every list in one table, and each list as a table of what is on it now.
// Both tables have columns you choose, kept with your account (F-550, F-557, F-568).
import { useState } from 'react';
import { Avatar, BackLink, Button, Notice, Select } from '../../components/ui.jsx';
import { fieldsFor, recordHref } from '../../lib/dataAutomation.js';
import { ENROL_RECORD_BY_KEY, ENROL_RECORD_TYPES, enrolOperator } from '../../lib/recipeEnrolment.js';
import { navigate, useNewLink } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import ColumnEditor from '../components/ColumnEditor.jsx';
import { useColumns } from '../components/useColumns.js';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { useContactViews } from '../components/ContactViews.jsx';
import EnrolRecords from '../components/EnrolRecords.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty } from '../components.jsx';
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
  const views = useContactViews('lists', undefined);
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
  const newList = () => lists.setEditing(initial('list', 'contact'));
  const held = { count: (r) => r.count, type: cell.type, enter: (r) => r.spec.enter, leave: (r) => r.spec.leave, checked: (r) => r.checked_at, updated: (r) => r.updated_at, rules: cell.rules };
  const rowMenu = (r) => <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
    <ActionsMenu icon="more" label={`Actions for ${r.name}`} items={[
      { label: 'Edit', onClick: () => lists.edit(r) },
      { label: 'Delete', danger: true, onClick: async () => { if (await lists.remove(r)) load.reload(); } },
    ]} />
  </div>;
  return (
    <>
      <PageHeader title="Smart lists" info="A list fills itself from the rules you set. It is checked every minute, and can start a recipe when something joins or leaves."
        refresh={!lists.editing && { label: 'Check every list now', busy: lists.busy, onClick: lists.refresh }}
        main={!lists.editing && { label: 'New list', onClick: newList }} />
      <ErrorNotice error={lists.error || load.error} onRetry={load.error ? load.reload : undefined} />
      {!data ? !load.error && <Loading /> : lists.editing ? <Editor data={data} lists={lists} /> : (
        <ListFrame>
          <ListBar view={views} settings={[{ label: 'Edit columns', onClick: () => setChoosing(true) }]}
            search={{ label: 'Find a list', value: search, onChange: setSearch }} />
          <ListTable name="smart-lists" label="Smart lists" rows={rows} onRowClick={(r) => navigate(`/lists/${encodeURIComponent(r.id)}`)}
            empty={<div className="p-3 sm:p-5"><SectionEmpty title={search ? 'No list has that name' : 'No smart lists yet'} body={search ? undefined : 'Say who or what belongs, and the list keeps itself up to date.'} action={search ? undefined : <Button onClick={newList}>New list</Button>} /></div>}
            phone={(r) => ({ title: r.name, sub: inWords(r, fieldsFor(r.record_type, data.rules)), right: r.count, actions: rowMenu(r) })}
            columns={[
              { ...NAME, icon: 'list', render: (r) => <span className="font-medium text-ink">{r.name}</span> },
              ...columns.map((c) => ({ ...c, align: c.key === 'count' ? 'right' : undefined, wrap: c.key === 'rules' || c.key === 'checked', value: held[c.key], render: cell[c.key] })),
              { key: 'actions', label: '', align: 'right', render: rowMenu },
            ]} />
        </ListFrame>
      )}
      {choosing && <ColumnEditor all={INDEX_COLUMNS} shown={keys} standard={INDEX_STANDARD} onSave={save} onClose={() => setChoosing(false)} />}
    </>
  );
}

function OneList({ id }) {
  const load = useLoad(() => api.get(`${BASE}/lists/${encodeURIComponent(id)}`), `smart-list:${id}`);
  const centre = useLoad(() => api.get(BASE), 'smart-lists');
  const lists = useLists(load.reload);
  const views = useContactViews('lists', id);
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
  const person = ['contact', 'company'].includes(list.record_type);
  const name = (r) => r.values.name || r.values['data.address'] || r.name;
  return (
    <>
      <PageHeader title="Smart lists" menu={!lists.editing && [
        { label: rows.length > 100 ? 'Enrol in a recipe (find 100 or fewer first)' : 'Enrol in a recipe', disabled: !rows.length || rows.length > 100, onClick: () => setEnrolling(rows.map((r) => r.id)) },
        { label: 'Edit list', onClick: () => lists.edit(list) },
        { label: 'Delete', danger: true, onClick: async () => { if (await lists.remove(list)) navigate('/lists'); } },
      ]} />
      <ErrorNotice error={lists.error} />
      {lists.editing ? (centre.data ? <Editor data={centre.data} lists={lists} /> : <Loading />) : (
        <ListFrame>
          <ListBar view={views} settings={[
            { label: 'Edit columns', onClick: () => setChoosing(true) },
            { label: 'Edit list', onClick: () => lists.edit(list) },
          ]} search={{ label: 'Find on this list', placeholder: 'Find', value: search, onChange: setSearch }} />
          <p className="border-b border-line px-3 py-1.5 text-xs text-muted sm:px-5">{load.data.rows.length} on the list · {inWords(list, load.data.fields)}</p>
          {list.last_error && <div className="px-3 py-2 sm:px-5"><Notice tone="danger">{list.last_error}</Notice></div>}
          <ListTable name={`list-${id}`} label={list.name} rows={rows.slice(0, limit)} allRows={rows} onRowClick={(r) => navigate(recordHref(list.record_type, r))}
            empty={<div className="p-3 sm:p-5"><SectionEmpty title={words ? 'Nothing matches' : 'Nothing on this list'} body={words ? undefined : 'Anything that fits the rules joins by itself.'} /></div>}
            phone={(r) => ({ lead: person && <Avatar name={name(r)} company={list.record_type === 'company'} />, title: name(r), sub: columns.slice(0, 2).map((c) => shown(r.values[c.key], c.label)).filter((x) => x !== '—').join(' · ') })}
            columns={[
              { ...NAME, icon: person ? 'people' : 'home', label: typeLabel(list.record_type), value: name, render: (r) => <span className="flex items-center gap-2 font-medium text-ink">{person && <Avatar name={name(r)} company={list.record_type === 'company'} />}{name(r)}</span> },
              ...columns.map((c) => ({ ...c, value: (r) => r.values[c.key], format: /£|price|rent$/i.test(c.label) ? 'money' : undefined, render: (r) => <span className="block max-w-[260px] truncate" title={Array.isArray(r.values[c.key]) ? r.values[c.key].join(', ') : undefined}>{shown(r.values[c.key], c.label)}</span> })),
            ]} />
          {rows.length > limit && <div className="p-3 sm:px-5"><Button onClick={() => setLimit(limit + MOST)}>Show more</Button></div>}
        </ListFrame>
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
