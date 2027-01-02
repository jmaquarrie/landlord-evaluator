import { agentChoice } from '../../lib/agentChoice.js';
import { useComputer } from '../../lib/phone.js';
import { useUnsavedGuard } from '../../lib/useUnsavedGuard.js';
import SettingsHome, { WorkspaceLinks } from './SettingsHome.jsx';
import { useSharedSettings, saveSetting } from '../settingsData.js';
import { syncCalendar } from '../calendarSync.js';
// Everything configurable lives here: custom fields, lists, templates (versioned), rules and
// thresholds (effective-dated), automations, users and access, and the server connection.
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, FigureRow, Notice, Select, Stat, Tag, TextInput, Toggle, cx, FoldingCards, Chip, IconButton, TextButton, DataTable, Input, Picker, Glyph, StarButton, RefreshButton, Info, Heading, BackLink } from '../../components/ui.jsx';
import { settingsGroups, settingsNavigation, settingsSection } from '../../lib/settingsMenu.js';
import { AREAS, AREA_GROUPS, AREA_IDS } from '../../lib/areas.js';
import { useStore } from '../../state/store.jsx';
import { hashQuery } from '../../router.js';
import { clearFound, showFound } from '../../lib/settingsSearch.js';
import { FIND_AGAIN, SettingsResults, useSettingsSearch } from '../components/SettingsSearch.jsx';
import { api, useLoad } from '../api.js';
import { useAppUrls } from '../appUrls.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';
import { plainKey } from '../../lib/plainKey.js';
import { ConnectPanel, ErrorNotice, Loading, PageHeader, SkeletonList, Table, TableHeader } from '../components.jsx';
import { dayMonth, todayIso } from '../format.js';
import { PasswordButton } from '../Account.jsx';
import { FieldModal, RECORD_TYPE_LABELS } from '../fieldDefs.jsx';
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
const CalendarSettings = named(() => import('./PlanningPage.jsx'), 'CalendarSettings');
const ImportSection = named(() => import('./ImportPage.jsx'), 'ImportSection');
const RecordSummarySettings = lazy(() => import('../components/RecordSummarySettings.jsx'));
const PortfolioRules = named(() => import('./Rules.jsx'), 'PortfolioRules');
const DealRules = named(() => import('./Rules.jsx'), 'DealRules');
const WorkRules = named(() => import('./Rules.jsx'), 'WorkRules');
const InvoiceSettings = named(() => import('../components/InvoiceSender.jsx'), 'InvoiceSettings');
const FinanceRules = named(() => import('./Rules.jsx'), 'FinanceRules');
const AlertRules = named(() => import('./Rules.jsx'), 'AlertRules');
const ContactRules = named(() => import('./Rules.jsx'), 'ContactRules');
const ApprovalRules = named(() => import('./Rules.jsx'), 'ApprovalRules');
const ScanRules = named(() => import('./Rules.jsx'), 'ScanRules');
const OtherSettings = named(() => import('./Rules.jsx'), 'OtherSettings');
const FreeAgentSettings = named(() => import('./FreeAgentPage.jsx'), 'FreeAgentSettings');
const PropertyDataSettings = lazy(() => import('./PropertyDataSettings.jsx'));
const ResearchSettings = lazy(() => import('./ResearchSettings.jsx'));
const HermesSettings = named(() => import('./ChatPage.jsx'), 'HermesSettings');
const MaestroSettingsCard = lazy(() => import('../components/MaestroSettingsCard.jsx'));
const OnsRentsImport = named(() => import('./AreaPage.jsx'), 'OnsRentsImport');
const StorageSettings = named(() => import('./StorageSettings.jsx'), 'StorageSettings');
const UploadLinksCard = lazy(() => import('../components/UploadLinksCard.jsx'));
const N8nKeySettings = lazy(() => import('../components/N8nKeySettings.jsx'));
const ConnectionsSettings = lazy(() => import('./ConnectionsSettings.jsx'));
const WhatsappSetup = lazy(() => import('./WhatsappPage.jsx').then(m=>({default:m.WhatsappSetup})));
const WorkflowSettings = named(() => import('./WorkflowSettings.jsx'), 'WorkflowSettings');
const RecipeSafety = named(() => import('./RecipesSettings.jsx'), 'RecipeSafety');
const RecipesSettings = lazy(() => import('./RecipesSettings.jsx'));
const AutopilotSettings = lazy(() => import('./AutopilotSettings.jsx'));
const AppearanceSettings = lazy(() => import('./AppearanceSettings.jsx'));
const TwoStepCard = lazy(() => import('../components/TwoStepCard.jsx'));
const ProtectionCard = lazy(() => import('../components/ProtectionCard.jsx'));
const DomainSettings = lazy(() => import('./DomainSettings.jsx'));
const SendingSettings = lazy(() => import('./SendingSettings.jsx'));
const McpSettings = lazy(() => import('./McpSettings.jsx'));
const NotificationSettings = lazy(() => import('./NotificationSettings.jsx'));
const EnhancementsSettings = named(() => import('../Feedback.jsx'), 'EnhancementsSettings');
const EmailSettingsSection = lazy(() => import('./EmailSettings.jsx'));
import { createPasskeyCredential, passkeysSupported } from '../../lib/webauthn.js';
import FormModal, { Fields, More } from '../components/FormModal.jsx';

