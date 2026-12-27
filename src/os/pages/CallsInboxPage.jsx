import { chooseOneShot } from '../components/OneShotChooser.jsx';
import ObjectActions from '../components/ObjectActions.jsx';
import LinkedText from '../components/LinkedText.jsx';
import AiCallModal from '../components/AiCallModal.jsx';
import EventLink from '../components/EventLink.jsx';
// Dedicated Calls Inbox (#/calls and #/calls/:id).
// Shows all calls made through NectarOS or synced from Vapi in a master-detail inbox
// with chat-style transcript bubbles, caller attribution, related object links,
// inline notes, follow-up tasks, AI next-step one-shots, AI callbacks, and tel: device calling.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Stat, Tag, TextArea, TextInput, cx, Chip, BackLink, TextButton, Heading, DataTable, Input } from '../../components/ui.jsx';
import { navigate, hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, SkeletonList } from '../components.jsx';
import { showToast } from '../toast.js';
import { useSession, entityFilter } from '../session.jsx';
import { startCall } from '../components/DirectCall.jsx';
import StepsTaken from '../components/StepsTaken.jsx';
import { ActivityList } from '../components/Activity.jsx';
import CallRecording from '../components/CallRecording.jsx';
import TranscriptBubbles from '../components/TranscriptBubbles.jsx';
import VoiceNoteButton from '../components/VoiceNoteButton.jsx';
import {
  AiNextStepModal,
  CATEGORY_TONE,
  CallbackBuilder,
  CreateTaskModal,
  DirectionIcon,
  RunRecipePickerModal,
  SparkleGlyph,
  URGENCY_TONE,
  formatCallShortTime,
  formatDuration,
  formatLondonDateTime,
} from '../components/CallsInbox.jsx';

