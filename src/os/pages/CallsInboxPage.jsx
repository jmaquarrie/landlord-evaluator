import {ContactStar,useImportant} from '../components/ImportantContacts.jsx';
import PhoneConversation, {PhoneContact} from '../components/PhoneConversation.jsx';
import { SelectVisible, InboxActions, useInboxBatch } from '../components/InboxBatch.jsx';
import { watchFallback } from '../refreshFallback.js';
import { InlineNote } from '../components/Activity.jsx';
import { csvCell } from '../../lib/csv.js';
import { useInboxCounts } from '../inboxCounts.js';
import { todayIso } from '../format.js';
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
import { Button, Card, Notice, Segmented, Select, Tag, TextArea, TextInput, cx, BackLink, TextButton, Heading, DataTable } from '../../components/ui.jsx';
import { navigate, hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, PageHeader, RequireServer, SkeletonDetail, SkeletonList } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';
import InboxBar, { InboxCount, withCount } from '../components/InboxBar.jsx';
import RemindMenu from '../components/RemindMenu.jsx';
import { showToast } from '../toast.js';
import { useSession, entityFilter } from '../session.jsx';
import { startCall, newSms } from '../components/DirectCall.jsx';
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
import FormModal, { Fields, More } from '../components/FormModal.jsx';

