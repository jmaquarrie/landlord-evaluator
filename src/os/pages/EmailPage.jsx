import {ContactStar,useImportant} from '../components/ImportantContacts.jsx';
import { SelectVisible, InboxActions, UndoStrip } from '../components/InboxBatch.jsx';
import { watchFallback } from '../refreshFallback.js';
import ComposeEmail from '../components/ComposeEmail.jsx';
import EmailTimeline from '../components/EmailTimeline.jsx';
import { emailAfter, replyMailbox, targetName } from '../../lib/emailView.js';
import RecordRecipe from '../components/RecordRecipe.jsx';
// Email: mail from the domains in Settings > Email, with AI drafts, chat about an email, and
// sending through the approval queue (Hermes or n8n sends). Server: server/src/routes/email.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Glyph, Modal, Notice, Select, Tag, TextArea, TextInput, Toggle, cx, IconButton, TextButton, BackLink, Input, Picker, Heading, Avatar } from '../../components/ui.jsx';
import SendLaterButton from '../components/SendLaterButton.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, SkeletonDetail, SkeletonList } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';
import InboxBar, { withCount } from '../components/InboxBar.jsx';
import ObjectActions from '../components/ObjectActions.jsx';
import EmailFiles from '../components/EmailFiles.jsx';
import { watchEmailChanges } from '../inboxRefresh.js';
import { useInboxCounts } from '../inboxCounts.js';
import RemindMenu from '../components/RemindMenu.jsx';
import { entityFilter, useSession } from '../session.jsx';
import { saySent, useAsksFirst } from '../components/AsksFirst.jsx';
import { CreateTaskModal, PendingApprovalsStrip } from '../components/CallsInbox.jsx';
import { navigate, hashQuery } from '../../router.js';
import { remindLabel } from '../../lib/remind.js';
import { toggleSelection } from '../../lib/selection.js';
import { Conversation } from './ChatPage.jsx';
import FormModal, { Fields, More } from '../components/FormModal.jsx';

