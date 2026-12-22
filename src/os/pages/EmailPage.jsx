import EmailTimeline from '../components/EmailTimeline.jsx';
import { replyMailbox, targetName } from '../../lib/emailView.js';
import RecordRecipe from '../components/RecordRecipe.jsx';
// Email: mail from the domains in Settings > Email, with AI drafts, chat about an email, and
// sending through the approval queue (Hermes or n8n sends). Server: server/src/routes/email.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Chip, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import EmailFiles from '../components/EmailFiles.jsx';
import RemindMenu from '../components/RemindMenu.jsx';
import { initials } from '../format.js';
import { entityFilter, useSession } from '../session.jsx';
import { PendingApprovalsStrip } from '../components/CallsInbox.jsx';
import { navigate, hashQuery } from '../../router.js';
import { remindLabel } from '../../lib/remind.js';
import { toggleSelection } from '../../lib/selection.js';
import { Conversation } from './ChatPage.jsx';

const when = (ts) => {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('en-GB', today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' });
};
const DRAFT_TAG = { proposed: ['accent', 'Reply ready'], draft: ['neutral', 'Draft'], queued: ['warning', 'Sending'], sent: ['success', 'Replied'], failed: ['danger', 'Not sent'] };
const QUICK_TAGS = ['invoice', 'statement', 'maintenance', 'urgent'];

function ConversationTag({email}) {
  const status = email.conversation_status;
  const tones = {'Delivery failed':'danger','Follow-up overdue':'danger','Awaiting reply':'warning','Reply received':'accent',Active:'success'};
  return status ? <Tag tone={tones[status] || 'neutral'}>{status}</Tag> : null;
}

/** The initials circle of someone who is in Contacts. */
function KnownContact({ contact, small }) {
  return (
    <span title={`${contact.name} is in Contacts`}
      className={cx('flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-bold text-brand', small ? 'h-6 w-6 text-[10px]' : 'h-9 w-9 text-sm')}>
      <span aria-hidden="true">{initials(contact.name)}</span><span className="sr-only">In Contacts: </span>
    </span>
  );
}

function tagTone(t) {
  if (t === 'invoice') return 'accent';
  if (t === 'statement') return 'success';
  if (t === 'urgent') return 'danger';
  if (t === 'maintenance') return 'warning';
  return 'neutral';
}

export default function EmailPage({ id }) {
  return (
    <RequireServer title="Email">
      <Email id={id} />
    </RequireServer>
  );
}

function Email({ id }) {
  const session = useSession();
  const [status, setStatus] = useState(() => hashQuery().unread ? 'unread' : 'open');
  const scope = status === 'unread' ? { ...entityFilter(session), property_id: session.property?.id } : {};
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [inbox, setInbox] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [qb, setQb] = useState({ domain: '', hasAttachment: false, from: '', tag: '', status: '' });
  const [actionBusy, setActionBusy] = useState(null);
  const [ticked, setTicked] = useState(() => new Set());
  const anchor = useRef(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [undo, setUndo] = useState(null);
  const [version, setVersion] = useState(0);
  const prefs = useLoad(() => api.get('/api/email/settings'), 'email-prefs');

  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = useLoad(
    () => api.get('/api/email', {
      ...scope,
      status: status === 'all' ? undefined : status,
      needs_attention: attentionOnly ? 'true' : undefined,
      type: type || undefined,
      tag: tag || undefined,
      inbox: inbox || undefined,
      q: term || undefined,
    }),
    `email:${JSON.stringify(scope)}:${status}:${attentionOnly}:${type}:${tag}:${inbox}:${term}`,
  );
  const counts = useLoad(() => api.get('/api/email/counts').catch(() => ({ drafts: 0, attention: 0, later: 0, open: 0 })), 'email-counts');
  const allTags = useLoad(() => api.get('/api/email/tags'), 'email-tags');
  useEffect(()=>{
    const controller=new AbortController();
    let timer;
    const wait=async()=>{
      try {
        const result=await api.get('/api/email/changes',undefined,controller.signal);
        if(controller.signal.aborted)return;
        if(result.changed){ list.reload(); allTags.reload(); counts.reload(); setVersion(v => v + 1); }
        timer=setTimeout(wait,100);
      } catch {
        if(!controller.signal.aborted)timer=setTimeout(wait,5000);
      }
    };
    wait();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[list.reload,allTags.reload,counts.reload]);
  // Reminders fall due without a new email arriving, so look again now and then.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) { list.reload(); counts.reload(); } }, 60000);
    return () => clearInterval(timer);
  }, [list.reload, counts.reload]);
  const showHermesCheck = prefs.data?.accounts?.length === 0;
  const sync = useLoad(() => showHermesCheck ? api.get('/api/email/sync') : null, showHermesCheck);
  const [starting,setStarting]=useState(false);
  const [problem,setProblem]=useState(null);
  const run=sync.data?.run;
  const running=run?.status==='running';
  useEffect(()=>{
    if(!running)return;
    const timer=setInterval(sync.reload,2500);
    return ()=>clearInterval(timer);
  },[sync.reload,running]);
  const lastSync = useRef(undefined);
  useEffect(() => {
    if (!sync.data) return;
    const finished = run?.finished_at || null;
    if (finished && lastSync.current !== undefined && lastSync.current !== finished) {
      list.reload();
      allTags.reload();
      counts.reload();
    }
    lastSync.current = finished;
  }, [sync.data, run?.finished_at, list.reload, allTags.reload, counts.reload]);
  const start=async()=>{
    setStarting(true);setProblem(null);
    try{sync.setData(await api.post('/api/email/sync',{}))}
    catch(e){setProblem(e);sync.reload()}
    finally{setStarting(false)}
  };
  const types = useLoad(() => api.get('/api/config/lists'), 'lists');
  const rows = useMemo(() => {
    const items = list.data || [];
    if (status === 'later') return items;
    return [...items].sort((a, b) => {
      const aAttn = a.needs_attention && !a.resolved ? 1 : 0;
      const bAttn = b.needs_attention && !b.resolved ? 1 : 0;
      if (aAttn !== bAttn) return bAttn - aAttn;
      const aUrgent = aAttn && a.attention_level === 'urgent' ? 1 : 0;
      const bUrgent = bAttn && b.attention_level === 'urgent' ? 1 : 0;
      if (aUrgent !== bUrgent) return bUrgent - aUrgent;
      const due = (e) => (e.remind_at && ['new', 'read'].includes(e.status) ? 1 : 0);
      if (due(a) !== due(b)) return due(b) - due(a);
      return new Date(b.received_at || 0).getTime() - new Date(a.received_at || 0).getTime();
    });
  }, [list.data, status]);
  const selected = id || null;

  const filterTags = useMemo(() => {
    const set = new Set([...(allTags.data || []), ...QUICK_TAGS]);
    return [...set];
  }, [allTags.data]);

  const applyQueryBuilder = () => {
    const stripped = q.replace(/(domain|has|from|tag|status):(?:"[^"]+"|\S+)/gi, '').replace(/\s+/g, ' ').trim();
    const parts = [];
    if (qb.domain.trim()) parts.push(`domain:${qb.domain.trim()}`);
    if (qb.hasAttachment) parts.push('has:attachment');
    if (qb.from.trim()) parts.push(qb.from.includes(' ') ? `from:"${qb.from.trim()}"` : `from:${qb.from.trim()}`);
    if (qb.tag.trim()) parts.push(`tag:${qb.tag.trim().toLowerCase()}`);
    if (qb.status) parts.push(`status:${qb.status}`);
    if (stripped) parts.push(stripped);
    setQ(parts.join(' '));
    setBuilderOpen(false);
  };

  const clearQueryBuilder = () => {
    setQb({ domain: '', hasAttachment: false, from: '', tag: '', status: '' });
    setQ('');
    setTerm('');
    setType('');
    setTag('');
    setInbox('');
    setAttentionOnly(false);
    setBuilderOpen(false);
  };

  const filtered = Boolean(q || type || tag || inbox || attentionOnly);
  const reloadAll = () => {
    list.reload();
    allTags.reload();
    counts.reload();
  };

  const markActioned = async (emailId) => {
    setActionBusy(emailId);
    setProblem(null);
    try {
      await api.patch(`/api/email/${emailId}`, { needs_attention: false, resolved: true });
      reloadAll();
    } catch (e) {
      setProblem(e);
    } finally {
      setActionBusy(null);
    }
  };

  // Tick boxes: shift picks everything between this row and the last one ticked.
  const picked = rows.filter((e) => ticked.has(e.id));
  const tick = (emailId, shift) => {
    const from = anchor.current;
    setTicked((now) => toggleSelection(now, rows.map((e) => e.id), emailId, { shift, anchor: from }));
    anchor.current = emailId;
  };
  useEffect(() => { setTicked(new Set()); anchor.current = null; }, [status, attentionOnly, type, tag, inbox, term]);
  useEffect(() => {
    if (!undo) return undefined;
    const t = setTimeout(() => setUndo(null), 12000);
    return () => clearTimeout(t);
  }, [undo]);
  const bulk = async (body, message) => {
    setBulkBusy(true);
    setProblem(null);
    try {
      const out = await api.post('/api/email/bulk', body);
      setUndo(body.action === 'restore' ? null : { message: `${out.updated} ${message}`, items: out.previous });
      setTicked(new Set());
      setVersion((v) => v + 1);
      reloadAll();
    } catch (e) {
      setProblem(e);
    } finally {
      setBulkBusy(false);
    }
  };
  const pickedIds = picked.map((e) => e.id);
  const laterCount = counts.data?.later || 0;

  const draftsCount = counts.data?.drafts || 0;
  const attentionCount = counts.data?.attention || 0;

  return (
    <>
      <div className={selected ? 'hidden lg:block' : ''}>
      <PageHeader title="Email" info="Mail from your properties, tenants, agents and followed senders. Tick emails to archive them or set a reminder; hold shift to tick a run."
        actions={showHermesCheck && <>
          {run && <span role="status" title={run.error || undefined} className={cx('hidden text-xs sm:inline', run.error ? 'text-rose-700' : 'text-muted')}>
            {running ? `${run.agent} is checking…` : `${run.error ? 'Last check failed' : 'Checked'} ${when(run.finished_at)}${run.added ? ` · ${run.added} new` : ''}`}
          </span>}
          <Button size="sm" disabled={starting||running} onClick={start}>{starting||running?'Checking…':'Check with Hermes'}</Button>
        </>} />
      <ErrorNotice error={problem || sync.error} onRetry={showHermesCheck ? sync.reload : reloadAll}/>
      {run?.error && !running && <p className="mb-2 text-xs text-rose-700">{run.error}</p>}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'open', label: 'To do' },
            { value: 'unread', label: 'Unread' },
            { value: 'later', label: laterCount > 0 ? `Later (${laterCount})` : 'Later' },
            { value: 'drafts', label: draftsCount > 0 ? `Drafts (${draftsCount})` : 'Drafts' },
            { value: 'done', label: 'Archived' },
            { value: 'all', label: 'All' },
          ]}
        />
        <Chip active={attentionOnly} count={attentionCount || undefined} onClick={() => setAttentionOnly((v) => !v)}>Needs attention</Chip>
        {(prefs.data?.inboxes?.length > 1 || inbox) && (
          <select aria-label="Inbox" title="Show email sent to one of your inboxes" value={inbox} onChange={(e) => setInbox(e.target.value)}
            className="h-8 max-w-[240px] rounded-lg border border-line bg-white px-2 text-xs">
            <option value="">All inboxes</option>
            {(prefs.data?.inboxes || []).map((a) => <option key={a.address} value={a.address}>{a.label ? `${a.label} · ${a.address}` : a.address}</option>)}
          </select>
        )}
        <select aria-label="Sender type" value={type} onChange={(e) => setType(e.target.value)} className="h-8 rounded-lg border border-line bg-white px-2 text-xs">
          <option value="">Every sender</option>
          {(types.data?.email_domain_types || []).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select aria-label="Filter by tag" value={tag} onChange={e => setTag(e.target.value)}
          className="h-8 max-w-full rounded-lg border border-line bg-white px-2 text-xs">
          <option value="">All tags</option>
          {filterTags.map(t => <option key={t} value={t}>#{t}</option>)}
        </select>
        <div className="relative flex min-w-0 basis-full items-center gap-1.5 lg:min-w-[260px] lg:flex-1">
          <input type="search" aria-label="Search email" placeholder="Search email" value={q} onChange={(e) => setQ(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-white px-2.5 text-xs placeholder:text-muted/70" />
          <Button size="sm" onClick={() => setBuilderOpen((o) => !o)} aria-expanded={builderOpen}>
            Filters
          </Button>
          {builderOpen && (
            <div className="absolute right-0 top-full z-20 mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-white p-3 shadow-lg space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">Search query builder</span>
                <button type="button" onClick={() => setBuilderOpen(false)} className="text-xs text-muted hover:text-ink" aria-label="Close query builder">✕</button>
              </div>
              <TextInput label="domain:" placeholder="e.g. agent.co.uk" value={qb.domain} onChange={(v) => setQb({ ...qb, domain: v })} />
              <TextInput label="from:" placeholder="Sender name or address" value={qb.from} onChange={(v) => setQb({ ...qb, from: v })} />
              <TextInput label="tag:" placeholder="e.g. invoice, statement" value={qb.tag} onChange={(v) => setQb({ ...qb, tag: v })} />
              <Select label="status:" value={qb.status} onChange={(v) => setQb({ ...qb, status: v })}
                options={[{ value: '', label: 'Any status' }, { value: 'new', label: 'New' }, { value: 'read', label: 'Read' }, { value: 'later', label: 'Later' }, { value: 'done', label: 'Archived' }, { value: 'ignored', label: 'Ignored' }]} />
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink pt-1">
                <input type="checkbox" checked={qb.hasAttachment} onChange={(e) => setQb({ ...qb, hasAttachment: e.target.checked })} className="rounded border-line" />
                <span>has:attachment (only emails with files)</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-line">
                <Button size="sm" variant="ghost" onClick={clearQueryBuilder}>Clear</Button>
                <Button size="sm" variant="primary" onClick={applyQueryBuilder}>Apply</Button>
              </div>
            </div>
          )}
        </div>
        {filtered && <Button size="sm" variant="ghost" onClick={clearQueryBuilder}>Clear filters</Button>}
      </div>
      </div>
      <ErrorNotice error={list.error} onRetry={list.reload} />
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <Card padded={false} className={cx('self-start lg:sticky lg:top-14 lg:max-h-[calc(100dvh-4.5rem)] lg:overflow-y-auto', selected && 'hidden lg:block')}>
          {rows.length > 0 && (
            <div className="sticky top-0 z-10 flex min-h-[42px] flex-wrap items-center gap-2 rounded-t-xl border-b border-line bg-white px-3 py-1.5">
              <input type="checkbox" aria-label="Select every email in the list" className="h-4 w-4 accent-brand"
                checked={picked.length === rows.length} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && picked.length < rows.length; }}
                onChange={() => setTicked(picked.length === rows.length ? new Set() : new Set(rows.map((e) => e.id)))} />
              {picked.length > 0 ? (
                <>
                  <span className="text-xs font-semibold tabular-nums text-ink">{picked.length}<span className="sr-only"> selected</span></span>
                  {status === 'done'
                    ? <Button size="sm" disabled={bulkBusy} onClick={() => bulk({ ids: pickedIds, action: 'reopen' }, 'moved to To do')}>Move to To do</Button>
                    : <Button size="sm" disabled={bulkBusy} onClick={() => bulk({ ids: pickedIds, action: 'archive' }, 'archived')}>Archive</Button>}
                  <RemindMenu disabled={bulkBusy} remindAt={prefs.data?.remindAt}
                    onPick={(at) => bulk({ ids: pickedIds, action: 'later', remind_at: at }, `put off until ${remindLabel(at)}`)} />
                  <button type="button" className="ml-auto px-1 text-muted hover:text-ink" aria-label="Clear selection" onClick={() => setTicked(new Set())}>✕</button>
                </>
              ) : <span className="text-xs text-muted">{rows.length} email{rows.length === 1 ? '' : 's'}</span>}
            </div>
          )}
          {undo && (
            <div role="status" className="flex items-center justify-between gap-2 border-b border-line bg-brand-soft px-3 py-1.5 text-xs text-ink">
              <span>{undo.message}</span>
              <button type="button" className="font-semibold text-brand hover:underline" disabled={bulkBusy} onClick={() => bulk({ action: 'restore', items: undo.items })}>Undo</button>
            </div>
          )}
          {list.loading ? <div className="p-3 sm:p-4"><Loading /></div> : rows.length === 0 ? (
            <p className="p-3 sm:p-4 text-sm text-muted">
              {filtered
                ? 'No emails match these filters.'
                : status === 'drafts'
                  ? 'No saved or suggested drafts.'
                  : status === 'open'
                    ? 'All done.'
                    : status === 'later'
                      ? 'No reminders set.'
                      : status === 'done'
                        ? 'Nothing archived yet.'
                        : 'No emails yet. Add your accounts in Settings › Email.'}
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((e) => {
                const attentionActive = Boolean(e.needs_attention && !e.resolved);
                const urgent = attentionActive && e.attention_level === 'urgent';
                return (
                  <li
                    key={e.id}
                    className={cx(
                      'relative border-l-[3px] transition',
                      urgent ? 'border-l-rose-500' : attentionActive ? 'border-l-amber-400' : 'border-l-transparent',
                      ticked.has(e.id) ? 'bg-brand-soft/60' : selected === e.id && 'bg-paper',
                    )}
                  >
                    <label className="absolute inset-y-0 left-0 z-[1] flex w-9 cursor-pointer justify-center pt-3"
                      onMouseDown={(ev) => { if (ev.shiftKey) ev.preventDefault(); }}>
                      <input type="checkbox" aria-label={`Select ${e.subject || 'email'}`} checked={ticked.has(e.id)} className="h-4 w-4 accent-brand"
                        onChange={(ev) => tick(e.id, ev.nativeEvent.shiftKey)} />
                    </label>
                    <button
                      type="button"
                      onMouseDown={(ev) => { if (ev.shiftKey) ev.preventDefault(); }}
                      onClick={(ev) => (ev.shiftKey || ev.ctrlKey || ev.metaKey ? tick(e.id, ev.shiftKey) : navigate(`/email/${e.id}`))}
                      aria-current={selected === e.id ? 'true' : undefined}
                      className="block w-full py-2 pl-9 pr-3 text-left hover:bg-paper/70"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          {e.known_contact && <KnownContact contact={e.known_contact} small />}
                          <span className={cx('truncate text-sm', e.status === 'new' ? 'font-semibold' : 'font-medium')}>
                            {e.direction === 'out' ? 'To ' + e.to_addresses.join(', ') : e.from_name || e.from_address}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-muted">{when(e.received_at)}</span>
                      </div>
                      <div className="truncate text-sm">{e.subject || '(no subject)'}</div>
                      {status === 'drafts' && e.draft_snippet && (
                        <div className="mt-0.5 truncate text-xs text-muted">Draft: {e.draft_snippet}</div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {attentionActive && (
                          <Tag tone={urgent ? 'danger' : 'warning'} title={e.attention_reason || (urgent ? 'Urgent' : 'Needs attention')}>
                            {urgent ? 'Urgent' : 'Needs attention'}
                          </Tag>
                        )}
                        {e.remind_at && ['new', 'read'].includes(e.status) && <Tag tone="accent">{status === 'later' ? remindLabel(e.remind_at) : new Date(e.remind_at) > new Date() ? `Later · ${remindLabel(e.remind_at)}` : 'Reminder'}</Tag>}
                        <ConversationTag email={e}/>
                        {e.domain_type && <Tag>{e.domain_type}</Tag>}
                        {e.draft_status && DRAFT_TAG[e.draft_status] && <Tag tone={DRAFT_TAG[e.draft_status][0]}>{DRAFT_TAG[e.draft_status][1]}</Tag>}
                        {e.maintenance && <Tag tone="warning">Maintenance</Tag>}
                        {(e.tags || []).map((t) => <Tag key={t} tone={tagTone(t)}>#{t}</Tag>)}
                        {e.files > 0 && <span className="text-xs text-muted">{e.files} file{e.files === 1 ? '' : 's'}</span>}
                        {e.property_name && <span className="truncate text-xs text-muted">{e.property_name}</span>}
                        {e.received_by && <span className="truncate text-xs text-muted">{e.direction === 'out' ? 'from' : 'to'} {e.received_by}</span>}
                      </div>
                    </button>
                    {attentionActive && (
                      <div className="flex items-center justify-between gap-2 pb-1.5 pl-9 pr-3 text-[11px]">
                        <span className="truncate text-muted" title={e.attention_reason || ''}>{e.attention_reason || 'Flagged for review'}</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={actionBusy === e.id}
                          onClick={() => markActioned(e.id)}
                        >
                          {actionBusy === e.id ? 'Saving…' : 'Mark actioned'}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {selected ? <EmailDetail accounts={prefs.data?.accounts} accountError={prefs.error} id={selected} version={version} remindAt={prefs.data?.remindAt} onChanged={reloadAll} /> : (
          <div className="hidden min-h-[240px] items-center justify-center self-start rounded-xl border border-dashed border-line text-sm text-muted lg:flex">Pick an email to read it here</div>
        )}
      </div>
    </>
  );
}

function EmailDetail({ id, accounts, accountError, version, remindAt, onChanged }) {
  const sessionOwner = useSession().isOwner;
  const detail = useLoad(() => api.get(`/api/email/${id}`, { timeline: 1 }), `email/${id}`);
  // Bulk changes, imported messages and delivery receipts refresh the open conversation.
  const { reload: reloadDetail } = detail;
  const previousVersion = useRef(version);
  useEffect(() => {
    if (previousVersion.current !== version) reloadDetail();
    previousVersion.current = version;
  }, [version, reloadDetail]);
  // Cover receipts arriving while the change listener is reconnecting.
  const queued = detail.data?.timeline?.some(message => message.draft_status === 'queued');
  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(() => { if (!document.hidden) reloadDetail(); }, 30000);
    return () => clearInterval(timer);
  }, [queued, reloadDetail]);
  const targets = useLoad(() => api.get('/api/email/property-options'), 'email-targets');
  const tagChoices = useLoad(() => api.get('/api/email/tags').catch(() => []), 'email-tags');
  const [error, setError] = useState(null);
  const muted = useRef([]);
  const [chat, setChat] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [convo, setConvo] = useState(() => sessionStorage.getItem(`email-chat:${id}`) || null);
  const [newTag, setNewTag] = useState('');
  const [addingNewTag, setAddingNewTag] = useState(false);
  const [extractingInvoice, setExtractingInvoice] = useState(false);
  const [proposedInvoice, setProposedInvoice] = useState(null);
  const [confirmingInvoice, setConfirmingInvoice] = useState(false);
  const [invoiceSaved, setInvoiceSaved] = useState(null);
  const [extractingStatement, setExtractingStatement] = useState(false);
  const [statementResult, setStatementResult] = useState(null);

  useEffect(() => {
    setConvo(sessionStorage.getItem(`email-chat:${id}`) || null);
    setChat(false);
    setAddingContact(false);
    setProposedInvoice(null);
    setInvoiceSaved(null);
    setStatementResult(null);
    setError(null);
    muted.current = [];
  }, [id]);

  const d = detail.data;
  // Opening an email marks it read.
  useEffect(() => {
    if (d?.email?.status === 'new') api.patch(`/api/email/${id}`, { status: 'read' }).then(onChanged).catch(() => {});
  }, [d?.email?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const context = useMemo(() => (d ? {
    page: `#/email/${id}`, recordType: 'email', recordId: id, title: d.email.subject || '(no subject)',
    text: `From: ${d.email.from_name || ''} <${d.email.from_address}>\nSubject: ${d.email.subject || ''}\n\n${(d.email.body_text || '').slice(0, 7000)}`,
  } : null), [d, id]);
  if (detail.loading && !d) return <Card className="min-h-[320px]"><Loading /></Card>;
  if (detail.error) return <Card><ErrorNotice error={detail.error} onRetry={detail.reload} /></Card>;
  const e = d.email;
  const emailTags = e.tags || [];
  const patch = async (body) => {
    setError(null);
    try { await api.patch(`/api/email/${id}`, body); detail.reload(); onChanged(); } catch (x) { setError(x); }
  };

  const alwaysIgnore = async (ignore) => {
    setError(null);
    try {
      const out = await api.post('/api/email/ignore-address', { address: e.from_address, ignore });
      // Undo also puts back the sender's other emails that were in To do.
      if (!ignore && muted.current.length) await api.post('/api/email/bulk', { action: 'restore', items: muted.current });
      muted.current = out.previous;
      detail.reload(); onChanged(); } catch (x) { setError(x); }
  };

  const extractInvoice = async (fileId) => {
    setError(null);
    setExtractingInvoice(true);
    try {
      const res = await api.post(`/api/email/${id}/extract-invoice`, typeof fileId === 'string' ? { attachment_id: fileId } : {});
      setProposedInvoice({
        lines: res.proposed?.lines || [],
        supplier: res.proposed?.supplier || '',
        amount: res.proposed?.amount != null ? String(res.proposed.amount) : '',
        date: res.proposed?.date || '',
        reference: res.proposed?.reference || '',
        description: res.proposed?.description || '',
        property_id: res.proposed?.property_id || '',
        notes: res.proposed?.notes || '',
        attachment_id: res.proposed?.attachment_id || null,
        attachments: res.proposed?.attachments || [],
        unread: res.unread || [],
      });
    } catch (x) {
      setError(x);
    } finally {
      setExtractingInvoice(false);
    }
  };

  const confirmInvoice = async () => {
    if (!proposedInvoice) return;
    setError(null);
    setConfirmingInvoice(true);
    try {
      const res = await api.post(`/api/email/${id}/confirm-invoice`, {
        lines: proposedInvoice.lines,
        supplier: proposedInvoice.supplier,
        amount: Number(proposedInvoice.amount),
        date: proposedInvoice.date,
        reference: proposedInvoice.reference || null,
        description: proposedInvoice.description,
        property_id: proposedInvoice.property_id || null,
        notes: proposedInvoice.notes || null,
        attachment_id: proposedInvoice.attachment_id || null,
      });
      setInvoiceSaved(res);
      setProposedInvoice(null);
      detail.reload();
      onChanged();
    } catch (x) {
      setError(x);
    } finally {
      setConfirmingInvoice(false);
    }
  };

  const extractStatement = async () => {
    setError(null);
    setExtractingStatement(true);
    try {
      const res = await api.post(`/api/email/${id}/extract-statement`, {});
      setStatementResult(res);
      detail.reload();
      onChanged();
    } catch (x) {
      setError(x);
    } finally {
      setExtractingStatement(false);
    }
  };

  const addTag = async (raw) => {
    const clean = String(raw || '').trim().toLowerCase().replace(/\s+/g, '-');
    if (!clean) return;
    setNewTag('');
    if (!emailTags.includes(clean)) {
      await patch({ tags: [...emailTags, clean] });
    }
    if (clean === 'invoice') extractInvoice();
    if (clean === 'statement') extractStatement();
  };

  const removeTag = async (t) => {
    await patch({ tags: emailTags.filter((x) => x !== t) });
  };

  const active = d.drafts.find((x) => ['proposed', 'draft', 'failed'].includes(x.status));
  return (
    <div className="min-w-0 space-y-3">
      <button type="button" className="text-sm text-muted hover:text-ink lg:hidden" onClick={() => navigate('/email')}>← Email</button>
      {d.invoices?.map(inv=><Notice key={inv.id} tone="success">
        Invoice saved · {inv.contact_name} · {inv.reference || inv.dated_on} · £{Number(inv.total_value).toFixed(2)}
      </Notice>)}
      {sessionOwner && <PendingApprovalsStrip key={id} recordPath={`/email/${id}`} onChanged={()=>{detail.reload();onChanged();}} />}
      <EmailTimeline key={e.id} email={e} timeline={d.timeline} attachments={
        <EmailFiles key={id} emailId={id} files={d.attachments} onInvoice={extractInvoice} invoiceBusy={extractingInvoice} />
      }>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            {e.known_contact && <a href={`#/contact/${e.known_contact.id}`} className="rounded-full hover:ring-2 hover:ring-brand/30"><KnownContact contact={e.known_contact} /></a>}
            <div className="min-w-0">
            <p className="mt-1 text-sm text-muted">
              {e.direction === 'out' && 'To '}
              {e.known_contact ?
                <a className="text-brand underline" href={`#/contact/${e.known_contact.id}`}>{e.known_contact.name}</a>
                : (e.direction === 'out' ? e.to_addresses.join(', ') : e.from_name || e.from_address)}
              {e.domain_type && <> · {e.domain_type}</>}
            </p>
            {e.received_by && <p className="text-sm text-muted">{e.direction === 'out' ? 'From' : 'To'} <span className="font-medium text-ink">{e.received_by}</span></p>}
            </div>
          </div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {e.remind_at && ['new', 'read'].includes(e.status) && (
              <Tag tone="accent">
                {new Date(e.remind_at) > new Date() ? `Later · ${remindLabel(e.remind_at)}` : 'Reminder'}
                <button type="button" aria-label="Clear reminder" className="ml-1 opacity-70 hover:opacity-100" onClick={() => patch({ remind_at: null })}>×</button>
              </Tag>
            )}
            {!e.known_contact && e.counterpart && <Button size="sm" variant="primary" onClick={() => setAddingContact(true)}>Add Contact</Button>}
            {e.status === 'done'
              ? <Button size="sm" onClick={() => patch({ status: 'read' })}>Move to To do</Button>
              : <Button size="sm" onClick={() => patch({ status: 'done' })}>Archive</Button>}
            <RemindMenu remindAt={remindAt} onPick={(at) => patch({ remind_at: at })} />
            <div className="inline-flex items-center gap-1.5">
              <RecordRecipe type="email" record={e} allowRecipe={e.direction!=='out'} size="sm">
                <Button size="sm" onClick={() => setChat((c) => !c)}>{chat ? 'Hide chat' : 'Ask AI'}</Button>
                {e.status !== 'ignored'
                  ? <Button size="sm" onClick={() => patch({ status: 'ignored' })}>Ignore</Button>
                  : <Button size="sm" onClick={() => patch({ status: 'read' })}>Move to To do</Button>}
              </RecordRecipe>
        <div role="group" aria-label="Tags" className="flex flex-wrap items-center gap-1.5">

          {emailTags.map((t) => (
            <Tag key={t} tone={tagTone(t)}>
              <span>#{t}</span>
              <button type="button" onClick={() => removeTag(t)} aria-label={`Remove tag ${t}`} className="ml-0.5 opacity-70 hover:opacity-100">×</button>
            </Tag>
          ))}
          {!addingNewTag && (
            <select
              aria-label="Add email tag"
              value=""
              onChange={(ev) => {
                const v = ev.target.value;
                if (v === '__add_new__') {
                  setAddingNewTag(true);
                } else if (v) {
                  addTag(v);
                }
              }}
              className="h-7 min-h-[30px] w-20 rounded-md sm:min-h-0 border border-line bg-white px-2 text-xs text-ink focus:border-brand focus:outline-none"
            >
              <option value="">Tags</option>
              {[...new Set([...(Array.isArray(tagChoices.data) ? tagChoices.data : []), ...QUICK_TAGS])]
                .filter((t) => !emailTags.includes(t))
                .map((t) => (
                  <option key={t} value={t}>#{t}</option>
                ))}
              <option value="__add_new__">+ Add new…</option>
            </select>
          )}
          {addingNewTag && (
            <form
              className="flex items-center gap-1"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (newTag.trim()) addTag(newTag);
                setAddingNewTag(false);
              }}
            >
              <input
                type="text"
                autoFocus
                aria-label="New email tag"
                placeholder="New tag…"
                value={newTag}
                onChange={(ev) => setNewTag(ev.target.value)}
                className="h-7 w-28 rounded-md border border-line bg-white px-2 text-xs focus:border-brand focus:outline-none"
              />
              <Button size="sm" type="submit" disabled={!newTag.trim()}>Add</Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => { setAddingNewTag(false); setNewTag(''); }}>Cancel</Button>
            </form>
          )}
        </div>
            </div>
            {e.direction !== 'out' && (e.always_ignored ? (
              <span className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-paper px-2.5 text-xs text-muted">
                Sender always ignored
                <button type="button" className="font-semibold text-brand hover:underline" onClick={() => alwaysIgnore(false)}>Undo</button>
              </span>
            ) : e.status === 'ignored' && (
              <span role="status" title={`Mail from ${e.from_address} will never show in To do`} className="inline-flex h-8 items-center gap-2 rounded-lg border border-brand/40 bg-brand-soft pl-2.5 pr-1 text-xs font-medium text-ink">
                Always ignore?
                <Button size="sm" variant="primary" className="!h-6 !min-h-0 !px-2" onClick={() => alwaysIgnore(true)}>Yes</Button>
              </span>
            ))}
          </div>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <ConversationTag email={e}/>
          {e.resolved ?
            <Button size="sm" onClick={()=>patch({resolved:false,following:true})}>Reopen conversation</Button> :
            <>
              <Button size="sm" onClick={()=>patch({following:!e.following})}>{e.following ? 'Unfollow conversation' : 'Follow conversation'}</Button>
              {e.following && <Button size="sm" variant="ghost" onClick={()=>patch({resolved:true})}>Resolve conversation</Button>}
            </>}
          {e.reply_kind==='bounce' && <span className="text-sm text-muted">Check the address and review any scheduled chasers.</span>}
          {d.maintenance?.suggestions?.map(job=>
            <Button size="sm" key={job.id} onClick={()=>patch({linkProject:job.id})}>Link to {job.name}?</Button>)}
          <div className="flex flex-wrap gap-1.5 empty:hidden">
            {emailTags.includes('invoice') && (
              <Button size="sm" variant="primary" disabled={extractingInvoice} onClick={extractInvoice}>
                {extractingInvoice ? 'Reading invoice…' : 'Extract invoice'}
              </Button>
            )}
            {emailTags.includes('statement') && (
              <Button size="sm" variant="primary" disabled={extractingStatement} onClick={extractStatement}>
                {extractingStatement ? 'Queueing statement…' : 'Extract statement'}
              </Button>
            )}
          </div>
          <div className="flex min-w-0 max-w-full flex-1 basis-40 justify-end">
            <PropertySelect email={e} options={targets.data} onChange={patch} />
          </div>
        </div>
        <ErrorNotice error={targets.error} onRetry={targets.reload} />
        {e.needs_attention && !e.resolved && (
          <div className="mt-3">
            <Notice tone={e.attention_level === 'urgent' ? 'danger' : 'warning'}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold">{e.attention_level === 'urgent' ? 'Urgent attention' : 'Needs attention'}</span>
                  {e.attention_reason && <span className="ml-1.5">— {e.attention_reason}</span>}
                </div>
                <Button size="sm" onClick={() => patch({ needs_attention: false, resolved: true })}>
                  Mark actioned
                </Button>
              </div>
            </Notice>
          </div>
        )}


        <ErrorNotice error={error} />

        {invoiceSaved && (
          <div className="mt-3">
            <Notice tone="success">
              Invoice saved for <strong>{invoiceSaved.invoice?.contact_name}</strong> (£{Number(invoiceSaved.invoice?.total_value || 0).toFixed(2)})
              {invoiceSaved.attached?.length > 0 && ` and ${invoiceSaved.attached.length} file${invoiceSaved.attached.length === 1 ? '' : 's'} attached to property`}.{' '}
              <a className="underline" href="#/finance/invoices">Open Invoices →</a>
            </Notice>
          </div>
        )}
        {statementResult && (
          <div className="mt-3">
            <Notice tone="success">
              {statementResult.alreadyExists ? 'Statement already linked' : `Statement queued (${statementResult.lines?.length || 0} lines read)`}:{' '}
              <strong>{statementResult.statement?.filename || 'Agent statement'}</strong>.{' '}
              <a className="underline" href={statementResult.url}>Review statement →</a>{' · '}
              <a className="underline" href="#/finance/statements">All statements</a>
            </Notice>
          </div>
        )}

        <MaintenanceBar email={e} maintenance={d.maintenance} onCreated={() => { detail.reload(); onChanged(); }} />
      </EmailTimeline>

      <Modal
        open={!!proposedInvoice}
        title="Confirm extracted invoice"
        onClose={() => setProposedInvoice(null)}
        footer={
          <>
            <Button onClick={() => setProposedInvoice(null)}>Cancel</Button>
            <Button variant="primary" disabled={confirmingInvoice} onClick={confirmInvoice}>
              {confirmingInvoice ? 'Saving…' : 'Confirm & save invoice'}
            </Button>
          </>
        }
      >
        {proposedInvoice && (
          <div className="space-y-3">
            <ErrorNotice error={error} />
            {proposedInvoice.unread?.length > 0 && <Notice tone="warning">Could not read {proposedInvoice.unread.join(', ')}, so check the details against the file.</Notice>}
            <TextInput label="Supplier" value={proposedInvoice.supplier} onChange={(v) => setProposedInvoice({ ...proposedInvoice, supplier: v })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Amount (£)" type="number" step="0.01" value={proposedInvoice.amount} onChange={(v) => setProposedInvoice({ ...proposedInvoice, amount: v })} />
              <TextInput label="Invoice date" type="date" value={proposedInvoice.date} onChange={(v) => setProposedInvoice({ ...proposedInvoice, date: v })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Reference" value={proposedInvoice.reference} onChange={(v) => setProposedInvoice({ ...proposedInvoice, reference: v })} />
              <Select label="Property" value={proposedInvoice.property_id} onChange={(v) => setProposedInvoice({ ...proposedInvoice, property_id: v })}
                options={[{ value: '', label: 'Select property…' }, ...(targets.data?.properties || []).map((p) => ({ value: p.id, label: p.name }))]} />
            </div>
            <TextInput label="Description" value={proposedInvoice.description} onChange={(v) => setProposedInvoice({ ...proposedInvoice, description: v })} />
            {proposedInvoice.lines.length>0 && <div className="rounded-lg bg-paper p-3 text-sm">
              <strong>Invoice breakdown</strong>
              {proposedInvoice.lines.map((l,i)=><div key={i} className="flex justify-between gap-2 py-1">
                <span>{l.description}</span><span>£{l.amount.toFixed(2)}</span>
              </div>)}
              <Button size="sm" onClick={()=>setProposedInvoice({...proposedInvoice,lines:[]})}>Use total only</Button>
            </div>}
            <TextArea label="Notes" rows={2} value={proposedInvoice.notes} onChange={(v) => setProposedInvoice({ ...proposedInvoice, notes: v })} />
            {proposedInvoice.attachments?.length > 0 && (
              <p className="text-xs text-muted">
                Confirming will also attach {proposedInvoice.attachments.map((a) => a.filename).join(', ')} to the selected property.
              </p>
            )}
          </div>
        )}
      </Modal>

      {addingContact && (
        <AddContactModal email={e} onClose={() => setAddingContact(false)}
          onSaved={() => { setAddingContact(false); detail.reload(); onChanged(); }} />
      )}

      {chat && (
        <Card title="Ask AI about this email">
          <Conversation compact conversationId={convo} context={context} placeholder="Ask about this email, or ask for a reply."
            onConversation={(cid) => { sessionStorage.setItem(`email-chat:${id}`, cid); setConvo(cid); }} />
        </Card>
      )}
      <ErrorNotice error={accountError} />
      <DraftCard accounts={accounts} key={active?.id || 'none'} email={e} draft={active} onChanged={() => { detail.reload(); onChanged(); }} />
    </div>
  );
}

/** Adds the person an email is with to Contacts, after a look at the details. */
function AddContactModal({ email, onClose, onSaved }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const found = useLoad(() => api.get('/api/email/capture-contact', { email: email.counterpart }), `capture:${email.counterpart}`);
  const kinds = lists.data?.contact_kinds || ['Other'];
  const [form, setForm] = useState({ name: (email.direction !== 'out' && email.from_name) || '', kind: null, company: null, phone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const kind = form.kind ?? (kinds.includes(email.domain_type) ? email.domain_type : 'Other');
  const company = form.company ?? (found.data?.company?.name || '');
  const save = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/email/${email.id}/contact`, { name: form.name, kind, company, phone: form.phone });
      onSaved();
    } catch (x) {
      setError(x);
      setBusy(false);
    }
  };
  return (
    <Modal open title="Add contact" onClose={onClose}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" form="add-contact" disabled={busy || !form.name.trim()}>{busy ? 'Adding…' : 'Add Contact'}</Button></>}>
      <form id="add-contact" className="space-y-3" onSubmit={save}>
        <ErrorNotice error={error} />
        <p className="break-words text-sm text-muted">{email.counterpart}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Name" value={form.name} onChange={(name) => set({ name })} />
          <Select label="Type" value={kind} onChange={(v) => set({ kind: v })} options={[...new Set([...kinds, kind])].map((k) => ({ value: k, label: k }))} />
          <TextInput label="Company (optional)" value={company} onChange={(v) => set({ company: v })} />
          <TextInput label="Phone (optional)" type="tel" value={form.phone} onChange={(phone) => set({ phone })} />
        </div>
      </form>
    </Modal>
  );
}

function PropertySelect({ email, options, onChange }) {
  const groups = [
    { label: 'MY PROPERTIES', key: 'property_id', rows: options?.properties, path: 'property' },
    { label: 'OPPORTUNITIES', key: 'deal_id', rows: options?.deals, path: 'deal' },
    { label: 'PROSPECTS', key: 'candidate_id', rows: options?.candidates, path: 'deal-inbox' },
  ];
  const current = groups.find(g => email[g.key]);
  const id = current && email[current.key];
  const select = value => {
    const group = groups.find(g => value.startsWith(g.key + ':'));
    onChange(group ? { [group.key]: value.slice(group.key.length + 1) } : { property_id: null });
  };
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <select aria-label="Property" value={current ? current.key + ':' + id : ''} disabled={!options}
        onChange={ev => select(ev.target.value)}
        className="h-7 min-w-0 max-w-[220px] rounded-md border border-line bg-white px-2 text-xs text-ink focus:border-brand focus:outline-none">
        {groups.map(g => (
          <optgroup key={g.key} label={g.label}>
            {g.rows?.map(row => <option key={row.id} value={g.key + ':' + row.id}>{targetName(row)}</option>)}
            {g === current && !g.rows?.some(row => row.id === id) &&
              <option value={g.key + ':' + id}>{email.property_name || 'Linked listing'}</option>}
          </optgroup>
        ))}
        <option value="">No property</option>
      </select>
      {current && <a className="whitespace-nowrap text-xs font-medium text-brand hover:underline"
        href={'#/' + current.path + '/' + encodeURIComponent(id) + (current.key === 'property_id' ? '/activity' : '')}>Open</a>}
    </span>
  );
}

/** Shown when the email reads like a repair: start a Maintenance project on its property. */
function MaintenanceBar({ email, maintenance, onCreated }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const projects = maintenance?.projects || [];
  if (projects.length) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-paper px-3 py-2 text-sm">
        <Tag tone="warning">Maintenance</Tag>
        {projects.map((p) => <a key={p.id} className="text-brand underline" href={`#/project/${p.id}`}>{p.name}</a>)}
      </div>
    );
  }
  if (!maintenance?.words?.length) return null;
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/email/${email.id}/maintenance`, {});
      onCreated();
      navigate(`/project/${r.project.id}`);
    } catch (x) {
      setError(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 rounded-lg bg-brand-soft px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Looks like maintenance <span className="text-muted">({maintenance.words.slice(0, 3).join(', ')})</span></span>
        <Button size="sm" variant="primary" disabled={busy || !email.property_id} onClick={create}>{busy ? 'Creating…' : 'Create maintenance task'}</Button>
      </div>
      {!email.property_id && <p className="mt-1 text-xs text-muted">Pick the property first.</p>}
      <ErrorNotice error={error} />
    </div>
  );
}

function DraftCard({ email, accounts, draft, onChanged }) {
  const [sender, setSender] = useState('');
  const mailbox = sender || replyMailbox(email, accounts || [], draft?.from_mailbox);
  const needsSender = !accounts || (!!accounts.length && !mailbox) || (!!draft?.from_mailbox && !mailbox);
  const [form, setForm] = useState(() => ({ to: (draft?.to_addresses || []).join(', '), subject: draft?.subject || '', body: draft?.body || '' }));
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [saved, setSaved] = useState(false);
  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try { await fn(); onChanged(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const body = { ...(mailbox ? { mailbox } : {}), to: form.to.split(/[,;\s]+/).filter(Boolean), subject: form.subject, body: form.body };
  const ask = () => run('ai', () => api.post(`/api/email/${email.id}/drafts`, { instruction: instruction.trim() || undefined }));

  if (!draft) {
    return (
      <Card title={email.direction === 'out' ? 'Follow up' : 'Reply'}>
        <ErrorNotice error={error} />
        <div className="flex flex-wrap items-end gap-2">
          <TextInput className="min-w-0 w-full sm:min-w-[220px] sm:flex-1" label="Tell the AI what to say (optional)" placeholder={email.direction === 'out' ? 'Ask when the quote will be ready' : 'Ask for the invoice'} value={instruction} onChange={setInstruction} />
          <Button variant="primary" disabled={!!busy} onClick={ask}>{busy === 'ai' ? 'Drafting…' : email.direction === 'out' ? 'Draft a follow-up' : 'Draft a reply'}</Button>
          <Button disabled={!!busy} onClick={() => run('blank', () => api.post(`/api/email/${email.id}/drafts/blank`, {}))}>Write my own</Button>
        </div>
      </Card>
    );
  }
  return (
    <Card title={draft.status === 'proposed' ? 'Suggested reply' : draft.status === 'failed' ? 'Not sent' : email.direction === 'out' ? 'Draft follow-up' : 'Draft reply'}
      subtitle={draft.status === 'proposed' ? 'Edit it, send it, or reject it so the next one is better' : null}>
      <ErrorNotice error={error} />
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {!!accounts?.length && <Select label="From" className="min-w-0 sm:col-span-2" value={mailbox}
            onChange={v => { setSender(v); setSaved(false); }} disabled={!!busy}
            options={[...(!mailbox ? [{ value:'', label:'Choose a sending inbox…' }] : []),
              ...accounts.map(a => ({ value:a.address, label:a.label ? a.label+' · '+a.address : a.address }))]} />}
          {accounts?.length === 0 && <a className="text-xs text-brand sm:col-span-2" href="#/settings/email">
            Add sending inboxes in Settings › Email{!draft.from_mailbox && (email.mailbox ? ' · Using '+email.mailbox : ' · Using the default sender')}
          </a>}
          <TextInput label="To" value={form.to} onChange={(v) => { setForm({ ...form, to: v }); setSaved(false); }} />
          <TextInput label="Subject" value={form.subject} onChange={(v) => { setForm({ ...form, subject: v }); setSaved(false); }} />
        </div>
        <TextArea label="Message" rows={15} style={{ height: 'auto' }} value={form.body} onChange={(v) => { setForm({ ...form, body: v }); setSaved(false); }} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!!busy || needsSender || !form.body.trim() || !form.to.trim()} onClick={() => run('send', () => api.post(`/api/email/drafts/${draft.id}/send`, body))}>{busy === 'send' ? 'Sending…' : 'Send'}</Button>
          <Button disabled={!!busy} onClick={() => run('save', async () => { await api.patch(`/api/email/drafts/${draft.id}`, body); window.dispatchEvent(new Event('nectar:approvals')); setSaved(true); })}>{saved ? 'Saved' : 'Save draft'}</Button>
          <Button
            variant="danger"
            disabled={!!busy}
            onClick={async () => {
              if (!(await confirmDialog({
                title: 'Discard draft',
                message: 'Discard this draft? This cannot be undone.',
                confirmLabel: 'Discard',
                cancelLabel: 'Cancel',
                danger: true,
              }))) return;
              await run('discard', () => api.del(`/api/email/drafts/${draft.id}`));
            }}
          >
            {busy === 'discard' ? 'Discarding…' : 'Discard'}
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => setRejecting((r) => !r)}>Reject</Button>
        </div>
        {rejecting && (
          <div className="flex flex-wrap items-end gap-2">
            <TextInput className="min-w-0 w-full sm:min-w-[220px] sm:flex-1" label="What was wrong? (teaches later drafts)" placeholder="e.g. Too formal, don't agree to costs" value={feedback} onChange={setFeedback} />
            <Button disabled={!!busy} onClick={() => run('reject', () => api.post(`/api/email/drafts/${draft.id}/reject`, { feedback: feedback.trim() || undefined }))}>Reject draft</Button>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <TextInput className="min-w-0 w-full sm:min-w-[220px] sm:flex-1" label="Redraft with a note" placeholder="e.g. Shorter, and ask for two quotes" value={instruction} onChange={setInstruction} />
          <Button disabled={!!busy} onClick={ask}>{busy === 'ai' ? 'Drafting…' : 'Redraft'}</Button>
        </div>
        <p className="text-xs text-muted">Saved in Drafts. Send queues it for Hermes (or n8n) to send from your mailbox.</p>
      </div>
    </Card>
  );
}
