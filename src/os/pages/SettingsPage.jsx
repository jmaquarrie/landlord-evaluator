// Everything configurable lives here: custom fields, lists, templates (versioned), rules and
// thresholds (effective-dated), automations, users and access, and the server connection.
import ViewingCosts from '../components/ViewingCosts.jsx';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { ChaserSettings } from './AssistantPage.jsx';
import { Button, Card, Notice, Select, Tag, TextInput, Toggle, cx, FoldingCards, Chip, IconButton, TextButton, DataTable, Input, Picker, Glyph, StarButton, RefreshButton, Info, Heading, BackLink } from '../../components/ui.jsx';
import { settingsGroups, settingsSection } from '../../lib/settingsMenu.js';
import { AREAS, AREA_GROUPS, AREA_IDS } from '../../lib/areas.js';
import { letOnly } from '../../lib/certificates.js';
import { useStore } from '../../state/store.jsx';
import { hashQuery } from '../../router.js';
import { clearFound, showFound } from '../../lib/settingsSearch.js';
import { FIND_AGAIN, SettingsResults, useSettingsSearch } from '../components/SettingsSearch.jsx';
import { api, useLoad } from '../api.js';
import { useAppUrls } from '../appUrls.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import MonthNoteSettings from '../components/MonthNoteSettings.jsx';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';
import { ConnectPanel, ErrorNotice, Loading, PageHeader, SkeletonList, Table, TableHeader } from '../components.jsx';
import { NATIONS, STRATEGIES, dayMonth, todayIso } from '../format.js';
import { LenderPackRules } from './LenderPackPage.jsx';
import { AreaRulesEditor, CalendarSettings, DealStagesEditor } from './PlanningPage.jsx';
import { ViewingChecklistEditor } from './ReviewPage.jsx';
import { ImportSection, LearnedWording, ListSettingCard } from './ImportPage.jsx';
import { PasswordButton } from '../Account.jsx';
import { FieldModal, RECORD_TYPE_LABELS, slugKey } from '../fieldDefs.jsx';
import {
  availableMobileNavItems,
  DEFAULT_MOBILE_NAV,
  MAX_MOBILE_NAV_ITEMS,
  MIN_MOBILE_NAV_ITEMS,
  MOBILE_NAV_BY_ID,
  MOBILE_NAV_CATALOG,
  resolveMobileNavIds,
} from '../../lib/mobileNav.js';

// Sections that live in other pages' files load only when opened, so Settings starts small.
const named = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })));
const FreeAgentSettings = named(() => import('./FreeAgentPage.jsx'), 'FreeAgentSettings');
const PropertyDataSettings = lazy(() => import('./PropertyDataSettings.jsx'));
const ResearchSettings = lazy(() => import('./ResearchSettings.jsx'));
const HermesSettings = named(() => import('./ChatPage.jsx'), 'HermesSettings');
const OnsRentsImport = named(() => import('./AreaPage.jsx'), 'OnsRentsImport');
const StorageSettings = named(() => import('./StorageSettings.jsx'), 'StorageSettings');
const N8nKeySettings = lazy(() => import('../components/N8nKeySettings.jsx'));
const AgentsSettings = lazy(() => import('./AgentsSettings.jsx'));
const WorkflowSettings = named(() => import('./WorkflowSettings.jsx'), 'WorkflowSettings');
const RecipesSettings = lazy(() => import('./RecipesSettings.jsx'));
const AutopilotSettings = lazy(() => import('./AutopilotSettings.jsx'));
const AppearanceSettings = lazy(() => import('./AppearanceSettings.jsx'));
const TwoStepCard = lazy(() => import('../components/TwoStepCard.jsx'));
const ProtectionCard = lazy(() => import('../components/ProtectionCard.jsx'));
const DomainSettings = lazy(() => import('./DomainSettings.jsx'));
const McpSettings = lazy(() => import('./McpSettings.jsx'));
const NotificationSettings = lazy(() => import('./NotificationSettings.jsx'));
const EnhancementsSettings = named(() => import('../Feedback.jsx'), 'EnhancementsSettings');
const EmailSettingsSection = lazy(() => import('./EmailSettings.jsx'));
import { createPasskeyCredential, passkeysSupported } from '../../lib/webauthn.js';
import FormModal, { Fields, More } from '../components/FormModal.jsx';