const when = (ts) => {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('en-GB', today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' });
};
const DRAFT_TAG = { proposed: ['accent', 'Reply ready'], draft: ['neutral', 'Draft'], queued: ['warning', 'Sending'], sent: ['success', 'Replied'], failed: ['danger', 'Not sent'], archived: ['neutral', 'Draft archived'] };
const QUICK_TAGS = ['invoice', 'statement', 'maintenance', 'urgent'];

function ConversationTag({email}) {
  const status = email.conversation_status;
  const tones = {'Delivery failed':'danger','Follow-up overdue':'danger','Awaiting reply':'warning','Reply received':'accent',Active:'success'};
  return status ? <Tag tone={tones[status] || 'neutral'}>{status}</Tag> : null;
}

/** The initials circle of someone who is in Contacts. */
function KnownContact({ contact, small }) {
  return (
    <span title={`${contact.name} is in Contacts`} className="inline-flex shrink-0">
      <Avatar name={contact.name} size={small ? 'sm' : 'lg'} /><span className="sr-only">In Contacts: </span>
    </span>
  );
}

/** One labelled line under an email's header. Labels line up on a phone. */
function EmailFact({ label, children }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 items-start gap-2">
      <span className="w-16 shrink-0 text-xs leading-7 text-muted sm:w-auto">{label}</span>
      <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

import { tagTone } from '../../lib/inboxTag.js';

export default function EmailPage({ embedded,id }) {
  return (
    <RequireServer title="Email">
      <Email embedded={embedded} id={id} />
    </RequireServer>
  );
}

function Email({ embedded,id }) {
  const {order,highlight}=useImportant();
  const session = useSession();
  const [status, setStatus] = useState(() => hashQuery().unread ? 'unread' : 'open');
  const scope = status === 'unread' ? { ...entityFilter(session), property_id: session.property?.id } : {};
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [inbox, setInbox] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [qb, setQb] = useState({ domain: '', hasAttachment: false, from: '', tag: '', status: '' });
  const [actionBusy, setActionBusy] = useState(null);
  const [ticked, setTicked] = useState(() => new Set());
  const anchor = useRef(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [writing, setWriting] = useState(() => Boolean(hashQuery().compose));
  useEffect(() => {
    const onHash = () => { if (hashQuery().compose) { setWriting(true); navigate('/email'); } };
    if (hashQuery().compose) navigate('/email');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const [undo, setUndo] = useState(null);
  const [version, setVersion] = useState(0);
  const prefs = useLoad(() => api.get('/api/email/settings'), 'email-prefs');

  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = useLoad(
    () => api.get('/api/email', {
      ...scope,
      conversations: 'true', // one row a conversation, however many emails are in it
      status: status === 'all' ? undefined : status,
      needs_attention: attentionOnly ? 'true' : undefined,
      type: type || undefined,
      tag: tag || undefined,
      inbox: inbox || undefined,
      q: term || undefined,
    }),
    `email:${JSON.stringify(scope)}:${status}:${attentionOnly}:${type}:${tag}:${inbox}:${term}`,
  );
  const { mail: counts } = useInboxCounts();
  const allTags = useLoad(() => api.get('/api/email/tags'), 'email-tags');
  useEffect(() => watchEmailChanges(
    signal => api.get('/api/email/changes', undefined, signal),
    () => { list.reload(); allTags.reload(); counts.reload(); setVersion(v => v + 1); },
    () => { list.reload(); allTags.reload(); setVersion(v => v + 1); },
  ), [list.reload, allTags.reload, counts.reload]);
  // Reminders can fall due without an incoming message. The shared provider refreshes counts.
  const hasReminders = Boolean(counts.data?.later);
  useEffect(() => watchFallback(list.reload, { timed: hasReminders }), [list.reload, hasReminders]);
  // No mailbox set up yet, which is not the same as nothing left to do. Members can't see the accounts, so not told.
  const noMailbox = session.isOwner && prefs.data?.accounts?.length === 0 && !prefs.data.inboxes?.length;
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
  // Sync: n8n's mail workflows look at the inboxes now, and what they find shows by itself as it arrives (F-492).
  const n8n = useLoad(() => (session.isAdmin ? api.get('/api/hermes/n8n').catch(() => null) : Promise.resolve(null)), 'n8n-connection');
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState(false);
  const syncNow = async () => {
    setSyncing(true); setProblem(null); setSynced(false);
    try {
      if (n8n.data?.configured) await api.post('/api/email/sync/n8n', {});
      else setSynced(true); // only said when there is something to set up (F-608)
    } catch (e) { setProblem(e); }
    finally { reloadAll(); setVersion((v) => v + 1); setSyncing(false); }
  };
  useEffect(() => {
    if (!synced) return undefined;
    const t = setTimeout(() => setSynced(false), 12000);
    return () => clearTimeout(t);
  }, [synced]);
  const types = useLoad(() => api.get('/api/config/lists'), 'lists');
  const rows = order(useMemo(() => {
    const items = list.data || [];
    if (status === 'later' || status === 'sent') return items;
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
  }, [list.data, status]));
  const selected = id || null;
  const openId = useRef(selected); // what is open when a change comes back, not when it was sent
  openId.current = selected;
  // Its row, which goes by the newest email of the conversation.
  const openRow = useRef(null);
  openRow.current = rows.find((e) => e.ids.includes(selected))?.id || selected;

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
  };

  const clearQueryBuilder = () => {
    setQb({ domain: '', hasAttachment: false, from: '', tag: '', status: '' });
    setQ('');
    setTerm('');
    setType('');
    setTag('');
    setInbox('');
    setAttentionOnly(false);
  };

  const filtered = Boolean(q || type || tag || inbox || attentionOnly);
  const reloadAll = () => {
    list.reload();
    allTags.reload();
    counts.reload();
  };

  const markActioned = async (row) => {
    setActionBusy(row.id);
    setProblem(null);
    try {
      for (const emailId of row.attention_ids) await api.patch(`/api/email/${emailId}`, { needs_attention: false, resolved: true });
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
  /** `rows`: how many rows it was asked of, when that is what the message should count. */
  const bulk = async (body, message, rowCount) => {
    setBulkBusy(true);
    setProblem(null);
    try {
      const out = await api.post('/api/email/bulk', body);
      const back = { restore: null, 'restore-drafts': null, 'archive-drafts': 'restore-drafts' };
      const undoing = body.action in back ? back[body.action] : 'restore';
      setUndo(undoing && { message: `${rowCount ?? out.updated} ${message}`, items: out.previous, action: undoing });
      setTicked(new Set());
      const moved = (out.previous || []).map((e) => e.id);
      // The open email was archived: on to the next one, or nothing when the list is empty.
      if (body.action === 'archive' && moved.includes(openId.current)) {
        const next = emailAfter(rows, openRow.current, moved);
        navigate(embedded?'/inbox':next ? `/email/${next}` : '/email');
      }
      setVersion((v) => v + 1);
      reloadAll();
    } catch (e) {
      setProblem(e);
    } finally {
      setBulkBusy(false);
    }
  };
  const pickedIds = picked.flatMap((e) => e.ids);
  // A row is a conversation, so putting it away or bringing it back moves all of it.
  const bulkRows = (action, message) => bulk({ ids: picked.map((e) => e.id), action, conversation: true }, message, picked.length);
  const undoBar = undo && <UndoStrip busy={bulkBusy} message={undo.message} onUndo={() => bulk({ action: undo.action, items: undo.items })} />;
  const laterCount = counts.data?.later || 0;

  const compose = session.isOwner && { label: 'New email', onClick: () => setWriting(true) };
  const onDrafts = ['drafts', 'drafts-archived'].includes(status);
  const draftsCount = counts.data?.drafts || 0;
  const attentionCount = counts.data?.attention || 0;

  return (
    <>
      {writing && <ComposeEmail close={() => { setWriting(false); reloadAll(); }} />}
      <div className={selected ? 'hidden lg:block' : ''}>
      <PageHeader title="Email" info="Mail from your properties, tenants, agents and followed senders. Each row is a conversation, with its newest email. Tick rows to archive them or set a reminder; hold shift to tick a run."
        actions={<>
          {showHermesCheck && run && <span role="status" title={run.error || undefined} className={cx('hidden text-xs sm:inline', run.error ? 'text-rose-700' : 'text-muted')}>
            {running ? `${run.agent} is checking…` : `${run.error ? 'Last check failed' : 'Checked'} ${when(run.finished_at)}${run.added ? ` · ${run.added} new` : ''}`}
          </span>}
        </>}
        refresh={{ busy: syncing, onClick: syncNow }}
        menu={[showHermesCheck && { label: starting || running ? 'Checking…' : 'Check with Hermes', icon: 'refresh', disabled: starting || running, onClick: start }]} />
      </div>
      <ListFrame className={embedded?"!mx-0":undefined}>
        {!embedded&&<><InboxBar name="Email" hideOnPhone={Boolean(selected)}
          above={<>
            {synced && <p role="status" className="mb-2 text-xs text-muted">List refreshed.{session.isAdmin && <> To make n8n check your email too, <a className="font-medium text-ink underline decoration-edge underline-offset-2" href="#/settings/workflows">add its API key</a>.</>}</p>}
            <ErrorNotice error={problem || sync.error} onRetry={showHermesCheck ? sync.reload : reloadAll}/>
            {run?.error && !running && <p className="mb-2 text-xs text-rose-700">{run.error}</p>}
          </>}
          show={{ value: onDrafts ? 'drafts' : status, onChange: setStatus, options: [
            { value: 'open', label: 'Active' },
            { value: 'unread', label: 'Unread' },
            { value: 'later', label: withCount('Later', laterCount) },
            { value: 'drafts', label: withCount('Drafts', draftsCount) },
            { value: 'sent', label: 'Sent' },
            { value: 'done', label: 'Archived' },
            { value: 'all', label: 'All' },
          ] }}
          chips={[
            ...(onDrafts ? [{ label: 'Archived drafts', active: status === 'drafts-archived', onClick: () => setStatus(status === 'drafts' ? 'drafts-archived' : 'drafts') }] : []),
            { label: 'Needs attention', active: attentionOnly, count: attentionCount, onClick: () => setAttentionOnly((v) => !v) },
          ]}
          menus={[
            ...(prefs.data?.inboxes?.length > 1 || inbox ? [{ label: 'Inbox', title: 'Show email sent to one of your inboxes', value: inbox, onChange: setInbox,
              options: [{ value: '', label: 'All inboxes' }, ...(prefs.data?.inboxes || []).map((a) => ({ value: a.address, label: a.label ? `${a.label} · ${a.address}` : a.address }))] }] : []),
            { label: 'Sender type', value: type, onChange: setType, options: [{ value: '', label: 'Every sender' }, ...(types.data?.email_domain_types || []).map((t) => ({ value: t, label: t }))] },
            { label: 'Filter by tag', value: tag, onChange: setTag, options: [{ value: '', label: 'All tags' }, ...filterTags.map((t) => ({ value: t, label: `#${t}` }))] },
          ]}
          search={{ label: 'Search email', value: q, onChange: (value) => { if (!q.trim() && value.trim()) { setStatus('all'); setAttentionOnly(false); } setQ(value); } }}
          onClear={filtered ? clearQueryBuilder : undefined}>
          <ObjectActions
            keepOpen
            label="More filters"
            trigger={({ open, toggle }) => (
              <Button aria-expanded={open} onClick={toggle}>Filters</Button>
            )}
          >
            <div className="space-y-2.5 p-2">
              <TextInput label="From domain" placeholder="e.g. agent.co.uk" value={qb.domain} onChange={(v) => setQb({ ...qb, domain: v })} />
              <TextInput label="Sender" placeholder="Sender name or address" value={qb.from} onChange={(v) => setQb({ ...qb, from: v })} />
              <Toggle label="Has attachments" checked={qb.hasAttachment} onChange={(hasAttachment) => setQb({ ...qb, hasAttachment })} />
              <div className="flex items-center justify-end gap-2 border-t border-line pt-2">
                <Button data-close-menu="true" onClick={clearQueryBuilder}>Clear</Button>
                <Button data-close-menu="true" variant="primary" onClick={applyQueryBuilder}>Apply</Button>
              </div>
            </div>
          </ObjectActions>
        </InboxBar>
        {/* On a phone the list is hidden behind the open email, so its messages show here. */}
        {selected && (undo || problem) && <div className="border-b border-line px-3 py-2 lg:hidden">{undoBar}<ErrorNotice error={problem} /></div>}
        <ErrorNotice error={list.error} onRetry={list.reload} />
        </>}<div className={embedded?"":"lg:grid lg:min-h-[calc(100dvh-105px)] lg:grid-cols-[360px_minmax(0,1fr)]"}>{!embedded&&
          <aside className={cx('min-w-0 lg:sticky lg:top-12 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto lg:border-r lg:border-line', selected && 'hidden lg:block')}>
            {(rows.length > 0 || session.isOwner) && (
              <div className="no-scrollbar sticky top-0 z-10 flex min-h-[40px] flex-nowrap items-center gap-2 overflow-x-auto border-b border-line bg-surface px-3 py-1.5 sm:px-4">
                {rows.length > 0 && <SelectVisible label="Select every conversation in the list" ids={rows.map(e => e.id)}
                  disabled={bulkBusy} count={picked.length} onChange={ids => setTicked(new Set(ids))} />}
                {picked.length > 0 ? (
                  <>
                    <span className="text-xs font-semibold tabular-nums text-ink">{picked.length}<span className="sr-only"> selected</span></span>
                    {/* On Drafts, Archive is about the draft; the email itself stays where it is (F-515). */}
                    {status === 'drafts' ? <Button disabled={bulkBusy} onClick={() => bulk({ ids: pickedIds, action: 'archive-drafts' }, 'archived from Drafts', picked.length)}>Archive draft</Button>
                      : status === 'drafts-archived' ? <Button disabled={bulkBusy} onClick={() => bulk({ ids: pickedIds, action: 'restore-drafts' }, 'back in Drafts', picked.length)}>Restore draft</Button>
                      : null}
                    <InboxActions busy={bulkBusy} remindAt={prefs.data?.remindAt}
                      label={status === 'done' ? 'Move to To do' : 'Archive'}
                      archive={status.startsWith('drafts') ? null : () => status === 'done' ? bulkRows('reopen', 'moved to To do') : bulkRows('archive', 'archived')}
                      remind={at => bulk({ ids: pickedIds, action: 'later', remind_at: at }, 'put off until ' + remindLabel(at), picked.length)} />
                    <IconButton icon="close" label="Clear selection" className="ml-auto" onClick={() => setTicked(new Set())} />
                  </>
                ) : <>
                  <span className="text-xs text-muted">{rows.length} conversation{rows.length === 1 ? '' : 's'}</span>
                </>}
              </div>
            )}
            {undoBar}
            {list.loading ? <SkeletonList rows={6} className="border-0 shadow-none" /> : list.error ? null : rows.length === 0 ? (
              <p className="p-4 text-sm text-muted">
                {noMailbox && !filtered && ['open', 'all'].includes(status)
                  ? <>No email account is connected yet.{session.isAdmin && <> <a href="#/settings/email" className="text-ink underline decoration-edge underline-offset-2">Add one in Settings › Email</a>.</>}</>
                  : filtered
                  ? 'No emails match these filters.'
                  : status === 'drafts'
                    ? 'No saved or suggested drafts.'
                    : status === 'drafts-archived' ? 'No archived drafts.'
                    : status === 'open'
                      ? 'All done.'
                      : status === 'later'
                        ? 'No reminders set.'
                        : status === 'done'
                          ? 'Nothing archived yet.'
                          : status === 'sent'
                            ? 'Nothing sent yet. Replies you send from here, and sent mail from the accounts in Settings › Email, show here.'
                          : 'No emails yet. Add your accounts in Settings › Email.'}
              </p>
            ) : (
              <ul className="divide-y divide-line border-b border-line">
                {rows.map((e) => {
                  const attentionActive = Boolean(e.needs_attention && !e.resolved);
                  const urgent = attentionActive && e.attention_level === 'urgent';
                  return (
                    <li
                      key={e.id}
                      className={cx(
                        'relative border-l-[2px] transition',highlight(e),
                        urgent ? 'border-l-rose-500' : attentionActive ? 'border-l-amber-400' : 'border-l-transparent',
                        e.ids.includes(selected) ? 'bg-brand-soft/45 shadow-[inset_2px_0_0_rgb(var(--brand))]' : ticked.has(e.id) ? 'bg-brand-soft/45' : '',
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
                        aria-current={e.ids.includes(selected) ? 'true' : undefined}
                        className="block w-full py-2.5 pl-9 pr-3 text-left transition hover:bg-paper/60 sm:pr-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5">
                            {e.known_contact && <KnownContact contact={e.known_contact} small />}
                            <span className={cx('truncate text-sm', e.status === 'new' ? 'font-semibold' : 'font-medium')}>
                              {e.direction === 'out' ? 'To ' + e.to_addresses.join(', ') : (e.known_contact ? e.known_contact.name : (e.from_address || e.from_name))}
                            </span>
                            {e.ids.length > 1 && <span className="shrink-0 text-xs tabular-nums text-muted" title={`${e.ids.length} emails`}>{e.ids.length}<span className="sr-only"> emails</span></span>}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted">{when(e.received_at)}</span>
                        </div>
                        <div className="truncate text-sm">{e.subject || '(no subject)'}</div>
                        {onDrafts && e.draft_snippet && (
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
                        <div className="flex items-center justify-between gap-2 pb-2 pl-9 pr-3 text-xs leading-snug sm:pr-4">
                          <span className="truncate text-muted" title={e.attention_reason || ''}>{e.attention_reason || 'Flagged for review'}</span>
                          <Button
                            disabled={actionBusy === e.id}
                            onClick={() => markActioned(e)}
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
          </aside>}
          <div className={cx('min-w-0 px-3 py-3 sm:px-5 sm:py-4', !selected && 'hidden lg:block')}>
            {selected ? <EmailDetail accounts={prefs.data?.accounts} accountError={prefs.error} id={selected} version={version} remindAt={prefs.data?.remindAt} onChanged={reloadAll} onBulk={bulk} bulkBusy={bulkBusy} /> : (
              <div className="hidden min-h-[320px] items-center justify-center p-8 text-sm text-muted lg:flex">Select an email to view</div>
            )}
          </div>
        </div>
      </ListFrame>
    </>
  );
}

/** The open email with its conversation. Every message that is expanded has its own actions (F-493). */
function EmailDetail({ id, accounts, accountError, version, remindAt, onChanged, onBulk, bulkBusy }) {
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
  const d = detail.data?.email?.id === id ? detail.data : null;
  if (detail.error) return <Card><ErrorNotice error={detail.error} onRetry={detail.reload} /></Card>;
  if (!d) return <Card className="min-h-[320px]"><SkeletonDetail /></Card>;
  const e = d.email;
  const changed = () => { detail.reload(); onChanged(); };
  const active = d.drafts.find((x) => ['proposed', 'draft', 'failed'].includes(x.status));
  return (
    <div className="min-w-0 max-w-3xl space-y-3">
      <BackLink className="lg:hidden" onClick={() => navigate(window.location.hash.startsWith('#/inbox/')?'/inbox':'/email')}>Email</BackLink>
      {sessionOwner && <PendingApprovalsStrip key={'decisions-' + id} recordPath={`/email/${id}`} onChanged={changed} />}
      <EmailTimeline key={'messages-' + id} email={e} timeline={d.timeline}
        afterFirst={(
          <div className="space-y-3">
            <ErrorNotice error={accountError} />
            <DraftCard accounts={accounts} key={active?.id || 'none'} email={e} draft={active} archived={d.drafts.filter((x) => x.status === 'archived')} onChanged={changed} />
          </div>
        )}
        renderMessage={(message, body) => (
          <EmailMessage id={message.id} open={message.id === id ? detail : null} timeline={d.timeline} version={version}
            targets={targets} tagChoices={tagChoices} remindAt={remindAt} onChanged={changed} onBulk={onBulk} bulkBusy={bulkBusy}>
            {body}
          </EmailMessage>
        )} />
    </div>
  );
}

/**
 * One expanded message: its actions, its details, the text (`children`) and its files.
 * `open` is the page's own loaded email. Any other message in the conversation loads itself.
 */
function EmailMessage({ id, open, timeline, version, targets, tagChoices, remindAt, onChanged, onBulk, bulkBusy, children }) {
  const own = useLoad(() => (open ? Promise.resolve(null) : api.get(`/api/email/${id}`)), `email-message/${id}/${!!open}`);
  const { reload: reloadOwn } = own;
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current !== version) reloadOwn(); // changed from the list, or by a new import
    seen.current = version;
  }, [version, reloadOwn]);
  const detail = open || own;
  const reload = () => { if (!open) own.reload(); onChanged(); };
  const { can, canOpen } = useSession();
  const [error, setError] = useState(null);
  const muted = useRef([]);
  const [chat, setChat] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [replying, setReplying] = useState(false);
  const [convo, setConvo] = useState(() => sessionStorage.getItem(`email-chat:${id}`) || null);
  const [newTag, setNewTag] = useState('');
  const [addingNewTag, setAddingNewTag] = useState(false);
  const [editing, setEditing] = useState(false);
  const [extractingInvoice, setExtractingInvoice] = useState(false);
  const [proposedInvoice, setProposedInvoice] = useState(null);
  const [confirmingInvoice, setConfirmingInvoice] = useState(false);
  const [invoiceSaved, setInvoiceSaved] = useState(null);
  const [extractingStatement, setExtractingStatement] = useState(false);
  const [statementResult, setStatementResult] = useState(null);


  const d = detail.data;
  // Opening an email marks it read.
  useEffect(() => {
    if (d?.email?.status === 'new') api.patch(`/api/email/${id}`, { status: 'read' }).then(onChanged).catch(() => {});
  }, [d?.email?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const context = useMemo(() => (d ? {
    page: `#/email/${id}`, recordType: 'email', recordId: id, title: d.email.subject || '(no subject)',
    text: `From: ${d.email.from_name || ''} <${d.email.from_address}>\nSubject: ${d.email.subject || ''}\n\n${(d.email.body_text || '').slice(0, 7000)}`,
  } : null), [d, id]);
  if (!d) return <>{detail.error ? <ErrorNotice error={detail.error} onRetry={detail.reload} /> : <Loading />}{children}</>;
  const e = d.email;
  const emailTags = e.tags || [];
  const patch = async (body) => {
    setError(null);
    try { await api.patch(`/api/email/${id}`, body); reload(); } catch (x) { setError(x); }
  };

  const alwaysIgnore = async (ignore) => {
    setError(null);
    try {
      const out = await api.post('/api/email/ignore-address', { address: e.from_address, ignore });
      // Undo also puts back the sender's other emails that were in To do.
      if (!ignore && muted.current.length) await api.post('/api/email/bulk', { action: 'restore', items: muted.current });
      muted.current = out.previous;
      reload(); } catch (x) { setError(x); }
  };

  const extractInvoice = async (fileId) => {
    setError(null);
    setExtractingInvoice(true);
    try {
      const res = await api.post(`/api/email/${id}/extract-invoice`, typeof fileId === 'string' ? { attachment_id: fileId } : {});
      // A rent statement is money to you, so it goes to Finance as a statement, not a bill.
      if (res.statement) return await extractStatement(res.attachment_id);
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
      reload();
    } catch (x) {
      setError(x);
    } finally {
      setConfirmingInvoice(false);
    }
  };

  const extractStatement = async (fileId) => {
    setError(null);
    setExtractingStatement(true);
    try {
      const res = await api.post(`/api/email/${id}/extract-statement`, typeof fileId === 'string' ? { attachment_id: fileId } : {});
      setStatementResult(res);
      reload();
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
    if (clean === 'invoice' && can('finance')) extractInvoice();
    if (clean === 'statement' && can('finance')) extractStatement();
  };

  const removeTag = async (t) => {
    await patch({ tags: emailTags.filter((x) => x !== t) });
  };

  // Counted from the timeline, so the whole conversation is what is on screen.
  const inTodo = (timeline || []).filter((m) => ['new', 'read'].includes(m.status)).length;
  const archived = (timeline || []).filter((m) => m.status === 'done').length;
  const reminder = e.remind_at && ['new', 'read'].includes(e.status)
    && (new Date(e.remind_at) > new Date() ? `Later · ${remindLabel(e.remind_at)}` : 'Reminder');
  const place = placeOf(e, targets.data);
  const archiveAll = () => onBulk({ ids: [id], action: 'archive', conversation: true }, 'archived');
  return (
    <>
      <div className="space-y-2 pb-2 empty:hidden">
      {d.records?.length > 0 && <Notice>
        <span className="flex flex-wrap gap-x-3 gap-y-1"><span>Made from this email:</span>
          {d.records.map((r) => <a key={r.type + r.id} className="font-medium text-ink underline decoration-edge underline-offset-2" href={r.path}>{r.label} <span className="font-normal">({r.kind})</span></a>)}</span>
      </Notice>}
      {d.invoices?.map(inv=><Notice key={inv.id} tone="success">
        Invoice saved · {inv.contact_name} · {inv.reference || inv.dated_on} · £{Number(inv.total_value).toFixed(2)}
      </Notice>)}
      {d.earlier?.length > 0 && <ThreadSummaryBanner emailId={id} count={d.earlier.length + 1} />}
      </div>
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <ContactStar row={e}/>{e.known_contact && <a href={`#/contact/${e.known_contact.id}`} className="rounded-full hover:ring-2 hover:ring-brand/30"><KnownContact contact={e.known_contact} /></a>}
            <div className="min-w-0 break-words text-sm text-muted">
              <p>
                {e.direction === 'out' && 'To '}
                {e.known_contact ? (
                  <a className="font-medium text-ink underline decoration-edge underline-offset-2 hover:text-brand" href={`#/contact/${e.known_contact.id}`}>{e.known_contact.name}</a>
                ) : e.counterpart && can('contacts') ? (
                  <TextButton onClick={() => setAddingContact(true)} title="Create contact from this email address">
                    {e.direction === 'out' ? e.to_addresses.join(', ') : e.from_address || e.from_name}
                  </TextButton>
                ) : (
                  e.direction === 'out' ? e.to_addresses.join(', ') : e.from_address || e.from_name
                )}
                {e.domain_type && <> · {e.domain_type}</>}
              </p>
              {e.received_by && <p>{e.direction === 'out' ? 'From' : 'To'} <span className="font-medium text-ink">{e.received_by}</span></p>}
            </div>
          </div>
          {/* What you do with the email: always these three, on one line. Everything else is in Actions. */}
          <div className="flex items-center gap-1.5">
            {e.status === 'done'
              ? <Button onClick={() => patch({ status: 'read' })}>Move to To do</Button>
              : inTodo > 1
                ? <ActionsMenu label="Archive" disabled={bulkBusy} items={[
                  { label: 'This email', onClick: () => onBulk({ ids: [id], action: 'archive' }, 'archived') },
                  { label: `Whole conversation (${inTodo})`, onClick: archiveAll }]} />
                : <Button disabled={bulkBusy} onClick={() => onBulk({ ids: [id], action: 'archive' }, 'archived')}>Archive</Button>}
            <RemindMenu remindAt={remindAt} onPick={(at) => patch({ remind_at: at })} />
            <RecordRecipe type="email" record={e} allowRecipe={e.direction!=='out'}
              ignore={e.status !== 'ignored' && <Button onClick={() => patch({ status: 'ignored' })}>Ignore</Button>}>
              {!e.known_contact && e.counterpart && can('contacts') && <Button onClick={() => setAddingContact(true)}>Create contact</Button>}
              <Button onClick={() => setReplying(true)}>Reply to this email</Button>
              {canOpen('chat') && <Button onClick={() => setChat((c) => !c)}>{chat ? 'Hide chat' : 'Ask AI'}</Button>}
              {can('calendar') && <Button onClick={() => navigate(`/viewings?event=1&email=${encodeURIComponent(id)}`)}>New event or viewing</Button>}
              {can('work') && <Button onClick={() => setAddingTask(true)}>Add task</Button>}
              {e.status === 'done' && inTodo > 0 && <Button onClick={archiveAll}>Archive conversation ({inTodo})</Button>}
              {archived > 1 && <Button onClick={() => onBulk({ ids: [id], action: 'reopen', conversation: true }, 'moved to To do')}>Move to To do</Button>}
              {e.resolved
                ? <Button onClick={() => patch({ resolved: false, following: true })}>Reopen conversation</Button>
                : <Button onClick={() => patch({ following: !e.following })}>{e.following ? 'Unfollow conversation' : 'Follow conversation'}</Button>}
              {!e.resolved && e.following && <Button onClick={() => patch({ resolved: true })}>Resolve conversation</Button>}
              {e.status === 'ignored' && <Button onClick={() => patch({ status: 'read' })}>Move to To do</Button>}
            </RecordRecipe>
          </div>
        </div>

        {/* What is known about it. A phone shows it as one short line; Edit opens the same fields a computer always shows. */}
        {!editing && (
          <div role="group" aria-label="Details" className="mt-3 flex items-center gap-2 border-t border-line pt-2 sm:hidden">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs">
              <ConversationTag email={e} />
              {reminder && <Tag tone="accent">{reminder}</Tag>}
              {place ? <a className="max-w-full truncate font-medium text-ink hover:underline" href={place.href}>{place.name}</a> : <span className="text-muted">No property</span>}
              {emailTags.map((t) => <Tag key={t} tone={tagTone(t)}>#{t}</Tag>)}
            </div>
            <TextButton aria-label="Edit property and tags" onClick={() => setEditing(true)}>Edit</TextButton>
          </div>
        )}
        <div className={cx(editing ? 'flex' : 'hidden sm:flex', 'mt-3 flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5')}>
          {(e.conversation_status || e.remind_at) && (
            <EmailFact label="Status">
              <ConversationTag email={e} />
              {reminder && (
                <Tag tone="accent">
                  {reminder}
                  <IconButton icon="close" label="Clear reminder" onClick={() => patch({ remind_at: null })} />
                </Tag>
              )}
            </EmailFact>
          )}
          <EmailFact label="Property"><PropertySelect email={e} options={targets.data} onChange={patch} /></EmailFact>
          <EmailFact label="Tags">
          {emailTags.map((t) => (
            <Tag key={t} tone={tagTone(t)}>
              <span>#{t}</span>
              <IconButton icon="close" label={`Remove tag ${t}`} onClick={() => removeTag(t)} className="ml-0.5" />
            </Tag>
          ))}
          {!addingNewTag && (
            <Picker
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
              className="w-28 sm:w-24"
            >
              <option value="">Add tag</option>
              {[...new Set([...(Array.isArray(tagChoices.data) ? tagChoices.data : []), ...QUICK_TAGS])]
                .filter((t) => !emailTags.includes(t))
                .map((t) => (
                  <option key={t} value={t}>#{t}</option>
                ))}
              <option value="__add_new__">New tag…</option>
            </Picker>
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
              <Input
                type="text"
                autoFocus
                aria-label="New email tag"
                placeholder="New tag…"
                value={newTag}
                onChange={(ev) => setNewTag(ev.target.value)}
                className="w-28"
              />
              <Button type="submit" disabled={!newTag.trim()}>Add</Button>
              <Button type="button" onClick={() => { setAddingNewTag(false); setNewTag(''); }}>Cancel</Button>
            </form>
          )}
          </EmailFact>
          {editing && <Button className="self-start sm:hidden" onClick={() => setEditing(false)}>Close</Button>}
        </div>
        {e.reply_kind==='bounce' && <p className="mt-2 text-sm text-muted">Check the address and review any scheduled chasers.</p>}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 empty:hidden">
            {e.direction !== 'out' && (e.always_ignored ? (
              <span className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-paper px-2.5 text-xs text-muted">
                Sender always ignored
                <TextButton onClick={() => alwaysIgnore(false)}>Undo</TextButton>
              </span>
            ) : e.status === 'ignored' && (
              <span role="status" title={`Mail from ${e.from_address} will never show in To do`} className="inline-flex h-8 items-center gap-2 rounded-lg border border-brand/40 bg-brand-soft pl-2.5 pr-1 text-xs font-medium text-ink">
                Always ignore?
                <Button variant="primary" onClick={() => alwaysIgnore(true)}>Yes</Button>
              </span>
            ))}
          {d.maintenance?.suggestions?.map(job=>
            <Button key={job.id} onClick={()=>patch({linkProject:job.id})}>Link to {job.name}?</Button>)}
          {emailTags.includes('invoice') && can('finance') && (
            <Button variant="primary" disabled={extractingInvoice} onClick={extractInvoice}>
              {extractingInvoice ? 'Reading invoice…' : 'Extract invoice'}
            </Button>
          )}
          {emailTags.includes('statement') && can('finance') && (
            <Button variant="primary" disabled={extractingStatement} onClick={extractStatement}>
              {extractingStatement ? 'Queueing statement…' : 'Extract statement'}
            </Button>
          )}
        </div>
        <ErrorNotice error={targets.error} onRetry={targets.reload} />
        {e.needs_attention && !e.resolved && (
          <div className="mt-3">
            <Notice tone={e.attention_level === 'urgent' ? 'danger' : 'warning'}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold">{e.attention_level === 'urgent' ? 'Urgent' : 'Needs attention'}</span>
                  {e.attention_reason && <span className="ml-1.5">{e.attention_reason}</span>}
                </div>
                <Button onClick={() => patch({ needs_attention: false, resolved: true })}>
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
              <a className="underline" href="#/finance/invoices">Open invoices</a>
            </Notice>
          </div>
        )}
        {statementResult && (
          <div className="mt-3">
            <Notice tone="success">
              {statementResult.alreadyExists ? 'Already read as a rent statement' : `Read as a rent statement (${statementResult.lines?.length || 0} lines). Check it, then post it`}:{' '}
              <strong>{statementResult.statement?.filename || 'Agent statement'}</strong>.{' '}
              <a className="underline" href={statementResult.url}>Review statement</a>{' · '}
              <a className="underline" href="#/finance/statements">All statements</a>
            </Notice>
          </div>
        )}

        {can('work') && <MaintenanceBar email={e} maintenance={d.maintenance} onCreated={() => { reload(); }} />}
        {children}
        <EmailFiles emailId={id} files={d.attachments} onInvoice={can('finance') ? extractInvoice : null} invoiceBusy={extractingInvoice} onStatement={can('finance') ? extractStatement : null} statementBusy={extractingStatement} />
        {chat && (
          <div className="panel-inset mt-3 p-3">
            <Heading className="mb-2">Ask AI about this email</Heading>
            <Conversation compact conversationId={convo} context={context} placeholder="Ask about this email, or ask for a reply."
              onConversation={(cid) => { sessionStorage.setItem(`email-chat:${id}`, cid); setConvo(cid); }} />
          </div>
        )}

      {proposedInvoice && <ProposedInvoice invoice={proposedInvoice} set={(patch) => setProposedInvoice({ ...proposedInvoice, ...patch })} properties={targets.data?.properties || []}
        busy={confirmingInvoice} error={error} save={confirmInvoice} onClose={() => setProposedInvoice(null)} />}

      {replying && (
        <Modal open wide title={`Reply to ${e.from_name || e.from_address || 'this email'}`} onClose={() => setReplying(false)}>
          <DraftCard
            email={e}
            accounts={d.accounts}
            draft={(d.drafts || []).find((x) => ['draft', 'proposed', 'failed'].includes(x.status))}
            archived={(d.drafts || []).filter((x) => x.status === 'archived')}
            onChanged={() => { reload(); }}
          />
        </Modal>
      )}
      {addingTask && <CreateTaskModal email={e} onClose={() => setAddingTask(false)} onCreated={() => { reload(); }} />}
      {addingContact && (
        <AddContactModal email={e} onClose={() => setAddingContact(false)}
          onSaved={() => { setAddingContact(false); reload(); }} />
      )}

    </>
  );
}

/** An invoice AI read from an email, to check against the file before it is saved. */
function ProposedInvoice({ invoice: x, set, properties, busy, error, save, onClose }) {
  const box = (key) => ({ value: x[key], onChange: (v) => set({ [key]: v }) });
  return (
    <FormModal title="Check this invoice" onClose={onClose} save={save} busy={busy} error={error}>
      {x.unread?.length > 0 && <Notice tone="warning">Could not read {x.unread.join(', ')}, so check the details against the file.</Notice>}
      <TextInput label="Supplier" {...box('supplier')} />
      <Fields>
        <TextInput label="Amount (£)" type="number" step="0.01" {...box('amount')} />
        <TextInput label="Invoice date" type="date" {...box('date')} />
        <Select label="Property" info={x.attachments?.length > 0 ? `${x.attachments.map((a) => a.filename).join(', ')} is kept with it too` : undefined} {...box('property_id')}
          options={[{ value: '', label: 'Choose…' }, ...properties.map((p) => ({ value: p.id, label: p.name }))]} />
        <TextInput label="Reference" {...box('reference')} />
      </Fields>
      {x.lines.length > 0 && <div className="rounded-lg bg-paper p-3 text-sm">
        <Heading size="label">What it is for</Heading>
        {x.lines.map((l, i) => <div key={i} className="flex justify-between gap-2 py-1"><span>{l.description}</span><span>£{l.amount.toFixed(2)}</span></div>)}
        <Button onClick={() => set({ lines: [] })}>Use total only</Button>
      </div>}
      <More name="email-invoice" hint="Description, notes" values={[x.description, x.notes]}>
        <TextInput label="Description" {...box('description')} />
        <TextArea label="Notes" rows={2} {...box('notes')} />
      </More>
    </FormModal>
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
  const save = async () => {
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
    <FormModal title="Add contact" onClose={onClose} save={save} busy={busy} error={error} needs={!form.name.trim() && 'a name'}>
      <p className="break-words text-sm text-muted">{email.counterpart}</p>
      <Fields>
        <TextInput label="Name" value={form.name} onChange={(name) => set({ name })} />
        <Select label="Type" value={kind} onChange={(v) => set({ kind: v })} options={[...new Set([...kinds, kind])].map((k) => ({ value: k, label: k }))} />
        <TextInput label="Company" value={company} onChange={(v) => set({ company: v })} />
        <TextInput label="Phone" type="tel" value={form.phone} onChange={(phone) => set({ phone })} />
      </Fields>
    </FormModal>
  );
}

const PLACES = [
  { label: 'Properties', key: 'property_id', list: 'properties', path: 'property' },
  { label: 'Deals', key: 'deal_id', list: 'deals', path: 'deal' },
  { label: 'Opportunities', key: 'candidate_id', list: 'candidates', path: 'deal-inbox' },
];
/** The property, deal or opportunity an email is linked to: its name and page. */
function placeOf(email, options) {
  const group = PLACES.find(g => email[g.key]);
  if (!group) return null;
  const id = email[group.key];
  const row = options?.[group.list]?.find(r => r.id === id);
  return { id, name: row ? targetName(row) : email.property_name || 'Linked listing',
    href: '#/' + group.path + '/' + encodeURIComponent(id) + (group.key === 'property_id' ? '/messages' : '') };
}

function PropertySelect({ email, options, onChange }) {
  const groups = PLACES.map(g => ({ ...g, rows: options?.[g.list] }));
  const current = groups.find(g => email[g.key]);
  const place = placeOf(email, options);
  const id = place?.id;
  const select = value => {
    const group = groups.find(g => value.startsWith(g.key + ':'));
    onChange(group ? { [group.key]: value.slice(group.key.length + 1) } : { property_id: null });
  };
  return (
    <span className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto">
      <Picker aria-label="Property" value={current ? current.key + ':' + id : ''} disabled={!options}
        onChange={ev => select(ev.target.value)}
        className="min-w-0 flex-1 sm:max-w-[220px]">
        {groups.map(g => (
          <optgroup key={g.key} label={g.label}>
            {g.rows?.map(row => <option key={row.id} value={g.key + ':' + row.id}>{targetName(row)}</option>)}
            {g === current && !g.rows?.some(row => row.id === id) &&
              <option value={g.key + ':' + id}>{place.name}</option>}
          </optgroup>
        ))}
        <option value="">No property</option>
      </Picker>
      {current && <a className="whitespace-nowrap text-xs font-medium text-ink hover:underline"
        href={place.href}>Open</a>}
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
        {projects.map((p) => <a key={p.id} className="text-ink underline decoration-edge underline-offset-2" href={`#/project/${p.id}`}>{p.name}</a>)}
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
  const [attaching, setAttaching] = useState(false);
  const [pickedProject, setPickedProject] = useState('');
  const existingProjects = useLoad(
    () => (attaching ? api.get('/api/projects', { limit: 100, ...(email.property_id ? { property_id: email.property_id } : {}) }) : Promise.resolve(null)),
    `maint-projects-${attaching}-${email.property_id || ''}`,
  );
  const attachExisting = async () => {
    if (!pickedProject) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/record-links', { from_type: 'email', from_id: email.id, to_type: 'project', to_id: pickedProject });
      setAttaching(false);
      setPickedProject('');
      navigate(`/project/${pickedProject}`);
    } catch (x) {
      setError(x);
    } finally {
      setBusy(false);
    }
  };
  const projectList = existingProjects.data?.items || existingProjects.data || [];
  return (
    <div className="mt-3 rounded-lg bg-brand-soft px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Looks like maintenance <span className="text-muted">({maintenance.words.slice(0, 3).join(', ')})</span></span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button disabled={busy} onClick={() => setAttaching((v) => !v)}>Attach to existing project</Button>
          <Button disabled={busy || !email.property_id} onClick={create}>{busy ? 'Starting…' : 'Start maintenance project'}</Button>
        </div>
      </div>
      {attaching && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Picker aria-label="Choose project" value={pickedProject} onChange={(e) => setPickedProject(e.target.value)} className="min-w-[200px] flex-1">
            <option value="">{existingProjects.loading ? 'Loading projects…' : 'Choose a project…'}</option>
            {projectList.map((p) => <option key={p.id} value={p.id}>{p.name || 'Untitled project'}</option>)}
          </Picker>
          <Button variant="primary" disabled={busy || !pickedProject} onClick={attachExisting}>Attach</Button>
        </div>
      )}
      {!email.property_id && !attaching && <p className="mt-1 text-xs text-muted">Pick the property first to start a new project.</p>}
      <ErrorNotice error={error} />
    </div>
  );
}

function DraftCard({ email, accounts, draft, archived = [], onChanged }) {
  const { isAdmin } = useSession();
  const [sender, setSender] = useState('');
  const mailbox = sender || replyMailbox(email, accounts || [], draft?.from_mailbox);
  const needsSender = !accounts || (!!accounts.length && !mailbox) || (!!draft?.from_mailbox && !mailbox);
  const [form, setForm] = useState(() => ({ to: (draft?.to_addresses?.length ? draft.to_addresses : email.answer_to || []).join(', '), subject: draft?.subject || '', body: draft?.body || '' }));
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const asks = useAsksFirst('direct_email');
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
        {archived.map((a) => (
          <div key={a.id} className="mb-2 flex items-center justify-between gap-2 border-b border-line pb-2 text-sm">
            <span className="min-w-0 truncate text-muted">Archived draft: {a.body || a.subject || 'empty'}</span>
            <TextButton disabled={!!busy} onClick={() => run('restore', () => api.post(`/api/email/drafts/${a.id}/restore`, {}))}>Restore</TextButton>
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2">
          <TextInput className="min-w-0 w-full sm:min-w-[220px] sm:flex-1" label="Tell the AI what to say (optional)" placeholder={email.direction === 'out' ? 'Ask when the quote will be ready' : 'Ask for the invoice'} value={instruction} onChange={setInstruction} />
          <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-1.5">
            <Button disabled={!!busy} onClick={() => run('blank', () => api.post(`/api/email/${email.id}/drafts/blank`, {}))}>Write my own</Button>
            <Button variant="primary" disabled={!!busy} onClick={ask}>{busy === 'ai' ? 'Drafting…' : email.direction === 'out' ? 'Draft a follow-up' : 'Draft a reply'}</Button>
          </div>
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
          {isAdmin && accounts?.length === 0 && <a className="text-xs sm:col-span-2 text-ink underline decoration-edge underline-offset-2" href="#/settings/email">
            Add sending inboxes in Settings › Email{!draft.from_mailbox && (email.mailbox ? ' · Using '+email.mailbox : ' · Using the default sender')}
          </a>}
          <TextInput label="To" value={form.to} onChange={(v) => { setForm({ ...form, to: v }); setSaved(false); }} />
          <TextInput label="Subject" value={form.subject} onChange={(v) => { setForm({ ...form, subject: v }); setSaved(false); }} />
        </div>
        <SignatureBar
          mailbox={mailbox}
          body={form.body}
          onInsert={(sigBody) => {
            setForm((prev) => ({
              ...prev,
              body: prev.body.trimEnd() ? `${prev.body.trimEnd()}\n\n${sigBody}` : sigBody,
            }));
            setSaved(false);
          }}
        />
        <TextArea label="Message" rows={15} style={{ height: 'auto' }} value={form.body} onChange={(v) => { setForm({ ...form, body: v }); setSaved(false); }} />
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">
          <Button variant="primary" disabled={!!busy || needsSender || !form.body.trim() || !form.to.trim()} onClick={() => run('send', async () => { saySent(await api.post(`/api/email/drafts/${draft.id}/send`, body), 'On its way.'); window.dispatchEvent(new Event('nectar:approvals')); })}>{busy === 'send' ? 'Sending…' : !asks ? 'Send' : draft.status === 'proposed' ? 'Approve and send' : 'Send for approval'}</Button>
          <SendLaterButton
            disabled={!!busy || needsSender || !form.body.trim() || !form.to.trim()}
            payload={{
              accountId: mailbox || null,
              to: form.to,
              subject: form.subject,
              body: form.body,
              threadId: email.thread_id || null,
              replyToMessageId: email.id,
            }}
            onScheduled={() => setSaved(true)}
            onError={setError}
          />
          <Button disabled={!!busy} onClick={() => run('save', async () => { await api.patch(`/api/email/drafts/${draft.id}`, body); window.dispatchEvent(new Event('nectar:approvals')); setSaved(true); })}>{saved ? 'Saved' : 'Save draft'}</Button>
          {/* What was typed is kept with it. */}
          <Button disabled={!!busy} onClick={() => run('archive', async () => { await api.patch(`/api/email/drafts/${draft.id}`, body); await api.post(`/api/email/drafts/${draft.id}/archive`, {}); window.dispatchEvent(new Event('nectar:approvals')); })}>{busy === 'archive' ? 'Archiving…' : 'Archive'}</Button>
          <Button disabled={!!busy} onClick={() => setRejecting((r) => !r)}>Reject</Button>
          <Button
            variant="danger"
            disabled={!!busy}
            onClick={async () => {
              if (!(await confirmDialog({
                title: 'Delete this draft for good?',
                message: 'You can’t undo this. Archive keeps it instead.',
                confirmLabel: 'Delete',
                cancelLabel: 'Cancel',
                danger: true,
              }))) return;
              await run('discard', () => api.del(`/api/email/drafts/${draft.id}`));
            }}
          >
            {busy === 'discard' ? 'Deleting…' : 'Delete'}
          </Button>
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
        <p className="text-xs text-muted">
          Saved in Drafts. {asks ? 'Send puts it in your approval queue before it leaves your mailbox.' : 'Send sends straight from your mailbox.'} The full previous thread is included automatically below your message when sent.
        </p>
      </div>
    </Card>
  );
}

function ThreadSummaryBanner({ emailId, count }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSummary(null);
    api.get(`/api/email/${encodeURIComponent(emailId)}/thread-summary`)
      .then((d) => { if (alive) setSummary(d?.summary || null); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [emailId]);
  if (!loading && !summary) return null;
  return (
    <div className="rounded-lg border border-edge bg-paper/70 px-3 py-2 text-sm leading-relaxed text-ink">
      <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
        <Glyph name="ai" className="h-3.5 w-3.5 text-brand" />
        Thread summary ({count} messages)
      </div>
      <p className="mt-1 text-ink/90">{loading ? 'Summarising thread…' : summary}</p>
    </div>
  );
}

function SignatureBar({ mailbox, body, onInsert }) {
  const [cfg, setCfg] = useState({ snippets: [], perAccount: {} });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const appliedRef = useRef('');

  useEffect(() => {
    let alive = true;
    api.get('/api/email/signatures')
      .then((d) => { if (alive && d) setCfg({ snippets: d.snippets || [], perAccount: d.perAccount || {} }); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const autoId = mailbox ? cfg.perAccount?.[mailbox] || '' : '';

  useEffect(() => {
    if (!mailbox || !autoId) return;
    if (appliedRef.current === `${mailbox}:${autoId}`) return;
    const snip = cfg.snippets.find((s) => s.id === autoId);
    if (!snip?.body) return;
    appliedRef.current = `${mailbox}:${autoId}`;
    if (!String(body || '').includes(snip.body.trim())) {
      onInsert(snip.body);
    }
  }, [mailbox, autoId, cfg.snippets]);

  const saveCfg = async (next) => {
    setSaving(true);
    try {
      const saved = await api.put('/api/email/signatures', next);
      setCfg({ snippets: saved.snippets || [], perAccount: saved.perAccount || {} });
    } finally {
      setSaving(false);
    }
  };

  const addSnippet = async () => {
    if (!text.trim()) return;
    const id = Math.random().toString(36).slice(2, 10);
    const nextSnippets = [...cfg.snippets, { id, name: name.trim() || 'Signature', body: text.trim() }];
    const nextPerAccount = mailbox ? { ...cfg.perAccount, [mailbox]: id } : cfg.perAccount;
    await saveCfg({ snippets: nextSnippets, perAccount: nextPerAccount });
    onInsert(text.trim());
    setName('');
    setText('');
    setAdding(false);
  };

  return (
    <div className="space-y-2 rounded-lg border border-edge/70 bg-paper/40 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-muted">Signature</span>
        {cfg.snippets.length > 0 && (
          <Picker
            aria-label="Insert signature snippet"
            value=""
            onChange={(e) => {
              const s = cfg.snippets.find((x) => x.id === e.target.value);
              if (s) onInsert(s.body);
            }}
          >
            <option value="">Insert snippet…</option>
            {cfg.snippets.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Picker>
        )}
        {mailbox && cfg.snippets.length > 0 && (
          <Picker
            aria-label={`Auto-signature for ${mailbox}`}
            value={autoId}
            disabled={saving}
            onChange={(e) => saveCfg({ snippets: cfg.snippets, perAccount: { ...cfg.perAccount, [mailbox]: e.target.value } })}
          >
            <option value="">Auto for {mailbox}: None</option>
            {cfg.snippets.map((s) => (
              <option key={s.id} value={s.id}>Auto for {mailbox}: {s.name}</option>
            ))}
          </Picker>
        )}
        <TextButton onClick={() => setAdding((v) => !v)}>{adding ? 'Cancel' : 'New signature'}</TextButton>
      </div>
      {adding && (
        <div className="space-y-2 border-t border-edge/60 pt-2">
          <Input placeholder="Signature name (e.g. Personal, Ltd company)" value={name} onChange={(e) => setName(e.target.value)} />
          <TextArea rows={3} placeholder="Best regards,\nYour name" value={text} onChange={setText} />
          <Button variant="primary" disabled={saving || !text.trim()} onClick={addSnippet}>
            {saving ? 'Saving…' : 'Save signature'}
          </Button>
        </div>
      )}
    </div>
  );
}