const PROVIDER_META = {
  vapi: { label: 'Vapi', cls: 'bg-brand-soft text-brand border-brand/25' },
  device: { label: 'Device', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  telnyx: { label: 'Browser', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  mock: { label: 'Simulated', cls: 'bg-paper text-muted border-line' },
};

const CATEGORY_OPTIONS = [
  { value: '', label: 'All categories' },
  { value: 'booking', label: 'Booking' },
  { value: 'trade', label: 'Trade' },
  { value: 'agent', label: 'Agent' },
  { value: 'finance', label: 'Finance' },
  { value: 'legal', label: 'Legal' },
  { value: 'family', label: 'Family' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Other' },
];

const PROVIDER_OPTIONS = [
  { value: '', label: 'All sources' },
  { value: 'vapi', label: 'Vapi (AI voice)' },
  { value: 'telnyx', label: 'Browser calls' },
  { value: 'device', label: 'Device calls' },
  { value: 'mock', label: 'Simulated' },
];

function formatTotalDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function phoneOf(call) {
  return (call?.direction === 'outbound' ? call?.to_number : call?.from_number)
    || call?.contact_phone
    || call?.from_number
    || call?.to_number
    || '';
}

function telHref(phone) {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  return clean ? `tel:${clean}` : '';
}

function callerAttribution(call) {
  const prov = String(call?.provider || 'mock').toLowerCase();
  const provLabel = prov === 'vapi' ? 'Vapi' : prov === 'device' ? 'Device' : prov === 'telnyx' ? 'Browser' : 'Simulated';
  if (call?.direction === 'inbound') {
    const handler = call?.assistant_name || (prov === 'vapi' ? 'Vapi AI' : prov === 'device' ? (call?.resolved_initiated_by || 'You') : 'Simulated AI');
    return { verb: 'Answered by', who: handler, source: provLabel };
  }
  const maker = call?.resolved_initiated_by || call?.run_created_by || call?.assistant_name || provLabel;
  return {
    verb: 'Made by',
    who: maker,
    source: call?.assistant_name && call.assistant_name !== maker ? `${provLabel} · ${call.assistant_name}` : provLabel,
  };
}

const csvCell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s)
    ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`
    : s;
};

function exportCallsCsv(items) {
  const headers = [
    'Started',
    'Direction',
    'Status',
    'Source',
    'Made / Answered by',
    'Contact',
    'Phone',
    'Company',
    'Property',
    'Deal',
    'Duration (s)',
    'Urgency',
    'Category',
    'Summary',
  ];
  const rows = [
    headers,
    ...items.map((c) => {
      const attr = callerAttribution(c);
      return [
        c.started_at,
        c.direction,
        c.status,
        c.provider,
        `${attr.who} (${attr.source})`,
        c.contact_name || '',
        phoneOf(c),
        c.company_name || c.contact_company || '',
        c.property_name || '',
        c.deal_title || '',
        c.duration_sec ?? 0,
        c.triage?.urgency || 'normal',
        c.triage?.category || 'other',
        c.summary || '',
      ];
    }),
  ];
  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nectaros-calls-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function CallsInboxPage({ id = null }) {
  return (
    <RequireServer title="Calls">
      <CallsInboxView routeCallId={id} />
    </RequireServer>
  );
}

function CallsInboxView({ routeCallId }) {
  const session = useSession();
  const [bucket, setBucket] = useState(() => hashQuery().unread ? 'unread' : 'active'); // active | unread | urgent | archived | all
  const [direction, setDirection] = useState('all');
  const [provider, setProvider] = useState('');
  const [category, setCategory] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');

  const [selectedId, setSelectedId] = useState(routeCallId || null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [logModalPrefill, setLogModalPrefill] = useState(null);
  const [calling, setCalling] = useState(false);

  useEffect(() => {
    if (routeCallId) setSelectedId(routeCallId);
  }, [routeCallId]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchInput.trim()), 240);
    return () => clearTimeout(t);
  }, [searchInput]);

  const listParams = useMemo(() => ({
    sort: 'recent',
    limit: 200,
    ...(bucket === 'active' ? { inbox: 'new,read,forwarded,actioned' } : {}),
    ...(bucket === 'unread' ? { inbox: 'new', ...entityFilter(session), property_id:session.property?.id } : {}),
    ...(bucket === 'urgent' ? { inbox: 'new,read,forwarded,actioned', urgency: 'urgent' } : {}),
    ...(bucket === 'archived' ? { inbox: 'archived' } : {}),
    ...(direction !== 'all' ? { direction } : {}),
    ...(provider ? { provider } : {}),
    ...(category ? { category } : {}),
    ...(query ? { q: query } : {}),
  }), [bucket, direction, provider, category, query, session.entityId, session.property?.id]);

  const callsLoad = useLoad(
    () => (session.isOwner ? api.get('/api/calls', listParams) : Promise.resolve([])),
    `calls-page-list-${JSON.stringify(listParams)}`,
  );
  const summaryLoad = useLoad(
    () => (session.isOwner ? api.get('/api/calls/summary').catch(() => null) : Promise.resolve(null)),
    'calls-page-summary',
  );
  const vapiStatus = useLoad(
    () => (session.isOwner ? api.get('/api/recipes/vapi/status').catch(() => null) : Promise.resolve(null)),
    'calls-page-vapi-status',
  );

  const items = callsLoad.data || [];
  const summary = summaryLoad.data || { total: 0, unread: 0, urgent: 0, vapi: 0, device: 0, mock: 0, totalDurationSec: 0, lastSyncedAt: null };
  const hasFilters = bucket !== 'active' || direction !== 'all' || Boolean(provider) || Boolean(category) || Boolean(query);

  // On desktop, auto-select the first call if none selected.
  useEffect(() => {
    if (routeCallId) return;
    if (!selectedId && items.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 1024) {
      setSelectedId(items[0].id);
    }
  }, [items, selectedId, routeCallId]);

  const reloadAll = useCallback(async () => {
    await Promise.all([callsLoad.reload(), summaryLoad.reload()]);
  }, [callsLoad, summaryLoad]);

  const handleSyncVapi = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post('/api/calls/sync-vapi', { limit: 100 });
      setNotice(`Synced from Vapi: ${res.added} added, ${res.updated} updated, ${res.skipped} unchanged.`);
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setSyncing(false);
    }
  };

  const resetFilters = () => {
    setBucket('active');
    setDirection('all');
    setProvider('');
    setCategory('');
    setSearchInput('');
    setQuery('');
  };

  const selectCall = (callId) => {
    setSelectedId(callId);
    if (routeCallId && routeCallId !== callId) {
      navigate(`/calls/${encodeURIComponent(callId)}`);
    }
  };

  if (!session.isOwner) {
    return (
      <div className="space-y-3">
        <PageHeader title="Calls" />
        <Notice tone="info">The Calls inbox is only available to account owners.</Notice>
      </div>
    );
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Calls"
        actions={(
          <>
            <Button size="sm" onClick={handleSyncVapi} disabled={syncing}>
              {syncing ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Button size="sm" onClick={() => startCall({ onEnded: reloadAll })}>Call</Button>
            <Button size="sm" onClick={() => setLogModalPrefill({})}>
              Log call
            </Button>
            <ActionsMenu size="sm" label="More" buttonProps={{ variant: 'primary' }} items={[
              { label: 'New one-shot', onClick: () => chooseOneShot() },
              { label: 'New recipe', onClick: () => navigate('/recipes/new') },
              { label: 'AI call', onClick: () => setCalling(true) },
              { label: 'Export CSV', disabled: !items.length, onClick: () => exportCallsCsv(items) },
            ]} />
          </>
        )}
      />

      {vapiStatus.data && !vapiStatus.data.configured && (
        <Notice tone="neutral">
          Vapi is not connected yet — showing local and simulated calls. Connect your Vapi API key in{' '}
          <a href="#/settings/recipes" className="font-medium text-brand underline">Settings › Recipes &amp; calls</a>{' '}
          to sync live call history.
        </Notice>
      )}
      {notice && <Notice tone="success">{notice}</Notice>}
      <ErrorNotice error={error || callsLoad.error} onRetry={reloadAll} />

      <div className={cx('grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-4', selectedId && 'hidden lg:grid')}>
        <Stat label="Calls" value={summary.total} hint={`${summary.inbound} in · ${summary.outbound} out`} />
        <Stat label="Unread" value={summary.unread} tone={summary.unread > 0 ? 'accent' : 'neutral'} />
        <Stat label="Urgent" value={summary.urgent} tone={summary.urgent > 0 ? 'danger' : 'neutral'} />
        <Stat label="Talk time" value={formatTotalDuration(summary.totalDurationSec)}
          hint={summary.lastSyncedAt ? `Synced ${formatCallShortTime(summary.lastSyncedAt)}` : 'Not synced yet'} />
      </div>

      {/* Filter Bar */}
      <div className={cx('panel space-y-2 p-2', selectedId && 'hidden lg:block')}>
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search callers, phones, summaries, transcripts, properties…"
            aria-label="Search calls"
            className="min-w-0 w-full sm:min-w-[200px] sm:flex-1"
          />
          <div className="no-scrollbar max-w-full overflow-x-auto sm:shrink-0">
            <Segmented
              size="sm"
              label="Call direction"
              value={direction}
              onChange={setDirection}
              options={[
                { value: 'all', label: 'All' },
                { value: 'inbound', label: 'Inbound' },
                { value: 'outbound', label: 'Outbound' },
              ]}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
          <div className="no-scrollbar flex w-full flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0">
            {[
              { id: 'active', label: 'Active' },
              { id: 'unread', label: `Unread (${summary.unread})` },
              { id: 'urgent', label: `Urgent (${summary.urgent})` },
              { id: 'archived', label: 'Archived' },
              { id: 'all', label: 'All calls' },
            ].map((tab) => (
              <Chip active={bucket === tab.id}
                key={tab.id}
                onClick={() => setBucket(tab.id)}
              >
                {tab.label}
              </Chip>
            ))}
          </div>
          <div className="flex w-full flex-nowrap items-center gap-1.5 sm:w-auto sm:shrink-0">
            <div className="min-w-0 flex-1 sm:w-36 sm:flex-none">
              <Select value={provider} onChange={setProvider} aria-label="Filter by source" options={PROVIDER_OPTIONS} />
            </div>
            <div className="min-w-0 flex-1 sm:w-36 sm:flex-none">
              <Select value={category} onChange={setCategory} aria-label="Filter by category" options={CATEGORY_OPTIONS} />
            </div>
            {hasFilters && <Button size="sm" variant="ghost" onClick={resetFilters}>Reset</Button>}
          </div>
        </div>
      </div>

      {/* Master-detail Inbox Layout */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        {/* LEFT PANE: Call list */}
        <aside className={cx('min-w-0', selectedId && 'hidden lg:block')}>
          <div className="panel overflow-hidden lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto">
            {callsLoad.loading && !callsLoad.data ? (
              <SkeletonList rows={5} className="border-0 shadow-none" />
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="font-display text-sm font-bold text-ink">No calls found</p>
                <p className="mt-1 text-xs text-muted">
                  {hasFilters
                    ? 'Try adjusting or resetting your filters.'
                    : 'Sync your Vapi call history, log a device call, or place an AI call.'}
                </p>
                <div className="mt-3 flex flex-nowrap items-center justify-center gap-1.5">
                  {hasFilters && <Button size="sm" onClick={resetFilters}>Reset filters</Button>}
                  <Button size="sm" variant="primary" onClick={handleSyncVapi} disabled={syncing}>Sync calls</Button>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-line/70">
                {items.map((c) => {
                  const isSelected = c.id === selectedId;
                  const isUnread = c.inbox_state === 'new';
                  const isUrgent = c.triage?.urgency === 'urgent';
                  const phone = phoneOf(c);
                  const title = c.contact_name || phone || 'Unknown caller';
                  const prov = PROVIDER_META[c.provider] || PROVIDER_META.mock;
                  const attr = callerAttribution(c);

                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => selectCall(c.id)}
                        className={cx(
                          'flex w-full flex-col gap-1 px-3 py-2.5 text-left transition',
                          isSelected ? 'bg-brand-soft/70 shadow-[inset_3px_0_0_rgb(var(--brand))]' : 'hover:bg-paper/60',
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <DirectionIcon direction={c.direction} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={cx('flex min-w-0 items-center gap-1.5 text-sm', isUnread ? 'font-bold text-ink' : 'font-semibold text-ink/90')}>
                                {isUnread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                                <span className="truncate">{title}</span>
                              </span>
                              <span className="shrink-0 text-2xs tabular-nums text-muted">{formatCallShortTime(c.started_at)}</span>
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                              {c.summary || `${c.direction === 'inbound' ? 'Inbound' : 'Outbound'} call (${c.status})`}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pl-8">
                          {isUrgent && <Tag tone="solidDanger">Urgent</Tag>}
                          <span className={cx('inline-flex items-center rounded-md border px-1.5 py-0 text-2xs font-semibold', prov.cls)}>
                            {prov.label}
                          </span>
                          <span className="rounded-md bg-paper px-1.5 py-0 font-mono text-2xs tabular-nums text-ink/75">
                            {formatDuration(c.duration_sec)}
                          </span>
                          {c.status && c.status !== 'completed' && (
                            <span className="rounded-md bg-amber-50 px-1.5 py-0 text-2xs font-medium text-amber-800">
                              {c.status.replace('_', ' ')}
                            </span>
                          )}
                          <span className="truncate text-2xs text-muted" title={`${attr.verb} ${attr.who}`}>
                            {attr.who}
                          </span>
                          {c.property_name && (
                            <span className="chip max-w-[120px] truncate border border-line bg-surface text-brand">
                              {c.property_name}
                            </span>
                          )}
                          {c.task_count > 0 && (
                            <span className="chip bg-paper text-ink/75">
                              {c.task_count} {c.task_count === 1 ? 'task' : 'tasks'}
                            </span>
                          )}
                          {c.note_count > 0 && (
                            <span className="chip bg-paper text-ink/75">
                              {c.note_count} {c.note_count === 1 ? 'note' : 'notes'}
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Selected call detail */}
        <section aria-label="Call" className={cx('min-w-0', !selectedId && 'hidden lg:block')}>
          {!selectedId ? (
            <Card>
              <div className="py-16 text-center">
                <p className="font-display text-sm font-bold text-ink">Pick a call to read it here</p>
              </div>
            </Card>
          ) : (
            <CallDetailPane
              key={selectedId}
              callId={selectedId}
              onBack={() => {
                setSelectedId(null);
                if (routeCallId) navigate('/calls');
              }}
              onChanged={reloadAll}
              onLogDeviceOutcome={(prefill) => setLogModalPrefill(prefill)}
            />
          )}
        </section>
      </div>

      {calling && (
        <AiCallModal onClose={() => setCalling(false)} onPlaced={(name) => { setNotice(`Calling ${name}. The recording and summary show here when the call ends.`); reloadAll(); }} />
      )}
      {logModalPrefill && (
        <LogDeviceCallModal
          prefill={logModalPrefill}
          onClose={() => setLogModalPrefill(null)}
          onSaved={async (created) => {
            setLogModalPrefill(null);
            setNotice('Device call logged.');
            await reloadAll();
            if (created?.id) setSelectedId(created.id);
          }}
        />
      )}
    </div>
  );
}

function CallDetailPane({ callId, onBack, onChanged, onLogDeviceOutcome }) {
  const detail = useLoad(() => api.get(`/api/calls/${encodeURIComponent(callId)}`), `calls-detail-${callId}`);
  const [tab, setTab] = useState('transcript');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [callbackOpen, setCallbackOpen] = useState(false);
  const [taskFor, setTaskFor] = useState(null); // { about? } while the task form is open
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const markedReadRef = useRef(false);

  const call = detail.data;

  useEffect(() => {
    markedReadRef.current = false;
  }, [callId]);

  // Automatically mark unread call as read once viewed
  useEffect(() => {
    if (!call || markedReadRef.current || call.inbox_state !== 'new') return;
    markedReadRef.current = true;
    api.post(`/api/calls/${encodeURIComponent(call.id)}/read`)
      .then(() => {
        detail.setData((prev) => (prev ? { ...prev, inbox_state: 'read' } : prev));
        onChanged?.();
      })
      .catch(() => {});
  }, [call, detail, onChanged]);

  const patchCall = async (patch, msg) => {
    const prev = call;
    setBusy('patch');
    setError(null);
    setNotice(null);
    if (prev) detail.setData({ ...prev, ...patch });
    try {
      const updated = await api.patch(`/api/calls/${encodeURIComponent(callId)}`, patch);
      detail.setData(updated);
      if (msg) setNotice(msg);
      await onChanged?.();
    } catch (e) {
      if (prev) detail.setData(prev);
      setError(e);
      showToast(e?.message || 'Could not update call.', { tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  if (detail.loading && !call) return <Card><Loading /></Card>;
  if (detail.error && !call) {
    return (
      <>
        <BackLink className="lg:hidden" onClick={onBack}>Calls</BackLink>
        <ErrorNotice error={detail.error} onRetry={detail.reload} />
      </>
    );
  }
  if (!call) return null;

  const archived = call.inbox_state === 'archived';
  const archiveLabel = archived ? 'Restore' : 'Archive';
  const toggleArchive = () => (archived
    ? patchCall({ inbox_state: 'read' }, 'Restored to inbox.')
    : patchCall({ inbox_state: 'archived' }, 'Archived.'));
  const phone = phoneOf(call);
  const dialHref = telHref(phone);
  const callerTitle = call.contact_name || phone || 'Unknown caller';
  const attr = callerAttribution(call);
  const urgency = call.triage?.urgency || 'normal';
  const category = call.triage?.category || 'other';
  const prov = PROVIDER_META[call.provider] || PROVIDER_META.mock;
  const actionItems = Array.isArray(call.action_items) ? call.action_items : [];
  const extractedEntries = call.extracted && typeof call.extracted === 'object'
    ? Object.entries(call.extracted).filter(([, v]) => v !== null && v !== undefined && v !== '')
    : [];
  const linkedTasks = Array.isArray(call.linkedTasks) ? call.linkedTasks : [];
  const attachedRecipes = Array.isArray(call.attachedRecipes) ? call.attachedRecipes : [];
  const auditEvents = Array.isArray(call.auditEvents) ? call.auditEvents : [];

  return (
    <>
    <BackLink className="lg:hidden" onClick={onBack}>Calls</BackLink>
    <div className="space-y-3">
      <Card>
        <div className="space-y-3">
          <ErrorNotice error={error} />
          {notice && <Notice tone="success">{notice}</Notice>}

          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-start gap-2.5">
              <DirectionIcon direction={call.direction} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <Heading as="h2" size="title">
                    {call.contact_id ? (
                      <a href={`#/contact/${encodeURIComponent(call.contact_id)}`} className="hover:text-brand hover:underline">
                        {callerTitle}
                      </a>
                    ) : callerTitle}
                  </Heading>
                  {phone && call.contact_name && <span className="font-mono text-xs text-muted">{phone}</span>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  <span>{formatLondonDateTime(call.started_at)}</span>
                  <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-2xs font-semibold tabular-nums text-ink">
                    {formatDuration(call.duration_sec)}
                  </span>
                  <span className="capitalize">{call.direction}</span>
                  <span>· {String(call.status || 'completed').replace('_', ' ')}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>
                    {attr.verb} <strong className="font-semibold text-ink">{attr.who}</strong>
                  </span>
                  <span className={cx('inline-flex items-center rounded-md border px-1.5 py-0 text-2xs font-semibold', prov.cls)}>
                    {attr.source}
                  </span>
                  {call.from_number && call.to_number && (
                    <span className="font-mono text-2xs text-muted">
                      {call.from_number} → {call.to_number}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Tag tone={URGENCY_TONE[urgency] || 'neutral'}>{urgency}</Tag>
              <Tag tone={CATEGORY_TONE[category] || 'neutral'}>{category}</Tag>
              {call.contact_do_not_call && <Tag tone="danger">Do not call</Tag>}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
          <ObjectActions>

            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => setAiModalOpen(true)}>
              <SparkleGlyph />
              AI next step
            </Button>
            <Button size="sm" disabled={!!busy} onClick={() => setCallbackOpen(true)}>
              AI callback
            </Button>
            {dialHref && !call.contact_do_not_call && <Button size="sm" onClick={() => startCall({ contactId: call.contact_id, name: callerTitle, phone, propertyId: call.property_id, dealId: call.resolved_deal_id, source: { type: 'call', id: call.id }, onEnded: onChanged })}>Call</Button>}
            <Button
              size="sm"
              disabled={!!busy}
              onClick={() => onLogDeviceOutcome({
                phone,
                contact_id: call.contact_id || '',
                property_id: call.property_id || '',
                deal_id: call.resolved_deal_id || '',
                company_id: call.resolved_company_id || '',
                summary: `Follow-up call with ${callerTitle}`,
              })}
            >
              Log call
            </Button>
            <Button size="sm" disabled={!!busy} onClick={() => setTaskFor({})}>
              Add task
            </Button><EventLink callId={call.id} />
            <Button size="sm" disabled={!!busy} onClick={() => setRunModalOpen(true)}>
              Run recipe…
            </Button>
            <Button size="sm" disabled={!!busy} onClick={() => patchCall({ inbox_state: call.inbox_state === 'new' ? 'read' : 'new' })}>
              {call.inbox_state === 'new' ? 'Mark read' : 'Mark unread'}
            </Button>
            <Button size="sm" className="sm:hidden" disabled={!!busy} onClick={toggleArchive}>{archiveLabel}</Button>
          </ObjectActions>
          {/* On a phone it stays in Actions. */}
          <Button className="hidden sm:inline-flex" disabled={!!busy} onClick={toggleArchive}>{archiveLabel}</Button>
          </div>

          {/* Related Objects Bar */}
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto text-xs sm:flex-wrap sm:overflow-visible">
            <span className="text-2xs font-semibold uppercase tracking-wide text-muted">Related:</span>
            {call.contact_id && (
              <Button size="sm" href={`#/contact/${encodeURIComponent(call.contact_id)}`}>
                Contact: {call.contact_name || 'Open'}
              </Button>
            )}
            {call.resolved_company_id && (
              <Button size="sm" href={`#/company/${encodeURIComponent(call.resolved_company_id)}`}>
                Company: {call.company_name || 'Open'}
              </Button>
            )}
            {call.property_id && (
              <Button size="sm" href={`#/property/${encodeURIComponent(call.property_id)}`}>
                Property: {call.property_name || 'Open'}
              </Button>
            )}
            {call.resolved_deal_id && (
              <Button size="sm" href={`#/deal/${encodeURIComponent(call.resolved_deal_id)}`}>
                Deal: {call.deal_title || 'Open'}
              </Button>
            )}
            {call.run_id && (
              <Button size="sm" href={`#/recipes/runs/${encodeURIComponent(call.run_id)}`}>
                Run: {call.run_recipe_name || 'Recipe run'}
              </Button>
            )}
            {attachedRecipes.slice(0, 2).map((r) => (
              <Button size="sm" key={r.id} href={`#/recipes/${encodeURIComponent(r.id)}`}>
                {r.is_one_shot ? 'One-shot' : 'Recipe'}: {r.name}
              </Button>
            ))}
            <TextButton onClick={() => setLinkModalOpen(true)}>Edit links</TextButton>
          </div>

          <CallRecording key={call.id} call={call} />

          <StepsTaken key={`steps-${call.id}`} type="call" id={call.id} start={{
            at: call.started_at, icon: 'phone', text: call.direction === 'inbound' ? `${callerTitle} called` : `Call to ${callerTitle}`,
            state: { completed: 'Finished', failed: 'Failed', no_answer: 'No answer', voicemail: 'Voicemail', busy: 'Busy', queued: 'Running' }[call.status],
          }} />

          {/* Detail Sub-tabs */}
          <Segmented
            size="sm"
            label="Call details"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'transcript', label: 'Transcript' },
              { value: 'notes', label: `Notes & activity${call.note_count ? ` (${call.note_count})` : ''}` },
              { value: 'tasks', label: `Tasks & automations (${linkedTasks.length + attachedRecipes.length})` },
            ]}
          />

          {tab === 'transcript' && (
            <div className="space-y-3">
              {call.summary && (
                <div className="rounded-lg border border-line bg-paper/50 p-3">
                  <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Summary</div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink"><LinkedText>{call.summary}</LinkedText></p>
                </div>
              )}

              <TranscriptBubbles
                transcript={call.transcript}
                contactName={callerTitle}
                assistantName={call.assistant_name || 'AI Assistant'}
                maxHeightClass="max-h-[520px]"
              />

              {actionItems.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Suggested follow-ups</div>
                  <ul className="space-y-1">
                    {actionItems.map((item, i) => {
                      const label = typeof item === 'string' ? item : item?.title || item?.text || item?.name || JSON.stringify(item);
                      return (
                        <li key={i} className="panel-inset flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-ink">
                          <span className="min-w-0 flex-1">{label}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setTaskFor({ about: label })}
                          >
                            Add task
                          </Button>
                          <EventLink variant="ghost" callId={call.id} about={label} />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {extractedEntries.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-line">
                  <div className="border-b border-line bg-paper/60 px-3 py-1.5 text-2xs font-semibold uppercase tracking-wide text-muted">
                    Extracted details
                  </div>
                  <DataTable size="sm">
                    <tbody>
                      {extractedEntries.map(([k, v]) => (
                        <tr key={k}>
                          <th scope="row" className="w-1/3 bg-paper/40 text-left font-medium text-muted">
                            {k.replace(/_/g, ' ')}
                          </th>
                          <td className="text-ink">
                            {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </DataTable>
                </div>
              )}
            </div>
          )}

          {tab === 'notes' && (
            <ActivityList type="call" id={call.id} />
          )}

          {tab === 'tasks' && (
            <div className="space-y-3 sm:space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Heading size="label">Follow-up tasks ({linkedTasks.length})</Heading>
                  <div className="flex items-center gap-1.5">
                    <EventLink callId={call.id} />
                    <Button size="sm" variant="primary" onClick={() => setTaskFor({})}>Add task</Button>
                  </div>
                </div>
                {linkedTasks.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-line bg-paper/40 p-3 text-xs text-muted">
                    No follow-up tasks linked to this call yet.
                  </p>
                ) : (
                  <ul className="panel-inset divide-y divide-line">
                    {linkedTasks.map((t) => (
                      <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <a href={`#/tasks?task=${encodeURIComponent(t.id)}`} className={cx('font-semibold text-brand hover:underline', t.done_at && 'line-through text-muted')}>
                            {t.name}
                          </a>
                          <div className="text-2xs text-muted">
                            {t.project_name || 'Project'}{t.due_on ? ` · Due ${t.due_on}` : ''}
                          </div>
                        </div>
                        <Tag tone={t.done_at ? 'success' : 'neutral'}>{t.done_at ? 'Done' : (t.stage || t.work_state || 'Open')}</Tag>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Heading size="label">One-shots &amp; recipes ({attachedRecipes.length})</Heading>
                  <Button size="sm" variant="primary" onClick={() => setAiModalOpen(true)}>
                    <SparkleGlyph />
                    Create one-shot
                  </Button>
                </div>
                {attachedRecipes.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-line bg-paper/40 p-3 text-xs text-muted">
                    No one-shot automations attached to this call yet.
                  </p>
                ) : (
                  <ul className="panel-inset divide-y divide-line">
                    {attachedRecipes.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <a href={`#/recipes/${encodeURIComponent(r.id)}`} className="font-medium text-brand hover:underline">
                          {r.name}
                        </a>
                        <Tag tone={r.is_one_shot ? 'warning' : 'info'}>{r.is_one_shot ? 'One-shot' : 'Recipe'}</Tag>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {auditEvents.length > 0 && (
                <div className="space-y-2">
                  <Heading size="label">Call events ({auditEvents.length})</Heading>
                  <ul className="divide-y divide-line/70 rounded-lg border border-line bg-paper/40 text-xs">
                    {auditEvents.slice(0, 20).map((ev) => (
                      <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                        <span className="font-medium text-ink">{ev.type}</span>
                        <span className="text-2xs text-muted">{ev.actor} · {formatCallShortTime(ev.at)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      {aiModalOpen && (
        <AiNextStepModal
          kind="call"
          item={call}
          onClose={() => setAiModalOpen(false)}
          onCompleted={(msg) => {
            setNotice(msg);
            detail.reload();
            onChanged?.();
          }}
        />
      )}
      {callbackOpen && (
        <CallbackBuilder
          call={call}
          close={() => {
            setCallbackOpen(false);
            detail.reload();
            onChanged?.();
          }}
        />
      )}
      {taskFor && (
        <CreateTaskModal
          call={call}
          about={taskFor.about}
          onClose={() => setTaskFor(null)}
          onCreated={() => {
            setNotice('Follow-up task created.');
            detail.reload();
            onChanged?.();
          }}
        />
      )}
      {runModalOpen && (
        <RunRecipePickerModal
          call={call}
          onClose={() => setRunModalOpen(false)}
          onStarted={() => {
            detail.reload();
            onChanged?.();
          }}
        />
      )}
      {linkModalOpen && (
        <LinkCallObjectsModal
          call={call}
          onClose={() => setLinkModalOpen(false)}
          onSaved={async (updated) => {
            setLinkModalOpen(false);
            detail.setData(updated);
            setNotice('Related links updated.');
            await onChanged?.();
          }}
        />
      )}
    </div>
    </>
  );
}

function LogDeviceCallModal({ prefill = {}, onClose, onSaved }) {
  const contacts = useLoad(() => api.get('/api/contacts', { limit: 200 }).catch(() => []), 'log-call-contacts');
  const properties = useLoad(() => api.get('/api/properties', { limit: 200 }).catch(() => []), 'log-call-properties');
  const deals = useLoad(() => api.get('/api/deals', { limit: 200 }).catch(() => []), 'log-call-deals');

  const [direction, setDirection] = useState(prefill.direction || 'outbound');
  const [phone, setPhone] = useState(prefill.phone || '');
  const [contactId, setContactId] = useState(prefill.contact_id || '');
  const [propertyId, setPropertyId] = useState(prefill.property_id || '');
  const [dealId, setDealId] = useState(prefill.deal_id || '');
  const [status, setStatus] = useState('completed');
  const [durationMins, setDurationMins] = useState('');
  const [urgency, setUrgency] = useState('normal');
  const [summary, setSummary] = useState(prefill.summary || '');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const durationSec = durationMins ? Math.round(Number(durationMins) * 60) : 0;
      const created = await api.post('/api/calls/log-manual', {
        direction,
        phone: phone.trim() || undefined,
        contact_id: contactId || null,
        property_id: propertyId || null,
        deal_id: dealId || null,
        company_id: prefill.company_id || null,
        status,
        duration_sec: Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0,
        urgency,
        summary: summary.trim(),
        notes: notes.trim(),
      });
      onSaved?.(created);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Log device call"
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={busy || (!phone.trim() && !contactId)}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </>
      )}
    >
      <form onSubmit={submit} className="space-y-3">
        <ErrorNotice error={error} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            size="sm"
            label="Direction"
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'outbound', label: 'Outbound' },
              { value: 'inbound', label: 'Inbound' },
            ]}
          />
          <div className="w-36">
            <Select
              value={status}
              onChange={setStatus}
              aria-label="Outcome"
              options={[
                { value: 'completed', label: 'Completed' },
                { value: 'no_answer', label: 'No answer' },
                { value: 'voicemail', label: 'Voicemail' },
                { value: 'busy', label: 'Busy' },
                { value: 'failed', label: 'Failed' },
              ]}
            />
          </div>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <TextInput label="Phone number" value={phone} onChange={setPhone} placeholder="+44 7700 900000" />
          <Select
            label="Contact (optional)"
            value={contactId}
            onChange={setContactId}
            options={[
              { value: '', label: 'Auto-match by phone' },
              ...(contacts.data || []).map((c) => ({ value: c.id, label: `${c.name}${c.phone ? ` (${c.phone})` : ''}` })),
            ]}
          />
          <Select
            label="Property (optional)"
            value={propertyId}
            onChange={setPropertyId}
            options={[
              { value: '', label: 'None' },
              ...(properties.data || []).map((p) => ({ value: p.id, label: p.name || p.address || p.id })),
            ]}
          />
          <Select
            label="Deal (optional)"
            value={dealId}
            onChange={setDealId}
            options={[
              { value: '', label: 'None' },
              ...(deals.data || []).map((d) => ({ value: d.id, label: d.data?.address || d.data?.name || d.id })),
            ]}
          />
          <TextInput label="Duration (minutes)" type="number" step="0.5" min="0" value={durationMins} onChange={setDurationMins} placeholder="e.g. 3.5" />
          <Select
            label="Urgency"
            value={urgency}
            onChange={setUrgency}
            options={[
              { value: 'normal', label: 'Normal' },
              { value: 'urgent', label: 'Urgent' },
              { value: 'low', label: 'Low' },
            ]}
          />
        </div>
        <TextInput label="Summary" value={summary} onChange={setSummary} placeholder="Short 1-line summary of the call" />
        <div className="space-y-1.5">
          <div className="flex justify-end">
            <VoiceNoteButton
              contextType="call"
              contextLabel={summary || 'Call'}
              onResult={(res) => {
                if (!summary && res.summary) setSummary(res.summary.slice(0, 140));
                setNotes((prev) => [prev, res.notes || res.summary].filter(Boolean).join('\n\n'));
              }}
            />
          </div>
          <TextArea label="Notes (optional)" value={notes} onChange={setNotes} rows={3} placeholder="Detailed call notes, quotes, next steps…" />
        </div>
      </form>
    </Modal>
  );
}

function LinkCallObjectsModal({ call, onClose, onSaved }) {
  const contacts = useLoad(() => api.get('/api/contacts', { limit: 200 }).catch(() => []), 'link-call-contacts');
  const companies = useLoad(() => api.get('/api/companies', { limit: 200 }).catch(() => []), 'link-call-companies');
  const properties = useLoad(() => api.get('/api/properties', { limit: 200 }).catch(() => []), 'link-call-properties');
  const deals = useLoad(() => api.get('/api/deals', { limit: 200 }).catch(() => []), 'link-call-deals');

  const [contactId, setContactId] = useState(call.contact_id || '');
  const [companyId, setCompanyId] = useState(call.company_id || call.resolved_company_id || '');
  const [propertyId, setPropertyId] = useState(call.property_id || '');
  const [dealId, setDealId] = useState(call.deal_id || call.resolved_deal_id || '');
  const [urgency, setUrgency] = useState(call.triage?.urgency || 'normal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.patch(`/api/calls/${encodeURIComponent(call.id)}`, {
        contact_id: contactId || null,
        company_id: companyId || null,
        property_id: propertyId || null,
        deal_id: dealId || null,
        urgency,
      });
      onSaved?.(updated);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Link related objects"
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save links'}
          </Button>
        </>
      )}
    >
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Select
          label="Contact"
          value={contactId}
          onChange={setContactId}
          options={[
            { value: '', label: 'Unlinked' },
            ...(contacts.data || []).map((c) => ({ value: c.id, label: `${c.name}${c.phone ? ` (${c.phone})` : ''}` })),
          ]}
        />
        <Select
          label="Company"
          value={companyId}
          onChange={setCompanyId}
          options={[
            { value: '', label: 'Unlinked' },
            ...(companies.data || []).map((co) => ({ value: co.id, label: co.name || co.id })),
          ]}
        />
        <Select
          label="Property"
          value={propertyId}
          onChange={setPropertyId}
          options={[
            { value: '', label: 'Unlinked' },
            ...(properties.data || []).map((p) => ({ value: p.id, label: p.name || p.address || p.id })),
          ]}
        />
        <Select
          label="Deal"
          value={dealId}
          onChange={setDealId}
          options={[
            { value: '', label: 'Unlinked' },
            ...(deals.data || []).map((d) => ({ value: d.id, label: d.data?.address || d.data?.name || d.id })),
          ]}
        />
        <Select
          label="Urgency"
          value={urgency}
          onChange={setUrgency}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'urgent', label: 'Urgent' },
            { value: 'low', label: 'Low' },
          ]}
        />
      </div>
    </Modal>
  );
}
