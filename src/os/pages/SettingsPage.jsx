// Everything configurable lives here: custom fields, lists, templates (versioned), rules and
// thresholds (effective-dated), automations, users and access, and the server connection.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Select, Tag, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { ConnectPanel, ErrorNotice, Loading, PageHeader, Table, TableHeader } from '../components.jsx';
import { NATIONS, STRATEGIES, todayIso } from '../format.js';
import { FreeAgentSettings } from './FreeAgentPage.jsx';
import { AreaRulesEditor, CalendarSettings, DealStagesEditor } from './PlanningPage.jsx';
import { ViewingChecklistEditor } from './ReviewPage.jsx';
import ResearchSettings from './ResearchSettings.jsx';
import { HermesSettings } from './ChatPage.jsx';
import { OnsRentsImport } from './AreaPage.jsx';
import { StorageSettings } from './StorageSettings.jsx';
import { ImportSection, LearnedWording, ListSettingCard } from './ImportPage.jsx';
import { PasswordButton } from '../Account.jsx';
import { WorkflowSettings } from './WorkflowsPage.jsx';
import RecipesSettings from './RecipesSettings.jsx';
import NotificationSettings from './NotificationSettings.jsx';
import { EnhancementsSettings } from '../Feedback.jsx';
import { FieldModal, RECORD_TYPE_LABELS, slugKey } from '../fieldDefs.jsx';
import {
  availableMobileNavItems,
  DEFAULT_MOBILE_NAV,
  MAX_MOBILE_NAV_ITEMS,
  MIN_MOBILE_NAV_ITEMS,
  MOBILE_NAV_BY_ID,
  resolveMobileNavIds,
} from '../../lib/mobileNav.js';

const SECTIONS = [
  { id: 'server', label: 'Server and data' },
  { id: 'account', label: 'My account' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'fields', label: 'Custom fields' },
  { id: 'lists', label: 'Lists' },
  { id: 'templates', label: 'Project templates' },
  { id: 'rules', label: 'Rules and thresholds' },
  { id: 'workflows', label: 'Workflows' },
  { id: 'recipes', label: 'Recipes & calls' },
  { id: 'automations', label: 'Automations' },
  { id: 'freeagent', label: 'FreeAgent' },
  { id: 'drive', label: 'Google Drive' },
  { id: 'email', label: 'Email' },
  { id: 'research', label: 'Deal research' },
  { id: 'hermes', label: 'Hermes chat' },
  { id: 'assistant', label: 'Assistant and AI' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'import', label: 'Import' },
  { id: 'users', label: 'People and access' },
  { id: 'enhancements', label: 'Enhancements' },
];

