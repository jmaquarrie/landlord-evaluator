// Everything configurable lives here: custom fields, lists, templates (versioned), rules and
// thresholds (effective-dated), automations, users and access, and the server connection.
import { useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Select, Tag, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ConnectPanel, ErrorNotice, Loading, PageHeader, Table, TableHeader } from '../components.jsx';
import { NATIONS, STRATEGIES, todayIso } from '../format.js';
import { FreeAgentSettings } from './FreeAgentPage.jsx';
import { AssistantSettings } from './AssistantPage.jsx';
import { AreaRulesEditor, CalendarSettings, DealStagesEditor } from './PlanningPage.jsx';
import { ViewingChecklistEditor } from './ReviewPage.jsx';
import { HermesSettings } from './ChatPage.jsx';
import { OnsRentsImport } from './AreaPage.jsx';
import { StorageSettings } from './StorageSettings.jsx';
import { ImportSection, LearnedWording, ListSettingCard } from './ImportPage.jsx';

const SECTIONS = [
  { id: 'server', label: 'Server and data' },
  { id: 'fields', label: 'Custom fields' },
  { id: 'lists', label: 'Lists' },
  { id: 'templates', label: 'Project templates' },
  { id: 'rules', label: 'Rules and thresholds' },
  { id: 'automations', label: 'Automations' },
  { id: 'freeagent', label: 'FreeAgent' },
  { id: 'hermes', label: 'Hermes chat' },
  { id: 'assistant', label: 'Assistant and AI' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'import', label: 'Import' },
  { id: 'users', label: 'People and access' },
];

const RECORD_TYPE_LABELS = {
  contact: 'Contacts', property: 'Properties', deal: 'Deals', project: 'Projects', entity: 'Entities', person: 'People',
  loan: 'Loans', insurance: 'Insurance', ledger: 'Money lines', task: 'Tasks', compliance: 'Compliance', tenancy: 'Tenancies',
};
const FIELD_TYPES = ['text', 'number', 'currency', 'date', 'boolean', 'select', 'multiselect', 'url', 'email'];

