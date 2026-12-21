import ObjectActions from '../components/ObjectActions.jsx';
import EventLink from '../components/EventLink.jsx';
// Dedicated Calls Inbox (#/calls and #/calls/:id).
// Shows all calls made through NectarOS or synced from Vapi in a master-detail inbox
// with chat-style transcript bubbles, caller attribution, related object links,
// inline notes, follow-up tasks, AI next-step one-shots, AI callbacks, and tel: device calling.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';
import { ActivityList } from '../components/Activity.jsx';
import TranscriptBubbles from '../components/TranscriptBubbles.jsx';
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
  vapi: { label: 'Vapi', cls: 'bg-teal-soft text-teal border-teal/25' },
  device: { label: 'Device', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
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
  const provLabel = prov === 'vapi' ? 'Vapi' : prov === 'device' ? 'Device' : 'Simulated';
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
  const [bucket, setBucket] = useState('active'); // active | unread | urgent | archived | all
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
    ...(bucket === 'unread' ? { inbox: 'new' } : {}),
    ...(bucket === 'urgent' ? { inbox: 'new,read,forwarded,actioned', urgency: 'urgent' } : {}),
    ...(bucket === 'archived' ? { inbox: 'archived' } : {}),
    ...(direction !== 'all' ? { direction } : {}),
    ...(provider ? { provider } : {}),
    ...(category ? { category } : {}),
    ...(query ? { q: query } : {}),
  }), [bucket, direction, provider, category, query]);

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
        <PageHeader eyebrow="Voice & Vapi" title="Calls" subtitle="Call history, transcripts, and follow-ups" />
        <Notice tone="info">The Calls inbox is only available to account owners.</Notice>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <PageHeader
        eyebrow="Voice & Vapi"
        title="Calls"
        subtitle="Call history synced from Vapi, AI automations, and device calls"
        actions={(
          <>
            <Button size="sm" onClick={handleSyncVapi} disabled={syncing}>
              {syncing ? 'Syncing Vapi…' : 'Sync from Vapi'}
            </Button>
            <Button size="sm" onClick={() => setLogModalPrefill({})}>
              + Log device call
            </Button>
            <Button size="sm" variant="accent" onClick={() => navigate('/call')}>
              + New AI call
            </Button>
            <Button size="sm" variant="ghost" disabled={!items.length} onClick={() => exportCallsCsv(items)}>
              Export CSV
            </Button>
          </>
        )}
      />

      {vapiStatus.data && !vapiStatus.data.configured && (
        <Notice tone="neutral">
          Vapi is not connected yet — showing local and simulated calls. Connect your Vapi API key in{' '}
          <a href="#/settings/recipes" className="font-medium text-teal underline">Settings › Recipes &amp; calls</a>{' '}
          to sync live call history.
        </Notice>
      )}
      {notice && <Notice tone="success">{notice}</Notice>}
      <ErrorNotice error={error || callsLoad.error} onRetry={reloadAll} />

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <button
          type="button"
          onClick={() => setBucket('all')}
          className="rounded-xl border border-line bg-white px-3 py-2 text-left shadow-card transition hover:border-teal/40"
        >
          <div className="text-[11px] font-medium text-muted">Total calls</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{summary.total}</div>
          <div className="text-[10.5px] text-muted">{summary.inbound} in · {summary.outbound} out</div>
        </button>
        <button
          type="button"
          onClick={() => setBucket('unread')}
          className={cx(
            'rounded-xl border px-3 py-2 text-left shadow-card transition',
            bucket === 'unread' ? 'border-teal bg-teal-soft/50' : 'border-line bg-white hover:border-teal/40',
          )}
        >
          <div className="text-[11px] font-medium text-muted">Unread</div>
          <div className={cx('font-display text-lg font-bold leading-tight tabular-nums', summary.unread > 0 ? 'text-teal' : 'text-ink')}>
            {summary.unread}
          </div>
          <div className="text-[10.5px] text-muted">New calls to review</div>
        </button>
        <button
          type="button"
          onClick={() => setBucket('urgent')}
          className={cx(
            'rounded-xl border px-3 py-2 text-left shadow-card transition',
            bucket === 'urgent' ? 'border-rose-300 bg-rose-50' : 'border-line bg-white hover:border-rose-200',
          )}
        >
          <div className="text-[11px] font-medium text-muted">Urgent</div>
          <div className={cx('font-display text-lg font-bold leading-tight tabular-nums', summary.urgent > 0 ? 'text-rose-700' : 'text-ink')}>
            {summary.urgent}
          </div>
          <div className="text-[10.5px] text-muted">Active urgent calls</div>
        </button>
        <div className="rounded-xl border border-line bg-white px-3 py-2 shadow-card">
          <div className="text-[11px] font-medium text-muted">Talk time</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">
            {formatTotalDuration(summary.totalDurationSec)}
          </div>
          <div className="text-[10.5px] text-muted">{summary.device} device · {summary.mock} sim</div>
        </div>
        <div className="col-span-2 rounded-xl border border-line bg-white px-3 py-2 shadow-card sm:col-span-1">
          <div className="text-[11px] font-medium text-muted">Vapi synced</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{summary.vapi}</div>
          <div className="truncate text-[10.5px] text-muted">
            {summary.lastSyncedAt ? `Last: ${formatCallShortTime(summary.lastSyncedAt)}` : 'Not synced yet'}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="space-y-2 rounded-2xl border border-line bg-white p-2.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search callers, phones, summaries, transcripts, properties…"
            aria-label="Search calls"
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-line bg-paper/60 px-2.5 text-[13px] text-ink placeholder:text-muted/70 focus:border-teal focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-soft"
          />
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {[
              { id: 'active', label: 'Active' },
              { id: 'unread', label: `Unread (${summary.unread})` },
              { id: 'urgent', label: `Urgent (${summary.urgent})` },
              { id: 'archived', label: 'Archived' },
              { id: 'all', label: 'All calls' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBucket(tab.id)}
                className={cx(
                  'inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-xs font-medium transition',
                  bucket === tab.id ? 'border-teal bg-teal-soft text-teal' : 'border-line bg-white text-muted hover:text-ink',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <div className="w-36">
              <Select value={provider} onChange={setProvider} aria-label="Filter by source" options={PROVIDER_OPTIONS} />
            </div>
            <div className="w-36">
              <Select value={category} onChange={setCategory} aria-label="Filter by category" options={CATEGORY_OPTIONS} />
            </div>
            {hasFilters && <Button size="sm" variant="ghost" onClick={resetFilters}>Reset</Button>}
          </div>
        </div>
      </div>

      {/* Master-detail Inbox Layout */}
      <div className="grid gap-3 lg:grid-cols-[380px_minmax(0,1fr)]">
        {/* LEFT PANE: Call list */}
        <aside className={cx('min-w-0', selectedId && 'hidden lg:block')}>
          <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto">
            {callsLoad.loading && !callsLoad.data ? (
              <div className="p-4"><Loading /></div>
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="font-display text-sm font-bold text-ink">No calls found</p>
                <p className="mt-1 text-xs text-muted">
                  {hasFilters
                    ? 'Try adjusting or resetting your filters.'
                    : 'Sync your Vapi call history, log a device call, or place an AI call.'}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {hasFilters && <Button size="sm" onClick={resetFilters}>Reset filters</Button>}
                  <Button size="sm" variant="primary" onClick={handleSyncVapi} disabled={syncing}>Sync Vapi</Button>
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
                          'flex w-full flex-col gap-1 px-3 py-2.5 text-left transition hover:bg-paper/60',
                          isSelected && 'bg-teal-soft/55 ring-1 ring-inset ring-teal/30',
                          isUnread && !isSelected && 'bg-white',
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <DirectionIcon direction={c.direction} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={cx('flex min-w-0 items-center gap-1.5 text-[13px]', isUnread ? 'font-bold text-ink' : 'font-semibold text-ink/90')}>
                                {isUnread && <span className="h-2 w-2 shrink-0 rounded-full bg-teal" aria-label="Unread" />}
                                <span className="truncate">{title}</span>
                              </span>
                              <span className="shrink-0 text-[10.5px] tabular-nums text-muted">{formatCallShortTime(c.started_at)}</span>
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                              {c.summary || `${c.direction === 'inbound' ? 'Inbound' : 'Outbound'} call (${c.status})`}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pl-8">
                          {isUrgent && <Tag tone="solidDanger" className="py-0 text-[9.5px] uppercase tracking-wider">Urgent</Tag>}
                          <span className={cx('inline-flex items-center rounded border px-1.5 py-0 text-[10px] font-semibold', prov.cls)}>
                            {prov.label}
                          </span>
                          <span className="rounded bg-paper px-1.5 py-0 font-mono text-[10px] tabular-nums text-ink/75">
                            {formatDuration(c.duration_sec)}
                          </span>
                          {c.status && c.status !== 'completed' && (
                            <span className="rounded bg-amber-50 px-1.5 py-0 text-[10px] font-medium text-amber-800">
                              {c.status.replace('_', ' ')}
                            </span>
                          )}
                          <span className="truncate text-[10.5px] text-muted" title={`${attr.verb} ${attr.who}`}>
                            {attr.who}
                          </span>
                          {c.property_name && (
                            <span className="max-w-[120px] truncate rounded-full border border-line bg-white px-1.5 py-0 text-[10px] font-medium text-teal">
                              {c.property_name}
                            </span>
                          )}
                          {c.task_count > 0 && (
                            <span className="rounded-full bg-paper px-1.5 py-0 text-[10px] font-medium text-ink/75">
                              {c.task_count} {c.task_count === 1 ? 'task' : 'tasks'}
                            </span>
                          )}
                          {c.note_count > 0 && (
                            <span className="rounded-full bg-paper px-1.5 py-0 text-[10px] font-medium text-ink/75">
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
        <main className={cx('min-w-0', !selectedId && 'hidden lg:block')}>
          {!selectedId ? (
            <Card>
              <div className="py-16 text-center">
                <p className="font-display text-sm font-bold text-ink">Select a call to view transcript and actions</p>
                <p className="mt-1 text-xs text-muted">
                  Inspect chat-style transcripts, notes, related objects, AI automations, and callback options.
                </p>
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
        </main>
      </div>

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
  const [taskModalCall, setTaskModalCall] = useState(null);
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
    setBusy('patch');
    setError(null);
    setNotice(null);
    try {
      const updated = await api.patch(`/api/calls/${encodeURIComponent(callId)}`, patch);
      detail.setData(updated);
      if (msg) setNotice(msg);
      await onChanged?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  if (detail.loading && !call) return <Card><Loading /></Card>;
  if (detail.error && !call) {
    return (
      <div className="space-y-2">
        <div className="lg:hidden"><Button size="sm" onClick={onBack}>← Back to calls</Button></div>
        <ErrorNotice error={detail.error} onRetry={detail.reload} />
      </div>
    );
  }
  if (!call) return null;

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
    <div className="space-y-3">
      <div className="lg:hidden">
        <Button size="sm" variant="ghost" onClick={onBack}>← Back to calls</Button>
      </div>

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
                  <h2 className="font-display text-lg font-bold leading-snug text-ink">
                    {call.contact_id ? (
                      <a href={`#/contact/${encodeURIComponent(call.contact_id)}`} className="hover:text-teal hover:underline">
                        {callerTitle}
                      </a>
                    ) : callerTitle}
                  </h2>
                  {phone && call.contact_name && <span className="font-mono text-xs text-muted">{phone}</span>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  <span>{formatLondonDateTime(call.started_at)}</span>
                  <span className="rounded bg-paper px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-ink">
                    {formatDuration(call.duration_sec)}
                  </span>
                  <span className="capitalize">{call.direction}</span>
                  <span>· {String(call.status || 'completed').replace('_', ' ')}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>
                    {attr.verb} <strong className="font-semibold text-ink">{attr.who}</strong>
                  </span>
                  <span className={cx('inline-flex items-center rounded border px-1.5 py-0 text-[10px] font-semibold', prov.cls)}>
                    {attr.source}
                  </span>
                  {call.from_number && call.to_number && (
                    <span className="font-mono text-[10.5px] text-muted">
                      {call.from_number} → {call.to_number}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Tag tone={URGENCY_TONE[urgency] || 'neutral'} className="text-[10px] uppercase tracking-wider">{urgency}</Tag>
              <Tag tone={CATEGORY_TONE[category] || 'neutral'} className="text-[10px] uppercase tracking-wider">{category}</Tag>
              {call.contact_do_not_call && <Tag tone="danger">Do not call</Tag>}
            </div>
          </div>

          <ObjectActions>

            <Button size="sm" variant="accent" disabled={!!busy} onClick={() => setAiModalOpen(true)}>
              <SparkleGlyph />
              AI next step
            </Button>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => setCallbackOpen(true)}>
              AI callback
            </Button>
            {dialHref && (
              <a
                href={dialHref}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal/35 bg-white px-2.5 text-xs font-semibold text-teal transition hover:bg-teal-soft"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />
                </svg>
                Call from device
              </a>
            )}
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
            <Button size="sm" disabled={!!busy} onClick={() => setTaskModalCall(call)}>
              + Task
            </Button><EventLink/>
            <Button size="sm" disabled={!!busy} onClick={() => setRunModalOpen(true)}>
              Run recipe…
            </Button>
            <div className="ml-auto flex items-center gap-1">
              {call.inbox_state === 'archived' ? (
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => patchCall({ inbox_state: 'read' }, 'Restored to inbox.')}>
                  Restore
                </Button>
              ) : (
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => patchCall({ inbox_state: 'archived' }, 'Archived.')}>
                  Archive
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={!!busy}
                onClick={() => patchCall({ inbox_state: call.inbox_state === 'new' ? 'read' : 'new' })}
              >
                {call.inbox_state === 'new' ? 'Mark read' : 'Mark unread'}
              </Button>
            </div>
          </ObjectActions>

          {/* Related Objects Bar */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Related:</span>
            {call.contact_id && (
              <a href={`#/contact/${encodeURIComponent(call.contact_id)}`} className="inline-flex items-center rounded-full border border-line bg-paper/60 px-2.5 py-0.5 font-medium text-teal hover:border-teal/40 hover:underline">
                Contact: {call.contact_name || 'Open'}
              </a>
            )}
            {call.resolved_company_id && (
              <a href={`#/company/${encodeURIComponent(call.resolved_company_id)}`} className="inline-flex items-center rounded-full border border-line bg-paper/60 px-2.5 py-0.5 font-medium text-teal hover:border-teal/40 hover:underline">
                Company: {call.company_name || 'Open'}
              </a>
            )}
            {call.property_id && (
              <a href={`#/property/${encodeURIComponent(call.property_id)}`} className="inline-flex items-center rounded-full border border-line bg-paper/60 px-2.5 py-0.5 font-medium text-teal hover:border-teal/40 hover:underline">
                Property: {call.property_name || 'Open'}
              </a>
            )}
            {call.resolved_deal_id && (
              <a href={`#/deal/${encodeURIComponent(call.resolved_deal_id)}`} className="inline-flex items-center rounded-full border border-line bg-paper/60 px-2.5 py-0.5 font-medium text-teal hover:border-teal/40 hover:underline">
                Deal: {call.deal_title || 'Open'}
              </a>
            )}
            {call.run_id && (
              <a href={`#/recipes/runs/${encodeURIComponent(call.run_id)}`} className="inline-flex items-center rounded-full border border-teal/25 bg-teal-soft/60 px-2.5 py-0.5 font-medium text-teal hover:underline">
                Run: {call.run_recipe_name || 'Recipe run'} →
              </a>
            )}
            {attachedRecipes.slice(0, 2).map((r) => (
              <a key={r.id} href={`#/recipes/${encodeURIComponent(r.id)}`} className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 hover:underline">
                {r.is_one_shot ? 'One-shot' : 'Recipe'}: {r.name}
              </a>
            ))}
            <button
              type="button"
              onClick={() => setLinkModalOpen(true)}
              className="inline-flex items-center rounded-full border border-dashed border-line bg-white px-2 py-0.5 text-[11px] font-medium text-muted hover:border-teal hover:text-teal"
            >
              + Link / edit
            </button>
          </div>

          {call.recording_url && (
            <div className="rounded-xl border border-line bg-paper/40 p-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                <span className="font-semibold uppercase tracking-wide">Recording</span>
                {call.recording_expires_at && <span>Retained until {formatLondonDateTime(call.recording_expires_at, { hour: undefined, minute: undefined })}</span>}
              </div>
              <audio controls src={call.recording_url} className="w-full" />
            </div>
          )}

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
                <div className="rounded-xl border border-line bg-paper/50 p-3">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Summary</div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">{call.summary}</p>
                </div>
              )}

              {actionItems.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Suggested follow-ups</div>
                  <ul className="space-y-1">
                    {actionItems.map((item, i) => {
                      const label = typeof item === 'string' ? item : item?.title || item?.text || item?.name || JSON.stringify(item);
                      return (
                        <li key={i} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-ink">
                          <span className="min-w-0 flex-1">{label}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setTaskModalCall({ ...call, action_items: [label] })}
                          >
                            + Task
                          </Button><EventLink/>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <TranscriptBubbles
                transcript={call.transcript}
                contactName={callerTitle}
                assistantName={call.assistant_name || 'AI Assistant'}
                maxHeightClass="max-h-[520px]"
              />

              {extractedEntries.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-line">
                  <div className="border-b border-line bg-paper/60 px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                    Extracted details
                  </div>
                  <table className="w-full text-xs">
                    <tbody>
                      {extractedEntries.map(([k, v]) => (
                        <tr key={k} className="border-b border-line/70 last:border-0">
                          <th scope="row" className="w-1/3 bg-paper/40 px-3 py-1.5 text-left font-medium text-muted">
                            {k.replace(/_/g, ' ')}
                          </th>
                          <td className="px-3 py-1.5 text-ink">
                            {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'notes' && (
            <ActivityList type="call" id={call.id} />
          )}

          {tab === 'tasks' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Follow-up tasks ({linkedTasks.length})</h3>
                  <Button size="sm" variant="primary" onClick={() => setTaskModalCall(call)}>+ Create task</Button><EventLink/>
                </div>
                {linkedTasks.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line bg-paper/40 p-3 text-xs text-muted">
                    No follow-up tasks linked to this call yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-line rounded-xl border border-line bg-white">
                    {linkedTasks.map((t) => (
                      <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <a href={`#/tasks?task=${encodeURIComponent(t.id)}`} className={cx('font-semibold text-teal hover:underline', t.done_at && 'line-through text-muted')}>
                            {t.name}
                          </a>
                          <div className="text-[11px] text-muted">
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
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">One-shots &amp; recipes ({attachedRecipes.length})</h3>
                  <Button size="sm" variant="accent" onClick={() => setAiModalOpen(true)}>
                    <SparkleGlyph />
                    Create one-shot
                  </Button>
                </div>
                {attachedRecipes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line bg-paper/40 p-3 text-xs text-muted">
                    No one-shot automations attached to this call yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-line rounded-xl border border-line bg-white">
                    {attachedRecipes.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <a href={`#/recipes/${encodeURIComponent(r.id)}`} className="font-semibold text-teal hover:underline">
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
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Call events ({auditEvents.length})</h3>
                  <ul className="divide-y divide-line/70 rounded-xl border border-line bg-paper/40 text-xs">
                    {auditEvents.slice(0, 20).map((ev) => (
                      <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                        <span className="font-medium text-ink">{ev.type}</span>
                        <span className="text-[11px] text-muted">{ev.actor} · {formatCallShortTime(ev.at)}</span>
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
      {taskModalCall && (
        <CreateTaskModal
          call={taskModalCall}
          onClose={() => setTaskModalCall(null)}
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
          <Button variant="accent" onClick={submit} disabled={busy || (!phone.trim() && !contactId)}>
            {busy ? 'Saving…' : 'Save call log'}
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
        <TextArea label="Notes (optional)" value={notes} onChange={setNotes} rows={3} placeholder="Detailed call notes, quotes, next steps…" />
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
          <Button variant="accent" onClick={save} disabled={busy}>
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