export default function SettingsPage({ section = 'server' }) {
  const session = useSession();
  const active = SECTIONS.some((s) => s.id === section) ? section : 'server';
  return (
    <>
      <PageHeader title="Settings"  switcher={false} />
      <div className="grid gap-3 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-5">
        <nav aria-label="Settings" className="no-scrollbar -mx-3.5 flex flex-row gap-0.5 overflow-x-auto border-b border-line px-3.5 sm:mx-0 sm:px-0 lg:flex-col lg:border-b-0">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#/settings/${s.id}`} aria-current={active === s.id ? 'page' : undefined}
              className={cx('-mb-px whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium lg:mb-0 lg:rounded-md lg:border-b-0 lg:py-1.5',
                active === s.id ? 'border-teal text-ink lg:bg-white lg:shadow-sm lg:ring-1 lg:ring-line' : 'border-transparent text-muted hover:text-ink')}>
              {s.label}
            </a>
          ))}
        </nav>
        <div className="min-w-0 space-y-3 sm:space-y-4">
          {active === 'server' ? <ServerSection /> : session.status !== 'ready' ? <ConnectPanel /> : (
            <>
              {!session.isOwner && active !== 'account' && active !== 'notifications' && <Notice>Only an owner can change settings. You can see them here.</Notice>}
              {active === 'account' && <AccountSection />}
              {active === 'notifications' && <NotificationSettings />}
              {active === 'drive' && <StorageSettings />}
              {active === 'fields' && <FieldsSection />}
              {active === 'lists' && <ListsSection />}
              {active === 'templates' && <TemplatesSection />}
              {active === 'rules' && <RulesSection />}
              {active === 'workflows' && session.isOwner && <><WorkflowSettings /><N8nHermesFrameworkCard /></>}
              {active === 'recipes' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm shadow-card">
                    <span className="text-muted">Manage outbound call, SMS, and email recipe sequences</span>
                    <a href="#/recipes" className="font-medium text-teal hover:underline">Open Recipes →</a>
                  </div>
                  <RecipesSettings />
                </>
              )}
              {active === 'automations' && <AutomationsSection />}
              {active === 'users' && <UsersSection />}
              {active === 'freeagent' && <FreeAgentSettings />}
              {active === 'email' && <EmailSettingsSection />}
              {active === 'research' && <ResearchSettings />}
              {active === 'hermes' && <><AgentDefaultsCard /><HermesSettings /></>}
              {active === 'assistant' && <AssistantSettingsSection />}
              {active === 'calendar' && <><CalendarSettings /><CalendarN8nSyncCard /></>}
              {active === 'enhancements' && session.isOwner && <EnhancementsSettings />}
              {active === 'import' && <><ImportSection /><OnsRentsImport /></>}
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- My account
function AccountSection() {
  const session = useSession();
  const user = session.me?.user;
  return (
    <div className="space-y-3 sm:space-y-4">
      <Card title="Profile and security" subtitle="Your sign-in details and access level">
        {user ? (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-ink">{user.name}</div>
                <div className="truncate text-xs text-muted">{user.email}</div>
              </div>
              <div className="flex items-center gap-2">
                <Tag tone={session.isOwner ? 'success' : 'neutral'}>{session.isOwner ? 'Owner' : 'Member'}</Tag>
                <span className="text-xs text-muted">
                  {session.entities.length} visible {session.entities.length === 1 ? 'entity' : 'entities'}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              <PasswordButton />
              <Button onClick={session.signOut}>Sign out</Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">
            Running without user accounts (open local server or automation token). Preferences below are saved for the owner workspace.
          </p>
        )}
      </Card>
      <MobileBottomNavSettingsCard />
    </div>
  );
}

function MobileBottomNavSettingsCard() {
  const session = useSession();
  const availableItems = useMemo(
    () => availableMobileNavItems(session.isOwner),
    [session.isOwner],
  );
  const availableIdSet = useMemo(
    () => new Set(availableItems.map((item) => item.id)),
    [availableItems],
  );
  const savedKey = JSON.stringify(session.preferences?.mobileNav || null);
  const [selected, setSelected] = useState(() =>
    resolveMobileNavIds(session.preferences?.mobileNav, {
      isOwner: session.isOwner,
      availableIds: availableIdSet,
    }),
  );
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    setSelected(
      resolveMobileNavIds(session.preferences?.mobileNav, {
        isOwner: session.isOwner,
        availableIds: availableIdSet,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, session.isOwner, availableIdSet]);

  const move = (idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= selected.length) return;
    setSelected((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(nextIdx, 0, item);
      return next;
    });
    setStatus(null);
  };

  const toggleItem = (id) => {
    setStatus(null);
    setError(null);
    setSelected((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= MIN_MOBILE_NAV_ITEMS) return prev;
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= MAX_MOBILE_NAV_ITEMS) return prev;
      return [...prev, id];
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      await session.updatePreferences({ mobileNav: selected });
      setStatus('Saved to your account. Your mobile bottom bar has updated.');
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const defaults = resolveMobileNavIds(DEFAULT_MOBILE_NAV, {
        isOwner: session.isOwner,
        availableIds: availableIdSet,
      });
      await session.updatePreferences({ mobileNav: null });
      setSelected(defaults);
      setStatus('Reset to default mobile menu bar.');
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const isDirty = (() => {
    const currentSaved = resolveMobileNavIds(session.preferences?.mobileNav, {
      isOwner: session.isOwner,
      availableIds: availableIdSet,
    });
    return currentSaved.length !== selected.length || currentSaved.some((id, idx) => id !== selected[idx]);
  })();

  return (
    <Card
      title="Mobile bottom menu bar"
      subtitle="Choose and order the menus shown in your mobile bottom bar. Saved to your account."
      actions={<Tag tone="neutral">{selected.length} / {MAX_MOBILE_NAV_ITEMS} selected</Tag>}
    >
      <div className="space-y-4">
        <ErrorNotice error={error} />
        {status && <Notice tone="success">{status}</Notice>}

        {/* Live miniature preview */}
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Preview</div>
          <div className="flex items-stretch overflow-hidden rounded-xl border border-line bg-white px-1 shadow-card">
            {selected.map((id, idx) => {
              const meta = MOBILE_NAV_BY_ID[id];
              const isFirst = idx === 0;
              return (
                <div
                  key={id}
                  className={cx(
                    'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-[10.5px] font-medium',
                    isFirst ? 'text-teal' : 'text-muted',
                  )}
                >
                  <span className={cx('flex h-5 w-8 items-center justify-center rounded-full text-[9px] font-bold', isFirst ? 'bg-teal-soft text-teal' : 'bg-paper text-muted')}>
                    {idx + 1}
                  </span>
                  <span className="max-w-full truncate leading-tight">{meta?.mobileLabel || id}</span>
                </div>
              );
            })}
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-[10.5px] font-medium text-muted">
              <span className="flex h-5 w-8 items-center justify-center rounded-full bg-paper text-[10px] font-bold">•••</span>
              <span className="max-w-full truncate leading-tight">More</span>
            </div>
          </div>
          <p className="mt-1 text-[11px] text-muted">The “More” button stays pinned on the right so every screen remains reachable. Recommended: 3–4 menus.</p>
        </div>

        {/* Ordered list of selected menus */}
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Order on mobile</div>
          <ul className="divide-y divide-line rounded-xl border border-line bg-paper/40">
            {selected.map((id, idx) => {
              const meta = MOBILE_NAV_BY_ID[id];
              const renamed = meta && meta.mobileLabel !== meta.label;
              return (
                <li key={id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-ink">{meta?.label || id}</span>
                    {renamed && (
                      <span className="ml-2 text-xs text-muted">shown as “{meta.mobileLabel}”</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={idx === 0}
                      onClick={() => move(idx, -1)}
                      aria-label={`Move ${meta?.label || id} up`}
                    >
                      ↑
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={idx === selected.length - 1}
                      onClick={() => move(idx, 1)}
                      aria-label={`Move ${meta?.label || id} down`}
                    >
                      ↓
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={selected.length <= MIN_MOBILE_NAV_ITEMS}
                      onClick={() => toggleItem(id)}
                      aria-label={`Remove ${meta?.label || id} from mobile bar`}
                    >
                      ✕
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Available menu chips */}
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Available menus ({selected.length >= MAX_MOBILE_NAV_ITEMS ? 'remove one to add another' : `tap to add up to ${MAX_MOBILE_NAV_ITEMS}`})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {availableItems.map((item) => {
              const active = selected.includes(item.id);
              const disabled = !active && selected.length >= MAX_MOBILE_NAV_ITEMS;
              const onlyOneLeft = active && selected.length <= MIN_MOBILE_NAV_ITEMS;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  disabled={disabled || onlyOneLeft}
                  onClick={() => toggleItem(item.id)}
                  className={cx(
                    'inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-0',
                    active ? 'border-teal bg-teal-soft text-teal' : 'border-line bg-white text-ink hover:border-teal/50 hover:bg-paper',
                  )}
                >
                  <span>{active ? '✓' : '+'}</span>
                  <span>{item.label}</span>
                  {item.mobileLabel !== item.label && (
                    <span className="text-[10.5px] opacity-75">({item.mobileLabel})</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <Button onClick={reset} disabled={saving}>Reset to default</Button>
          <Button variant="primary" onClick={save} disabled={saving || !isDirty}>
            {saving ? 'Saving…' : 'Save preferences'}
          </Button>
        </div>
      </div>
    </Card>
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
    a.download = `nectaros-settings-${todayIso()}.json`;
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
        <Card title="Server" >
          <div className="space-y-2 text-sm">
            <p>Connected to <strong>{server.url === 'same-origin' ? 'this server' : server.url}</strong>{session.me?.user ? <> as <strong>{session.me.user.email}</strong> ({session.isOwner ? 'owner' : 'member'})</> : ' (automation token)'}.</p>
            <p className="text-muted">Deals and assumptions: {server.status === 'synced' ? `synced ${server.lastSync ? new Date(server.lastSync).toLocaleTimeString('en-GB') : ''}` : server.status === 'error' ? `not synced (${server.error})` : server.status}.</p>
            {!session.me?.usersExist && <OwnerSetup />}
            <div className="flex flex-wrap gap-2 pt-2">
              {session.me?.user && <Button onClick={session.signOut}>Sign out</Button>}
              <PasswordButton />
              <a href="#/settings/account" className="inline-flex h-8 min-h-[34px] items-center rounded-lg border border-line bg-white px-2.5 text-[13px] font-medium text-teal shadow-card hover:bg-paper sm:min-h-0">
                Account &amp; mobile nav →
              </a>
            </div>
          </div>
        </Card>
      )}
      {session.status === 'ready' && session.isOwner && (
        <Card title="Settings file" subtitle="All settings as one file">
          <ErrorNotice error={error} />
          {msg && <Notice tone="success">{msg}</Notice>}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={exportConfig}>Download settings</Button>
            <Button onClick={() => fileRef.current?.click()}>Import settings</Button>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importConfig(e.target.files[0])} />
          </div>
        </Card>
      )}
      <Card title="Backups" subtitle="Run on the server">
        <p className="text-sm text-muted">
          <code className="rounded bg-paper px-1">scripts/backup.sh</code> backs up nightly, encrypted, off-site.
          Restore: <code className="rounded bg-paper px-1">scripts/restore.sh</code>.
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
    <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm text-amber-900"><strong>No accounts yet.</strong> The server is open until you create the owner account.</p>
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
  const toggleStar = async (d) => {
    await api.patch(`/api/field-definitions/${d.id}`, { starred: !d.starred });
    defs.reload();
  };
  return (
    <Card padded={false}>
      <TableHeader title="Custom fields" subtitle="Starred fields show by default"
        actions={session.isOwner && <Button variant="primary" onClick={() => setEditing({})}>Add field</Button>} />
      <div className="flex flex-wrap gap-1.5 px-3 sm:px-4 pb-4">
        {Object.entries(RECORD_TYPE_LABELS).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setType(k)} aria-pressed={type === k}
            className={cx('rounded-full border px-3 py-1 text-xs font-medium', type === k ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>{label}</button>
        ))}
      </div>
      <div className="px-3 sm:px-4"><ErrorNotice error={error || defs.error} /></div>
      {defs.loading ? <Loading /> : (
        <Table rows={defs.data} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No custom fields on {RECORD_TYPE_LABELS[type].toLowerCase()} yet.</p>}
          columns={[
            { key: 'label', label: 'Label', render: (d) => <span className={d.archived ? 'text-muted line-through' : 'font-medium'}>{d.label}</span> },
            { key: 'key', label: 'Key', render: (d) => <code className="text-xs">{d.key}</code> },
            { key: 'type', label: 'Type', render: (d) => <Tag>{d.type}</Tag> },
            { key: 'options', label: 'Options', render: (d) => (d.options?.length ? d.options.map((o) => (typeof o === 'string' ? o : o.label)).join(', ') : '—') },
            { key: 'required', label: 'Required', render: (d) => (d.required ? 'Yes' : '') },
            { key: 'starred', label: 'Starred', render: (d) => (session.isOwner
              ? <button type="button" aria-label={d.starred ? 'Unstar' : 'Star'} aria-pressed={!!d.starred} onClick={() => toggleStar(d)} className={d.starred ? 'text-lg text-ink' : 'text-lg text-line hover:text-muted'}>★</button>
              : (d.starred ? '★' : '')) },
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

// ---------------------------------------------------------------- Lists
const LIST_LABELS = {
  trades: ['Trades', 'Tag contacts by trade, then filter the contacts table by them.'],
  contact_kinds: ['Contact types', 'The Type column in Contacts.'],
  cost_categories: ['Money categories', 'Categories for money in and out.'],
  entity_colors: ['Entity colours', 'Hex colours offered when you add an entity.'],
  email_domain_types: ['Email sender types', 'The Type of each domain in Settings › Email.'],
  maintenance_words: ['Maintenance words', 'Emails with these get a Create maintenance task button.'],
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
                  onClick={async () => {
                    if (!(await confirmDialog({
                      title: 'Remove item',
                      message: `Remove "${it}"? Records that use it keep their value.`,
                      confirmLabel: 'Remove',
                      cancelLabel: 'Cancel',
                      danger: true,
                    }))) return;
                    onSave(items.filter((x) => x !== it));
                  }}>×</button>
              </>
            )}
          </span>
        ))}
      </div>
      {canEdit && (
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input aria-label={`Add to ${label}`} value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add…"
            className="h-9 w-64 rounded-lg border border-line px-3 text-sm focus:border-teal focus:outline-none" />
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
      subtitle={`Version ${template.version}${template.version === latest ? ' (latest)' : ''}`}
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
          <div key={si} className="rounded-lg border border-line">
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper/50 px-3 py-2">
              <span className="text-xs font-semibold text-muted">{si + 1}.</span>
              <input aria-label="Stage name" disabled={!editable} className={cx(inputCls, 'max-w-xs font-semibold')} value={s.name} onChange={(e) => update((n) => { n[si].name = e.target.value; })} />
              <label className="flex items-center gap-1 text-xs text-muted">Expected days
                <input aria-label="Expected days" disabled={!editable} type="number" className="h-8 w-16 rounded-md border border-line px-2 text-sm" value={s.expectedDays ?? ''} onChange={(e) => update((n) => { n[si].expectedDays = Number(e.target.value) || 0; })} />
              </label>
              {editable && <Button size="sm" variant="ghost" className="ml-auto" onClick={async () => {
                if (!(await confirmDialog({
                  title: 'Remove stage',
                  message: `Remove stage "${s.name}" and its tasks?`,
                  confirmLabel: 'Remove',
                  cancelLabel: 'Cancel',
                  danger: true,
                }))) return;
                update((n) => { n.splice(si, 1); });
              }}>Remove stage</Button>}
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
  const extra = Object.keys(settings.data || {}).filter((k) => !['compliance_rules', 'statement_rules', 'chaser_templates', 'area_rules', 'refurb_history', 'email_logging', 'capital_revenue', 'contact_capture', 'brr_targets', 'deal_stage_meta', 'project_kanban_columns'].includes(k) && !THRESHOLDS[k]);
  return (
    <>
      <ErrorNotice error={error || settings.error} />
      <ComplianceRules rules={settings.data?.compliance_rules || []} canEdit={session.isOwner} onSave={(v) => save('compliance_rules', v)} />
      <DealStagesEditor />
      <BrrTargetsRule key={JSON.stringify(settings.data?.brr_targets || {})} value={settings.data?.brr_targets || {}} canEdit={session.isOwner} onSave={(v) => save('brr_targets', v)} />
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
      <ListSettingCard key={`cr${JSON.stringify(settings.data?.capital_revenue || {})}`} title="Capital or revenue suggestions" subtitle="Suggests capital or revenue"
        value={settings.data?.capital_revenue || {}} canEdit={session.isOwner} onSave={(v) => save('capital_revenue', v)}
        lists={{ capitalCategories: 'Categories that are always capital', revenueCategories: 'Categories that are always revenue', capitalWords: 'Words that suggest capital (improvements)', revenueWords: 'Words that suggest revenue (repairs, running costs)' }} />
      <ListSettingCard key={`em${JSON.stringify(settings.data?.email_logging || {})}`} title="Emails on contact timelines" subtitle="Logged on known contacts only"
        value={settings.data?.email_logging || {}} canEdit={session.isOwner} onSave={(v) => save('email_logging', v)}
        lists={{ ownAddresses: 'Your own email addresses (so sent emails count as "out")', ignoreDomains: 'Never log emails from these domains' }} />
      <ListSettingCard key={`cc${JSON.stringify(settings.data?.contact_capture || {})}`} title="Contacts from email" subtitle="Used by the Chrome extension in Gmail"
        value={settings.data?.contact_capture || {}} canEdit={session.isOwner} onSave={(v) => save('contact_capture', v)}
        lists={{ freeEmailDomains: 'Personal email providers (no company is added for these)' }} />
      {extra.map((key) => (
        <Card key={key} title={key} subtitle="Stored setting"><pre className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{JSON.stringify(settings.data[key], null, 2)}</pre></Card>
      ))}
    </>
  );
}

function BrrTargetsRule({ value, canEdit, onSave }) {
  const { setSettings } = useStore();
  const initialPct = Number.isFinite(Number(value?.targetIrr)) ? Math.round(Number(value.targetIrr) * 1000) / 10 : 20;
  const [pctText, setPctText] = useState(String(initialPct));
  const parsed = Number(pctText);
  const valid = Number.isFinite(parsed) && parsed > 0 && parsed <= 200;
  const nextIrr = valid ? Math.round(parsed * 1000) / 100000 : 0.2;
  const dirty = valid && Math.abs(nextIrr - (Number(value?.targetIrr) || 0.2)) > 1e-6;
  const handleSave = async () => {
    if (!valid) return;
    const next = { ...value, targetIrr: nextIrr };
    setSettings({ brrTargets: next });
    await onSave(next);
  };
  return (
    <Card title="BRR targets" subtitle="Benchmark return used in BRR price offer modelling">
      <div className="max-w-xs">
        <TextInput
          label="Target 10-year IRR (%)"
          inputMode="decimal"
          hint="Default 20%. Offers meeting or beating this IRR are highlighted on the BRR tab."
          disabled={!canEdit}
          value={pctText}
          onChange={(v) => setPctText(v.replace(/[^0-9.]/g, ''))}
        />
      </div>
      {canEdit && dirty && (
        <div className="mt-3">
          <Button variant="primary" onClick={handleSave}>Save BRR targets</Button>
        </div>
      )}
    </Card>
  );
}

function RefurbHistoryRule({ value, canEdit, onSave }) {
  const [text, setText] = useState((value.excludeCategories || []).join(', '));
  const next = text.split(',').map((s) => s.trim()).filter(Boolean);
  const dirty = JSON.stringify(next) !== JSON.stringify(value.excludeCategories || []);
  return (
    <Card title="Refurb prices from past projects" subtitle="Not counted as refurb spend">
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
    <Card title="Compliance rules" subtitle="Checks per nation and strategy"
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
    <Card title="Agent statement wording" subtitle="First match wins"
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
    <Card title="Automations and approvals" subtitle="What your assistant may do alone">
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
    <Card title="Sign-in links" subtitle="Email sign-in links, sent by n8n">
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
      <TableHeader title="People and access" subtitle="Logins for family, accountant or broker"
        actions={<Button variant="primary" onClick={() => setEditing({})}>Add person</Button>} />
      <div className="px-3 sm:px-4"><ErrorNotice error={users.error} /></div>
      {!session.me?.usersExist && <div className="px-3 sm:px-4 pb-4"><Notice tone="warning">Create the owner account first (sign-in screen) before adding others.</Notice></div>}
      {users.loading ? <Loading /> : (
        <Table rows={users.data} onRowClick={setEditing} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No accounts yet.</p>}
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
    if (!(await confirmDialog({
      title: 'Delete account',
      message: `Delete ${user.name}'s account? Their changes stay in the audit log.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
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
            <div className="mb-2 text-xs font-medium text-muted">Access by entity</div>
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

// ---------------------------------------------------------------- Default agent by function (F-37 & F-41)

const AGENT_FUNCTIONS = [
  { key: 'chat', label: 'Assistant Chat', hint: 'Chat conversations and the Ask Hermes drawer' },
  { key: 'contact_scan', label: 'Contact photo scan', hint: 'Choose an agent that supports images' },
  { key: 'listing_contact', label: 'Listing contact lookup', hint: 'Find agent details from an existing listing' },
  { key: 'project_description', label: 'Project description', hint: 'Write project descriptions' },
  { key: 'recipes_builder', label: 'Recipe AI Builder', hint: 'Create complete step sequences from prompts' },
  { key: 'recipe_email', label: 'Recipe email templates', hint: 'Defaults to Recipe AI Builder' },
  { key: 'recipes', label: 'Recipe runtime', hint: 'If conditions and AI decisions' },
  { key: 'recipe_review', label: 'Recipe stage review', hint: 'Review each step after it runs' },
  { key: 'call_next', label: 'Call next step', hint: 'Plan follow-up from a call' },
  { key: 'email', label: 'Email next step', hint: 'Plan follow-up from a message' },
  { key: 'calls', label: 'Voice Call Scripts & Triage', hint: 'Drafting Vapi call scripts and triaging transcripts' },
  { key: 'research', label: 'Deals & Research', hint: 'Listing discovery, scoring, and buy-box checks' },
  { key: 'email_sync', label: 'Email Scraping & Triage', hint: 'Reading incoming mail and flagging urgent emails' },
  { key: 'email_drafts', label: 'Email Reply Drafting', hint: 'Drafting replies saved into Email > Drafts' },
  { key: 'engagement', label: 'Engagement & Outreach', hint: 'Agent outreach plans and follow-up messages' },
  { key: 'finance', label: 'Investor insights', hint: 'Analysis of investment performance' },
  { key: 'weekly', label: 'Weekly summary', hint: 'Summarise performance on Today' },
  { key: 'invoice', label: 'Invoice extraction', hint: 'Read invoices in incoming mail' },
  { key: 'documents', label: 'Ask Docs', hint: 'Answering questions from uploaded PDFs and files' },
];

function AgentDefaultsCard() {
  const session = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'agent-defaults-settings');
  const agentsLoad = useLoad(() => api.get('/api/hermes/agents').catch(() => ({ agents: [], errors: [] })), 'agent-defaults-list');
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  if (settings.loading) return <Loading />;
  const defaults = settings.data?.agent_defaults || {};
  const hermesAgent = settings.data?.hermes_chat?.agent || '';
  const agents = agentsLoad.data?.agents || [];

  const saveDefault = async (fn, value) => {
    if (!session.isOwner) return;
    setError(null);
    setMsg(null);
    setSaving(true);
    try {
      const next = {
        ...defaults,
        [fn]: value,
        ...(fn === 'research' ? { deals: value } : {}),
      };
      await api.put('/api/config/settings/agent_defaults', { value: next });
      settings.setData((prev) => ({ ...(prev || {}), agent_defaults: next }));
      setMsg('Default agent saved.');
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const optionsFor = (currentValue) => {
    const workshopAgents = agents.filter((a) => a.isWorkshop || String(a.id || '').startsWith('workshop::'));
    const connectionAgents = agents.filter((a) => !(a.isWorkshop || String(a.id || '').startsWith('workshop::')));
    const base = [
      { value: '', label: hermesAgent ? 'Use global default agent' : 'Use global default (none set)' },
      ...workshopAgents.map((a) => ({
        value: a.id,
        group: 'Agent Workshop',
        label: `${a.icon ? `${a.icon} ` : ''}${a.name || a.model} · ${a.model}`,
      })),
      ...connectionAgents.map((a) => ({
        value: a.id,
        group: 'Hermes connections',
        label: `${a.name || a.model} (${a.connectionLabel})`,
      })),
    ];
    if (currentValue && !base.some((o) => o.value === currentValue)) {
      const fallbackLabel = currentValue.startsWith('workshop::')
        ? 'Saved workshop agent'
        : currentValue.split('::').slice(1).join('::') || currentValue;
      base.push({ value: currentValue, label: fallbackLabel });
    }
    return base;
  };

  const workshopCount = agents.filter((a) => a.isWorkshop || String(a.id || '').startsWith('workshop::')).length;

  return (
    <Card
      title="AI agents by function"
      subtitle="Assign an Agent Workshop or Hermes agent to every part of NectarOS individually. Leave blank to fall back to the global default."
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <a href="#/workshop" className="inline-flex h-7 items-center rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-teal shadow-card hover:bg-paper">
            Agent Workshop ({workshopCount}) →
          </a>
          <Button size="sm" onClick={agentsLoad.reload} disabled={agentsLoad.loading}>
            {agentsLoad.loading ? 'Refreshing…' : 'Refresh agents'}
          </Button>
        </div>
      }
    >
      <ErrorNotice error={error || settings.error} />
      {msg && <div className="mb-3"><Notice tone="success">{msg}</Notice></div>}
      {!agentsLoad.loading && agents.length === 0 && (
        <div className="mb-3">
          <Notice tone="warning">
            No agents loaded yet. Connect a Hermes server under <a href="#/settings/hermes" className="font-semibold underline">Settings › Hermes chat</a> or build custom agents in <a href="#/workshop" className="font-semibold underline">Agent Workshop</a>.
          </Notice>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {AGENT_FUNCTIONS.map((fn) => {
          const val = defaults[fn.key] || (fn.key === 'research' ? defaults.deals || '' : '');
          return (
            <div key={fn.key} className="min-w-0">
              <Select
                label={fn.label}
                hint={fn.hint}
                disabled={!session.isOwner || saving}
                value={val}
                onChange={(v) => saveDefault(fn.key, v)}
                options={optionsFor(val)}
              />
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Assistant & AI (F-86, F-87, F-88)

const CLIENT_DEFAULT_MODEL_COSTS = {
  'gpt-4o': { in: 2.5, out: 10, currency: 'USD' },
  'gpt-4o-mini': { in: 0.15, out: 0.6, currency: 'USD' },
  'gpt-4.1': { in: 2, out: 8, currency: 'USD' },
  'gpt-4.1-mini': { in: 0.4, out: 1.6, currency: 'USD' },
  'o1': { in: 15, out: 60, currency: 'USD' },
  'o3-mini': { in: 1.1, out: 4.4, currency: 'USD' },
  'o4-mini': { in: 1.1, out: 4.4, currency: 'USD' },
  'claude-3.5-sonnet': { in: 3, out: 15, currency: 'USD' },
  'claude-3-5-sonnet': { in: 3, out: 15, currency: 'USD' },
  'claude-3.7-sonnet': { in: 3, out: 15, currency: 'USD' },
  'claude-sonnet-4': { in: 3, out: 15, currency: 'USD' },
  'claude-3.5-haiku': { in: 0.8, out: 4, currency: 'USD' },
  'gemini-2.5-flash': { in: 0.15, out: 0.6, currency: 'USD' },
  'gemini-2.5-pro': { in: 1.25, out: 10, currency: 'USD' },
  'gemini-2.0-flash': { in: 0.1, out: 0.4, currency: 'USD' },
  'deepseek-chat': { in: 0.27, out: 1.1, currency: 'USD' },
  'deepseek-reasoner': { in: 0.55, out: 2.19, currency: 'USD' },
};

const KIND_LABEL = { email: 'Email', message: 'Message', ledger: 'Books', freeagent: 'FreeAgent', task: 'Task', payment: 'Payment', other: 'Other' };
const whenIso = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const gbp2 = (n) => `£${Number(n || 0).toFixed(2)}`;

function AssistantSettingsSection() {
  const session = useSession();
  const budget = useLoad(() => api.get('/api/ai/budget'), 'assistant-budget');
  const cfg = useLoad(() => api.get('/api/agent/config'), 'assistant-agentcfg');
  const settings = useLoad(() => api.get('/api/config/settings'), 'assistant-settings');
  const history = useLoad(() => api.get('/api/approvals', { limit: 50 }), 'assistant-approval-history');
  const [reindex, setReindex] = useState(null);
  const [capInput, setCapInput] = useState('');
  const [warnInput, setWarnInput] = useState('');
  const [capSaving, setCapSaving] = useState(false);
  const [capMsg, setCapMsg] = useState(null);
  const [capError, setCapError] = useState(null);

  const aiBudget = settings.data?.ai_budget || {};
  useEffect(() => {
    if (settings.data) {
      setCapInput(aiBudget.monthlyCapGbp != null ? String(aiBudget.monthlyCapGbp) : '');
      setWarnInput(aiBudget.warnAtPercent != null ? String(aiBudget.warnAtPercent) : '80');
    }
  }, [settings.data, aiBudget.monthlyCapGbp, aiBudget.warnAtPercent]);

  if (budget.loading || settings.loading) return <Loading />;
  const b = budget.data;

  const saveCap = async (e) => {
    e.preventDefault();
    if (!session.isOwner) return;
    setCapError(null);
    setCapMsg(null);
    setCapSaving(true);
    try {
      const monthlyCapGbp = capInput.trim() === '' ? 0 : Math.max(0, Number(capInput) || 0);
      const warnAtPercent = warnInput.trim() === '' ? 80 : Math.min(100, Math.max(1, Number(warnInput) || 80));
      await api.put('/api/config/settings/ai_budget', {
        value: { ...aiBudget, monthlyCapGbp, warnAtPercent },
      });
      setCapMsg('Monthly cap saved.');
      settings.reload();
      budget.reload();
    } catch (err) {
      setCapError(err);
    } finally {
      setCapSaving(false);
    }
  };

  const doReindex = async () => {
    setReindex('Reading…');
    try {
      const r = await api.post('/api/documents/reindex', {});
      setReindex(`Checked ${r.checked}: ${r.ok} with text, ${r.ocr || 0} read by OCR, ${r.ocr_pending || 0} being read, ${r.no_text} without text, ${r.failed} failed.`);
      cfg.reload();
    } catch (e) {
      setReindex(e.message);
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <AgentDefaultsCard />
      <ErrorNotice error={budget.error || settings.error} onRetry={budget.reload} />
      {b && (
        <Card
          title={`AI spend, ${new Date(`${b.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`}
          subtitle="Every AI call, from the app, Hermes and n8n"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="min-w-0 rounded-lg bg-paper/70 px-3 py-2">
              <div className="text-xs text-muted">Spent</div>
              <div className="font-display text-2xl font-bold tabular-nums sm:text-3xl">{gbp2(b.spent)}</div>
            </div>
            <div className="min-w-0 rounded-lg bg-paper/70 px-3 py-2">
              <div className="text-xs text-muted">Monthly cap</div>
              <div className="font-display text-2xl font-bold tabular-nums sm:text-3xl">{b.cap ? gbp2(b.cap) : 'None'}</div>
            </div>
            <div className="min-w-0 rounded-lg bg-paper/70 px-3 py-2">
              <div className="text-xs text-muted">Tokens</div>
              <div className="font-display text-2xl font-bold tabular-nums sm:text-3xl">{b.tokens.toLocaleString('en-GB')}</div>
            </div>
          </div>

          {b.cap > 0 && (
            <div className="mt-4">
              <div className="h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-valuenow={b.usedPercent} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the monthly cap used">
                <div className={cx('h-full rounded-full', b.over ? 'bg-rose-600' : b.warn ? 'bg-amber-500' : 'bg-teal')} style={{ width: `${Math.min(100, b.usedPercent)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted">
                {b.usedPercent}% used{b.over ? ': paid models are paused until next month or a higher cap' : b.warn ? ': nearly at the cap' : ''}.
              </p>
            </div>
          )}

          <form onSubmit={saveCap} className="mt-4 grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <TextInput
              className="min-w-0"
              label="Monthly cap (£)"
              hint="0 for no cap"
              inputMode="decimal"
              disabled={!session.isOwner || capSaving}
              value={capInput}
              onChange={setCapInput}
            />
            <TextInput
              className="min-w-0"
              label="Warn at (% of cap)"
              inputMode="decimal"
              disabled={!session.isOwner || capSaving}
              value={warnInput}
              onChange={setWarnInput}
            />
            <Button type="submit" variant="primary" className="w-full sm:w-auto" disabled={!session.isOwner || capSaving}>
              {capSaving ? 'Saving…' : 'Save cap'}
            </Button>
          </form>
          {capError && <div className="mt-2"><ErrorNotice error={capError} /></div>}
          {capMsg && <div className="mt-2"><Notice tone="success">{capMsg}</Notice></div>}

          {b.byJob.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="py-1 pr-2 font-medium">Job</th>
                    <th className="pr-2 font-medium">Model</th>
                    <th className="pr-2 text-right font-medium">Calls</th>
                    <th className="pr-2 text-right font-medium">Tokens</th>
                    <th className="text-right font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {b.byJob.map((r) => (
                    <tr key={`${r.job}${r.model}`} className="border-t border-line">
                      <td className="py-1.5 pr-2">{r.job}</td>
                      <td className="pr-2">{r.model || '—'}</td>
                      <td className="pr-2 text-right tabular-nums">{r.calls}</td>
                      <td className="pr-2 text-right tabular-nums">{(r.prompt_tokens + r.completion_tokens).toLocaleString('en-GB')}</td>
                      <td className="text-right tabular-nums">{gbp2(r.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <ModelCostsCard
        savedCosts={settings.data?.model_costs || {}}
        budgetData={b}
        canEdit={session.isOwner}
        onSaved={() => { settings.reload(); budget.reload(); }}
      />

      <Card title="Connections" subtitle="Set on the server in .env; see docs/AUTOMATIONS.md">
        <ul className="space-y-2 text-sm">
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Approvals sent to n8n for phone buttons (APPROVAL_WEBHOOK_URL)</span><Tag tone={cfg.data?.approvalWebhook ? 'success' : 'neutral'}>{cfg.data?.approvalWebhook ? 'On' : 'Off'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Home Assistant notifications, if you use it (HA_URL, HA_TOKEN, HA_NOTIFY_SERVICE)</span><Tag tone={cfg.data?.homeAssistant ? 'success' : 'neutral'}>{cfg.data?.homeAssistant ? 'On' : 'Off'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Approve from the phone (APPROVAL_TOKEN)</span><Tag tone={cfg.data?.approvalToken ? 'success' : 'neutral'}>{cfg.data?.approvalToken ? 'On' : 'Off'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Reading photos and scanned PDFs (Tesseract OCR on the server)</span><Tag tone={cfg.data?.ocr ? 'success' : 'neutral'}>{cfg.data?.ocr ? 'On' : 'Not installed'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>AI answers for Ask Docs (ASK_AI_* or STATEMENT_AI_*)</span><Tag tone={cfg.data?.askAiModel ? 'success' : 'neutral'}>{cfg.data?.askAiModel || 'Off: search only'}</Tag></li>
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm">
          <span>Documents read for search: {Object.entries(cfg.data?.documents || {}).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ') || 'none yet'}</span>
          <Button size="sm" onClick={doReindex}>Read new documents</Button>
          {reindex && <span className="text-muted">{reindex}</span>}
        </div>
      </Card>

      <Card padded={false}>
        <TableHeader title="Approval history" subtitle="Last 50 proposals and what happened to them" />
        <Table rows={history.data || []} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing yet.</p>}
          columns={[
            { key: 'title', label: 'What', render: (a) => <div><div className="font-medium">{a.title}</div><div className="text-xs text-muted">{KIND_LABEL[a.kind] || a.kind} · from {a.requested_by} · run by {a.executor}</div></div> },
            { key: 'created_at', label: 'Asked', render: (a) => whenIso(a.created_at) },
            { key: 'status', label: 'Status', render: (a) => <Tag tone={{ pending: 'warning', approved: 'accent', done: 'success', rejected: 'neutral', failed: 'danger', expired: 'neutral', withdrawn: 'neutral' }[a.status]}>{a.status}</Tag> },
            { key: 'decided_by', label: 'Decided', render: (a) => (a.decided_by ? `${a.decided_by}, ${whenIso(a.decided_at)}` : '—') },
          ]} />
      </Card>
    </div>
  );
}

function defaultForModel(model, defaultsMap) {
  if (!model) return null;
  if (defaultsMap[model]) return defaultsMap[model];
  const short = model.includes('/') ? model.slice(model.indexOf('/') + 1) : model;
  if (defaultsMap[short]) return defaultsMap[short];
  return null;
}

function ModelCostsCard({ savedCosts, budgetData, canEdit, onSaved }) {
  const hermesModels = useLoad(async () => {
    const [agentsRes, workshopRes] = await Promise.all([
      api.get('/api/hermes/agents').catch(() => ({ agents: [] })),
      api.get('/api/hermes/workshop').catch(() => ({ options: [], rows: [] })),
    ]);
    return {
      agents: agentsRes?.agents || [],
      options: workshopRes?.options || [],
      rows: workshopRes?.rows || [],
    };
  }, 'model-costs-hermes');

  const defaultsMap = budgetData?.defaultModelCosts || CLIENT_DEFAULT_MODEL_COSTS;
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const discovered = new Map();
    const addModel = (name, source) => {
      const m = String(name || '').trim();
      if (!m) return;
      if (!discovered.has(m)) discovered.set(m, { sources: new Set() });
      if (source) discovered.get(m).sources.add(source);
    };

    for (const m of Object.keys(savedCosts || {})) addModel(m, 'Saved');
    for (const m of budgetData?.models || []) addModel(m, 'AI logs');
    for (const j of budgetData?.byJob || []) addModel(j.model, 'AI logs');
    for (const a of hermesModels.data?.agents || []) addModel(a.model, 'Hermes');
    for (const o of hermesModels.data?.options || []) addModel(o.model, 'Hermes');
    for (const r of hermesModels.data?.rows || []) addModel(r.model, 'Workshop');
    for (const m of Object.keys(defaultsMap)) addModel(m, 'Common');

    const built = [...discovered.entries()].map(([model, meta]) => {
      const saved = savedCosts?.[model];
      const def = defaultForModel(model, defaultsMap);
      const entry = saved || def || { in: 0, out: 0, currency: 'GBP' };
      return {
        model,
        in: String(entry.in ?? entry.input ?? 0),
        out: String(entry.out ?? entry.output ?? 0),
        currency: entry.currency === 'USD' ? 'USD' : 'GBP',
        source: saved ? 'Saved' : [...meta.sources].join(', '),
      };
    });
    setRows(built);
  }, [savedCosts, budgetData, hermesModels.data, defaultsMap]);

  const setRow = (i, patch) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = async () => {
    if (!canEdit) return;
    setError(null);
    setMsg(null);
    setSaving(true);
    try {
      const next = {};
      for (const r of rows) {
        const m = r.model.trim();
        if (!m) continue;
        next[m] = {
          in: Math.max(0, Number(r.in) || 0),
          out: Math.max(0, Number(r.out) || 0),
          currency: r.currency === 'USD' ? 'USD' : 'GBP',
        };
      }
      await api.put('/api/config/settings/model_costs', { value: next });
      setMsg('Model token costs saved.');
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'h-8 w-full min-w-0 rounded-md border border-line bg-white px-2 text-sm';

  return (
    <Card
      title="Model token costs"
      subtitle="Cost per 1M input and output tokens (£ or $), synced from Hermes and AI logs"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={hermesModels.reload} disabled={hermesModels.loading}>
            {hermesModels.loading ? 'Syncing…' : 'Sync Hermes models'}
          </Button>
          <Button size="sm" variant="primary" onClick={save} disabled={!canEdit || saving}>
            {saving ? 'Saving…' : 'Save costs'}
          </Button>
        </div>
      }
    >
      <ErrorNotice error={error} />
      {msg && <div className="mb-3"><Notice tone="success">{msg}</Notice></div>}

      <div className="space-y-3 md:hidden">
        {rows.map((r, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <input
                aria-label="Model"
                className={cx(inputCls, 'font-medium')}
                disabled={!canEdit}
                value={r.model}
                placeholder="Model name"
                onChange={(e) => setRow(i, { model: e.target.value })}
              />
              {canEdit && (
                <button type="button" className="shrink-0 text-xs text-muted underline" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )}
            </div>
            {r.source && <div className="text-[11px] text-muted">Source: {r.source}</div>}
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs text-muted">
                Currency
                <select
                  aria-label="Currency"
                  disabled={!canEdit}
                  className={cx(inputCls, 'mt-1')}
                  value={r.currency}
                  onChange={(e) => setRow(i, { currency: e.target.value })}
                >
                  <option value="GBP">£ GBP</option>
                  <option value="USD">$ USD</option>
                </select>
              </label>
              <label className="text-xs text-muted">
                In (/1M)
                <input
                  aria-label="Input cost per 1M tokens"
                  inputMode="decimal"
                  disabled={!canEdit}
                  className={cx(inputCls, 'mt-1 tabular-nums')}
                  value={r.in}
                  onChange={(e) => setRow(i, { in: e.target.value })}
                />
              </label>
              <label className="text-xs text-muted">
                Out (/1M)
                <input
                  aria-label="Output cost per 1M tokens"
                  inputMode="decimal"
                  disabled={!canEdit}
                  className={cx(inputCls, 'mt-1 tabular-nums')}
                  value={r.out}
                  onChange={(e) => setRow(i, { out: e.target.value })}
                />
              </label>
            </div>
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1.5 pr-2 font-medium">Model</th>
              <th className="pr-2 font-medium">Source</th>
              <th className="w-24 pr-2 font-medium">Currency</th>
              <th className="w-28 pr-2 font-medium">Input (/1M)</th>
              <th className="w-28 pr-2 font-medium">Output (/1M)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1.5 pr-2">
                  <input aria-label="Model" disabled={!canEdit} className={inputCls} value={r.model} onChange={(e) => setRow(i, { model: e.target.value })} />
                </td>
                <td className="pr-2 text-xs text-muted whitespace-nowrap">{r.source || 'Custom'}</td>
                <td className="pr-2">
                  <select aria-label="Currency" disabled={!canEdit} className={inputCls} value={r.currency} onChange={(e) => setRow(i, { currency: e.target.value })}>
                    <option value="GBP">£ GBP</option>
                    <option value="USD">$ USD</option>
                  </select>
                </td>
                <td className="pr-2">
                  <input aria-label="Input cost per 1M tokens" inputMode="decimal" disabled={!canEdit} className={cx(inputCls, 'tabular-nums')} value={r.in} onChange={(e) => setRow(i, { in: e.target.value })} />
                </td>
                <td className="pr-2">
                  <input aria-label="Output cost per 1M tokens" inputMode="decimal" disabled={!canEdit} className={cx(inputCls, 'tabular-nums')} value={r.out} onChange={(e) => setRow(i, { out: e.target.value })} />
                </td>
                <td className="text-right">
                  {canEdit && (
                    <button type="button" className="text-xs text-muted underline" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <button
          type="button"
          className="mt-3 text-sm font-medium text-teal underline"
          onClick={() => setRows((r) => [...r, { model: '', in: '0', out: '0', currency: 'GBP', source: 'Custom' }])}
        >
          + Add model
        </button>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Email (F-72 & F-91)

const normalizeEmailList = (list) =>
  [...new Set(
    (Array.isArray(list) ? list : [])
      .map((c) => String(typeof c === 'string' ? c : c?.email || '').trim().toLowerCase())
      .filter(Boolean),
  )];

function EmailSettingsSection() {
  const session = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'email-settings');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const senders = useLoad(() => api.get('/api/email/senders'), 'senders');
  const contactsLoad = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 5000 }).catch(() => []), 'email-contacts-list');
  const agentsLoad = useLoad(() => api.get('/api/hermes/agents').catch(() => ({ agents: [] })), 'email-hermes-agents');

  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [schedule, setSchedule] = useState('daily at 7am');
  const [addressText, setAddressText] = useState(null);
  const [newContactEmail, setNewContactEmail] = useState('');
  const [pickContactId, setPickContactId] = useState('');
  const [agentSaving, setAgentSaving] = useState(false);
  const [agentMsg, setAgentMsg] = useState(null);

  useEffect(() => {
    if (settings.data && !form) {
      const em = settings.data.email || {};
      const defaultAgent = em.agent || settings.data.agent_defaults?.email_sync || '';
      setForm({
        domains: [],
        ...em,
        contacts: normalizeEmailList(em.contacts),
        agent: defaultAgent,
      });
    }
  }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const allContacts = useMemo(() => contactsLoad.data || [], [contactsLoad.data]);
  const contactByEmail = useMemo(() => {
    const map = new Map();
    for (const c of allContacts) {
      const em = String(c.email || '').trim().toLowerCase();
      if (em && !map.has(em)) map.set(em, c);
    }
    return map;
  }, [allContacts]);

  if (settings.loading || !form) return <Loading />;

  const types = lists.data?.email_domain_types || ['Letting agent', 'Tenant', 'Other'];
  const agents = agentsLoad.data?.agents || [];
  const globalAgent = settings.data?.hermes_chat?.agent || '';
  const canEdit = session.isOwner;
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setMsg(null);
  };
  const setRow = (i, patch) => set({ domains: form.domains.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  const followedContacts = normalizeEmailList(form.contacts);
  const pickableContacts = allContacts.filter((c) => {
    const em = String(c.email || '').trim().toLowerCase();
    return em && !followedContacts.includes(em);
  });

  const addContactEmail = (raw) => {
    setError(null);
    const items = String(raw || '')
      .split(/[,;\s]+/)
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    if (!items.length) return;
    const invalid = items.find((a) => !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(a));
    if (invalid) {
      setError(new Error(`"${invalid}" does not look like a full email address.`));
      return;
    }
    set({ contacts: [...new Set([...followedContacts, ...items])] });
    setNewContactEmail('');
  };

  const removeContactEmail = (email) => {
    set({ contacts: followedContacts.filter((c) => c !== email) });
  };

  const buildEmailPayload = (overrides = {}) => {
    const merged = { ...form, ...overrides };
    if (!Number.isSafeInteger(merged.followUpDays ?? 0) || merged.followUpDays < 0) {
      throw new Error('Use a whole number of days from zero upwards.');
    }
    const addresses = addressText ?? (merged.ownAddresses || []).join(', ');
    const ownAddresses = [...new Set(addresses.split(/[,;\s]+/).filter(Boolean).map((a) => a.toLowerCase()))];
    if (merged.includeSent && !ownAddresses.length) throw new Error('Add your sending addresses first.');
    if (merged.includeSent && ownAddresses.some((a) => !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(a))) {
      throw new Error('Enter each sending address in full, separated by a comma.');
    }
    const domains = (merged.domains || [])
      .map((r) => ({ ...r, domain: String(r.domain || '').trim().toLowerCase().replace(/^.*@/, '') }))
      .filter((r) => r.domain);
    const contacts = normalizeEmailList(merged.contacts);
    return {
      ...merged,
      domains,
      contacts,
      ownAddresses,
      agent: merged.agent || '',
    };
  };

  const save = async () => {
    if (!canEdit) return;
    setError(null);
    setMsg(null);
    setSaving(true);
    try {
      const value = buildEmailPayload();
      await api.put('/api/config/settings/email', { value });
      const prevDefaults = settings.data?.agent_defaults || {};
      if ((prevDefaults.email_sync || '') !== (value.agent || '')) {
        await api.put('/api/config/settings/agent_defaults', {
          value: { ...prevDefaults, email_sync: value.agent || '' },
        });
      }
      setForm(value);
      setAddressText(null);
      setMsg('Saved');
      settings.reload();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const onAgentChange = async (nextAgent) => {
    set({ agent: nextAgent });
    setAgentMsg(null);
    if (!canEdit) return;
    setAgentSaving(true);
    setError(null);
    try {
      const value = buildEmailPayload({ agent: nextAgent });
      await api.put('/api/config/settings/email', { value });
      const prevDefaults = settings.data?.agent_defaults || {};
      await api.put('/api/config/settings/agent_defaults', {
        value: { ...prevDefaults, email_sync: nextAgent },
      });
      setForm(value);
      setAgentMsg('Email sync agent updated.');
      settings.reload();
    } catch (e) {
      setError(e);
    } finally {
      setAgentSaving(false);
    }
  };

  const agentOptions = [
    { value: '', label: globalAgent ? 'Use global default agent' : 'Use global default (none set)' },
    ...agents.map((a) => ({ value: a.id, label: `${a.name || a.model} (${a.connectionLabel})` })),
  ];
  if (form.agent && !agentOptions.some((o) => o.value === form.agent)) {
    const fallbackLabel = form.agent.startsWith('workshop::')
      ? 'Saved workshop agent'
      : form.agent.split('::').slice(1).join('::') || form.agent;
    agentOptions.push({ value: form.agent, label: fallbackLabel });
  }

  const prompt = `Every run: first call nectaros email_settings and use the domains (with their types), contacts and lookbackDays it returns. Never use a fixed list, it changes. In each of my mailboxes, find emails from the last lookbackDays days sent from any of those domains, their subdomains, or listed contact addresses. For each one, call nectaros submit_email once with the message id, sender, recipients, mailbox (the address of the mailbox it is in), stable thread_ref, subject, date, plain text and any attachments (base64). Only if includeSent is true, check the sent folder of each address in ownAddresses for that date range. Skip a sent message unless the sender is listed in ownAddresses, at least one To address is on a followed domain/contact and every To and Cc address is on a followed domain/contact or in ownAddresses. Set sent_copy to true, include mailbox and thread_ref and omit attachments, money_lines and drafts for sent messages. For incoming messages only, if an attachment is an invoice, bill or statement, read it and add money_lines (money out negative). If you are sure which property it is about, add property_id from list_properties. Then call emails_to_send and send each approved reply from the right mailbox exactly as written, as a reply to inReplyTo, and call report_sent. Never send anything that is not in emails_to_send.`;
  const command = `hermes cron create "${schedule}" "${prompt.replace(/"/g, '\\"')}" --name "NectarOS email"`;
  const byDomain = (d) => (senders.data || []).filter((s) => s.domain === d || s.domain?.endsWith(`.${d}`));

  return (
    <div className="space-y-3 sm:space-y-4">
      <Card
        title="Domains and Contacts"
        subtitle="Mail from these domains (including wildcards like *.example.co.uk) or individual contact addresses is pulled in and its senders added to Contacts"
        actions={canEdit && <Button variant="primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>}
      >
        <ErrorNotice error={error || settings.error} />
        {msg && <div className="mb-3"><Notice tone="success">{msg}</Notice></div>}
        <div className="space-y-3">
          {form.domains.map((r, i) => (
            <div key={i} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-end gap-2">
                <TextInput
                  className="min-w-[200px] flex-1"
                  label="Domain"
                  placeholder="lettingagent.co.uk or *.example.co.uk"
                  disabled={!canEdit}
                  value={r.domain || ''}
                  onChange={(v) => setRow(i, { domain: v })}
                />
                <Select
                  label="Type"
                  disabled={!canEdit}
                  value={r.type || types[0]}
                  onChange={(v) => setRow(i, { type: v })}
                  options={types.map((t) => ({ value: t, label: t }))}
                />
                {canEdit && (
                  <Button size="sm" variant="ghost" onClick={() => set({ domains: form.domains.filter((_, j) => j !== i) })}>
                    Remove
                  </Button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                <Toggle label="Draft replies" checked={r.autoDraft !== false} onChange={(v) => canEdit && setRow(i, { autoDraft: v })} />
                <Toggle label="Add senders to Contacts" checked={r.addContacts !== false} onChange={(v) => canEdit && setRow(i, { addContacts: v })} />
                <Toggle label="Offer to file attachments" checked={r.attachPdfs !== false} onChange={(v) => canEdit && setRow(i, { attachPdfs: v })} />
                {/letting/i.test(r.type || '') && (
                  <Toggle label="Read statements" checked={r.readStatements !== false} onChange={(v) => canEdit && setRow(i, { readStatements: v })} />
                )}
              </div>
              {byDomain(r.domain).length > 0 && (
                <p className="mt-2 text-xs text-muted">
                  People:{' '}
                  {byDomain(r.domain).map((s) =>
                    s.contact_id ? (
                      <a key={s.from_address} href={`#/contact/${s.contact_id}`} className="mr-2 text-teal underline">
                        {s.name || s.from_address}
                      </a>
                    ) : (
                      <span key={s.from_address} className="mr-2">{s.from_address}</span>
                    ),
                  )}
                </p>
              )}
            </div>
          ))}
          {canEdit && (
            <Button onClick={() => set({ domains: [...form.domains, { domain: '', type: types[0] }] })}>Add domain</Button>
          )}

          <div className="space-y-3 border-t border-line pt-4">
            <div>
              <h3 className="text-sm font-semibold text-ink">Individual contact addresses</h3>
              <p className="text-xs text-muted">
                Follow specific senders (e.g. <code>alice@example.com</code>) without following their whole domain.
              </p>
            </div>
            {followedContacts.length === 0 ? (
              <p className="text-xs text-muted">No individual contact addresses added yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {followedContacts.map((email) => {
                  const matched = contactByEmail.get(email);
                  return (
                    <span key={email} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper/60 py-1 pl-3 pr-1.5 text-xs">
                      {matched ? (
                        <a href={`#/contact/${matched.id}`} className="font-medium text-teal hover:underline">
                          {matched.name} ({email})
                        </a>
                      ) : (
                        <span className="font-medium text-ink">{email}</span>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          aria-label={`Remove ${email}`}
                          onClick={() => removeContactEmail(email)}
                          className="rounded-full px-1.5 text-muted hover:bg-white hover:text-rose-700"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            {canEdit && (
              <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addContactEmail(newContactEmail);
                  }}
                >
                  <TextInput
                    className="min-w-0 flex-1"
                    label="Add contact email"
                    placeholder="alice@example.com"
                    value={newContactEmail}
                    onChange={setNewContactEmail}
                  />
                  <Button type="submit" disabled={!newContactEmail.trim()}>Add email</Button>
                </form>
                <Select
                  label="Or pick from Contacts"
                  value={pickContactId}
                  disabled={pickableContacts.length === 0}
                  onChange={(cid) => {
                    const picked = pickableContacts.find((c) => c.id === cid);
                    if (picked?.email) addContactEmail(picked.email);
                    setPickContactId('');
                  }}
                  options={[
                    { value: '', label: pickableContacts.length ? 'Choose a contact…' : 'All contacts with email already added' },
                    ...pickableContacts.map((c) => ({ value: c.id, label: `${c.name} · ${c.email}` })),
                  ]}
                />
              </div>
            )}
          </div>
        </div>
      </Card>

      <Card title="Replies" actions={canEdit && <Button variant="primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>}>
        <div className="space-y-3">
          <div className="space-y-3 rounded-lg border border-line p-3">
            <h3 className="font-semibold">Instant inbox · No AI</h3>
            <p className="text-sm text-muted">Connect the listener from <a href="#/email" className="underline">Email › Sync guide</a>. Follow individual senders in Contacts or enter domains above. Property addresses and linked agents are checked automatically.</p>
            <TextInput label="Extra phrases (optional)" placeholder="buy to let, mortgage offer, gas safety certificate"
              hint="Separate with commas. Use specific phrases of at least four characters. Matches the subject or body."
              value={form.propertyPhrases || ''} disabled={!canEdit} onChange={propertyPhrases=>set({propertyPhrases})}/>
            <TextInput label="Property address or alias (optional)" placeholder="name+property@gmail.com"
              hint="Accept all mail sent to this address in the connected mailbox. Leave blank for a mixed personal inbox."
              value={form.propertyInbox || ''} disabled={!canEdit} onChange={propertyInbox=>set({propertyInbox})}/>
            <TextInput label="Dedicated property mailbox (optional)" placeholder="property@example.com"
              hint="Imports every incoming message from this connected inbox. Leave blank for personal Gmail. For sent mail, also list it under My addresses and enable sent messages below."
              value={form.dedicatedMailbox || ''} disabled={!canEdit} onChange={dedicatedMailbox=>set({dedicatedMailbox})}/>
          </div>
          <Toggle label="Propose maintenance projects for repair emails from the linked letting agent"
            checked={!!form.proposeMaintenance} onChange={v=>canEdit && set({proposeMaintenance:v})}/>
          <Toggle label="Draft a reply to each new email" checked={form.autoDraft !== false} onChange={(v) => canEdit && set({ autoDraft: v })} />
          <TextArea label="How replies should sound" rows={3} disabled={!canEdit} value={form.replyInstructions || ''} onChange={(v) => set({ replyInstructions: v })} />
          <TextArea label="Signature" rows={2} disabled={!canEdit} value={form.signature || ''} onChange={(v) => set({ signature: v })} />
          <TextInput
            label="My addresses"
            hint="Comma separated. Shows which one each email came to"
            disabled={!canEdit}
            value={addressText ?? (form.ownAddresses || []).join(', ')}
            onChange={(v) => { setAddressText(v); setMsg(null); }}
          />
          <div className="space-y-3 rounded-lg border border-line p-3">
            <h3 className="text-sm font-semibold">Waiting on others</h3>
            <TextInput
              label="Follow up after (days)"
              type="number"
              min={0}
              step={1}
              disabled={!canEdit}
              value={String(form.followUpDays ?? 0)}
              onChange={(v) => set({ followUpDays: Number(v) })}
              hint="Today shows outgoing conversations after this delay. Zero shows them immediately."
            />
            <Toggle
              label="Include sent messages to followed contacts and domains, tracked conversations and all dedicated mailbox recipients"
              checked={form.includeSent === true}
              onChange={(includeSent) => canEdit && set({ includeSent })}
            />
            <p className="text-xs text-muted">
              Optional. The updated Hermes job shares sent message text and recipients with NectarOS. It needs your sending addresses, a mailbox and a stable thread ID. No follow-up is sent automatically.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label="Sent by"
              disabled={!canEdit}
              value={form.sendVia || 'hermes'}
              onChange={(v) => set({ sendVia: v })}
              options={[{ value: 'hermes', label: 'Hermes' }, { value: 'n8n', label: 'n8n' }]}
            />
            <TextInput
              label="Learn from last"
              type="number"
              disabled={!canEdit}
              value={String(form.examples ?? 6)}
              onChange={(v) => set({ examples: Number(v) || 0 })}
              hint="replies you sent"
            />
            <TextInput
              label="Look back (days)"
              type="number"
              disabled={!canEdit}
              value={String(form.lookbackDays ?? 2)}
              onChange={(v) => set({ lookbackDays: Number(v) || 1 })}
            />
          </div>
        </div>
      </Card>

      <Card
        title="Hermes job"
        subtitle="Run on the Hermes machine and pick which agent handles email sync"
        actions={
          <Button size="sm" onClick={agentsLoad.reload} disabled={agentsLoad.loading}>
            {agentsLoad.loading ? 'Refreshing…' : 'Refresh agents'}
          </Button>
        }
      >
        {agentMsg && <div className="mb-3"><Notice tone="success">{agentMsg}</Notice></div>}
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <Select
            label="Agent"
            hint="Synced with Default agent for Email scraping"
            disabled={!canEdit || agentSaving}
            value={form.agent || ''}
            onChange={onAgentChange}
            options={agentOptions}
          />
          <Select
            label="How often"
            value={schedule}
            onChange={(v) => { setSchedule(v); setCopied(false); }}
            options={[
              { value: 'daily at 7am', label: 'Daily at 7am' },
              { value: 'every 2h', label: 'Every 2 hours' },
              { value: 'weekdays at 8am', label: 'Weekdays at 8am' },
            ]}
          />
        </div>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-paper p-3 text-xs">{command}</pre>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={async () => { await navigator.clipboard?.writeText(command); setCopied(true); }}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <span className="text-xs text-muted">Needs the NectarOS tools in Hermes and its gateway running.</span>
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Calendar n8n sync (F-90)

function CalendarN8nSyncCard() {
  const session = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'calendar-sync-settings');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [copiedPayload, setCopiedPayload] = useState(false);

  useEffect(() => {
    if (settings.data && !form) {
      const cfg = settings.data.calendar_sync || {};
      setForm({
        enabled: !!cfg.enabled,
        webhookUrl: cfg.webhookUrl || '',
        syncViewings: cfg.syncViewings !== false,
        syncTasks: cfg.syncTasks !== false,
        syncBookings: !!cfg.syncBookings,
      });
    }
  }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (settings.loading || !form) return null;

  const canEdit = session.isOwner;
  const base = apiBase(getServerConfig().url);
  const originBase = base && base !== '' ? base : window.location.origin;
  const syncPayloadUrl = `${originBase.replace(/\/$/, '')}/api/calendar/sync-payload`;

  const save = async () => {
    if (!canEdit) return;
    setError(null);
    setMsg(null);
    setSaving(true);
    try {
      const value = {
        enabled: !!form.enabled,
        webhookUrl: String(form.webhookUrl || '').trim(),
        syncViewings: form.syncViewings !== false,
        syncTasks: form.syncTasks !== false,
        syncBookings: !!form.syncBookings,
      };
      await api.put('/api/config/settings/calendar_sync', { value });
      setForm(value);
      setMsg('Calendar sync settings saved.');
      settings.reload();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const syncNow = async () => {
    if (!canEdit) return;
    setError(null);
    setMsg(null);
    setSyncing(true);
    try {
      const webhookUrl = String(form.webhookUrl || '').trim();
      const value = {
        enabled: !!form.enabled,
        webhookUrl,
        syncViewings: form.syncViewings !== false,
        syncTasks: form.syncTasks !== false,
        syncBookings: !!form.syncBookings,
      };
      await api.put('/api/config/settings/calendar_sync', { value });
      const res = await api.post('/api/calendar/n8n-sync', { webhookUrl });
      setMsg(
        res.ok
          ? `Submitted ${res.bookings || 0} bookings, ${res.viewings} viewing${res.viewings === 1 ? '' : 's'} and ${res.tasks} task${res.tasks === 1 ? '' : 's'} to n8n (HTTP ${res.status}).`
          : `n8n webhook replied HTTP ${res.status}.`,
      );
      settings.reload();
    } catch (e) {
      setError(e);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Card
      title="n8n work calendar sync"
      subtitle="Push scheduled viewings and open project tasks to your work calendar via n8n"
      actions={
        canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={saving || syncing} onClick={syncNow}>
              {syncing ? 'Syncing…' : 'Sync now'}
            </Button>
            <Button size="sm" variant="primary" disabled={saving || syncing} onClick={save}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        )
      }
    >
      <ErrorNotice error={error || settings.error} />
      {msg && <div className="mb-3"><Notice tone="success">{msg}</Notice></div>}
      <div className="space-y-3">
        <Toggle
          label="Enable n8n sync"
          checked={form.enabled}
          onChange={(enabled) => { if (canEdit) { setForm({ ...form, enabled }); setMsg(null); } }}
        />
        <TextInput
          label="n8n webhook URL"
          placeholder="https://n8n.local/webhook/nectaros/calendar-sync"
          disabled={!canEdit}
          value={form.webhookUrl}
          onChange={(webhookUrl) => { setForm({ ...form, webhookUrl }); setMsg(null); }}
          hint="Triggered when you click Sync now (POST /api/calendar/n8n-sync)."
        />
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Toggle
            label="Sync Viewings"
            checked={form.syncViewings}
            onChange={(syncViewings) => { if (canEdit) { setForm({ ...form, syncViewings }); setMsg(null); } }}
          />
          <Toggle label="Sync owner-approved recipe bookings" checked={form.syncBookings}
            onChange={syncBookings => {if (canEdit) setForm({...form,syncBookings});}} />
          <Toggle
            label="Sync Tasks"
            checked={form.syncTasks}
            onChange={(syncTasks) => { if (canEdit) { setForm({ ...form, syncTasks }); setMsg(null); } }}
          />
        </div>
        <div className="space-y-2 rounded-lg border border-line bg-paper/60 p-3 text-xs">
          <div className="font-semibold text-ink">n8n pull endpoint &amp; recipe</div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded border border-line bg-white px-2.5 py-1.5 font-mono text-xs">
              GET {syncPayloadUrl}
            </code>
            <Button
              size="sm"
              onClick={async () => {
                await navigator.clipboard?.writeText(syncPayloadUrl);
                setCopiedPayload(true);
              }}
            >
              {copiedPayload ? 'Copied' : 'Copy URL'}
            </Button>
          </div>
          <p className="text-muted">
            Import <code className="rounded bg-white px-1 py-0.5 text-ink">connectors/hermes-workshop/n8n-calendar-sync.json</code> into n8n to pull from{' '}
            <code className="rounded bg-white px-1 py-0.5 text-ink">GET /api/calendar/sync-payload</code> on a schedule or receive pushes from{' '}
            <code className="rounded bg-white px-1 py-0.5 text-ink">POST /api/calendar/n8n-sync</code>.
          </p>
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Common n8n <-> Hermes framework (F-69)

const WEBHOOK_EXAMPLES = [
  {
    id: 'run',
    method: 'POST',
    path: '/api/hermes/webhook/run',
    summary: 'Invoke any Hermes agent with optional context and callbackUrl',
    payload: {
      agent: 'env::landlord',
      prompt: 'Summarise open maintenance tasks for 12 Sample Street',
      context: { property_id: 'prop_123' },
      callbackUrl: 'https://n8n.local/webhook/hermes-result',
    },
  },
  {
    id: 'store',
    method: 'POST',
    path: '/api/hermes/webhook/store',
    summary: 'Create or upsert any NectarOS record',
    payload: {
      resource: 'contacts',
      id: 'optional-existing-id',
      data: { name: 'Alex Builder', kind: 'Builder', email: 'alex@build.example' },
    },
  },
  {
    id: 'query',
    method: 'GET',
    path: '/api/hermes/webhook/query',
    summary: 'Query any NectarOS resource (e.g. ?resource=properties&q=Sample)',
    payload: null,
  },
  {
    id: 'email',
    method: 'POST',
    path: '/api/email/n8n-ingest',
    summary: 'Ingest matching emails directly from n8n without calling Hermes',
    payload: {
      from: 'jane@agent.example',
      fromName: 'Jane Lettings',
      to: 'you@example.com',
      subject: 'Boiler service at 12 Sample Street AB1 2CD',
      bodyText: 'Hi, please find the invoice attached.',
      messageId: '<unique-message-id>',
      receivedAt: '2026-12-19T09:00:00Z',
    },
  },
  {
    id: 'calendar',
    method: 'POST',
    path: '/api/calendar/n8n-sync',
    summary: 'Push upcoming viewings and tasks to the configured n8n webhook URL',
    payload: {
      days: 90,
      dryRun: true,
    },
  },
];

function N8nHermesFrameworkCard() {
  const [selectedId, setSelectedId] = useState('run');
  const [copiedKey, setCopiedKey] = useState('');
  const [testResource, setTestResource] = useState('properties');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState(null);

  const selected = WEBHOOK_EXAMPLES.find((x) => x.id === selectedId) || WEBHOOK_EXAMPLES[0];
  const headersSnippet = 'Authorization: Bearer <API_TOKEN>\nX-Actor: n8n';
  const payloadText = selected.payload ? JSON.stringify(selected.payload, null, 2) : '';

  const copyText = async (key, text) => {
    await navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((k) => (k === key ? '' : k)), 1800);
  };

  const runTest = async () => {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const res = await api.get('/api/hermes/webhook/query', { resource: testResource, limit: 2 });
      setTestResult(res);
    } catch (e) {
      setTestError(e);
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card
      title="Common n8n ↔ Hermes API & Webhook framework"
      subtitle="Connect n8n workflows directly to Hermes agents and NectarOS records"
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-lg border border-line bg-paper/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">Required headers</span>
            <Button size="sm" onClick={() => copyText('headers', headersSnippet)}>
              {copiedKey === 'headers' ? 'Copied' : 'Copy headers'}
            </Button>
          </div>
          <pre className="mt-2 overflow-x-auto rounded border border-line bg-white px-2.5 py-2 font-mono text-xs">{headersSnippet}</pre>
        </div>

        <div>
          <div className="mb-2 text-xs font-semibold text-ink">Endpoints</div>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {WEBHOOK_EXAMPLES.map((ep) => (
              <li key={ep.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <code className="font-mono font-semibold text-ink">{ep.method} {ep.path}</code>
                  <p className="text-muted">{ep.summary}</p>
                </div>
                <Button size="sm" variant={selectedId === ep.id ? 'primary' : 'secondary'} onClick={() => setSelectedId(ep.id)}>
                  {ep.payload ? 'Payload' : 'Inspect'}
                </Button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="font-mono text-xs font-semibold text-ink">{selected.method} {selected.path}</code>
            {selected.payload && (
              <Button size="sm" onClick={() => copyText('payload', payloadText)}>
                {copiedKey === 'payload' ? 'Copied' : 'Copy JSON payload'}
              </Button>
            )}
          </div>
          {selected.payload ? (
            <pre className="max-h-56 overflow-auto rounded border border-line bg-white p-2.5 font-mono text-xs">{payloadText}</pre>
          ) : (
            <pre className="overflow-auto rounded border border-line bg-white p-2.5 font-mono text-xs">GET /api/hermes/webhook/query?resource=properties&amp;q=Sample</pre>
          )}
        </div>

        <div className="space-y-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <Select
              label="Test webhook endpoint (GET /api/hermes/webhook/query)"
              value={testResource}
              onChange={setTestResource}
              options={[
                { value: 'properties', label: 'properties' },
                { value: 'contacts', label: 'contacts' },
                { value: 'projects', label: 'projects' },
                { value: 'deals', label: 'deals' },
              ]}
            />
            <Button disabled={testing} onClick={runTest}>
              {testing ? 'Testing…' : 'Test webhook endpoint'}
            </Button>
          </div>
          <ErrorNotice error={testError} />
          {testResult && (
            <div className="rounded-lg border border-line bg-paper p-2.5">
              <div className="mb-1 text-xs font-medium text-teal">
                200 OK · resource={testResult.resource} · count={testResult.count}
              </div>
              <pre className="max-h-40 overflow-auto font-mono text-xs">
                {JSON.stringify({ resource: testResult.resource, count: testResult.count, records: (testResult.records || []).slice(0, 2) }, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