export default function SettingsPage({ section = 'server' }) {
  const session = useSession();
  const active = SECTIONS.some((s) => s.id === section) ? section : 'server';
  return (
    <>
      <PageHeader title="Settings" subtitle="Everything here changes how the app works. Changes are logged; templates keep their old versions." switcher={false} />
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Settings" className="flex flex-row flex-wrap gap-1 lg:flex-col">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#/settings/${s.id}`} aria-current={active === s.id ? 'page' : undefined}
              className={cx('rounded-xl px-3 py-2 text-sm font-medium', active === s.id ? 'bg-white text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink')}>
              {s.label}
            </a>
          ))}
        </nav>
        <div className="min-w-0 space-y-5">
          {active === 'server' ? <ServerSection /> : session.status !== 'ready' ? <ConnectPanel /> : (
            <>
              {!session.isOwner && <Notice>Only an owner can change settings. You can see them here.</Notice>}
              {active === 'fields' && <FieldsSection />}
              {active === 'lists' && <ListsSection />}
              {active === 'templates' && <TemplatesSection />}
              {active === 'rules' && <RulesSection />}
              {active === 'automations' && <AutomationsSection />}
              {active === 'users' && <UsersSection />}
              {active === 'freeagent' && <FreeAgentSettings />}
              {active === 'hermes' && <HermesSettings />}
              {active === 'assistant' && <AssistantSettings />}
              {active === 'calendar' && <CalendarSettings />}
              {active === 'import' && <><ImportSection /><OnsRentsImport /></>}
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Server and data
function ServerSection() {
  const session = useSession();
  const { server } = useStore();
  const fileRef = useRef(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const exportConfig = async () => {
    const data = await api.get('/api/config/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `property-os-settings-${todayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const importConfig = async (file) => {
    setError(null);
    try {
      const res = await api.post('/api/config/import', JSON.parse(await file.text()));
      setMsg(`Imported: ${Object.entries(res).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(', ')}.`);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      {session.status !== 'ready' ? <ConnectPanel /> : (
        <Card title="Server" subtitle="Where your portfolio, contacts, projects and settings are stored.">
          <div className="space-y-2 text-sm">
            <p>Connected to <strong>{server.url === 'same-origin' ? 'this server' : server.url}</strong>{session.me?.user ? <> as <strong>{session.me.user.email}</strong> ({session.isOwner ? 'owner' : 'member'})</> : ' (automation token)'}.</p>
            <p className="text-muted">Deals and assumptions: {server.status === 'synced' ? `synced ${server.lastSync ? new Date(server.lastSync).toLocaleTimeString('en-GB') : ''}` : server.status === 'error' ? `not synced (${server.error})` : server.status}.</p>
            {!session.me?.usersExist && <OwnerSetup />}
            <div className="flex flex-wrap gap-2 pt-2">
              {session.me?.user && <Button onClick={session.signOut}>Sign out</Button>}
              <PasswordButton />
            </div>
          </div>
        </Card>
      )}
      {session.status === 'ready' && session.isOwner && (
        <Card title="Settings file" subtitle="Download every setting (fields, lists, templates, rules, automations) as one file, to back up or copy to another server.">
          <ErrorNotice error={error} />
          {msg && <Notice tone="success">{msg}</Notice>}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={exportConfig}>Download settings</Button>
            <Button onClick={() => fileRef.current?.click()}>Import settings</Button>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importConfig(e.target.files[0])} />
          </div>
        </Card>
      )}
      {session.status === 'ready' && <StorageSettings />}
      <Card title="Backups" subtitle="Run on the server">
        <p className="text-sm text-muted">
          <code className="rounded bg-paper px-1">scripts/backup.sh</code> saves the database and every document nightly, encrypts it and copies it off-site.
          Restore with <code className="rounded bg-paper px-1">scripts/restore.sh</code>. See docs/OPERATIONS.md in the repository.
        </p>
      </Card>
    </>
  );
}

function OwnerSetup() {
  const session = useSession();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const save = async () => {
    setError(null);
    try {
      await session.setup(form.name, form.email, form.password);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm text-amber-900"><strong>No accounts yet.</strong> Anyone who can reach this server has full access. Create the owner account now; after that everyone must sign in.</p>
      <ErrorNotice error={error} />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextInput label="Your name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
        <TextInput label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
        <TextInput label="Password" type="password" hint="At least 10 characters" value={form.password} onChange={(v) => setForm({ ...form, password: v })} autoComplete="new-password" />
      </div>
      <Button variant="primary" onClick={save} disabled={!form.name || !form.email || !form.password}>Create owner account</Button>
    </div>
  );
}

function PasswordButton() {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ current: '', next: '' });
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  if (!session.me?.user) return null;
  const save = async () => {
    try {
      await api.post('/api/auth/password', form);
      setDone(true);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <Button onClick={() => { setOpen(true); setDone(false); setError(null); }}>Change password</Button>
      {open && (
        <Modal open title="Change password" onClose={() => setOpen(false)} footer={done ? <Button onClick={() => setOpen(false)}>Close</Button> : <><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
          {done ? <Notice tone="success">Password changed.</Notice> : (
            <div className="space-y-3">
              <ErrorNotice error={error} />
              <TextInput label="Current password" type="password" value={form.current} onChange={(v) => setForm({ ...form, current: v })} autoComplete="current-password" />
              <TextInput label="New password" type="password" hint="At least 10 characters" value={form.next} onChange={(v) => setForm({ ...form, next: v })} autoComplete="new-password" />
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Custom fields
function FieldsSection() {
  const session = useSession();
  const [type, setType] = useState('contact');
  const defs = useLoad(() => api.get('/api/field-definitions', { record_type: type, sort: 'position' }), type);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const move = async (d, dir) => {
    const list = defs.data;
    const i = list.findIndex((x) => x.id === d.id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    try {
      const order = [...list];
      [order[i], order[j]] = [order[j], order[i]];
      for (let k = 0; k < order.length; k++) if (order[k].position !== k) await api.patch(`/api/field-definitions/${order[k].id}`, { position: k });
      defs.reload();
    } catch (e) {
      setError(e);
    }
  };
  const toggleArchive = async (d) => {
    await api.patch(`/api/field-definitions/${d.id}`, { archived: !d.archived });
    defs.reload();
  };
  return (
    <Card padded={false}>
      <TableHeader title="Custom fields" subtitle="Add your own columns to any record. They show in forms, tables and the Contacts column picker."
        actions={session.isOwner && <Button variant="primary" onClick={() => setEditing({})}>Add field</Button>} />
      <div className="flex flex-wrap gap-1.5 px-5 pb-4">
        {Object.entries(RECORD_TYPE_LABELS).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setType(k)} aria-pressed={type === k}
            className={cx('rounded-full border px-3 py-1 text-xs font-medium', type === k ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>{label}</button>
        ))}
      </div>
      <div className="px-5"><ErrorNotice error={error || defs.error} /></div>
      {defs.loading ? <Loading /> : (
        <Table rows={defs.data} empty={<p className="px-5 pb-5 text-sm text-muted">No custom fields on {RECORD_TYPE_LABELS[type].toLowerCase()} yet.</p>}
          columns={[
            { key: 'label', label: 'Label', render: (d) => <span className={d.archived ? 'text-muted line-through' : 'font-medium'}>{d.label}</span> },
            { key: 'key', label: 'Key', render: (d) => <code className="text-xs">{d.key}</code> },
            { key: 'type', label: 'Type', render: (d) => <Tag>{d.type}</Tag> },
            { key: 'options', label: 'Options', render: (d) => (d.options?.length ? d.options.map((o) => (typeof o === 'string' ? o : o.label)).join(', ') : '—') },
            { key: 'required', label: 'Required', render: (d) => (d.required ? 'Yes' : '') },
            ...(session.isOwner ? [{
              key: 'act', label: '', align: 'right', render: (d) => (
                <span className="flex justify-end gap-1 whitespace-nowrap">
                  <Button size="sm" variant="ghost" aria-label="Move up" onClick={() => move(d, -1)}>↑</Button>
                  <Button size="sm" variant="ghost" aria-label="Move down" onClick={() => move(d, 1)}>↓</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(d)}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => toggleArchive(d)}>{d.archived ? 'Restore' : 'Archive'}</Button>
                </span>
              ),
            }] : []),
          ]} />
      )}
      {editing && <FieldModal def={editing.id ? editing : null} recordType={type} position={defs.data?.length || 0} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); defs.reload(); }} />}
    </Card>
  );
}

const slugKey = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1').slice(0, 40);

function FieldModal({ def, recordType, position, onClose, onSaved }) {
  const [form, setForm] = useState({
    label: def?.label || '', key: def?.key || '', type: def?.type || 'text', required: def?.required || false,
    options: (def?.options || []).map((o) => (typeof o === 'string' ? o : o.label)).join(', '),
  });
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    const body = {
      label: form.label, type: form.type, required: form.required,
      options: ['select', 'multiselect'].includes(form.type) ? form.options.split(',').map((o) => o.trim()).filter(Boolean) : [],
    };
    try {
      if (def) await api.patch(`/api/field-definitions/${def.id}`, body);
      else await api.post('/api/field-definitions', { ...body, record_type: recordType, key: form.key || slugKey(form.label), position });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open title={def ? 'Edit field' : `Add field to ${RECORD_TYPE_LABELS[recordType].toLowerCase()}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!form.label}>Save</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <TextInput label="Label" placeholder="Gas Safe number" value={form.label} onChange={(v) => set({ label: v })} />
        {!def && <TextInput label="Key" hint={`Used in filters and exports. Can't be changed later. Default: ${slugKey(form.label) || '…'}`} value={form.key} onChange={(v) => set({ key: slugKey(v) })} />}
        <Select label="Type" value={form.type} onChange={(v) => set({ type: v })} options={FIELD_TYPES.map((t) => ({ value: t, label: t }))} />
        {['select', 'multiselect'].includes(form.type) && <TextInput label="Options" hint="Separate with commas" value={form.options} onChange={(v) => set({ options: v })} />}
        <Toggle label="Required on new records" checked={form.required} onChange={(v) => set({ required: v })} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Lists
const LIST_LABELS = {
  trades: ['Trades', 'Tag contacts by trade, then filter the contacts table by them.'],
  contact_kinds: ['Contact types', 'The Type column in Contacts.'],
  cost_categories: ['Money categories', 'Categories for money in and out.'],
  entity_colors: ['Entity colours', 'Hex colours offered when you add an entity.'],
};

function ListsSection() {
  const session = useSession();
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const [error, setError] = useState(null);
  if (lists.loading) return <Loading />;
  const save = async (key, items) => {
    setError(null);
    try {
      await api.put(`/api/config/lists/${key}`, { items });
      lists.setData((d) => ({ ...d, [key]: items }));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <ErrorNotice error={error || lists.error} />
      {Object.entries(lists.data || {}).map(([key, items]) => (
        <ListEditor key={key} name={key} items={items} canEdit={session.isOwner} onSave={(next) => save(key, next)} />
      ))}
    </>
  );
}

function ListEditor({ name, items, canEdit, onSave }) {
  const [adding, setAdding] = useState('');
  const [label, hint] = LIST_LABELS[name] || [name, ''];
  const add = () => {
    const v = adding.trim();
    if (!v || items.includes(v)) return;
    onSave([...items, v]);
    setAdding('');
  };
  return (
    <Card title={label} subtitle={hint}>
      <div className="flex flex-wrap gap-1.5">
        {items.map((it, i) => (
          <span key={it} className="inline-flex items-center gap-1 rounded-full border border-line bg-paper/60 py-1 pl-3 pr-1 text-sm">
            {name === 'entity_colors' && <span className="h-3 w-3 rounded-full" style={{ background: it }} />}
            {it}
            {canEdit && (
              <>
                <button type="button" aria-label={`Move ${it} left`} disabled={i === 0} className="px-1 text-muted disabled:opacity-30"
                  onClick={() => { const n = [...items]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onSave(n); }}>‹</button>
                <button type="button" aria-label={`Remove ${it}`} className="rounded-full px-1.5 text-muted hover:bg-white hover:text-rose-700"
                  onClick={() => window.confirm(`Remove "${it}"? Records that use it keep their value.`) && onSave(items.filter((x) => x !== it))}>×</button>
              </>
            )}
          </span>
        ))}
      </div>
      {canEdit && (
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input aria-label={`Add to ${label}`} value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add…"
            className="h-9 w-64 rounded-lg border border-slate-300 px-3 text-sm focus:border-teal focus:outline-none" />
          <Button type="submit">Add</Button>
        </form>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Templates
function TemplatesSection() {
  const session = useSession();
  const all = useLoad(() => api.get('/api/config/templates', { kind: 'project', all: 'true' }), 'all');
  const [selected, setSelected] = useState(null);
  if (all.loading) return <Loading />;
  const list = all.data || [];
  const latest = Object.values(list.reduce((m, t) => ({ ...m, [t.name]: !m[t.name] || m[t.name].version < t.version ? t : m[t.name] }), {}));
  const current = selected ? list.find((t) => t.id === selected) : latest[0];
  const newTemplate = async () => {
    const name = window.prompt('Name of the new template');
    if (!name) return;
    const t = await api.post('/api/config/templates', { kind: 'project', name, body: { stages: current?.body?.stages || [] } });
    await all.reload();
    setSelected(t.id);
  };
  return (
    <>
      <ErrorNotice error={all.error} />
      <div className="flex flex-wrap items-center gap-2">
        {latest.map((t) => (
          <button key={t.name} type="button" onClick={() => setSelected(t.id)} aria-pressed={current?.name === t.name}
            className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium', current?.name === t.name ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>
            {t.name}
          </button>
        ))}
        {session.isOwner && <Button size="sm" onClick={newTemplate}>+ New template (copy of this one)</Button>}
      </div>
      {current && (
        <TemplateEditor key={current.id} template={current} versions={list.filter((t) => t.name === current.name)} canEdit={session.isOwner}
          onPick={setSelected} onSaved={async (t) => { await all.reload(); setSelected(t.id); }} />
      )}
    </>
  );
}

function TemplateEditor({ template, versions, canEdit, onPick, onSaved }) {
  const [stages, setStages] = useState(() => JSON.parse(JSON.stringify(template.body.stages || [])));
  const [error, setError] = useState(null);
  const [dirty, setDirty] = useState(false);
  const latest = Math.max(...versions.map((v) => v.version));
  const editable = canEdit && template.version === latest;
  const allKeys = stages.flatMap((s) => s.tasks.map((t) => t.key));
  const update = (fn) => {
    setStages((s) => {
      const n = JSON.parse(JSON.stringify(s));
      fn(n);
      return n;
    });
    setDirty(true);
  };
  const save = async () => {
    setError(null);
    try {
      onSaved(await api.post('/api/config/templates', { kind: template.kind, name: template.name, body: { ...template.body, stages } }));
      setDirty(false);
    } catch (e) {
      setError(e);
    }
  };
  const inputCls = 'h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm hover:border-line focus:border-teal focus:bg-white focus:outline-none disabled:hover:border-transparent';
  return (
    <Card
      title={`${template.name}`}
      subtitle={`Version ${template.version}${template.version === latest ? ' (latest)' : ''}. Saving makes a new version; running projects keep the version they started with.`}
      actions={
        <span className="flex items-center gap-2">
          <select aria-label="Version" value={template.id} onChange={(e) => onPick(e.target.value)} className="h-8 rounded-lg border border-line px-2 text-xs">
            {versions.sort((a, b) => b.version - a.version).map((v) => <option key={v.id} value={v.id}>v{v.version}</option>)}
          </select>
          {editable && <Button variant="primary" disabled={!dirty} onClick={save}>Save as v{latest + 1}</Button>}
        </span>
      }
    >
      <ErrorNotice error={error} />
      {!editable && canEdit && <Notice>This is an old version. Pick the latest to edit.</Notice>}
      <div className="space-y-4">
        {stages.map((s, si) => (
          <div key={si} className="rounded-xl border border-line">
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper/50 px-3 py-2">
              <span className="text-xs font-semibold text-muted">{si + 1}.</span>
              <input aria-label="Stage name" disabled={!editable} className={cx(inputCls, 'max-w-xs font-semibold')} value={s.name} onChange={(e) => update((n) => { n[si].name = e.target.value; })} />
              <label className="flex items-center gap-1 text-xs text-muted">Expected days
                <input aria-label="Expected days" disabled={!editable} type="number" className="h-8 w-16 rounded-md border border-line px-2 text-sm" value={s.expectedDays ?? ''} onChange={(e) => update((n) => { n[si].expectedDays = Number(e.target.value) || 0; })} />
              </label>
              {editable && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => window.confirm(`Remove stage "${s.name}" and its tasks?`) && update((n) => { n.splice(si, 1); })}>Remove stage</Button>}
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="px-3 py-1.5 font-medium">Task</th><th className="px-1 font-medium">Who</th><th className="w-20 px-1 font-medium">Days after</th><th className="px-1 font-medium">After tasks</th><th className="px-1 font-medium">Evidence</th><th /></tr></thead>
              <tbody>
                {s.tasks.map((t, ti) => (
                  <tr key={ti} className="border-t border-line">
                    <td className="px-1"><input aria-label="Task name" disabled={!editable} className={inputCls} value={t.name} onChange={(e) => update((n) => { n[si].tasks[ti].name = e.target.value; })} /></td>
                    <td className="px-1"><input aria-label="Who" disabled={!editable} className={inputCls} value={t.owner || ''} onChange={(e) => update((n) => { n[si].tasks[ti].owner = e.target.value; })} /></td>
                    <td className="px-1"><input aria-label="Days after" disabled={!editable} type="number" className={inputCls} value={t.offsetDays ?? 0} onChange={(e) => update((n) => { n[si].tasks[ti].offsetDays = Number(e.target.value) || 0; })} /></td>
                    <td className="px-1">
                      <input aria-label="After tasks" disabled={!editable} list="task-keys" className={inputCls} value={(t.dependsOn || []).join(', ')}
                        onChange={(e) => update((n) => { n[si].tasks[ti].dependsOn = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); })} />
                    </td>
                    <td className="px-1"><input aria-label="Evidence" disabled={!editable} className={inputCls} value={(t.evidence || []).join(', ')} onChange={(e) => update((n) => { n[si].tasks[ti].evidence = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); })} /></td>
                    <td className="px-1 text-right">{editable && <button type="button" aria-label={`Remove ${t.name}`} className="px-2 text-muted hover:text-rose-700" onClick={() => update((n) => { n[si].tasks.splice(ti, 1); })}>×</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {editable && (
              <div className="border-t border-line px-3 py-2">
                <button type="button" className="text-sm font-medium text-teal" onClick={() => update((n) => {
                  const base = 'task';
                  let k = 1;
                  while (allKeys.includes(`${base}-${k}`)) k++;
                  n[si].tasks.push({ key: `${base}-${k}`, name: 'New task', offsetDays: 0, owner: 'You' });
                })}>+ Add task</button>
              </div>
            )}
          </div>
        ))}
        <datalist id="task-keys">{allKeys.map((k) => <option key={k} value={k} />)}</datalist>
        {editable && <Button onClick={() => update((n) => { n.push({ name: 'New stage', expectedDays: 7, tasks: [] }); })}>+ Add stage</Button>}
        <p className="text-xs text-muted">"After tasks" uses task keys ({allKeys.slice(0, 4).join(', ')}…). A task is due its "days after" once all of those are due.</p>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Rules and thresholds
const THRESHOLDS = {
  approval_limits: { label: 'Approval limits', fields: { repairGbp: 'Repairs above this need your yes (£)' } },
  letting_agent_fee: { label: 'Letting agent fee', fields: { percentOfRent: 'Fee as % of rent' } },
  reserves: { label: 'Reserves', fields: { perEntityGbp: 'Cash to keep in each entity (£)' } },
  tenancy_alerts: { label: 'Tenancy alerts', fields: { fixedTermEndingDays: 'Remind before a fixed term ends (days)', depositProtectDays: 'Deposit must be protected within (days)', rentToleranceGbp: 'Ignore rent differences up to (£)' } },
  reconciliation: { label: 'Matching agent payments (FreeAgent)', fields: { daysBefore: 'Look from this many days before the statement ends', daysAfter: 'Up to this many days after', alertAfterDays: 'Warn if not in the bank after (days)', toleranceGbp: 'Amounts may differ by (£)' } },
  project_budget: { label: 'Project budgets', fields: { contingencyPercent: 'Contingency on top of budget (%)', warnOverPercent: 'Flag a category this % over budget' } },
  listing_intake: { label: 'Listing intake and rent estimates', fields: { longListedDays: 'Long time listed after (days)', rentCompMonths: 'Use rents seen in the last (months)', minRentComps: 'Rents needed for an estimate' } },
  digest: { label: 'Morning digest', fields: { minScore: 'Hide listings scoring under', maxItems: 'Most listings shown', hours: 'Look back (hours)' } },
  follow_up_cadences: { label: 'Follow-up cadence by contact type (days)', dynamic: true },
  chasers: { label: 'Chasers', fields: { complianceLeadDays: 'Chase certificates due within (days)', repeatAfterDays: 'Chase again after (days)', repairLookbackDays: 'Check repairs on statements from the last (days)' } },
  ai_budget: { label: 'AI spending cap', fields: { monthlyCapGbp: 'Monthly cap (£)', warnAtPercent: 'Warn at (% of cap)' } },
  approvals: { label: 'Approvals', fields: { expireAfterDays: 'Unanswered proposals expire after (days)' } },
  sell_vs_hold: { label: 'Sell or hold', fields: { years: 'Compare over (years)', sellingCostPercent: 'Selling costs (% of price)', houseGrowthPercent: 'House price growth (% a year)', rentGrowthPercent: 'Rent growth (% a year)', alternativeReturnPercent: 'Return on cash if sold (% a year)', cgtBasicPercent: 'CGT basic rate (%)', cgtHigherPercent: 'CGT higher rate (%)', cgtAllowanceGbp: 'CGT allowance per person (£)' } },
  incorporation: { label: 'Incorporation check', fields: { companyRatePremiumPercent: 'Company mortgage rate above personal (%)', companyRunningCostGbp: 'Company running costs a year (£)', legalCostGbp: 'Legal costs to move each property (£)', extractPercent: 'Take out as dividends (% of profit)', dividendAllowanceGbp: 'Dividend allowance (£)', dividendBasicPercent: 'Dividend tax, basic (%)', dividendHigherPercent: 'Dividend tax, higher (%)', dividendAdditionalPercent: 'Dividend tax, additional (%)' } },
  outreach: { label: 'Outreach letters', text: ['senderName', 'senderPhone', 'senderEmail', 'senderAddress'], fields: { senderName: 'Your name on letters', senderPhone: 'Phone', senderEmail: 'Email', senderAddress: 'Return address', followUpDays: 'Send the next letter after (days)', maxSends: 'Most letters to one address' } },
  statement_learning: { label: 'Statement learning', fields: { autoAcceptAfter: 'Use learned wording after the same fix this many times (0: only when accepted)' } },
  ocr: { label: 'Reading photos and scans (OCR)', fields: { maxPages: 'Pages to read in a scanned PDF' } },
  capital_planner: { label: 'Capital planner and lender pack', fields: { targetLtvPercent: 'Refinance to LTV (%)', stressRatePercent: 'Lender stress rate (%)', icrCompanyPercent: 'Rental cover needed, company (%)', icrPersonalPercent: 'Rental cover needed, personal (%)', refinanceCostGbp: 'Cost to refinance (£)', minReleaseGbp: 'Smallest release worth doing (£)', dealCashNeededGbp: 'Cash a deal needs (£)' } },
  cashflow: { label: 'Cashflow forecast', fields: { maintenancePercentOfRent: 'Maintenance allowance (% of rent)', compliancePerPropertyGbp: 'Certificates per property per year (£)' } },
  mtd_thresholds: { label: 'MTD for Income Tax thresholds', fields: { 2026: 'From 2026/27 (£)', 2027: 'From 2027/28 (£)', 2028: 'From 2028/29 (£)' } },
  company_alerts: { label: 'Company filing alerts', fields: { accountsDays: 'Show accounts due within (days)', confirmationDays: 'Show confirmation statement due within (days)' } },
};

function RulesSection() {
  const session = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const history = useLoad(() => api.get('/api/config/settings', { history: 'true' }), 'history');
  const [error, setError] = useState(null);
  if (settings.loading) return <Loading />;
  const save = async (key, value, effective_from) => {
    setError(null);
    try {
      await api.put(`/api/config/settings/${key}`, { value, effective_from: effective_from || undefined });
      settings.reload();
      history.reload();
    } catch (e) {
      setError(e);
    }
  };
  const extra = Object.keys(settings.data || {}).filter((k) => !['compliance_rules', 'statement_rules', 'chaser_templates', 'area_rules', 'refurb_history', 'email_logging', 'capital_revenue'].includes(k) && !THRESHOLDS[k]);
  return (
    <>
      <ErrorNotice error={error || settings.error} />
      <ComplianceRules rules={settings.data?.compliance_rules || []} canEdit={session.isOwner} onSave={(v) => save('compliance_rules', v)} />
      <DealStagesEditor />
      <ViewingChecklistEditor />
      <RefurbHistoryRule key={JSON.stringify(settings.data?.refurb_history || {})} value={settings.data?.refurb_history || {}} canEdit={session.isOwner} onSave={(v) => save('refurb_history', v)} />
      <AreaRulesEditor key={JSON.stringify(settings.data?.area_rules || [])} rules={settings.data?.area_rules || []} canEdit={session.isOwner} onSave={(v) => save('area_rules', v)} />
      {Object.entries(THRESHOLDS).map(([key, meta]) => (
        <ThresholdCard key={key} name={key} meta={meta} value={settings.data?.[key] || {}} canEdit={session.isOwner}
          history={(history.data || []).filter((h) => h.key === key)} onSave={(v, from) => save(key, v, from)} />
      ))}
      {settings.data?.statement_rules && (
        <StatementRules key={JSON.stringify(settings.data.statement_rules)} value={settings.data.statement_rules} canEdit={session.isOwner} onSave={(v) => save('statement_rules', v)} />
      )}
      <LearnedWording />
      <ListSettingCard key={`cr${JSON.stringify(settings.data?.capital_revenue || {})}`} title="Capital or revenue suggestions" subtitle="Used to suggest a choice for each cost (Finance > Capital or revenue) and on imports."
        value={settings.data?.capital_revenue || {}} canEdit={session.isOwner} onSave={(v) => save('capital_revenue', v)}
        lists={{ capitalCategories: 'Categories that are always capital', revenueCategories: 'Categories that are always revenue', capitalWords: 'Words that suggest capital (improvements)', revenueWords: 'Words that suggest revenue (repairs, running costs)' }} />
      <ListSettingCard key={`em${JSON.stringify(settings.data?.email_logging || {})}`} title="Emails on contact timelines" subtitle="Emails n8n forwards to the app are logged on the contacts they were from or to. Emails with no known contact are not kept."
        value={settings.data?.email_logging || {}} canEdit={session.isOwner} onSave={(v) => save('email_logging', v)}
        lists={{ ownAddresses: 'Your own email addresses (so sent emails count as "out")', ignoreDomains: 'Never log emails from these domains' }} />
      {extra.map((key) => (
        <Card key={key} title={key} subtitle="Stored setting"><pre className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{JSON.stringify(settings.data[key], null, 2)}</pre></Card>
      ))}
    </>
  );
}

function RefurbHistoryRule({ value, canEdit, onSave }) {
  const [text, setText] = useState((value.excludeCategories || []).join(', '));
  const next = text.split(',').map((s) => s.trim()).filter(Boolean);
  const dirty = JSON.stringify(next) !== JSON.stringify(value.excludeCategories || []);
  return (
    <Card title="Refurb prices from past projects" subtitle="Money lines tagged to a project count as refurb spend, except these categories.">
      <TextInput label="Leave out (comma separated)" disabled={!canEdit} value={text} onChange={setText} />
      {canEdit && dirty && <div className="mt-3"><Button variant="primary" onClick={() => onSave({ ...value, excludeCategories: next })}>Save</Button></div>}
    </Card>
  );
}

function ThresholdCard({ name, meta, value, canEdit, history, onSave }) {
  const [form, setForm] = useState(value);
  const [from, setFrom] = useState('');
  const dirty = JSON.stringify(form) !== JSON.stringify(value);
  return (
    <Card title={meta.label} subtitle={history.length > 1 ? `${history.length} dated values on file` : undefined}>
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.entries(meta.dynamic ? Object.fromEntries(Object.keys(value).map((k) => [k, k])) : meta.fields).map(([k, label]) => (
          meta.text?.includes(k)
            ? <TextInput key={k} label={label} disabled={!canEdit} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v })} />
            : <TextInput key={k} label={label} inputMode="decimal" disabled={!canEdit} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v === '' ? null : Number(v.replace(/[^0-9.]/g, '')) })} />
        ))}
        {canEdit && <TextInput label="Applies from (optional)" type="date" hint="Blank: applies to all dates" value={from} onChange={setFrom} />}
      </div>
      {canEdit && dirty && <div className="mt-3"><Button variant="primary" onClick={() => onSave(form, from)}>Save {name.replace(/_/g, ' ')}</Button></div>}
    </Card>
  );
}

function ComplianceRules({ rules, canEdit, onSave }) {
  const [rows, setRows] = useState(rules);
  const dirty = JSON.stringify(rows) !== JSON.stringify(rules);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Card title="Compliance rules" subtitle="Each property gets these checks for its nation, and for its strategy when 'Only for' is set (blank: every property). Change an interval here when the law changes."
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave(rows)}>Save rules</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1.5 font-medium">Check</th><th className="font-medium">Every (months)</th><th className="font-medium">Or</th><th className="font-medium">Nations</th><th className="font-medium">Only for</th><th className="font-medium">Remind (days before)</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key} className="border-t border-line">
                <td className="py-2 pr-2"><input aria-label="Check name" disabled={!canEdit} value={r.label} onChange={(e) => set(i, { label: e.target.value })} className="h-8 w-full rounded-md border border-transparent px-1 hover:border-line focus:border-teal focus:outline-none" /></td>
                <td className="pr-2"><input aria-label="Interval months" disabled={!canEdit} type="number" value={r.intervalMonths ?? ''} onChange={(e) => set(i, { intervalMonths: e.target.value ? Number(e.target.value) : undefined })} className="h-8 w-20 rounded-md border border-line px-2" /></td>
                <td className="pr-2 text-xs text-muted">{r.trigger ? r.trigger.replace(/_/g, ' ') : ''}</td>
                <td className="pr-2">
                  <span className="flex flex-wrap gap-1">
                    {NATIONS.map((n) => {
                      const on = (r.nations || []).includes(n.value);
                      return <button key={n.value} type="button" disabled={!canEdit} aria-pressed={on} onClick={() => set(i, { nations: on ? r.nations.filter((x) => x !== n.value) : [...(r.nations || []), n.value] })}
                        className={cx('rounded-full border px-2 py-0.5 text-[11px]', on ? 'border-ink bg-ink text-white' : 'border-line')}>{n.label.split(' ')[0]}</button>;
                    })}
                  </span>
                </td>
                <td className="pr-2">
                  <span className="flex flex-wrap gap-1" title="Blank: every property">
                    {STRATEGIES.filter((s) => s.value !== 'other').map((s) => {
                      const on = (r.strategies || []).includes(s.value);
                      return <button key={s.value} type="button" disabled={!canEdit} aria-pressed={on} onClick={() => set(i, { strategies: on ? r.strategies.filter((x) => x !== s.value) : [...(r.strategies || []), s.value] })}
                        className={cx('rounded-full border px-2 py-0.5 text-[11px]', on ? 'border-teal bg-teal text-white' : 'border-line')}>{s.value === 'sa' ? 'SA' : s.label.split(' ')[0]}</button>;
                    })}
                  </span>
                </td>
                <td className="pr-2"><input aria-label="Remind days" disabled={!canEdit} value={(r.remindDays || []).join(', ')} onChange={(e) => set(i, { remindDays: e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => x > 0) })} className="h-8 w-28 rounded-md border border-line px-2" /></td>
                <td className="text-right">{canEdit && <button type="button" aria-label={`Remove ${r.label}`} className="px-2 text-muted hover:text-rose-700" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <button type="button" className="mt-2 text-sm font-medium text-teal" onClick={() => {
          const label = window.prompt('Name of the check (for example Legionella risk assessment)');
          if (label) setRows([...rows, { key: slugKey(label), label, intervalMonths: 12, nations: ['england'], remindDays: [30] }]);
        }}>+ Add check</button>
      )}
    </Card>
  );
}

// How the built-in statement reader turns agent wording into categories (Finance > Agent statements).
function StatementRules({ value, canEdit, onSave }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const [form, setForm] = useState(value);
  const rows = form.keywords || [];
  const setRow = (i, patch) => setForm({ ...form, keywords: rows.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i, d) => {
    const next = [...rows];
    const [r] = next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + d)), 0, r);
    setForm({ ...form, keywords: next });
  };
  const [text, setText] = useState({ payoutWords: (value.payoutWords || []).join(', '), skipWords: (value.skipWords || []).join(', ') });
  const toList = (t) => t.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  const merged = { ...form, payoutWords: toList(text.payoutWords), skipWords: toList(text.skipWords) };
  const dirty = JSON.stringify(merged) !== JSON.stringify(value);
  const categories = lists.data?.cost_categories || [];
  const input = 'h-8 w-full rounded-md border border-line px-2 text-sm';
  return (
    <Card title="Agent statement wording" subtitle="How the built-in reader sorts statement lines. The first matching phrase wins, so put specific phrases above general ones."
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave({ ...merged, keywords: rows.filter((r) => r.match.trim()) })}>Save wording</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1.5 font-medium">If the line contains</th><th className="font-medium">Category</th><th className="font-medium">Money</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1.5 pr-2"><input aria-label="Phrase" disabled={!canEdit} className={input} value={r.match} onChange={(e) => setRow(i, { match: e.target.value.toLowerCase() })} /></td>
                <td className="pr-2">
                  <select aria-label="Category" disabled={!canEdit} className={input} value={r.category} onChange={(e) => setRow(i, { category: e.target.value })}>
                    {(categories.includes(r.category) ? categories : [r.category, ...categories]).map((c) => <option key={c}>{c}</option>)}
                  </select>
                </td>
                <td className="pr-2">
                  <select aria-label="Money in or out" disabled={!canEdit} className={input} value={r.sign} onChange={(e) => setRow(i, { sign: e.target.value })}>
                    <option value="in">In (to you)</option>
                    <option value="out">Out (taken)</option>
                  </select>
                </td>
                <td className="whitespace-nowrap text-right">
                  {canEdit && (
                    <>
                      <button type="button" aria-label="Move up" className="px-1 text-muted hover:text-ink" onClick={() => move(i, -1)}>↑</button>
                      <button type="button" aria-label="Move down" className="px-1 text-muted hover:text-ink" onClick={() => move(i, 1)}>↓</button>
                      <button type="button" aria-label={`Remove ${r.match}`} className="px-2 text-muted hover:text-rose-700" onClick={() => setForm({ ...form, keywords: rows.filter((_, j) => j !== i) })}>×</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && <button type="button" className="mt-2 text-sm font-medium text-teal" onClick={() => setForm({ ...form, keywords: [{ match: '', category: categories[0] || 'Other', sign: 'out' }, ...rows] })}>+ Add phrase</button>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <TextInput label="Lines that give the amount paid to you" hint="Comma separated" disabled={!canEdit} value={text.payoutWords} onChange={(v) => setText({ ...text, payoutWords: v })} />
        <TextInput label="Lines to ignore (totals, balances)" hint="Comma separated" disabled={!canEdit} value={text.skipWords} onChange={(v) => setText({ ...text, skipWords: v })} />
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Automations
function AutomationsSection() {
  const session = useSession();
  const rules = useLoad(() => api.get('/api/automation-rules', { sort: 'name' }), 'rules');
  const [error, setError] = useState(null);
  const patch = async (r, p) => {
    setError(null);
    try {
      const upd = await api.patch(`/api/automation-rules/${r.id}`, p);
      rules.setData((l) => l.map((x) => (x.id === r.id ? upd : x)));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title="Automations and approvals" subtitle="What your assistant may do. Anything marked 'Ask me first' waits on the Today page for your yes. These run once the assistant is connected (Phase 4).">
      <ErrorNotice error={error || rules.error} />
      {rules.loading ? <Loading /> : (
        <ul className="divide-y divide-line">
          {(rules.data || []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{r.name}</div>
                <div className="text-xs text-muted">When <code>{r.trigger}</code>{Object.keys(r.conditions || {}).length ? ` · ${JSON.stringify(r.conditions)}` : ''} → {r.action?.do?.replace(/_/g, ' ')}</div>
              </div>
              <Toggle label="Ask me first" checked={r.needs_approval} onChange={(v) => session.isOwner && patch(r, { needs_approval: v })} />
              <Toggle label="On" checked={r.enabled} onChange={(v) => session.isOwner && patch(r, { enabled: v })} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Users
function SignInLinksCard() {
  const cfg = useLoad(() => api.get('/api/config/settings').then((all) => all.sign_in || {}), 'sign-in-cfg');
  const [error, setError] = useState(null);
  if (cfg.loading) return null;
  const save = async (patch) => {
    setError(null);
    try { await api.put('/api/config/settings/sign_in', { value: { ...cfg.data, ...patch } }); cfg.reload(); } catch (e) { setError(e); }
  };
  return (
    <Card title="Sign-in links" subtitle="Let people sign in from a link sent by email instead of a password. n8n sends the email: set SIGN_IN_WEBHOOK_URL on the server to your n8n webhook (docs/AUTOMATIONS.md).">
      <ErrorNotice error={error} />
      <div className="flex flex-wrap items-end gap-4">
        <Toggle checked={cfg.data?.magicLinks === true} onChange={(v) => save({ magicLinks: v })} label="Allow sign-in links" />
        <Select label="Link works for" value={String(cfg.data?.linkMinutes || 15)} onChange={(v) => save({ linkMinutes: Number(v) })}
          options={[10, 15, 30, 60].map((n) => ({ value: String(n), label: `${n} minutes` }))} />
      </div>
    </Card>
  );
}

function UsersSection() {
  const session = useSession();
  const users = useLoad(() => (session.isOwner ? api.get('/api/users') : Promise.resolve([])), 'users');
  const [editing, setEditing] = useState(null);
  if (!session.isOwner) return <Notice>Only an owner can manage who has access.</Notice>;
  return (
    <>
    <SignInLinksCard />
    <Card padded={false}>
      <TableHeader title="People and access" subtitle="Give your spouse, accountant or broker their own login. Members only see the entities you choose, read-only or with edit rights."
        actions={<Button variant="primary" onClick={() => setEditing({})}>Add person</Button>} />
      <div className="px-5"><ErrorNotice error={users.error} /></div>
      {!session.me?.usersExist && <div className="px-5 pb-4"><Notice tone="warning">Create the owner account first (sign-in screen) before adding others.</Notice></div>}
      {users.loading ? <Loading /> : (
        <Table rows={users.data} onRowClick={setEditing} empty={<p className="px-5 pb-5 text-sm text-muted">No accounts yet.</p>}
          columns={[
            { key: 'name', label: 'Name', render: (u) => <div><div className="font-medium">{u.name}</div><div className="text-xs text-muted">{u.email}</div></div> },
            { key: 'role', label: 'Role', render: (u) => <Tag tone={u.role === 'owner' ? 'success' : 'neutral'}>{u.role}</Tag> },
            { key: 'access', label: 'Access', render: (u) => (u.role === 'owner' ? 'Everything' : u.access.length ? u.access.map((a) => `${session.entityById[a.entity_id]?.name ?? '?'} (${a.level})`).join(', ') : 'Nothing yet') },
            { key: 'disabled', label: '', render: (u) => (u.disabled ? <Tag tone="danger">disabled</Tag> : '') },
          ]} />
      )}
      {editing && <UserModal user={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); users.reload(); }} />}
    </Card>
    </>
  );
}

function UserModal({ user, onClose, onSaved }) {
  const session = useSession();
  const [form, setForm] = useState({
    name: user?.name || '', email: user?.email || '', password: '', role: user?.role || 'member', disabled: !!user?.disabled,
    access: Object.fromEntries((user?.access || []).map((a) => [a.entity_id, a.level])),
  });
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    const access = Object.entries(form.access).filter(([, l]) => l).map(([entity_id, level]) => ({ entity_id, level }));
    try {
      if (user) {
        await api.patch(`/api/users/${user.id}`, { name: form.name, role: form.role, disabled: form.disabled, access, ...(form.password ? { password: form.password } : {}) });
      } else {
        await api.post('/api/users', { name: form.name, email: form.email, password: form.password, role: form.role, access });
      }
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Delete ${user.name}'s account? Their changes stay in the audit log.`)) return;
    try {
      await api.del(`/api/users/${user.id}`);
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open wide title={user ? `Edit ${user.name}` : 'Add person'} onClose={onClose}
      footer={<>{user && <Button variant="danger" className="mr-auto" onClick={remove}>Delete</Button>}<Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!form.name || (!user && (!form.email || !form.password))}>Save</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Name" value={form.name} onChange={(v) => set({ name: v })} />
          <TextInput label="Email" type="email" disabled={!!user} value={form.email} onChange={(v) => set({ email: v })} />
          <TextInput label={user ? 'New password (optional)' : 'Temporary password'} type="password" hint="At least 10 characters. They can change it in Settings." value={form.password} onChange={(v) => set({ password: v })} autoComplete="new-password" />
          <Select label="Role" value={form.role} onChange={(v) => set({ role: v })} options={[{ value: 'member', label: 'Member: only chosen entities' }, { value: 'owner', label: 'Owner: everything, including settings' }]} />
        </div>
        {form.role === 'member' && (
          <div>
            <div className="mb-2 text-xs font-medium text-slate-600">Access by entity</div>
            <div className="space-y-2">
              {session.entities.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
                  <span className="text-sm font-medium">{e.name}</span>
                  <select aria-label={`Access to ${e.name}`} value={form.access[e.id] || ''} onChange={(ev) => set({ access: { ...form.access, [e.id]: ev.target.value } })} className="h-8 rounded-lg border border-line px-2 text-sm">
                    <option value="">No access</option>
                    <option value="read">Can view</option>
                    <option value="write">Can edit</option>
                  </select>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">Contacts are shared with everyone who has an account. Deal Finder data, settings and the audit log are owner-only.</p>
          </div>
        )}
        {user && <Toggle label="Disabled" hint="Signs them out and blocks sign-in" checked={form.disabled} onChange={(v) => set({ disabled: v })} />}
      </div>
    </Modal>
  );
}