const PROVIDER_META = {
  vapi: { label: 'Vapi', cls: 'bg-brand-soft text-brand border-brand/25' },
  device: { label: 'Device', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  telnyx: { label: 'Telnyx', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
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
  { value: 'vapi', label: 'Vapi calls & SMS' },
  { value: 'telnyx', label: 'Telnyx calls & SMS' },
  { value: 'device', label: 'Device calls' },
  { value: 'mock', label: 'Simulated' },
];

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
  const provLabel = prov === 'vapi' ? 'Vapi' : prov === 'device' ? 'Device' : prov === 'telnyx' ? 'Telnyx' : 'Simulated';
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
        `${c.media==='sms'?'SMS':attr.who} (${attr.source})`,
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
  a.download = `nectaros-calls-${todayIso()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function CallsInboxPage({ embedded,id = null }) {
  return (
    <RequireServer title="Calls &amp; SMS">
      <CallsInboxView embedded={embedded} routeCallId={id} />
    </RequireServer>
  );
}

function CallsInboxView({ embedded,routeCallId }) {
  const {order,highlight}=useImportant();
  const session = useSession();
  const [media,setMedia]=useState('all');
  const [bucket, setBucket] = useState(() => hashQuery().unread ? 'unread' : 'active'); // active | unread | archived | all
  const [urgentOnly, setUrgentOnly] = useState(false);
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
    media, sort: 'recent',
    limit: 200,
    ...(bucket === 'later' ? {inbox:'later'} : {}),
    ...(bucket === 'active' ? { inbox: 'new,read,forwarded,actioned' } : {}),
    ...(bucket === 'unread' ? { inbox: 'new', ...entityFilter(session), property_id:session.property?.id } : {}),
    ...(urgentOnly ? { urgency: 'urgent' } : {}),
    ...(bucket === 'archived' ? { inbox: 'archived' } : {}),
    ...(direction !== 'all' ? { direction } : {}),
    ...(provider ? { provider } : {}),
    ...(category ? { category } : {}),
    ...(query ? { q: query } : {}),
  }), [media, bucket, urgentOnly, direction, provider, category, query, session.entityId, session.property?.id]);

  const callsLoad = useLoad(
    () => (session.isOwner ? api.get('/api/calls', listParams) : Promise.resolve([])),
    `calls-page-list-${JSON.stringify(listParams)}`,
  );
  const { phone: summaryLoad } = useInboxCounts();
  const vapiStatus = useLoad(
    () => (session.isOwner && session.can('recipes') ? api.get('/api/recipes/vapi/status', { check: 0 }).catch(() => null) : Promise.resolve(null)),
    'calls-page-vapi-status',
  );

  const items = order(callsLoad.data || []);
  const summary = summaryLoad.data || { total: 0, unread: 0, urgent: 0, vapi: 0, device: 0, mock: 0, totalDurationSec: 0, lastSyncedAt: null };
  const hasFilters = media!=='all' || bucket !== 'active' || urgentOnly || direction !== 'all' || Boolean(provider) || Boolean(category) || Boolean(query);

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

  const [checked,check]=useState([]);

  const picked=items.filter(c=>checked.includes(c.id));
  useEffect(()=>{check([]);},[listParams]);
  const hasReminders = Boolean(summary.nextReminder);
  useEffect(() => watchFallback(callsLoad.reload, { timed: hasReminders }), [callsLoad.reload, hasReminders]);
  const {busy:batchBusy, run, bar} = useInboxBatch({
    keyOf: c => c.id, checked: check, refresh: reloadAll,
    write: async (c, patch) => {
      await api.patch('/api/calls/'+c.id, patch);
      return { inbox_state:c.inbox_state, remind_at:c.remind_at || null };
    },
    after: changed => {
      if (changed.some(c => c.id === selectedId)) { setSelectedId(null); if (routeCallId) navigate(embedded?'/inbox':'/calls'); }
    },
  });
  const batch = patch => run(picked, () => patch);
  const handleSyncVapi = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post('/api/calls/sync-vapi', { limit: 100, includeSms:true });
      setNotice(`Checked Vapi: ${res.added} added, ${res.updated} updated, ${res.skipped} unchanged. ${res.sms?.error || (res.sms?.added||0)+' SMS added.'}`);
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setSyncing(false);
    }
  };

  const resetFilters = () => {
    setMedia('all');
    setBucket('active');
    setUrgentOnly(false);
    setDirection('all');
    setProvider('');
    setCategory('');
    setSearchInput('');
    setQuery('');
  };

  const selectCall = (callId) => {
    setSelectedId(callId);
    if (callId && routeCallId !== callId) {
      navigate(`/calls/${encodeURIComponent(callId)}`);
    }
  };

  if (!session.isOwner) {
    return (
      <div className="space-y-3">
        <PageHeader title="Calls &amp; SMS" />
        <Notice tone="info">The Calls &amp; SMS inbox is only available to account owners.</Notice>
      </div>
    );
  }

  return (
    <>
      <div className={cx(selectedId && 'hidden lg:block')}>
        <PageHeader
          title="Calls &amp; SMS"
          refresh={{ busy: syncing, onClick: handleSyncVapi }}
          actions={<Button onClick={()=>newSms()}>New SMS</Button>}
          menu={[
            {label:'New SMS',onClick:()=>newSms()},
            session.can('recipes') && { label: 'AI call', onClick: () => setCalling(true) },
            { label: 'Log call', onClick: () => setLogModalPrefill({}) },
            session.can('recipes') && { label: 'New one-shot', onClick: () => chooseOneShot() },
            session.can('recipes') && { label: 'New recipe', onClick: () => navigate('/recipes/new') },
            { label: 'Export CSV', disabled: !items.length, onClick: () => exportCallsCsv(items) },
          ]}
          main={{ label: 'New Call', onClick: () => startCall({ onEnded: reloadAll }) }}
        />
      </div>

      <ListFrame className={embedded?"!mx-0":undefined}>
        {!embedded&&<><InboxBar name="Calls &amp; SMS" hideOnPhone={Boolean(selectedId)}
          show={{ value: bucket, onChange: setBucket, options: [
            { value: 'active', label: 'Active' },
            { value: 'unread', label: withCount('Unread', summary.unread) },
            { value: 'later', label: 'Later' },
            { value: 'archived', label: 'Archived' },
            { value: 'all', label: 'All' },
          ] }}
          chips={[{ label: 'Urgent', active: urgentOnly, count: summary.urgent, onClick: () => setUrgentOnly((v) => !v) }]}
          menus={[
            {label:'Type',value:media,onChange:v=>{setMedia(v||'all');setSelectedId(null);if(routeCallId)navigate(embedded?'/inbox':'/calls');},options:[{value:'all',label:'Calls & SMS'},{value:'calls',label:'Calls'},{value:'sms',label:'SMS'}]},
            { label: 'Direction', value: direction, onChange: setDirection,
              options: [{ value: 'all', label: 'In and out' }, { value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }] },
            { label: 'Source', value: provider, onChange: setProvider, options: PROVIDER_OPTIONS },
            { label: 'Category', value: category, onChange: setCategory, options: CATEGORY_OPTIONS },
          ]}
          search={{ label: 'Search calls and texts', value: searchInput, onChange: setSearchInput }}
          onClear={hasFilters ? resetFilters : undefined}
        />

        {(vapiStatus.data && (!vapiStatus.data.configured || vapiStatus.data.issues?.length > 0)) || notice || error || callsLoad.error ? (
          <div className="space-y-2 border-b border-line px-3 py-2 sm:px-5">
            {vapiStatus.data && (!vapiStatus.data.configured || vapiStatus.data.issues?.length > 0) && (
              <Notice tone="neutral">
                {vapiStatus.data.issues?.[0] || 'AI calls are not connected.'}{' '}
                {session.isAdmin && <a href="#/settings/recipes" className="font-medium text-ink underline decoration-edge underline-offset-2">Check Vapi settings</a>}
              </Notice>
            )}
            {notice && <Notice tone="success">{notice}</Notice>}
            <ErrorNotice error={error || callsLoad.error} onRetry={reloadAll} />
          </div>
        ) : null}

        {/* Master-detail Attio Inbox Layout */}
        </>}<div className={embedded?"":"lg:grid lg:min-h-[calc(100dvh-160px)] lg:grid-cols-[360px_minmax(0,1fr)]"}>{!embedded&&
          <aside className={cx('min-w-0 lg:max-h-[calc(100dvh-160px)] lg:overflow-y-auto lg:border-r lg:border-line', selectedId && 'hidden lg:block')}>
            {bar}
            {items.length > 0 && <InboxCount n={items.length} one={media==="sms"?"text":media==="calls"?"call":"item"} />}
            {callsLoad.loading && !callsLoad.data ? (
              <SkeletonList rows={5} className="border-0 shadow-none" />
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="font-display text-sm font-semibold text-ink">No matching calls or messages</p>
                <p className="mt-1 text-xs text-muted">
                  {hasFilters
                    ? 'Try adjusting or resetting your filters.'
                    : 'Calls and synced Vapi texts appear here.'}
                </p>
                {hasFilters && (
                  <div className="mt-3 flex flex-nowrap items-center justify-center gap-1.5">
                    <Button onClick={resetFilters}>Reset filters</Button>
                  </div>
                )}
              </div>
            ) : (
              <><div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-xs">
                <SelectVisible ids={items.map(c => c.id)} count={picked.length} label="Select all calls and messages" disabled={batchBusy} onChange={check} />
                {picked.length || 'Select all'}
                {picked.length>0 && <>
                  <InboxActions busy={batchBusy} label={bucket==='archived' ? 'Restore' : 'Archive'}
                    archive={() => batch({inbox_state:bucket==='archived' ? 'read' : 'archived'})}
                    remind={at => batch({remind_at:at,inbox_state:'new'})} />
                  {bucket==='later' && <Button disabled={batchBusy} onClick={()=>batch({remind_at:null})}>Show now</Button>}
                </>}
              </div>
              <ul className="divide-y divide-line border-b border-line">
                {items.map((c) => {
                  const isSelected = c.id === selectedId;
                  const isUnread = c.inbox_state === 'new';
                  const isUrgent = c.triage?.urgency === 'urgent';
                  const phone = phoneOf(c);
                  const title = c.contact_name || phone || 'Unknown caller';
                  const prov = PROVIDER_META[c.provider] || PROVIDER_META.mock;
                  const attr = callerAttribution(c);

                  return (
                    <li key={c.id} className={cx('flex items-start transition',highlight(c), isSelected ? 'bg-brand-soft/45 relative before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-brand before:pointer-events-none' : checked.includes(c.id) ? 'bg-brand-soft/45' : 'hover:bg-paper/60')}>
                      <label className="flex w-9 shrink-0 cursor-pointer justify-center py-3"><input className="h-4 w-4 accent-brand" type="checkbox" aria-label={'Select '+title} disabled={batchBusy} checked={checked.includes(c.id)} onChange={e=>check(e.target.checked?[...checked,c.id]:checked.filter(id=>id!==c.id))}/></label>
                      <button
                        type="button"
                        onClick={() => selectCall(c.id)}
                        className={cx(
                          'flex min-w-0 flex-1 flex-col gap-1 px-3 py-2.5 text-left transition sm:px-4',
                        )}
                      >
                        <div className="flex items-start gap-2">
                          {c.media==='sms'?<svg role="img" aria-label="SMS" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 4h18v13H9l-6 4zM7 9h10M7 13h6"/></svg>:<DirectionIcon direction={c.direction} />}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={cx('flex min-w-0 items-center gap-1.5 text-sm', isUnread ? 'font-semibold text-ink' : 'font-semibold text-ink/90')}>
                                {isUnread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                                <span className="truncate">{title}</span>
                              </span>
                              <span className="shrink-0 text-xs tabular-nums text-muted">{formatCallShortTime(c.started_at)}</span>
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-xs leading-snug text-muted">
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
                            {c.media==='sms'?'SMS · '+c.direction:formatDuration(c.duration_sec)}
                          </span>
                          {c.status && c.status !== 'completed' && (
                            <Tag tone="warning">{c.status.replace('_', ' ')}</Tag>
                          )}
                          <span className="truncate text-2xs text-muted" title={`${attr.verb} ${c.media==='sms'?null:attr.who}`}>
                            {c.media==='sms'?null:attr.who}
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
              </ul></>
            )}
          </aside>}

          {/* RIGHT PANE: Selected call detail */}
          <section aria-label="Call" className={cx('min-w-0 px-3 py-3 sm:px-5 sm:py-4', !selectedId && 'hidden lg:block')}>
            {!selectedId ? (
              <div className="flex min-h-[320px] items-center justify-center p-8 text-sm text-muted">
                Pick a call or SMS to read it here
              </div>
            ) : (
              selectedId.startsWith('sms-')?<SmsDetail key={selectedId} id={selectedId} back={()=>{setSelectedId(null);navigate(embedded?'/inbox':'/calls');}} changed={reloadAll}/>:
              <CallDetailPane
                key={selectedId}
                callId={selectedId}
                onBack={() => {
                  setSelectedId(null);
                  if (routeCallId) navigate(embedded?'/inbox':'/calls');
                }}
                onChanged={reloadAll}
                onLogDeviceOutcome={(prefill) => setLogModalPrefill(prefill)}
              />
            )}
          </section>
        </div>
      </ListFrame>

      {calling && (
        <AiCallModal onClose={() => setCalling(false)} onPlaced={(name, res) => { setNotice(res?.queued ? `The call to ${name} is made when you approve it on Today.` : `Calling ${name}. The recording and summary show here when the call ends.`); reloadAll(); }} />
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
    </>
  );
}

function SmsDetail({id,back,changed}) {
  const [error,setError]=useState(null);
  const path='/api/calls/'+id;
  const detail=useLoad(()=>api.get(path),id);
  const sms=detail.data;
  const save=async(patch,close=true)=>{
    try{detail.setData(await api.patch(path,patch)); if(close)back();await changed();}
    catch(e){setError(e);}
  };
  useEffect(()=>{if(sms?.inbox_state==='new' && !(Date.parse(sms.remind_at)>Date.now())) save({inbox_state:'read'},false);},[sms?.id]);
  return <Card title="SMS" actions={<Button onClick={back}>Back</Button>}>
    <ErrorNotice error={error||detail.error}/>
    {sms && <>
      <InlineNote type="sms" id={sms.id} />
      <PhoneConversation path={path} selected={id} changed={changed}/>
      <div className="flex gap-2">
        <RemindMenu remindAt={sms.remind_at} onPick={at=>save({inbox_state:'new',remind_at:at})}/>
        <Button onClick={()=>save({inbox_state:sms.inbox_state==='archived'?'read':'archived'})}>{sms.inbox_state==='archived'?'Restore':'Archive'}</Button>
      </div>
    </>}
  </Card>;
}

function CallDetailPane({ callId, onBack, onChanged, onLogDeviceOutcome }) {
  const { can } = useSession();
  const detail = useLoad(() => api.get(`/api/calls/${encodeURIComponent(callId)}`), `calls-detail-${callId}`);
  const [tab, setTab] = useState('transcript');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [callbackOpen, setCallbackOpen] = useState(false);
  const [taskFor, setTaskFor] = useState(null); // { about? } while the task form is open
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [editPerson,setEditPerson]=useState(false);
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

  if (detail.loading && !call) return <Card><SkeletonDetail /></Card>;
  if (detail.error && !call) {
    return (
      <>
        <BackLink className="lg:hidden" onClick={onBack}>Calls</BackLink>
    <InlineNote type="call" id={call.id} />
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
  const knownId = call.contact_id || call.matched_contact_id;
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
    <InlineNote type="call" id={call.id} />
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
                  <Heading as="h2" size="title"><ContactStar row={call}/>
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
          {editPerson && <PhoneContact id={knownId} phone={phone} name={call.caller_name} onClose={()=>setEditPerson(false)} onSaved={async person=>{
            setEditPerson(false);
            if(!call.contact_id) await patchCall({contact_id:person.id},'Contact linked.');
            detail.reload();onChanged();
          }}/>}
          <ObjectActions>
            {can('contacts') && <Button onClick={()=>setEditPerson(true)}>{knownId?'Edit contact':'Create contact'}</Button>}


            {can('recipes') && <Button disabled={!!busy} onClick={() => setAiModalOpen(true)}>
              <SparkleGlyph />
              AI next step
            </Button>}
            {can('recipes') && <Button disabled={!!busy} onClick={() => setCallbackOpen(true)}>
              AI callback
            </Button>}
            {dialHref && !call.contact_do_not_call && <Button onClick={()=>newSms(knownId,phone)}>New SMS</Button>}
            {dialHref && !call.contact_do_not_call && <Button onClick={() => startCall({ contactId: call.contact_id, name: callerTitle, phone, propertyId: call.property_id, dealId: call.resolved_deal_id, source: { type: 'call', id: call.id }, onEnded: onChanged })}>Call</Button>}
            <Button
             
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
            {can('work') && <Button disabled={!!busy} onClick={() => setTaskFor({})}>
              Add task
            </Button>}<EventLink callId={call.id} />
            {can('recipes') && <Button disabled={!!busy} onClick={() => setRunModalOpen(true)}>
              Run recipe…
            </Button>}
            <Button disabled={!!busy} onClick={() => patchCall({ inbox_state: call.inbox_state === 'new' ? 'read' : 'new' })}>
              {call.inbox_state === 'new' ? 'Mark read' : 'Mark unread'}
            </Button>
            <Button className="sm:hidden" disabled={!!busy} onClick={toggleArchive}>{archiveLabel}</Button>
          </ObjectActions>
          {/* On a phone it stays in Actions. */}
          <Button className="hidden sm:inline-flex" disabled={!!busy} onClick={toggleArchive}>{archiveLabel}</Button>
          </div>

          {/* Related Objects Bar */}
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto text-xs sm:flex-wrap sm:overflow-visible">
            <span className="text-xs font-medium text-muted">Related:</span>
            {call.contact_id && (
              <a className="chip bg-paper text-ink hover:bg-brand-soft" href={`#/contact/${encodeURIComponent(call.contact_id)}`}>
                Contact: {call.contact_name || 'Open'}
              </a>
            )}
            {call.resolved_company_id && (
              <a className="chip bg-paper text-ink hover:bg-brand-soft" href={`#/company/${encodeURIComponent(call.resolved_company_id)}`}>
                Company: {call.company_name || 'Open'}
              </a>
            )}
            {call.property_id && (
              <a className="chip bg-paper text-ink hover:bg-brand-soft" href={`#/property/${encodeURIComponent(call.property_id)}`}>
                Property: {call.property_name || 'Open'}
              </a>
            )}
            {call.resolved_deal_id && (
              <a className="chip bg-paper text-ink hover:bg-brand-soft" href={`#/deal/${encodeURIComponent(call.resolved_deal_id)}`}>
                Deal: {call.deal_title || 'Open'}
              </a>
            )}
            {call.run_id && (
              <a className="chip bg-paper text-ink hover:bg-brand-soft" href={`#/recipes/runs/${encodeURIComponent(call.run_id)}`}>
                Run: {call.run_recipe_name || 'Recipe run'}
              </a>
            )}
            {attachedRecipes.slice(0, 2).map((r) => (
              <a key={r.id} className="chip bg-paper text-ink hover:bg-brand-soft" href={`#/recipes/${encodeURIComponent(r.id)}`}>
                {r.is_one_shot ? 'One-shot' : 'Recipe'}: {r.name}
              </a>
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
                  <div className="text-xs font-medium text-muted">Summary</div>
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
                  <div className="text-xs font-medium text-muted">Suggested follow-ups</div>
                  <ul className="space-y-1">
                    {actionItems.map((item, i) => {
                      const label = typeof item === 'string' ? item : item?.title || item?.text || item?.name || JSON.stringify(item);
                      return (
                        <li key={i} className="panel-inset flex items-center justify-between gap-2 px-3 py-2 text-xs text-ink">
                          <span className="min-w-0 flex-1">{label}</span>
                          <Button
                           
                           
                            onClick={() => setTaskFor({ about: label })}
                          >
                            Add task
                          </Button>
                          <EventLink callId={call.id} about={label} />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {extractedEntries.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-line">
                  <div className="border-b border-line bg-paper/60 px-3 py-1.5 text-xs font-medium text-muted">
                    Extracted details
                  </div>
                  <DataTable>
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
                    <Button onClick={() => setTaskFor({})}>Add task</Button>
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
                          <a href={`#/tasks?task=${encodeURIComponent(t.id)}`} className={cx('font-semibold text-ink hover:underline', t.done_at && 'line-through text-muted')}>
                            {t.name}
                          </a>
                          <div className="text-xs leading-snug text-muted">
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
                  <Button onClick={() => setAiModalOpen(true)}>
                    <SparkleGlyph />
                    AI next step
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
                        <a href={`#/recipes/${encodeURIComponent(r.id)}`} className="font-medium text-ink hover:underline">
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
                  <ul className="divide-y divide-line rounded-lg border border-line bg-paper/40 text-xs">
                    {auditEvents.slice(0, 20).map((ev) => (
                      <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                        <span className="font-medium text-ink">{String(ev.type || '').replace(/[._]+/g, ' ').replace(/^./, (c) => c.toUpperCase())}</span>
                        <span className="text-xs leading-snug text-muted">{ev.actor} · {formatCallShortTime(ev.at)}</span>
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

const URGENCIES = [{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }, { value: 'low', label: 'Low' }];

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

  const submit = async () => {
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

  const people = (contacts.data || []).map((c) => ({ value: c.id, label: `${c.name}${c.phone ? ` (${c.phone})` : ''}` }));
  return (
    <FormModal title="Log a call" onClose={onClose} save={submit} busy={busy} error={error} needs={!phone.trim() && !contactId && 'a contact or a number'}>
      <Segmented label="Who called" value={direction} onChange={setDirection}
        options={[{ value: 'outbound', label: 'I called them' }, { value: 'inbound', label: 'They called me' }]} />
      <Fields>
        <Select label="Contact" value={contactId} onChange={setContactId} options={[{ value: '', label: 'Match by number' }, ...people]} />
        <TextInput label="Phone number" type="tel" value={phone} onChange={setPhone} placeholder="+44 7700 900000" />
      </Fields>
      <TextInput label="Summary" value={summary} onChange={setSummary} placeholder="What was said, in a line" />
      <div>
        <TextArea label="Notes" value={notes} onChange={setNotes} rows={3} />
        <div className="mt-2">
          <VoiceNoteButton contextType="call" contextLabel={summary || 'Call'}
            onResult={(res) => {
              if (!summary && res.summary) setSummary(res.summary.slice(0, 140));
              setNotes((prev) => [prev, res.notes || res.summary].filter(Boolean).join('\n\n'));
            }} />
        </div>
      </div>
      <More name="log-call" hint="Outcome, minutes, urgency, property, deal" values={[durationMins, propertyId, dealId]}>
        <Fields>
          <Select label="Outcome" value={status} onChange={setStatus}
            options={[{ value: 'completed', label: 'Spoke' }, { value: 'no_answer', label: 'No answer' }, { value: 'voicemail', label: 'Voicemail' }, { value: 'busy', label: 'Busy' }, { value: 'failed', label: 'Failed' }]} />
          <TextInput label="Minutes" type="number" step="0.5" min="0" value={durationMins} onChange={setDurationMins} placeholder="3.5" />
          <Select label="Property" value={propertyId} onChange={setPropertyId} options={[{ value: '', label: 'None' }, ...(properties.data || []).map((p) => ({ value: p.id, label: p.name || p.address || p.id }))]} />
          <Select label="Deal" value={dealId} onChange={setDealId} options={[{ value: '', label: 'None' }, ...(deals.data || []).map((d) => ({ value: d.id, label: d.data?.address || d.data?.name || d.id }))]} />
          <Select label="Urgency" value={urgency} onChange={setUrgency} options={URGENCIES} />
        </Fields>
      </More>
    </FormModal>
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

  const pick = (label, value, set, rows, words) => (
    <Select label={label} value={value} onChange={set} options={[{ value: '', label: 'None' }, ...(rows.data || []).map((r) => ({ value: r.id, label: words(r) || r.id }))]} />
  );
  return (
    <FormModal title="What this call is about" onClose={onClose} save={save} busy={busy} error={error}>
      <Fields>
        {pick('Contact', contactId, setContactId, contacts, (c) => `${c.name}${c.phone ? ` (${c.phone})` : ''}`)}
        {pick('Company', companyId, setCompanyId, companies, (c) => c.name)}
        {pick('Property', propertyId, setPropertyId, properties, (p) => p.name || p.address)}
        {pick('Deal', dealId, setDealId, deals, (d) => d.data?.address || d.data?.name)}
        <Select label="Urgency" value={urgency} onChange={setUrgency} options={URGENCIES} />
      </Fields>
    </FormModal>
  );
}