export default function SettingsPage({ section }) {
  const session = useSession();
  const mine = session.status !== 'ready' || session.isAdmin;
  const active = settingsSection(section, mine);
  const groups = settingsGroups(mine);
  const search = useSettingsSearch();
  const page = useRef(null);
  useEffect(() => {
    let stop;
    const show = () => { stop?.(); stop = null; const wanted = hashQuery(); if (wanted.find) stop = showFound(page.current, wanted); else clearFound(); };
    show();
    window.addEventListener('hashchange', show);
    window.addEventListener(FIND_AGAIN, show);
    return () => { stop?.(); clearFound(); window.removeEventListener('hashchange', show); window.removeEventListener(FIND_AGAIN, show); };
  }, []);
  return (
    <>
      {/* On a phone Settings opens on its headings, and a page goes back to them. On a computer they are the side menu (App.jsx). */}
      {!section && (
        <div className="space-y-3 lg:hidden">
          <Heading as="h1" className="sr-only">Settings</Heading>
          {search.box}
          {search.results ? <Card><SettingsResults results={search.results} query={search.query} active={null} /></Card> : groups.map((g) => (
            <section key={g.label} className="space-y-1.5">
              <Heading as="h2" size="label">{g.label}</Heading>
              <ul className="panel divide-y divide-line overflow-hidden">
                {g.items.map((s) => <li key={s.id}><a href={`#/settings/${s.id}`} className="flex min-h-[48px] items-center gap-2 px-3 text-sm font-medium text-ink hover:bg-paper"><span className="flex-1">{s.label}</span><Glyph name="right" className="text-muted" /></a></li>)}
              </ul>
            </section>
          ))}
        </div>
      )}
      <div className={cx('space-y-3', !section && 'hidden lg:block')}>
        {section && <div className="-mb-2 lg:hidden"><BackLink href="#/settings">All settings</BackLink></div>}
        <PageHeader title={groups.flatMap((g) => g.items).find((s) => s.id === active)?.label || 'Settings'} switcher={false} />
        {/* Outside the Suspense, which takes its own contents away while a page loads. */}
        <div ref={page} className="max-w-5xl">
        <Suspense fallback={<SkeletonList rows={5} />}>
        <div className="min-w-0 space-y-3 sm:space-y-4">
          {active === 'server' ? <><ServerSection />{session.status === 'ready' && session.isAdmin && <><ImportSection /><OnsRentsImport /></>}</> : active === 'appearance' ? <AppearanceSettings>{session.status === 'ready' && <MobileBottomNavSettingsCard />}</AppearanceSettings> : session.status !== 'ready' ? <ConnectPanel /> : (
            <>
              {active === 'account' && <AccountSection />}
              {active === 'notifications' && <NotificationSettings />}
              {active === 'drive' && <StorageSettings />}
              {active === 'fields' && <FieldsSection />}
              {active === 'lists' && <ListsSection />}
              {active === 'templates' && <TemplatesSection />}
              {active === 'rules' && <FoldingCards><RulesSection />{session.isAdmin && <ChaserSettings />}</FoldingCards>}
              {active === 'workflows' && session.isAdmin && <><WorkflowSettings /><N8nKeySettings /><N8nHermesFrameworkCard /></>}
              {active === 'agents' && session.isAdmin && <AgentsSettings />}
              {active === 'recipes' && (
                <RecipesSettings />
              )}
              {active === 'autopilot' && session.isAdmin && <FoldingCards placeholder="Find an autopilot setting"><AutopilotSettings /><AutomationsSection /></FoldingCards>}
              {active === 'users' && <UsersSection />}
              {active === 'mcp' && session.isAdmin && <McpSettings />}
              {active === 'domain' && session.isAdmin && <FoldingCards placeholder="Find a domain setting"><DomainSettings /></FoldingCards>}
              {active === 'freeagent' && <FreeAgentSettings />}
              {active === 'email' && <EmailSettingsSection />}
              {active === 'research' && <FoldingCards placeholder="Find a deal research setting"><ResearchSettings /><PropertyDataSettings /></FoldingCards>}
              {active === 'ai' && <FoldingCards><HermesSettings /><MonthNoteSettings /><AssistantSettingsSection /></FoldingCards>}
              {active === 'calendar' && <><CalendarSettings /><CalendarN8nSyncCard /></>}
              {active === 'enhancements' && session.isAdmin && <EnhancementsSettings />}
            </>
          )}
        </div>
        </Suspense>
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
      <Card title="Profile and security">
        {user ? (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-ink">{user.name}</div>
                <div className="truncate text-xs text-muted">{user.email}</div>
              </div>
              <div className="flex items-center gap-2">
                <Tag tone={session.isAdmin ? 'success' : 'neutral'}>{ROLES[session.role].name}</Tag>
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
      {user && <TwoStepCard />}
      {user && <PasskeysCard />}
      {user && <ActiveSessionsCard />}
    </div>
  );
}

function PasskeysCard() {
  const list = useLoad(() => api.get('/api/auth/passkeys'), 'passkeys');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const supported = passkeysSupported();

  const register = async () => {
    setBusy('add');
    setError(null);
    setMessage('');
    try {
      const options = await api.post('/api/auth/passkeys/register/options', {});
      const credential = await createPasskeyCredential(options);
      await api.post('/api/auth/passkeys/register/verify', {
        credential,
        label: label.trim() || 'My device',
      });
      setLabel('');
      setMessage('Passkey added.');
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  const remove = async (id, name) => {
    if (!await confirmDialog({ title: `Remove passkey "${name}"?`, message: 'You will no longer be able to sign in with it.', confirmLabel: 'Remove', danger: true })) return;
    setBusy(id);
    setError(null);
    try {
      await api.del(`/api/auth/passkeys/${id}`);
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card title="Passkeys (Face ID / Touch ID)" info="Sign in quickly and securely over HTTPS without typing a password.">
      <div className="space-y-3 text-sm">
        <ErrorNotice error={error || list.error} />
        {message && <Notice tone="success">{message}</Notice>}
        {!supported && <Notice tone="warning">This browser does not support passkeys on the current address.</Notice>}
        <div className="flex flex-wrap items-end gap-2">
          <TextInput label="Device name" value={label} onChange={setLabel} placeholder="e.g. iPhone or MacBook" className="w-56" />
          <Button size="sm" disabled={!supported || busy === 'add'} onClick={register}>
            {busy === 'add' ? 'Waiting for device…' : 'Add passkey'}
          </Button>
        </div>
        {(list.data || []).length > 0 && (
          <DataTable>
            <thead><tr><th>Device</th><th>Added</th><th>Last used</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {(list.data || []).map((pk) => (
                <tr key={pk.id}>
                  <td className="font-semibold text-ink">{pk.label}</td>
                  <td className="text-xs text-muted">{dayMonth(pk.created_at)}</td>
                  <td className="text-xs text-muted">{pk.last_used_at ? dayMonth(pk.last_used_at) : 'Never'}</td>
                  <td className="text-right">
                    <Button size="sm" variant="danger" disabled={busy === pk.id} onClick={() => remove(pk.id, pk.label)}>Remove</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </div>
    </Card>
  );
}

function ActiveSessionsCard() {
  const list = useLoad(() => api.get('/api/auth/sessions'), 'auth-sessions');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const sessions = list.data || [];
  const otherCount = sessions.filter((s) => !s.current).length;

  const revokeOne = async (s) => {
    if (!await confirmDialog({
      title: `Sign out ${s.device || 'this device'}?`,
      message: 'That session will immediately lose access and need to sign in again.',
      confirmLabel: 'Sign out',
      danger: true,
    })) return;
    setBusy(s.id);
    setError(null);
    setMessage('');
    try {
      await api.del(`/api/auth/sessions/${encodeURIComponent(s.id)}`);
      setMessage('Device signed out.');
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  const revokeOthers = async () => {
    if (!await confirmDialog({
      title: 'Sign out all other devices?',
      message: 'Only this browser will remain signed in.',
      confirmLabel: 'Sign out others',
      danger: true,
    })) return;
    setBusy('others');
    setError(null);
    setMessage('');
    try {
      const res = await api.post('/api/auth/sessions/revoke-others', {});
      setMessage(res?.revoked ? `Signed out ${res.revoked} other ${res.revoked === 1 ? 'device' : 'devices'}.` : 'No other active devices.');
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card
      title="Active devices"
      info="Browsers and devices currently signed in to your account."
      actions={otherCount > 0 && (
        <Button size="sm" variant="danger" disabled={busy === 'others'} onClick={revokeOthers}>
          {busy === 'others' ? 'Signing out…' : 'Sign out other devices'}
        </Button>
      )}
    >
      <div className="space-y-3 text-sm">
        <ErrorNotice error={error || list.error} onRetry={list.reload} />
        {message && <Notice tone="success">{message}</Notice>}
        {list.loading && !list.data ? <Loading /> : sessions.length === 0 ? (
          <p className="text-xs text-muted">No active sessions found.</p>
        ) : (
          <DataTable>
            <thead><tr><th>Device</th><th>Last active</th><th>IP</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">{s.device || 'Browser'}</span>
                      {s.current && <Tag tone="success">This device</Tag>}
                    </div>
                  </td>
                  <td className="text-xs text-muted">{s.last_seen_at ? dayMonth(s.last_seen_at) : (s.created_at ? dayMonth(s.created_at) : '—')}</td>
                  <td className="text-xs tabular-nums text-muted">{s.ip || '—'}</td>
                  <td className="text-right">
                    {!s.current && (
                      <Button size="sm" variant="danger" disabled={busy === s.id} onClick={() => revokeOne(s)}>
                        Sign out
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </div>
    </Card>
  );
}

function MobileBottomNavSettingsCard() {
  const session = useSession();
  const availableItems = useMemo(
    () => availableMobileNavItems(new Set(MOBILE_NAV_CATALOG.map((item) => item.id).filter(session.canOpen))),
    [session.canOpen],
  );
  const availableIdSet = useMemo(
    () => new Set(availableItems.map((item) => item.id)),
    [availableItems],
  );
  const savedKey = JSON.stringify(session.preferences?.mobileNav || null);
  const [selected, setSelected] = useState(() =>
    resolveMobileNavIds(session.preferences?.mobileNav, availableIdSet),
  );
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    setSelected(
      resolveMobileNavIds(session.preferences?.mobileNav, availableIdSet),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, availableIdSet]);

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
      const defaults = resolveMobileNavIds(DEFAULT_MOBILE_NAV, availableIdSet);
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
    const currentSaved = resolveMobileNavIds(session.preferences?.mobileNav, availableIdSet);
    return currentSaved.length !== selected.length || currentSaved.some((id, idx) => id !== selected[idx]);
  })();

  return (
    <Card
      title="Mobile bottom menu bar"
      info="The menus in the bar at the bottom of your phone. Portfolio stays in reach, and Menu at the end opens every page. Three or four fit best."
      actions={<Tag tone="neutral">{selected.length} / {MAX_MOBILE_NAV_ITEMS} selected</Tag>}
    >
      <div className="space-y-4">
        <ErrorNotice error={error} />
        {status && <Notice tone="success">{status}</Notice>}

        {/* Live miniature preview */}
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Preview</div>
          <div className="panel flex items-stretch overflow-hidden px-1">
            {selected.map((id, idx) => {
              const meta = MOBILE_NAV_BY_ID[id];
              const isFirst = idx === 0;
              return (
                <div
                  key={id}
                  className={cx(
                    'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-2xs font-medium',
                    isFirst ? 'text-ink' : 'text-muted',
                  )}
                >
                  <span className={cx('flex h-5 w-8 items-center justify-center rounded-full text-2xs font-bold', isFirst ? 'bg-paper text-ink' : 'bg-paper text-muted')}>
                    {idx + 1}
                  </span>
                  <span className="max-w-full truncate leading-tight">{meta?.mobileLabel || id}</span>
                </div>
              );
            })}
            {!selected.includes('portfolio') && <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-2xs font-medium text-muted">
              <span className="flex h-5 w-8 items-center justify-center rounded-full bg-paper"><Glyph name="home" /></span>
              <span className="max-w-full truncate leading-tight">Portfolio</span>
            </div>}
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-2xs font-medium text-muted">
              <span className="flex h-5 w-8 items-center justify-center rounded-full bg-paper"><Glyph name="more" /></span>
              <span className="max-w-full truncate leading-tight">Menu</span>
            </div>
          </div>
        </div>

        {/* Ordered list of selected menus */}
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Order on mobile</div>
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper/40">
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
                    <IconButton icon="up" label={`Move ${meta?.label || id} up`} disabled={idx === 0} onClick={() => move(idx, -1)} />
                    <IconButton icon="down" label={`Move ${meta?.label || id} down`} disabled={idx === selected.length - 1} onClick={() => move(idx, 1)} />
                    <IconButton icon="close" label={`Remove ${meta?.label || id} from mobile bar`} disabled={selected.length <= MIN_MOBILE_NAV_ITEMS} onClick={() => toggleItem(id)} tone="danger" />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Available menu chips */}
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">
            Available menus ({selected.length >= MAX_MOBILE_NAV_ITEMS ? 'remove one to add another' : `tap to add up to ${MAX_MOBILE_NAV_ITEMS}`})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {availableItems.map((item) => {
              const active = selected.includes(item.id);
              const disabled = !active && selected.length >= MAX_MOBILE_NAV_ITEMS;
              const onlyOneLeft = active && selected.length <= MIN_MOBILE_NAV_ITEMS;
              return (
                <Chip active={active}
                  key={item.id}
                  disabled={disabled || onlyOneLeft}
                  onClick={() => toggleItem(item.id)}
                >
                  {active && <Glyph name="check" />}
                  <span>{item.label}</span>
                  {item.mobileLabel !== item.label && (
                    <span className="text-2xs">({item.mobileLabel})</span>
                  )}
                </Chip>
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
            <p>Connected to <strong>{server.url === 'same-origin' ? 'this server' : server.url}</strong>{session.me?.user ? <> as <strong>{session.me.user.email}</strong> ({session.isAdmin ? 'owner' : 'member'})</> : ' (automation token)'}.</p>
            <p className="text-muted">Deals and assumptions: {server.status === 'synced' ? `synced ${server.lastSync ? new Date(server.lastSync).toLocaleTimeString('en-GB') : ''}` : server.status === 'error' ? `not synced (${server.error})` : server.status}.</p>
            {!session.me?.usersExist && <OwnerSetup />}
            <div className="flex flex-wrap gap-2 pt-2">
              <Button href="#/settings/account">
                My account
              </Button>
            </div>
          </div>
        </Card>
      )}
      {session.status === 'ready' && session.isAdmin && (
        <Card fold title="Settings file" subtitle="Copy your settings to another server">
          <ErrorNotice error={error} />
          {msg && <Notice tone="success">{msg}</Notice>}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={exportConfig}>Download settings</Button>
            <Button onClick={() => fileRef.current?.click()}>Import settings</Button>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importConfig(e.target.files[0])} />
          </div>
        </Card>
      )}
      {session.status === 'ready' && session.isAdmin && <><ProtectionCard /><ServerWatchCard /></>}
    </>
  );
}

/** The last backup, and an outside service that notices when this server stops. */
function ServerWatchCard() {
  const watch = useLoad(() => api.get('/api/server-watch'), 'server-watch');
  const [url, setUrl] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async (value) => {
    setBusy(true);
    setError(null);
    try { await api.put('/api/server-watch/heartbeat', { url: value }); setUrl(''); await watch.reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  if (watch.loading && !watch.data) return <Loading />;
  if (watch.error) return <ErrorNotice error={watch.error} onRetry={watch.reload} />;
  const { backup, heartbeat } = watch.data;
  const at = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      <Card title="Backups">
        <p className="text-sm">{backup ? <>Last backup finished <strong>{at(backup.at)}</strong>{/^copied/.test(backup.detail) ? ', with a copy kept elsewhere' : ', kept on this server only'}{/plain$/.test(backup.detail) ? '. It isn’t encrypted' : ''}.</> : 'No backup has been recorded yet.'}</p>
        <p className="mt-1 text-xs text-muted">
          <code className="rounded-md bg-paper px-1">scripts/backup.sh</code> makes one and <code className="rounded-md bg-paper px-1">scripts/restore.sh</code> puts one back.
          Run it every night on the server. Today warns you when one is late: choose after how many days in <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/rules">Rules</a>.
        </p>
      </Card>
      <Card title="Warn me if this server stops" info="NectarOS can’t warn you while it is off, so an outside service has to notice.">
        <ErrorNotice error={error} />
        {heartbeat.host ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Tag tone={heartbeat.last ? (heartbeat.last.ok ? 'success' : 'danger') : 'neutral'}>{heartbeat.last ? (heartbeat.last.ok ? 'Working' : 'Not working') : 'Starting'}</Tag>
            <span className="min-w-0 flex-1">{heartbeat.last && !heartbeat.last.ok ? heartbeat.last.problem : `Tells ${heartbeat.host} it is running every ${heartbeat.minutes} minutes`}{heartbeat.last && <span className="block text-xs text-muted">Last tried {at(heartbeat.last.at)}</span>}</span>
            <Button size="sm" disabled={busy} onClick={() => save('')}>Stop</Button>
          </div>
        ) : (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save(url); }}>
            <p className="text-sm text-muted">Make a free check with a service such as healthchecks.io, set to expect a message every {heartbeat.minutes} minutes, and paste its address. It is sent nothing about you or your properties.</p>
            <div className="flex flex-wrap items-end gap-2">
              <TextInput className="min-w-0 flex-1 basis-60" label="Address from the service" type="url" placeholder="https://" value={url} onChange={setUrl} />
              <Button type="submit" variant="primary" disabled={busy || !url.trim()}>Start</Button>
            </div>
          </form>
        )}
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
      <TableHeader title="Custom fields" info="Starred fields show by default"
        actions={session.isAdmin && <Button onClick={() => setEditing({})}>Add field</Button>} />
      <div className="flex flex-wrap gap-1.5 px-3 sm:px-4 pb-4">
        {Object.entries(RECORD_TYPE_LABELS).map(([k, label]) => (
          <Chip active={type === k} key={k} onClick={() => setType(k)}>{label}</Chip>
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
            { key: 'starred', label: 'Starred', render: (d) => (session.isAdmin
              ? <StarButton on={!!d.starred} label={d.starred ? 'Unstar' : 'Star'} onClick={() => toggleStar(d)} />
              : (d.starred ? <Glyph name="star" filled /> : '')) },
            ...(session.isAdmin ? [{
              key: 'act', label: '', align: 'right', render: (d) => (
                <span className="flex justify-end gap-1 whitespace-nowrap">
                  <IconButton icon="up" label="Move up" onClick={() => move(d, -1)} />
                  <IconButton icon="down" label="Move down" onClick={() => move(d, 1)} />
                  <Button size="sm" onClick={() => setEditing(d)}>Edit</Button>
                  <Button size="sm" onClick={() => toggleArchive(d)}>{d.archived ? 'Restore' : 'Archive'}</Button>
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
const plainKey = (key) => { const t = key.replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };
const LIST_LABELS = {
  trades: ['Trades', 'Tag contacts by trade, then filter the contacts table by them.'],
  contact_kinds: ['Contact types', 'The Type column in Contacts.'],
  cost_categories: ['Money categories', 'Categories for money in and out.'],
  entity_colors: ['Entity colours', 'Hex colours offered when you add an entity.'],
  activity_kinds: ['Activity types', 'What you can log on a contact, such as a call or a meeting.'],
  deposit_schemes: ['Deposit schemes', 'Offered on a tenancy.'],
  email_domain_types: ['Email sender types', 'The Type of each domain in Settings › Email.'],
  maintenance_words: ['Maintenance words', 'Emails with these get a Create maintenance task button.'],
};

function ListsSection() {
  const session = useSession();
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const [error, setError] = useState(null);
  if (lists.loading) return <SkeletonList rows={4} />;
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
      <div className="grid items-start gap-3 xl:grid-cols-2">
        {Object.entries(lists.data || {}).map(([key, items]) => (
          <ListEditor key={key} name={key} items={items} canEdit={session.isAdmin} onSave={(next) => save(key, next)} />
        ))}
      </div>
    </>
  );
}

function ListEditor({ name, items, canEdit, onSave }) {
  const [adding, setAdding] = useState('');
  const [editing, setEditing] = useState(false);
  const [label, hint] = LIST_LABELS[name] || [plainKey(name), ''];
  const add = () => {
    const v = adding.trim();
    if (!v || items.includes(v)) return;
    onSave([...items, v]);
    setAdding('');
  };
  return (
    <Card title={label} info={hint || undefined}
      actions={canEdit && <Button size="sm" aria-expanded={editing} aria-label={editing ? `Finish editing ${label}` : `Edit ${label}`} onClick={() => setEditing((v) => !v)}>{editing ? 'Done' : 'Edit'}</Button>}>
      <div className="flex flex-wrap gap-1.5">
        {items.map((it, i) => (
          <span key={it} className={cx('chip border border-line bg-paper/60', editing && 'list-editing')}>
            {name === 'entity_colors' && <span className="h-3 w-3 rounded-full" style={{ background: it }} />}
            {it}
            {canEdit && editing && (
              <>
                <IconButton icon="left" label={`Move ${it} left`}  disabled={i === 0} onClick={() => { const n = [...items]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onSave(n); }} />
                <IconButton icon="close" label={`Remove ${it}`} tone="danger" onClick={async () => { if (!(await confirmDialog({ title: `Remove “${it}”?`, message: 'Records that use it keep it.', confirmLabel: 'Remove', cancelLabel: 'Cancel', danger: true, }))) return; onSave(items.filter((x) => x !== it)); }} />
              </>
            )}
          </span>
        ))}
      </div>
      {canEdit && editing && (
        <form className="mt-2.5 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Input size="sm" aria-label={`Add to ${label}`} value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add…"
            className="w-48 min-w-0" />
          <Button size="sm" type="submit">Add</Button>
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
  if (all.loading) return <SkeletonList rows={4} />;
  const list = all.data || [];
  const latest = Object.values(list.reduce((m, t) => ({ ...m, [t.name]: !m[t.name] || m[t.name].version < t.version ? t : m[t.name] }), {}));
  const current = selected ? list.find((t) => t.id === selected) : latest[0];
  const newTemplate = async () => {
    const name = await promptDialog({ title: 'New template', label: 'Template name', confirmLabel: 'Create template' });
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
          <Chip active={current?.name === t.name} key={t.name} onClick={() => setSelected(t.id)}>
            {t.name}
          </Chip>
        ))}
        {session.isAdmin && <Button size="sm" onClick={newTemplate}>Duplicate template</Button>}
      </div>
      {current && (
        <TemplateEditor key={current.id} template={current} versions={list.filter((t) => t.name === current.name)} canEdit={session.isAdmin}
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
  return (
    <Card
      title={`${template.name}`}
      subtitle={`Version ${template.version}${template.version === latest ? ' (latest)' : ''}`}
      actions={
        <span className="flex items-center gap-2">
          <Picker size="sm" aria-label="Version" value={template.id} onChange={(e) => onPick(e.target.value)} >
            {versions.sort((a, b) => b.version - a.version).map((v) => <option key={v.id} value={v.id}>v{v.version}</option>)}
          </Picker>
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
              <Input aria-label="Stage name" disabled={!editable} className="w-full min-w-0 max-w-xs font-semibold" value={s.name} onChange={(e) => update((n) => { n[si].name = e.target.value; })} />
              <label className="flex items-center gap-1 text-xs text-muted">Expected days
                <Input aria-label="Expected days" disabled={!editable} type="number" className="w-16" value={s.expectedDays ?? ''} onChange={(e) => update((n) => { n[si].expectedDays = Number(e.target.value) || 0; })} />
              </label>
              {editable && <Button size="sm" className="ml-auto" onClick={async () => {
                if (!(await confirmDialog({
                  title: `Remove “${s.name}”?`,
                  message: 'Its tasks go too.',
                  confirmLabel: 'Remove',
                  cancelLabel: 'Cancel',
                  danger: true,
                }))) return;
                update((n) => { n.splice(si, 1); });
              }}>Remove stage</Button>}
            </div>
            <DataTable tight>
              <thead><tr><th>Task</th><th>Who</th><th className="w-20">Days after</th><th>After tasks</th><th>Evidence</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {s.tasks.map((t, ti) => (
                  <tr key={ti}>
                    <td><Input aria-label="Task name" disabled={!editable} className="w-full min-w-0" value={t.name} onChange={(e) => update((n) => { n[si].tasks[ti].name = e.target.value; })} /></td>
                    <td><Input aria-label="Who" disabled={!editable} className="w-full min-w-0" value={t.owner || ''} onChange={(e) => update((n) => { n[si].tasks[ti].owner = e.target.value; })} /></td>
                    <td><Input aria-label="Days after" disabled={!editable} type="number" className="w-full min-w-0" value={t.offsetDays ?? 0} onChange={(e) => update((n) => { n[si].tasks[ti].offsetDays = Number(e.target.value) || 0; })} /></td>
                    <td>
                      <Input aria-label="After tasks" disabled={!editable} list="task-keys" className="w-full min-w-0" value={(t.dependsOn || []).join(', ')}
                        onChange={(e) => update((n) => { n[si].tasks[ti].dependsOn = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); })} />
                    </td>
                    <td><Input aria-label="Evidence" disabled={!editable} className="w-full min-w-0" value={(t.evidence || []).join(', ')} onChange={(e) => update((n) => { n[si].tasks[ti].evidence = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); })} /></td>
                    <td className="text-right">{editable && <IconButton icon="close" label={`Remove ${t.name}`} tone="danger" onClick={() => update((n) => { n[si].tasks.splice(ti, 1); })} />}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            {editable && (
              <div className="border-t border-line px-3 py-2">
                <TextButton onClick={() => update((n) => {
                  const base = 'task';
                  let k = 1;
                  while (allKeys.includes(`${base}-${k}`)) k++;
                  n[si].tasks.push({ key: `${base}-${k}`, name: 'New task', offsetDays: 0, owner: 'You' });
                })}>Add task</TextButton>
              </div>
            )}
          </div>
        ))}
        <datalist id="task-keys">{allKeys.map((k) => <option key={k} value={k} />)}</datalist>
        {editable && <Button onClick={() => update((n) => { n.push({ name: 'New stage', expectedDays: 7, tasks: [] }); })}>Add stage</Button>}
        <p className="text-xs text-muted">"After tasks" uses task keys ({allKeys.slice(0, 4).join(', ')}…). A task is due its "days after" once all of those are due.</p>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Rules and thresholds
const THRESHOLDS = {
  attention_windows: { label: 'What needs attention, and when', info: 'Used by Today, the bell and the weekly review', fields: {
    complianceDays: 'Show certificates due within (days)', complianceAlertDays: 'Alert on certificates due within (days)', taskDays: 'Show tasks due within (days)',
    loanDays: 'Show loan dates within (days)', loanAlertDays: 'Alert on loan dates within (days)', insuranceDays: 'Show insurance renewals within (days)', insuranceAlertDays: 'Alert on insurance renewals within (days)',
    tenancyAlertDays: 'Alert when a fixed term ends within (days)', followUpDays: 'Show contact follow-ups due within (days)', emptyVisitDays: 'Visit an empty property every (days, 0: never)', backupDays: 'Warn when the last backup is older than (days, 0: never)' } },
  daily_brief: { label: 'Daily brief', info: 'What Today shows first. Times and phones are in Settings › Notifications', fields: { items: 'Most things in the brief', urgentDays: 'Urgent when a legal or money deadline is within (days)', notUsefulDays: '“Not useful” lasts (days)', minGainGbp: 'Suggest a change to a property when it gains at least (£)' } },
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
  agent_watch: { label: 'Letting agent watchdog', info: 'What Finance › Agents and invoices asks about', fields: { toleranceGbp: 'Ignore differences up to (£)', statementGraceDays: 'A statement is late this many days after it was due', slowRepairDays: 'A repair is slow after (days)', lowRentPercent: 'A rent is low when this far under local adverts (%)', askAgainDays: 'Remind me if there is no answer after (days)', replyDays: 'Ask for a reply within (days)', newWithinDays: 'Raise problems up to this many days old' } },
  rental_law: { label: 'Rental rules (England)', info: 'Change these only if the law changes', fields: { registerFeeGbp: 'Landlord register fee a year (£)', registerRemindDays: 'Show register deadlines this many days ahead', registerDetailsDays: 'Days to finish a register entry', renewalRemindDays: 'Show the register renewal this many days ahead', rentNoticeMonths: 'Notice for a rent increase (months)', petReplyDays: 'Days to answer a pet request', petExtraDays: 'Extra days after more information' } },
  capture: { label: 'Scans', toggles: ['photosToAi', 'fromEmail'], info: 'Photos and files you add in Inbox › Scans, and certificates that arrive by email', fields: { reminderDaysBefore: 'Suggest a reminder this many days before a deadline', photosToAi: 'Send photos to your AI model (off: only the text the server reads from them)', fromEmail: 'Turn emailed certificates into a scan to check' } },
  maintenance: { label: 'Following repairs', info: 'Quote, go-ahead, chasers, invoice and payment for maintenance projects', fields: { chaseAfterDays: 'Chase the agent after no news for (days, 0: never)', photosNeeded: 'Photos needed before work counts as finished (0: none)', toleranceGbp: 'Invoice and payment may differ by (£)', vatPercent: 'VAT added when a quote is plus VAT (%)' } },
  ai_budget: { label: 'AI spending cap', fields: { monthlyCapGbp: 'Monthly cap (£)', warnAtPercent: 'Warn at (% of cap)' } },
  approvals: { label: 'Approvals', fields: { expireAfterDays: 'Unanswered proposals expire after (days)' } },
  sell_vs_hold: { label: 'Sell or hold', fields: { years: 'Compare over (years)', sellingCostPercent: 'Selling costs (% of price)', houseGrowthPercent: 'House price growth (% a year)', rentGrowthPercent: 'Rent growth (% a year)', alternativeReturnPercent: 'Return on cash if sold (% a year)', cgtBasicPercent: 'CGT basic rate (%)', cgtHigherPercent: 'CGT higher rate (%)', cgtAllowanceGbp: 'CGT allowance per person (£)' } },
  performance: { label: 'Performance', info: 'How Finance › Reports judges your portfolio', fields: { requiredReturnPercent: 'Return you need (% a year)', strongAbovePercent: 'Strong when this far above it, weak when this far below (% points)', voidPercent: 'Allow for empty time (% of rent)',
    ltvLookPercent: 'Borrowing: look at (% of value)', ltvActPercent: 'Borrowing: act above (% of value)', fixLookDays: 'Fixed rate: look when it ends within (days)', fixActDays: 'Fixed rate: act when it ends within (days)', emptyActDays: 'Empty: act after (days)', oldValueMonths: 'A valuation is old after (months)' } },
  property_advice: { label: 'What to do with a property', info: 'When keep, raise rent, refinance, sell or a company is worth suggesting', fields: { newRatePercent: 'Mortgage rate you could get now (%, 0: use the lender stress rate)', minYearlyGainGbp: 'Ignore gains smaller than this a year (£)', closeCallPercent: 'Selling must be ahead by this much (% of the total)', refinanceWindowDays: 'Consider a new mortgage this many days before a fix ends', minMonthsOfBooks: 'Use real costs once the books cover (months)' } },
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
  const extra = Object.keys(settings.data || {}).filter((k) => !['company_costs', 'lender_pack', 'rental_register', 'possession_grounds', 'compliance_rules', 'statement_rules', 'chaser_templates', 'area_rules', 'refurb_history', 'email_logging', 'capital_revenue', 'contact_capture', 'brr_targets', 'deal_stage_meta', 'project_kanban_columns'].includes(k) && !THRESHOLDS[k]);
  return (
    <>
      <ErrorNotice error={error || settings.error} />
      <ComplianceRules rules={settings.data?.compliance_rules || []} canEdit={session.isAdmin} onSave={(v) => save('compliance_rules', v)} />
      <DealStagesEditor />
      <LenderPackRules key={`pack-${JSON.stringify(settings.data?.lender_pack || {})}`} value={settings.data?.lender_pack || {}} rules={settings.data?.compliance_rules || []} canEdit={session.isAdmin} onSave={(v) => save('lender_pack', v)} />
      <BrrTargetsRule key={JSON.stringify(settings.data?.brr_targets || {})} value={settings.data?.brr_targets || {}} canEdit={session.isAdmin} onSave={(v) => save('brr_targets', v)} />
      <ViewingChecklistEditor />
      <ViewingCosts />
      <RefurbHistoryRule key={JSON.stringify(settings.data?.refurb_history || {})} value={settings.data?.refurb_history || {}} canEdit={session.isAdmin} onSave={(v) => save('refurb_history', v)} />
      <AreaRulesEditor key={JSON.stringify(settings.data?.area_rules || [])} rules={settings.data?.area_rules || []} canEdit={session.isAdmin} onSave={(v) => save('area_rules', v)} />
      {Object.entries(THRESHOLDS).map(([key, meta]) => (
        <ThresholdCard key={key} name={key} meta={meta} value={settings.data?.[key] || {}} canEdit={session.isAdmin}
          history={(history.data || []).filter((h) => h.key === key)} onSave={(v, from) => save(key, v, from)} />
      ))}
      {settings.data?.statement_rules && (
        <StatementRules key={JSON.stringify(settings.data.statement_rules)} value={settings.data.statement_rules} canEdit={session.isAdmin} onSave={(v) => save('statement_rules', v)} />
      )}
      <LearnedWording />
      <ListSettingCard key={`cr${JSON.stringify(settings.data?.capital_revenue || {})}`} title="Capital or revenue suggestions" info="How money lines are suggested as capital or revenue"
        value={settings.data?.capital_revenue || {}} canEdit={session.isAdmin} onSave={(v) => save('capital_revenue', v)}
        lists={{ capitalCategories: 'Categories that are always capital', revenueCategories: 'Categories that are always revenue', capitalWords: 'Words that suggest capital (improvements)', revenueWords: 'Words that suggest revenue (repairs, running costs)' }} />
      <ListSettingCard key={`cc${JSON.stringify(settings.data?.company_costs || {})}`} title="Company costs" info="Costs of the business, not of a home, whichever property FreeAgent has them under. They come off your overall return, not a property’s."
        value={settings.data?.company_costs || {}} canEdit={session.isAdmin} onSave={(v) => save('company_costs', v)}
        lists={{ categories: 'Categories that are company costs', words: 'Words in the description that mean a company cost' }} />
      {extra.map((key) => (
        <Card key={key} title={plainKey(key)}><pre tabIndex={0} className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{JSON.stringify(settings.data[key], null, 2)}</pre></Card>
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
    <Card title="BRR targets" info="Benchmark return used in BRR price offer modelling">
      <div className="max-w-xs">
        <TextInput
          label="Target 10-year IRR (%)"
          inputMode="decimal"
          info="Default 20%. Offers meeting or beating this IRR are highlighted on the BRR tab."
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
    <Card title="Refurb prices from past projects" info="Not counted as refurb spend">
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
    <Card title={meta.label} subtitle={history.length > 1 ? `${history.length} dated values` : undefined}>
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.entries(meta.dynamic ? Object.fromEntries(Object.keys(value).map((k) => [k, k])) : meta.fields).map(([k, label]) => (
          meta.toggles?.includes(k)
            ? <Toggle key={k} label={label} checked={form[k] !== false} onChange={(v) => canEdit && setForm({ ...form, [k]: v })} />
            : meta.text?.includes(k)
            ? <TextInput key={k} label={label} disabled={!canEdit} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v })} />
            : <TextInput key={k} label={label} inputMode="decimal" disabled={!canEdit} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v === '' ? null : Number(v.replace(/[^0-9.]/g, '')) })} />
        ))}
        {canEdit && <TextInput label="Applies from (optional)" type="date" info="Blank: applies to all dates" value={from} onChange={setFrom} />}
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
    <Card title="Compliance rules" info="Checks per nation and strategy"
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave(rows)}>Save rules</Button>}>
      <div className="overflow-x-auto">
        <DataTable flush>
          <thead><tr><th>Check</th><th>Every (months)</th><th>Or</th><th>Nations</th><th>Only for</th><th>Waits while empty</th><th>Remind (days before)</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key}>
                <td><Input look="quiet" aria-label="Check name" disabled={!canEdit} value={r.label} onChange={(e) => set(i, { label: e.target.value })} className="w-full" /></td>
                <td><Input aria-label="Interval months" disabled={!canEdit} type="number" value={r.intervalMonths ?? ''} onChange={(e) => set(i, { intervalMonths: e.target.value ? Number(e.target.value) : undefined })} className="w-20" /></td>
                <td className="text-xs text-muted">{r.trigger ? r.trigger.replace(/_/g, ' ') : ''}</td>
                <td>
                  <span className="flex flex-wrap gap-1">
                    {NATIONS.map((n) => {
                      const on = (r.nations || []).includes(n.value);
                      return <Chip active={on} key={n.value} disabled={!canEdit} onClick={() => set(i, { nations: on ? r.nations.filter((x) => x !== n.value) : [...(r.nations || []), n.value] })}>{n.label.split(' ')[0]}</Chip>;
                    })}
                  </span>
                </td>
                <td>
                  <span className="flex flex-wrap gap-1" title="Blank: every property">
                    {STRATEGIES.filter((s) => s.value !== 'other').map((s) => {
                      const on = (r.strategies || []).includes(s.value);
                      return <Chip active={on} key={s.value} disabled={!canEdit} onClick={() => set(i, { strategies: on ? r.strategies.filter((x) => x !== s.value) : [...(r.strategies || []), s.value] })}>{s.value === 'sa' ? 'SA' : s.label.split(' ')[0]}</Chip>;
                    })}
                  </span>
                </td>
                <td><input type="checkbox" className="h-4 w-4 accent-brand" aria-label={`${r.label} waits while the property is empty`} disabled={!canEdit} checked={letOnly(r)} onChange={(e) => set(i, { letOnly: e.target.checked })} /></td>
                <td><Input aria-label="Remind days" disabled={!canEdit} value={(r.remindDays || []).join(', ')} onChange={(e) => set(i, { remindDays: e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => x > 0) })} className="w-28" /></td>
                <td className="text-right">{canEdit && <IconButton icon="close" label={`Remove ${r.label}`} tone="danger" onClick={() => setRows(rows.filter((_, j) => j !== i))} />}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
      {canEdit && (
        <TextButton className="mt-2" onClick={async () => {
          const label = await promptDialog({ title: 'Add a check', label: 'Name of the check', hint: 'For example Legionella risk assessment.', confirmLabel: 'Add check' });
          if (label) setRows((now) => [...now, { key: slugKey(label), label, intervalMonths: 12, nations: ['england'], remindDays: [30] }]);
        }}>Add check</TextButton>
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
  return (
    <Card title="Agent statement wording" info="First match wins"
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave({ ...merged, keywords: rows.filter((r) => r.match.trim()) })}>Save wording</Button>}>
      <div className="overflow-x-auto">
        <DataTable flush>
          <thead><tr><th>If the line contains</th><th>Category</th><th>Money</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><Input aria-label="Phrase" disabled={!canEdit} className="w-full" value={r.match} onChange={(e) => setRow(i, { match: e.target.value.toLowerCase() })} /></td>
                <td>
                  <Picker aria-label="Category" disabled={!canEdit} className="w-full" value={r.category} onChange={(e) => setRow(i, { category: e.target.value })}>
                    {(categories.includes(r.category) ? categories : [r.category, ...categories]).map((c) => <option key={c}>{c}</option>)}
                  </Picker>
                </td>
                <td>
                  <Picker aria-label="Money in or out" disabled={!canEdit} className="w-full" value={r.sign} onChange={(e) => setRow(i, { sign: e.target.value })}>
                    <option value="in">In (to you)</option>
                    <option value="out">Out (taken)</option>
                  </Picker>
                </td>
                <td className="whitespace-nowrap text-right">
                  {canEdit && (
                    <>
                      <IconButton icon="up" label="Move up" onClick={() => move(i, -1)} />
                      <IconButton icon="down" label="Move down" onClick={() => move(i, 1)} />
                      <IconButton icon="close" label={`Remove ${r.match}`} tone="danger" onClick={() => setForm({ ...form, keywords: rows.filter((_, j) => j !== i) })} />
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
      {canEdit && <TextButton className="mt-2" onClick={() => setForm({ ...form, keywords: [{ match: '', category: categories[0] || 'Other', sign: 'out' }, ...rows] })}>Add phrase</TextButton>}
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
    <Card title="Automations and approvals">
      <ErrorNotice error={error || rules.error} />
      {rules.loading ? <Loading /> : (
        <ul className="divide-y divide-line">
          {(rules.data || []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{r.name}</div>
                <div className="text-xs text-muted">When <code>{r.trigger}</code>{Object.keys(r.conditions || {}).length ? ` · ${JSON.stringify(r.conditions)}` : ''} → {r.action?.do?.replace(/_/g, ' ')}</div>
              </div>
              <Toggle label="Ask me first" checked={r.needs_approval} onChange={(v) => session.isAdmin && patch(r, { needs_approval: v })} />
              <Toggle label="Enabled" checked={r.enabled} onChange={(v) => session.isAdmin && patch(r, { enabled: v })} />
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
    <Card title="Sign-in links" info="Email sign-in links, sent by n8n">
      <ErrorNotice error={error} />
      <div className="flex flex-wrap items-end gap-4">
        <Toggle checked={cfg.data?.magicLinks === true} onChange={(v) => save({ magicLinks: v })} label="Allow sign-in links" />
        <Select label="Link works for" value={String(cfg.data?.linkMinutes || 15)} onChange={(v) => save({ linkMinutes: Number(v) })}
          options={[10, 15, 30, 60].map((n) => ({ value: String(n), label: `${n} minutes` }))} />
      </div>
    </Card>
  );
}

const ROLES = {
  owner: { name: 'Owner', what: 'everything, including settings' },
  manager: { name: 'Manager', what: 'works for you in the areas you choose' },
  member: { name: 'Member', what: 'only chosen entities' },
};
function accessOf(u, entityById) {
  if (u.role === 'owner') return 'Everything';
  if (u.role === 'manager') return u.areas.length === AREA_IDS.length ? 'Every area' : AREAS.filter((a) => u.areas.includes(a.id)).map((a) => a.label).join(', ') || 'Nothing yet';
  return u.access.map((a) => `${entityById[a.entity_id]?.name ?? '?'} (${a.level})`).join(', ') || 'Nothing yet';
}

function UsersSection() {
  const session = useSession();
  const users = useLoad(() => (session.isAdmin ? api.get('/api/users') : Promise.resolve([])), 'users');
  const [editing, setEditing] = useState(null);
  if (!session.isAdmin) return <Notice>Only an owner can manage who has access.</Notice>;
  return (
    <>
    <SignInLinksCard />
    <Card padded={false}>
      <TableHeader title="People and access"
        actions={<Button onClick={() => setEditing({})}>New person</Button>} />
      <div className="px-3 sm:px-4"><ErrorNotice error={users.error} /></div>
      {!session.me?.usersExist && <div className="px-3 sm:px-4 pb-4"><Notice tone="warning">Create the owner account first (sign-in screen) before adding others.</Notice></div>}
      {users.loading ? <Loading /> : (
        <Table rows={users.data} onRowClick={setEditing} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No accounts yet.</p>}
          columns={[
            { key: 'name', label: 'Name', render: (u) => <div><div className="font-medium">{u.name}</div><div className="text-xs text-muted">{u.email}</div></div> },
            { key: 'role', label: 'Role', render: (u) => <Tag tone={u.role === 'owner' ? 'success' : 'neutral'}>{ROLES[u.role].name}</Tag> },
            { key: 'access', label: 'Access', render: (u) => accessOf(u, session.entityById) },
            { key: 'two_step', label: 'Two-step', render: (u) => <Tag tone={u.two_step ? 'success' : 'neutral'}>{u.two_step ? 'On' : 'Off'}</Tag> },
            { key: 'disabled', label: '', render: (u) => (u.disabled ? <Tag tone="danger">disabled</Tag> : '') },
          ]} />
      )}
      {editing && <UserModal user={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); users.reload(); window.dispatchEvent(new Event('nectar:accounts')); }} />}
    </Card>
    </>
  );
}

/** What a manager works in. On means they can see it and change it, for every owner's records. */
function AreaSwitches({ areas, onChange }) {
  const all = areas.length === AREA_IDS.length;
  return (
    <fieldset>
      <div className="mb-3 flex items-center justify-between gap-3">
        <legend className="contents"><span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">What they can see and change
          <Info>Anything off is hidden from their menus, search, alerts and Today, and the server refuses it. Names of owners, properties and contacts still show as labels. Settings, people, History, Chat, Search documents, n8n and Agents are never included.</Info></span></legend>
        <TextButton onClick={() => onChange(all ? [] : AREA_IDS)}>{all ? 'Switch all off' : 'Switch all on'}</TextButton>
      </div>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {AREA_GROUPS.map((g) => (
          <div key={g.label} className="space-y-2">
            <Heading as="h3" size="label">{g.label}</Heading>
            {g.areas.map((a) => (
              <Toggle key={a.id} label={a.label} hint={a.hint} checked={areas.includes(a.id)}
                onChange={(on) => onChange(AREA_IDS.filter((id) => (id === a.id ? on : areas.includes(id))))} />
            ))}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

function UserModal({ user, onClose, onSaved }) {
  const session = useSession();
  const [form, setForm] = useState({
    name: user?.name || '', email: user?.email || '', password: '', role: user?.role || 'manager', areas: user?.areas || [], disabled: !!user?.disabled, can_change_owner: !!user?.can_change_owner,
    access: Object.fromEntries((user?.access || []).map((a) => [a.entity_id, a.level])),
  });
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    const access = Object.entries(form.access).filter(([, l]) => l).map(([entity_id, level]) => ({ entity_id, level }));
    try {
      if (user) {
        await api.patch(`/api/users/${user.id}`, { name: form.name, role: form.role, areas: form.areas, can_change_owner: form.can_change_owner, disabled: form.disabled, access, ...(form.password ? { password: form.password } : {}) });
      } else {
        await api.post('/api/users', { name: form.name, email: form.email, password: form.password, role: form.role, areas: form.areas, can_change_owner: form.can_change_owner, access });
      }
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const remove = async () => {
    if (!(await confirmDialog({
      title: `Delete ${user.name}’s account?`,
      message: 'They can no longer sign in. What they changed stays in the audit log.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    try {
      await api.del(`/api/users/${user.id}`);
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const resetTwoStep = async () => {
    if (!(await confirmDialog({
      title: 'Turn off two-step sign-in?',
      message: `${user.name} will be able to sign in with just a password. Do this only if you know it is them asking and they have lost their phone.`,
      confirmLabel: 'Turn off', cancelLabel: 'Cancel', danger: true,
    }))) return;
    try {
      await api.del(`/api/users/${user.id}/two-step`);
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const box = (key) => ({ value: form[key], onChange: (v) => set({ [key]: v }) });
  return (
    <FormModal wide={form.role !== 'owner'} title={user ? `Edit ${user.name}` : 'New person'} onClose={onClose} save={save} error={error}
      needs={[!form.name && 'a name', !user && !form.email && 'an email address', !user && !form.password && 'a password']}
      left={user && <Button variant="danger" onClick={remove}>Delete</Button>}>
      <Fields>
        <TextInput label="Name" {...box('name')} />
        <TextInput label="Email" type="email" disabled={!!user} {...box('email')} />
        {!user && <TextInput label="First password" type="password" hint="At least 10 characters. They can change it later." {...box('password')} autoComplete="new-password" />}
        <Select label="Role" {...box('role')} options={['manager', 'member', 'owner'].map((r) => ({ value: r, label: `${ROLES[r].name}: ${ROLES[r].what}` }))} />
      </Fields>
      {form.role === 'manager' && <AreaSwitches areas={form.areas} onChange={(areas) => set({ areas })} />}
      {form.role === 'member' && (
        <div>
          <Heading size="label" info="Contacts are shared with every member. Email, calls, deals and settings are not.">Whose records they can see</Heading>
          <ul className="mt-1 divide-y divide-line">
            {session.entities.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm font-medium">{e.name}</span>
                <Picker aria-label={`Access to ${e.name}`} value={form.access[e.id] || ''} onChange={(ev) => set({ access: { ...form.access, [e.id]: ev.target.value } })} >
                  <option value="">No access</option>
                  <option value="read">Can view</option>
                  <option value="write">Can edit</option>
                </Picker>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(user || form.role !== 'owner') && (
        <More name="account" hint={user ? 'New password, two-step sign-in, blocking' : 'Changing record owners'} values={[form.can_change_owner, form.disabled]}>
          {user && <TextInput label="New password" type="password" hint="At least 10 characters. Leave blank to keep theirs." {...box('password')} autoComplete="new-password" />}
          {user?.two_step && user.id !== session.me?.user?.id && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>Two-step sign-in is on.</span><Button size="sm" onClick={resetTwoStep}>Lost their phone</Button></div>
          )}
          {form.role !== 'owner' && <Toggle label="Can change who owns a record" info="Off, what they add is theirs and they can’t give a record to someone else" checked={form.can_change_owner} onChange={(v) => set({ can_change_owner: v })} />}
          {user && <Toggle label="Block sign-in" info="Signs them out straight away" checked={form.disabled} onChange={(v) => set({ disabled: v })} />}
        </More>
      )}
    </FormModal>
  );
}

// ---------------------------------------------------------------- Default agent by function (F-37 & F-41)

const AGENT_FUNCTIONS = [
  { key: 'chat', label: 'Assistant Chat', hint: 'Chat conversations and the Ask button' },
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
  { key: 'month_note', label: 'Month so far', hint: 'Write the few lines beside the greeting on Today' },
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
    if (!session.isAdmin) return;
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
        group: 'Your agents',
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
        ? 'Saved agent'
        : currentValue.split('::').slice(1).join('::') || currentValue;
      base.push({ value: currentValue, label: fallbackLabel });
    }
    return base;
  };

  const workshopCount = agents.filter((a) => a.isWorkshop || String(a.id || '').startsWith('workshop::')).length;

  return (
    <Card
      title="AI agents by function"
      info="Choose one of your agents, or a Hermes one, for each part of NectarOS. Leave blank to use the default."
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" href="#/settings/agents">
            Agents ({workshopCount})
          </Button>
          <RefreshButton label="Refresh agents" busy={agentsLoad.loading} onClick={agentsLoad.reload} />
        </div>
      }
    >
      <ErrorNotice error={error || settings.error} />
      {msg && <div className="mb-3"><Notice tone="success">{msg}</Notice></div>}
      {!agentsLoad.loading && agents.length === 0 && (
        <div className="mb-3">
          <Notice tone="warning">
            No agents loaded yet. Connect a Hermes server above or build custom agents in <a href="#/settings/agents" className="font-semibold underline">Agents</a>.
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
                disabled={!session.isAdmin || saving}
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
    if (!session.isAdmin) return;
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
    <>
      <AgentDefaultsCard />
      <ErrorNotice error={budget.error || settings.error} onRetry={budget.reload} />
      {b && (
        <Card
          title={`AI spend, ${new Date(`${b.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`}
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
                <div className={cx('h-full rounded-full', b.over ? 'bg-rose-600' : b.warn ? 'bg-amber-500' : 'bg-emerald-600')} style={{ width: `${Math.min(100, b.usedPercent)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted">
                {b.usedPercent}% used{b.over ? ': paid models are paused until next month or a higher cap' : b.warn ? ': nearly at the cap' : ''}.
              </p>
            </div>
          )}

          <form onSubmit={saveCap} className="mt-4 grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <TextInput
              className="min-w-0"
              label="Monthly cap (£, 0 for no cap)"
              inputMode="decimal"
              disabled={!session.isAdmin || capSaving}
              value={capInput}
              onChange={setCapInput}
            />
            <TextInput
              className="min-w-0"
              label="Warn at (% of cap)"
              inputMode="decimal"
              disabled={!session.isAdmin || capSaving}
              value={warnInput}
              onChange={setWarnInput}
            />
            <Button type="submit" variant="primary" className="w-full sm:w-auto" disabled={!session.isAdmin || capSaving}>
              {capSaving ? 'Saving…' : 'Save cap'}
            </Button>
          </form>
          {capError && <div className="mt-2"><ErrorNotice error={capError} /></div>}
          {capMsg && <div className="mt-2"><Notice tone="success">{capMsg}</Notice></div>}

          {b.byJob.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <DataTable flush className="min-w-[420px]">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Model</th>
                    <th className="text-right">Calls</th>
                    <th className="text-right">Tokens</th>
                    <th className="text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {b.byJob.map((r) => (
                    <tr key={`${r.job}${r.model}`}>
                      <td>{r.job}</td>
                      <td>{r.model || '—'}</td>
                      <td className="text-right tabular-nums">{r.calls}</td>
                      <td className="text-right tabular-nums">{(r.prompt_tokens + r.completion_tokens).toLocaleString('en-GB')}</td>
                      <td className="text-right tabular-nums">{gbp2(r.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
        </Card>
      )}

      <ModelCostsCard
        savedCosts={settings.data?.model_costs || {}}
        budgetData={b}
        canEdit={session.isAdmin}
        onSaved={() => { settings.reload(); budget.reload(); }}
      />

      <Card title="Connections" info="Set in the .env file on the machine NectarOS runs on. The name to set is in brackets">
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

      <Card title="Approval history" padded={false}>
        <Table rows={history.data || []} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing yet.</p>}
          columns={[
            { key: 'title', label: 'What', render: (a) => <div><div className="font-medium">{a.title}</div><div className="text-xs text-muted">{KIND_LABEL[a.kind] || a.kind} · from {a.requested_by} · run by {a.executor}</div></div> },
            { key: 'created_at', label: 'Asked', render: (a) => whenIso(a.created_at) },
            { key: 'status', label: 'Status', render: (a) => <Tag tone={{ pending: 'warning', approved: 'accent', done: 'success', rejected: 'neutral', failed: 'danger', expired: 'neutral', withdrawn: 'neutral' }[a.status]}>{a.status}</Tag> },
            { key: 'decided_by', label: 'Decided', render: (a) => (a.decided_by ? `${a.decided_by}, ${whenIso(a.decided_at)}` : '—') },
          ]} />
      </Card>
    </>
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
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };


  return (
    <Card
      title="Model token costs"
      info="Cost per 1M input and output tokens (£ or $), synced from Hermes and AI logs"
      actions={
        <div className="flex flex-wrap gap-2">
          <RefreshButton busy={hermesModels.loading} onClick={hermesModels.reload} />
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
              <Input
                aria-label="Model"
                className="w-full min-w-0"
                disabled={!canEdit}
                value={r.model}
                placeholder="Model name"
                onChange={(e) => setRow(i, { model: e.target.value })}
              />
              {canEdit && (
                <TextButton tone="muted" className="shrink-0" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
                  Remove
                </TextButton>
              )}
            </div>
            {r.source && <div className="text-2xs text-muted">Source: {r.source}</div>}
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs text-muted">
                Currency
                <Picker
                  aria-label="Currency"
                  disabled={!canEdit}
                  className="w-full min-w-0 mt-1"
                  value={r.currency}
                  onChange={(e) => setRow(i, { currency: e.target.value })}
                >
                  <option value="GBP">£ GBP</option>
                  <option value="USD">$ USD</option>
                </Picker>
              </label>
              <label className="text-xs text-muted">
                In (/1M)
                <Input
                  aria-label="Input cost per 1M tokens"
                  inputMode="decimal"
                  disabled={!canEdit}
                  className="w-full min-w-0 mt-1 tabular-nums"
                  value={r.in}
                  onChange={(e) => setRow(i, { in: e.target.value })}
                />
              </label>
              <label className="text-xs text-muted">
                Out (/1M)
                <Input
                  aria-label="Output cost per 1M tokens"
                  inputMode="decimal"
                  disabled={!canEdit}
                  className="w-full min-w-0 mt-1 tabular-nums"
                  value={r.out}
                  onChange={(e) => setRow(i, { out: e.target.value })}
                />
              </label>
            </div>
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <DataTable flush>
          <thead>
            <tr>
              <th>Model</th>
              <th>Source</th>
              <th className="w-24">Currency</th>
              <th className="w-28">Input (/1M)</th>
              <th className="w-28">Output (/1M)</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <Input aria-label="Model" disabled={!canEdit} className="w-full min-w-0" value={r.model} onChange={(e) => setRow(i, { model: e.target.value })} />
                </td>
                <td className="text-xs text-muted whitespace-nowrap">{r.source || 'Custom'}</td>
                <td>
                  <Picker aria-label="Currency" disabled={!canEdit} className="w-full min-w-0" value={r.currency} onChange={(e) => setRow(i, { currency: e.target.value })}>
                    <option value="GBP">£ GBP</option>
                    <option value="USD">$ USD</option>
                  </Picker>
                </td>
                <td>
                  <Input aria-label="Input cost per 1M tokens" inputMode="decimal" disabled={!canEdit} className="w-full min-w-0 tabular-nums" value={r.in} onChange={(e) => setRow(i, { in: e.target.value })} />
                </td>
                <td>
                  <Input aria-label="Output cost per 1M tokens" inputMode="decimal" disabled={!canEdit} className="w-full min-w-0 tabular-nums" value={r.out} onChange={(e) => setRow(i, { out: e.target.value })} />
                </td>
                <td className="text-right">
                  {canEdit && (
                    <TextButton tone="muted" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
                      Remove
                    </TextButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>

      {canEdit && (
        <TextButton className="mt-3"
          onClick={() => setRows((r) => [...r, { model: '', in: '0', out: '0', currency: 'GBP', source: 'Custom' }])}
        >
          Add model
        </TextButton>
      )}
    </Card>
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
  const appUrls = useAppUrls();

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

  const canEdit = session.isAdmin;
  const syncPayloadUrl = `${appUrls.machine}/api/calendar/sync-payload`;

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
    <>
    <Card
      title="n8n work calendar sync"
      info="Push scheduled viewings and open project tasks to your work calendar via n8n"
      actions={
        canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={saving || syncing} onClick={syncNow}>
              {syncing ? 'Sending…' : 'Send now'}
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
          info="Where your viewings and tasks are sent when you press Send now"
        />
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Toggle
            label="Sync viewings"
            checked={form.syncViewings}
            onChange={(syncViewings) => { if (canEdit) { setForm({ ...form, syncViewings }); setMsg(null); } }}
          />
          <Toggle label="Sync owner-approved recipe bookings" checked={form.syncBookings}
            onChange={syncBookings => {if (canEdit) setForm({...form,syncBookings});}} />
          <Toggle
            label="Sync tasks"
            checked={form.syncTasks}
            onChange={(syncTasks) => { if (canEdit) { setForm({ ...form, syncTasks }); setMsg(null); } }}
          />
        </div>
      </div>
    </Card>
    <Card fold title="Let n8n collect the calendar" subtitle="For a workflow that reads from NectarOS on a schedule">
      <div>
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <code className="panel-inset min-w-0 flex-1 break-all px-2.5 py-1.5 font-mono text-xs">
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
            Import <code className="rounded-md bg-surface px-1 py-0.5 text-ink">connectors/hermes-workshop/n8n-calendar-sync.json</code> into n8n to pull from{' '}
            <code className="rounded-md bg-surface px-1 py-0.5 text-ink">GET /api/calendar/sync-payload</code> on a schedule or receive pushes from{' '}
            <code className="rounded-md bg-surface px-1 py-0.5 text-ink">POST /api/calendar/n8n-sync</code>.
          </p>
        </div>
      </div>
    </Card>
    </>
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
      fold
      title="Connecting other programs"
      subtitle="Addresses, headers and examples for n8n and Hermes"
      info="Connect n8n workflows directly to Hermes agents and NectarOS records"
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-lg border border-line bg-paper/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">Required headers</span>
            <Button size="sm" onClick={() => copyText('headers', headersSnippet)}>
              {copiedKey === 'headers' ? 'Copied' : 'Copy headers'}
            </Button>
          </div>
          <pre tabIndex={0} className="panel-inset mt-2 overflow-x-auto px-2.5 py-2 font-mono text-xs">{headersSnippet}</pre>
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
                <Chip active={selectedId === ep.id} onClick={() => setSelectedId(ep.id)}>
                  {ep.payload ? 'Payload' : 'Inspect'}
                </Chip>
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
            <pre tabIndex={0} className="panel-inset max-h-56 overflow-auto p-2.5 font-mono text-xs">{payloadText}</pre>
          ) : (
            <pre tabIndex={0} className="panel-inset overflow-auto p-2.5 font-mono text-xs">GET /api/hermes/webhook/query?resource=properties&amp;q=Sample</pre>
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
              <div className="mb-1 text-xs font-medium text-brand">
                200 OK · resource={testResult.resource} · count={testResult.count}
              </div>
              <pre tabIndex={0} className="max-h-40 overflow-auto font-mono text-xs">
                {JSON.stringify({ resource: testResult.resource, count: testResult.count, records: (testResult.records || []).slice(0, 2) }, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