export default function SettingsPage({ section }) {
  const session = useSession();
  const computer = useComputer();
  const mine = session.status !== 'ready' || session.isAdmin;
  const active = !section && session.isAdmin ? 'overview' : settingsSection(section, mine);
  useEffect(() => {
    const {card} = hashQuery();
    if (!card || !session.isAdmin) return;
    const moved = {
      'Global kill switch': ['sending','Pause all recipes'],
      'Global safety limits': ['sending','Recipe safety limits'],
      'Call triage rules': ['recipes','Incoming call handling'],
      'How agents handle calls': ['recipes','Guidance for AI calls'],
      'AI spending cap': ['usage',card],
      'Model token costs': ['usage','AI pricing'],
      'Switches on the server': ['health','Server diagnostics'],
      'Background jobs': ['health',card],
    }[card];
    if (card === 'Approval history') window.location.replace('#/history?approvals=1');
    else if (Array.isArray(moved) && (active !== moved[0] || card !== moved[1]))
      window.location.replace('#/settings/'+moved[0]+'?'+new URLSearchParams({...hashQuery(),card:moved[1]}));
  }, [active,session.isAdmin,hashQuery().card]);
  const groups = settingsGroups(mine);
  const search = useSettingsSearch();
  const page = useRef(null);
  useEffect(() => {
    let stop;
    const show = () => { stop?.(); stop = null; const wanted = hashQuery(); if (wanted.find || wanted.card) stop = showFound(page.current, wanted); else clearFound(); };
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
          {search.results ? <Card><SettingsResults results={search.results} query={search.query} active={null} /></Card> : settingsNavigation(mine).map((g) => (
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
          {session.isAdmin && <WorkspaceLinks active={active} />}
          {active === 'server' ? <><ServerSection />{session.status === 'ready' && session.isAdmin && <><ImportSection /><OnsRentsImport /><OtherSettings /></>}</> : active === 'appearance' ? <AppearanceSettings>{session.status === 'ready' && <MobileBottomNavSettingsCard />}</AppearanceSettings> : session.status !== 'ready' ? <ConnectPanel /> : (
            <>
              {active === 'overview' && computer && <SettingsHome />}
              {active === 'health' && <><AutopilotSettings jobsOnly /><ServerDiagnostics /></>}
              {active === 'usage' && <AssistantSettingsSection />}
              {active === 'account' && <AccountSection />}
              {active === 'notifications' && <><NotificationSettings />{session.isAdmin && <FoldingCards search={false}><AlertRules /></FoldingCards>}</>}
              {active === 'drive' && <><StorageSettings /><FoldingCards search={false}><UploadLinksCard /><ScanRules /></FoldingCards></>}
              {active === 'fields' && <><FieldsSection /><FoldingCards search={false}><ContactRules /></FoldingCards></>}
              {active === 'lists' && <ListsSection />}
              {active === 'templates' && <TemplatesSection />}
              {active === 'portfolio' && <FoldingCards><PortfolioRules /></FoldingCards>}
              {active === 'deals' && <FoldingCards><ResearchSettings /><PropertyDataSettings /><DealRules /></FoldingCards>}
              {active === 'work' && <FoldingCards search={false}><WorkRules /></FoldingCards>}
              {active === 'finance' && <FoldingCards placeholder="Find a finance or FreeAgent setting"><FreeAgentSettings /><InvoiceSettings /><FinanceRules /></FoldingCards>}
              {active === 'workflows' && session.isAdmin && <><WorkflowSettings /><N8nKeySettings /><N8nHermesFrameworkCard /></>}

              {active === 'recipes' && (
                <><RecipesSettings />{session.isAdmin && <WhatsappSetup />}</>
              )}
              {active === 'sending' && <><RecipeSafety /><SendingSettings /><FoldingCards search={false}><ApprovalRules /></FoldingCards></>}
              {active === 'autopilot' && session.isAdmin && <FoldingCards placeholder="Find an autopilot setting"><AutopilotSettings /><AutomationsSection /></FoldingCards>}
              {active === 'users' && <UsersSection />}
              {active === 'mcp' && session.isAdmin && <McpSettings />}
              {active === 'domain' && session.isAdmin && <FoldingCards placeholder="Find a domain setting"><DomainSettings /></FoldingCards>}
              {active === 'connections' && session.isAdmin && <ConnectionsSettings />}
              {active === 'email' && <EmailSettingsSection />}
              {active === 'ai' && <MaestroWorkspace />}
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
          <TextInput label="Device name" value={label} onChange={setLabel} placeholder="e.g. iPhone or MacBook" className="w-full sm:w-56" />
          <Button disabled={!supported || busy === 'add'} onClick={register}>
            {busy === 'add' ? 'Waiting for device…' : 'Add passkey'}
          </Button>
        </div>
        {(list.data || []).length > 0 && (
          <div className="overflow-x-auto">
            <DataTable>
              <thead><tr><th>Device</th><th>Added</th><th>Last used</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {(list.data || []).map((pk) => (
                  <tr key={pk.id}>
                    <td className="font-semibold text-ink">{pk.label}</td>
                    <td className="text-xs text-muted">{dayMonth(pk.created_at)}</td>
                    <td className="text-xs text-muted">{pk.last_used_at ? dayMonth(pk.last_used_at) : 'Never'}</td>
                    <td className="text-right">
                      <Button variant="danger" disabled={busy === pk.id} onClick={() => remove(pk.id, pk.label)}>Remove</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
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
        <Button variant="danger" disabled={busy === 'others'} onClick={revokeOthers}>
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
                      <Button variant="danger" disabled={busy === s.id} onClick={() => revokeOne(s)}>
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
                  <span className={cx('flex h-5 w-8 items-center justify-center rounded-full text-2xs font-semibold', isFirst ? 'bg-paper text-ink' : 'bg-paper text-muted')}>
                    {idx + 1}
                  </span>
                  <span className="max-w-full truncate leading-tight">{meta?.mobileLabel || id}</span>
                </div>
              );
            })}
            {!selected.includes('portfolio') && selected.length < MAX_MOBILE_NAV_ITEMS && <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-2xs font-medium text-muted">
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
      <Card title="Backups" info="scripts/backup.sh makes a backup and scripts/restore.sh puts one back. Run it every night on the server.">
        <p className="text-sm">{backup ? <>Last backup finished <strong>{at(backup.at)}</strong>{/^copied/.test(backup.detail) ? ', with a copy kept elsewhere' : ', kept on this server only'}{/plain$/.test(backup.detail) ? '. It isn’t encrypted' : ''}.</> : 'No backup has been recorded yet.'}</p>
        <p className="mt-1 text-xs text-muted">
          Today warns you when one is late: choose after how many days in <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/notifications">Settings › Notifications</a>.
        </p>
      </Card>
      <Card title="Warn me if this server stops" info="NectarOS can’t warn you while it is off, so an outside service has to notice.">
        <ErrorNotice error={error} />
        {heartbeat.host ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Tag tone={heartbeat.last ? (heartbeat.last.ok ? 'success' : 'danger') : 'neutral'}>{heartbeat.last ? (heartbeat.last.ok ? 'Working' : 'Not working') : 'Starting'}</Tag>
            <span className="min-w-0 flex-1">{heartbeat.last && !heartbeat.last.ok ? heartbeat.last.problem : `Tells ${heartbeat.host} it is running every ${heartbeat.minutes} minutes`}{heartbeat.last && <span className="block text-xs text-muted">Last tried {at(heartbeat.last.at)}</span>}</span>
            <Button disabled={busy} onClick={() => save('')}>Stop</Button>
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
                  <Button onClick={() => setEditing(d)}>Edit</Button>
                  <Button onClick={() => toggleArchive(d)}>{d.archived ? 'Restore' : 'Archive'}</Button>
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
  activity_kinds: ['Activity types', 'What you can log on a contact, such as a call or a meeting.'],
  deposit_schemes: ['Deposit schemes', 'Offered on a tenancy.'],
  email_domain_types: ['Email sender types', 'The Type of each domain in Settings › Email.'],
  maintenance_words: ['Maintenance words', 'Emails with these get a Start maintenance project button.'],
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
      actions={canEdit && <Button aria-expanded={editing} aria-label={editing ? `Finish editing ${label}` : `Edit ${label}`} onClick={() => setEditing((v) => !v)}>{editing ? 'Done' : 'Edit'}</Button>}>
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
          <Input aria-label={`Add to ${label}`} value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add…"
            className="min-w-0 flex-1 sm:w-48 sm:flex-none" />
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
        {session.isAdmin && <Button onClick={newTemplate}>Duplicate template</Button>}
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
          <Picker aria-label="Version" value={template.id} onChange={(e) => onPick(e.target.value)} >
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
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper/40 px-3 py-2">
              <span className="text-xs font-semibold text-muted">{si + 1}.</span>
              <Input aria-label="Stage name" disabled={!editable} className="w-full min-w-0 max-w-xs font-semibold" value={s.name} onChange={(e) => update((n) => { n[si].name = e.target.value; })} />
              <label className="flex items-center gap-1 text-xs text-muted">Expected days
                <Input aria-label="Expected days" disabled={!editable} type="number" className="w-16" value={s.expectedDays ?? ''} onChange={(e) => update((n) => { n[si].expectedDays = Number(e.target.value) || 0; })} />
              </label>
              {editable && <Button className="ml-auto" onClick={async () => {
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
              <thead><tr><th>Task</th><th>Who</th><th className="w-20">Days after</th><th><span className="inline-flex items-center gap-1">After tasks<Info>"After tasks" uses task keys ({allKeys.slice(0, 4).join(', ')}…). A task is due its "days after" once all of those are due.</Info></span></th><th>Evidence</th><th><span className="sr-only">Actions</span></th></tr></thead>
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
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Automations
function AutomationsSection() {
  return <Card title="Recipes" info="Recipes run when their start conditions are met. Earlier event rules remain in configuration exports.">
    <div className="flex flex-wrap gap-2">
      <Button href="#/recipes">Manage recipes</Button>
      <Button href="#/recipes/marketplace">Recipe marketplace</Button>
      <Button href="#/settings/health">Background jobs</Button>
    </div>
  </Card>;
}

// ---------------------------------------------------------------- Users
function SignInLinksCard() {
  const shared = useSharedSettings();
  const cfg = {...shared,data:shared.data?.sign_in};
  const [error, setError] = useState(null);
  if (cfg.loading) return null;
  const save = async (patch) => {
    setError(null);
    try { await saveSetting('sign_in',cfg.data,{...cfg.data,...patch}); cfg.reload(); } catch (e) { setError(e); }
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
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>Two-step sign-in is on.</span><Button onClick={resetTwoStep}>Lost their phone</Button></div>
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
  { key: 'maestro', label: 'Property Maestro', hint: 'Real-time portfolio & property-management advisor (chat and voice)' },
  { key: 'chat', label: 'Assistant chat', hint: 'Chat conversations and the Ask button' },
  { key: 'contact_scan', label: 'Contact photo scan', hint: 'Choose an agent that supports images' },
  { key: 'listing_contact', label: 'Listing contact lookup', hint: 'Find agent details from an existing listing' },
  { key: 'project_description', label: 'Project description', hint: 'Write project descriptions' },
  { key: 'recipes_builder', label: 'Recipe builder', hint: 'Create complete step sequences from prompts' },
  { key: 'recipe_email', label: 'Recipe email templates', hint: 'Defaults to Recipe builder' },
  { key: 'recipes', label: 'Recipe runtime', hint: 'If conditions and AI decisions' },
  { key: 'recipe_review', label: 'Recipe stage review', hint: 'Review each step after it runs' },
  { key: 'call_next', label: 'Call next step', hint: 'Plan follow-up from a call' },
  { key: 'email', label: 'Email next step', hint: 'Plan follow-up from a message' },
  { key: 'calls', label: 'Voice call scripts and triage', hint: 'Drafting Vapi call scripts and triaging transcripts' },
  { key: 'research', label: 'Deals and research', hint: 'Listing discovery, scoring, and buy-box checks' },
  { key: 'email_sync', label: 'Email reading and triage', hint: 'Reading incoming mail and flagging urgent emails' },
  { key: 'email_drafts', label: 'Email reply drafting', hint: 'Drafting replies saved into Email › Drafts' },
  { key: 'engagement', label: 'Engagement and outreach', hint: 'Agent outreach plans and follow-up messages' },
  { key: 'finance', label: 'Investor insights', hint: 'Analysis of investment performance' },
  { key: 'weekly', label: 'Weekly summary', hint: 'Summarise performance on Today' },
  { key: 'strategy', label: 'Strategy planner', hint: 'Answer questions about your plan and suggest changes to it' },
  { key: 'record_summary', label: 'Record summaries', hint: 'Sum up a property, deal, contact or company at the top of its page' },
  { key: 'invoice', label: 'Invoice reading', hint: 'Read invoices in incoming mail' },
  { key: 'documents', label: 'Document questions', hint: 'Answering questions from uploaded PDFs and files' },
];

const AGENT_GROUPS = [
  { id: 'assistant', label: 'Assistant & voice', hint: 'Property Maestro and chat', keys: ['maestro', 'chat'] },
  { id: 'email', label: 'Email & messages', hint: 'Triage, drafts, follow-ups and outreach', keys: ['email_sync', 'email_drafts', 'email', 'engagement'] },
  { id: 'calls', label: 'Calls & recipes', hint: 'Call scripts, next steps and recipe building', keys: ['calls', 'call_next', 'recipes_builder', 'recipe_email', 'recipes', 'recipe_review'] },
  { id: 'deals', label: 'Deals & strategy', hint: 'Research, listings, insights, weekly summary and strategy', keys: ['research', 'listing_contact', 'finance', 'weekly', 'strategy'] },
  { id: 'docs', label: 'Documents & records', hint: 'Document search, invoices, summaries, scans and projects', keys: ['documents', 'invoice', 'record_summary', 'contact_scan', 'project_description'] },
];

const MIXED_AGENT = '__mixed__';

function AgentCheck({agent,label,disabled}) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function test() {
    setBusy(true);
    try {
      const result=await api.post('/api/hermes/connections/'+encodeURIComponent(agent.connection)+'/test',{});
      setMessage(result.ok?'Provider responded.':'Provider health check failed.');
    } catch(e) { setMessage(e.message); } finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
    <span>{agent ? 'Uses '+(agent.name||agent.model)+' · '+agent.connectionLabel : 'No listed agent. Check the provider or server fallback.'}</span>
    {agent && <TextButton disabled={busy||disabled} aria-label={'Test provider for '+label} onClick={test}>{busy?'Testing…':'Test provider'}</TextButton>}
    {message && <span role="status">{message}</span>}
  </div>;
}

function AgentDefaultsCard() {
  const session = useSession();
  const settings = useSharedSettings();
  const agentsLoad = useLoad(() => api.get('/api/hermes/agents'), 'agent-defaults-list');
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  if (settings.loading) return <Loading />;
  const defaults = settings.data?.agent_defaults || {};

  const agents = agentsLoad.data?.agents || [];

  const valueOf = (key) => defaults[key] || (key === 'research' ? defaults.deals || '' : '');

  const saveKeys = async (keys, value) => {
    if (!settings.data || !session.isAdmin || value === MIXED_AGENT) return;
    setError(null);
    setMsg(null);
    setSaving(true);
    try {
      const patch = {};
      for (const fn of keys) {
        patch[fn] = value;
        if (fn === 'research') patch.deals = value;
      }
      const next = { ...defaults, ...patch };
      await saveSetting('agent_defaults',settings.data.agent_defaults,next);
      settings.setData((prev) => ({ ...(prev || {}), agent_defaults: next }));
      setMsg('Default agent saved.');
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const optionsFor = (currentValue, mixed = false) => {
    const workshopAgents = agents.filter((a) => a.isWorkshop || String(a.id || '').startsWith('workshop::'));
    const connectionAgents = agents.filter((a) => !(a.isWorkshop || String(a.id || '').startsWith('workshop::')));
    const base = [
      ...(mixed ? [{ value: MIXED_AGENT, label: 'Mixed — see overrides below' }] : []),
      { value: '', label: 'Use default' },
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
    if (currentValue && currentValue !== MIXED_AGENT && !base.some((o) => o.value === currentValue)) {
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
          <Button href="#/settings/agents">
            Agents ({workshopCount})
          </Button>
          <RefreshButton label="Refresh agents" busy={agentsLoad.loading} onClick={agentsLoad.reload} />
        </div>
      }
    >
      <ErrorNotice error={error || settings.error || agentsLoad.error} onRetry={settings.reload} />
      {msg && <div className="mb-3"><Notice tone="success">{msg}</Notice></div>}
      {agentsLoad.data?.errors?.map(e=><Notice key={e.connection} tone="warning">{e.error}</Notice>)}
      {!agentsLoad.loading && agents.length === 0 && (
        <div className="mb-3">
          <Notice tone="warning">
            No agents loaded yet. Connect an AI provider or build custom agents in <a href="#/settings/agents" className="font-semibold underline">Agents</a>.
          </Notice>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {AGENT_GROUPS.map((g) => {
          const vals = g.keys.map(valueOf);
          const mixed = new Set(vals).size > 1;
          const val = mixed ? MIXED_AGENT : vals[0];
          return (
            <div key={g.id} className="min-w-0">
              <Select
                label={g.label}
                hint={g.hint}
                disabled={!session.isAdmin || saving}
                value={val}
                onChange={(v) => saveKeys(g.keys, v)}
                options={optionsFor(val, mixed)}
              />
            </div>
          );
        })}
      </div>
      <details className="mt-4 border-t border-line pt-3">
        <summary className="cursor-pointer text-sm font-medium text-ink">Per-feature overrides ({AGENT_FUNCTIONS.length})</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {AGENT_FUNCTIONS.map((fn) => {
            const val = valueOf(fn.key);
            const effective = agentChoice(settings.data || {},fn.key);
            return (
              <div key={fn.key} className="min-w-0">
                <Select
                  label={fn.label}
                  hint={fn.hint}
                  disabled={!session.isAdmin || saving}
                  value={val}
                  onChange={(v) => saveKeys([fn.key], v)}
                  options={optionsFor(val)}
                />
                <AgentCheck key={effective || 'none'} agent={agents.find(a=>a.id===effective)} label={fn.label} disabled={saving} />
              </div>
            );
          })}
        </div>
      </details>
    </Card>
  );
}

// ---------------------------------------------------------------- Assistant & AI (F-86, F-87, F-88)

const EMPTY_MODEL_COSTS = {};

const gbp2 = (n) => '£' + Number(n || 0).toFixed(2);

function AssistantSettingsSection() {
  const session = useSession();
  const budget = useLoad(() => api.get('/api/ai/budget'), 'assistant-budget');
  const settings = useSharedSettings();
  const [capInput, setCapInput] = useState('');
  const [warnInput, setWarnInput] = useState('');
  const [capSaving, setCapSaving] = useState(false);
  const [capMsg, setCapMsg] = useState(null);
  const [capError, setCapError] = useState(null);

  const aiBudget = settings.data?.ai_budget || {};
  const savedCapStr = aiBudget.monthlyCapGbp != null ? String(aiBudget.monthlyCapGbp) : '';
  const savedWarnStr = aiBudget.warnAtPercent != null ? String(aiBudget.warnAtPercent) : '80';
  const [baseline,setBaseline] = useState(null);
  const capDirty = !!baseline && (capInput !== baseline.cap || warnInput !== baseline.warn);
  useUnsavedGuard(capDirty);
  useEffect(() => {
    if (settings.data && !capDirty) {
      setBaseline({cap:savedCapStr,warn:savedWarnStr,original:settings.data.ai_budget});
      setCapInput(savedCapStr);
      setWarnInput(savedWarnStr);
    }
  }, [settings.data, savedCapStr, savedWarnStr, capDirty]);

  if (budget.loading || settings.loading) return <Loading />;
  const b = budget.data;

  const saveCap = async (e) => {
    e.preventDefault();
    if (!session.isAdmin) return;
    setCapError(null);
    setCapMsg(null);
    setCapSaving(true);
    try {
      if (!baseline) throw new Error('Wait for settings to load.');
      const monthlyCapGbp = Number(capInput);
      if (!Number.isFinite(monthlyCapGbp) || monthlyCapGbp < 0) throw new Error('Enter a valid non-negative monthly cap.');
      const warnAtPercent = warnInput.trim() === '' ? 80 : Math.min(100, Math.max(1, Number(warnInput) || 80));
      const updated = await saveSetting('ai_budget',baseline.original,{...aiBudget,monthlyCapGbp,warnAtPercent});
      settings.setData(old=>({...old,ai_budget:updated.value}));
      setBaseline(null);
      setCapMsg('Monthly cap saved.');
      settings.reload();
      budget.reload();
    } catch (err) {
      setCapError(err);
    } finally {
      setCapSaving(false);
    }
  };

  return (
    <>
      <ErrorNotice error={budget.error || settings.error} onRetry={budget.reload} />
      {b && (
        <Card
          title="AI spending cap"
          subtitle={new Date(`${b.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
        >
          <FigureRow label="AI spend">
            <Stat label="Spent" value={gbp2(b.spent)} hint={b.reserved > 0 ? `${gbp2(b.reserved)} held for pending jobs` : undefined} />
            <Stat label="Monthly cap" value={b.cap ? gbp2(b.cap) : 'None'} />
            <Stat label="Projected spend" value={gbp2(b.spent * new Date(new Date().getFullYear(), new Date().getMonth()+1,0).getDate() / new Date().getDate())} hint="At this month’s daily average" />
            <Stat label="Tokens"  value={b.tokens.toLocaleString('en-GB')} />
          </FigureRow>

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

          {b.unpriced?.length > 0 && (
            <p className="mt-2 text-sm text-muted">Using default prices for {b.unpriced.join(', ')}. Check the rates for paid models so they count towards your cap.</p>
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
            <Button type="submit" variant={capDirty ? 'primary' : undefined} className="w-full sm:w-auto" disabled={!session.isAdmin || capSaving || !capDirty}>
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

      <PricingSettings settings={settings} budget={budget} />
    </>
  );
}

function PricingSettings({settings,budget}) {
  const [open,setOpen]=useState(hashQuery().card==='AI pricing');
  const session=useSession();
  useEffect(()=>{
    const show=()=>{if(hashQuery().card==='AI pricing') setOpen(true);};
    window.addEventListener('hashchange',show);
    return ()=>window.removeEventListener('hashchange',show);
  },[]);
  return open ? <ModelCostsCard savedCosts={settings.data?.model_costs} budgetData={budget.data}
    canEdit={session.isAdmin} onSaved={()=>{settings.reload();budget.reload();}}/> :
    <Button onClick={()=>setOpen(true)}>Advanced AI pricing</Button>;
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

  const defaultsMap = budgetData?.defaultModelCosts || EMPTY_MODEL_COSTS;
  const [rows, updateRows] = useState([]);
  const [draft, setDraft] = useState(null);
  useUnsavedGuard(!!draft);
  const setRows = (change) => {
    setDraft(old => old || {previous:savedCosts});
    updateRows(change);
  };
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (draft) return;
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
    updateRows(built);
  }, [savedCosts, budgetData, hermesModels.data, defaultsMap, draft]);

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
        if ([r.in,r.out].some(value => !String(value).trim() || !Number.isFinite(Number(value)) || Number(value)<0))
          throw new Error('Enter valid prices for '+m+'.');
        next[m] = {
          in: Math.max(0, Number(r.in) || 0),
          out: Math.max(0, Number(r.out) || 0),
          currency: r.currency === 'USD' ? 'USD' : 'GBP',
        };
      }
      await saveSetting('model_costs',draft ? draft.previous : savedCosts,next);
      setDraft(null);
      setMsg('AI pricing saved.');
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
      title="AI pricing"
      info="Cost per 1M input and output tokens (£ or $), synced from Hermes and AI logs"
      actions={
        <div className="flex flex-wrap gap-2">
          <RefreshButton busy={hermesModels.loading} onClick={hermesModels.reload} />
          <Button variant="primary" onClick={save} disabled={!canEdit || saving}>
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
  const settings = useSharedSettings();
  const [form, setForm] = useState(null);
  const [original,setOriginal] = useState(null);
  useUnsavedGuard(!!form && original?.form !== form);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const appUrls = useAppUrls();

  useEffect(() => {
    if (settings.data && (!form || original?.form === form)) {
      const cfg = settings.data.calendar_sync || {};
      const initial = {
        enabled: !!cfg.enabled,
        webhookUrl: cfg.webhookUrl || '',
        syncViewings: cfg.syncViewings !== false,
        syncTasks: cfg.syncTasks !== false,
        syncBookings: !!cfg.syncBookings,
      };
      setForm(initial);
      setOriginal({form:initial,value:settings.data.calendar_sync});
    }
  }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!form) return settings.error ? <ErrorNotice error={settings.error} onRetry={settings.reload} /> : <Loading />;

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
      await saveSetting('calendar_sync',original.value,value);
      setOriginal({form:value,value});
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
      await saveSetting('calendar_sync',original.value,value);
      setOriginal({form:value,value});
      setForm(value);
      const res = await syncCalendar('outbound', { manual: true });
      if (res.skipped) throw new Error(res.reason);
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
            <Button disabled={saving || syncing} onClick={syncNow}>
              {syncing ? 'Sending…' : 'Send now'}
            </Button>
            <Button variant="primary" disabled={saving || syncing} onClick={save}>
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
            <code className="panel-inset min-w-0 flex-1 break-all px-3 py-2 font-mono text-xs">
              GET {syncPayloadUrl}
            </code>
            <Button
             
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
            <Button onClick={() => copyText('headers', headersSnippet)}>
              {copiedKey === 'headers' ? 'Copied' : 'Copy headers'}
            </Button>
          </div>
          <pre tabIndex={0} className="panel-inset mt-2 overflow-x-auto px-3 py-2 font-mono text-xs">{headersSnippet}</pre>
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
              <Button onClick={() => copyText('payload', payloadText)}>
                {copiedKey === 'payload' ? 'Copied' : 'Copy JSON payload'}
              </Button>
            )}
          </div>
          {selected.payload ? (
            <pre tabIndex={0} className="panel-inset max-h-56 overflow-auto p-3 font-mono text-xs">{payloadText}</pre>
          ) : (
            <pre tabIndex={0} className="panel-inset overflow-auto p-3 font-mono text-xs">GET /api/hermes/webhook/query?resource=properties&amp;q=Sample</pre>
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


function ServerDiagnostics() {
  const cfg = useLoad(() => api.get('/api/agent/config'), 'assistant-agentcfg');
  const [reindex, setReindex] = useState(null);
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
      <Card title="Last recorded activity" subtitle="Times from saved records. A recent entry alone cannot confirm that a connection is still working.">
        {cfg.error&&<p role="alert">{cfg.error.message}</p>}
        {Object.entries(cfg.data?.recentActivity||{}).map(([source,at])=><div key={source} className="flex flex-wrap justify-between gap-2 py-1 text-sm">
          <span>{source}</span><span className="text-muted">{at?new Date(at).toLocaleString('en-GB'):'No record yet'}</span>
        </div>)}
      </Card>
      <Card fold title="Server diagnostics" subtitle="Server options from .env and document reading" info="Set in the .env file on the machine NectarOS runs on. The name to set is in brackets">
        <ul className="space-y-2 text-sm">
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Approvals sent to n8n for phone buttons (APPROVAL_WEBHOOK_URL)</span><Tag tone={cfg.data?.approvalWebhook ? 'success' : 'neutral'}>{cfg.data?.approvalWebhook ? 'On' : 'Off'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Home Assistant notifications, if you use it (HA_URL, HA_TOKEN, HA_NOTIFY_SERVICE)</span><Tag tone={cfg.data?.homeAssistant ? 'success' : 'neutral'}>{cfg.data?.homeAssistant ? 'On' : 'Off'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Approve from the phone (APPROVAL_TOKEN)</span><Tag tone={cfg.data?.approvalToken ? 'success' : 'neutral'}>{cfg.data?.approvalToken ? 'On' : 'Off'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>Reading photos and scanned PDFs (Tesseract OCR on the server)</span><Tag tone={cfg.data?.ocr ? 'success' : 'neutral'}>{cfg.data?.ocr ? 'On' : 'Not installed'}</Tag></li>
          <li className="flex flex-wrap items-center justify-between gap-2"><span>AI answers for Ask Docs (ASK_AI_* or STATEMENT_AI_*)</span><Tag tone={cfg.data?.askAiModel ? 'success' : 'neutral'}>{cfg.data?.askAiModel || 'Off: search only'}</Tag></li>
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm">
          <span>Documents read for search: {Object.entries(cfg.data?.documents || {}).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ') || 'none yet'}</span>
          <Button onClick={doReindex}>Read new documents</Button>
          {reindex && <span className="text-muted">{reindex}</span>}
        </div>
      </Card></>

  );
}

function MaestroWorkspace() {
  const [advanced,setAdvanced]=useState(false);
  const [target,setTarget]=useState(hashQuery);
  useEffect(()=>{
    const sync=()=>setTarget(hashQuery());
    window.addEventListener('hashchange',sync);
    return ()=>window.removeEventListener('hashchange',sync);
  },[]);
  const show=advanced || !!(target.find || target.card || target.advanced);
  return <>
    <FoldingCards><MaestroSettingsCard /></FoldingCards>
    <div className="panel space-y-2 p-3 sm:p-4">
      <Heading>Advanced Maestro settings</Heading>
      <p className="text-sm text-muted">Choose an agent for each task, connect AI providers and control record summaries.</p>
      <div className="flex flex-wrap gap-2">
        <Button aria-expanded={show} onClick={()=>{
          if(show && (target.find||target.card||target.advanced)) window.location.hash='/settings/ai';
          setAdvanced(!show);
        }}>{show?'Hide advanced settings':'Show advanced settings'}</Button>
        <Button href="#/workshop">Your agents</Button>
        <Button href="#/settings/sending">Approvals and safety</Button>
      </div>
    </div>
    {show && <FoldingCards><AgentDefaultsCard /><HermesSettings /><RecordSummarySettings /></FoldingCards>}
  </>;
}
