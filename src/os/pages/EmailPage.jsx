import inboxWorkflow from '../../../connectors/hermes-workshop/n8n-email-ingest.json?url';
import RecordRecipe from '../components/RecordRecipe.jsx';
// Email: mail from the domains in Settings > Email, with AI drafts, chat about an email, and
// sending through the approval queue (Hermes or n8n sends). Server: server/src/routes/email.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { api, openAttachment, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { Insights, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { navigate } from '../../router.js';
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
  const [status, setStatus] = useState('open');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [qb, setQb] = useState({ domain: '', hasAttachment: false, from: '', tag: '', status: '' });
  const [actionBusy, setActionBusy] = useState(null);

  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = useLoad(
    () => api.get('/api/email', {
      status: status === 'all' ? undefined : status,
      needs_attention: attentionOnly ? 'true' : undefined,
      type: type || undefined,
      tag: tag || undefined,
      q: term || undefined,
    }),
    `email:${status}:${attentionOnly}:${type}:${tag}:${term}`,
  );
  const counts = useLoad(() => api.get('/api/email/counts').catch(() => ({ drafts: 0, attention: 0, open: 0 })), 'email-counts');
  const allTags = useLoad(() => api.get('/api/email/tags'), 'email-tags');
  useEffect(()=>{
    const controller=new AbortController();
    let timer;
    const wait=async()=>{
      try {
        const result=await api.get('/api/email/changes',undefined,controller.signal);
        if(controller.signal.aborted)return;
        if(result.changed){ list.reload(); allTags.reload(); counts.reload(); }
        timer=setTimeout(wait,100);
      } catch {
        if(!controller.signal.aborted)timer=setTimeout(wait,5000);
      }
    };
    wait();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[list.reload,allTags.reload,counts.reload]);
  const sync=useLoad(()=>api.get('/api/email/sync'),'mail-sync');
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
    return [...items].sort((a, b) => {
      const aAttn = a.needs_attention && !a.resolved ? 1 : 0;
      const bAttn = b.needs_attention && !b.resolved ? 1 : 0;
      if (aAttn !== bAttn) return bAttn - aAttn;
      const aUrgent = aAttn && a.attention_level === 'urgent' ? 1 : 0;
      const bUrgent = bAttn && b.attention_level === 'urgent' ? 1 : 0;
      if (aUrgent !== bUrgent) return bUrgent - aUrgent;
      return new Date(b.received_at || 0).getTime() - new Date(a.received_at || 0).getTime();
    });
  }, [list.data]);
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
    setAttentionOnly(false);
    setBuilderOpen(false);
  };

  const filtered = Boolean(q || type || tag || attentionOnly);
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

  const draftsCount = counts.data?.drafts || 0;
  const attentionCount = counts.data?.attention || 0;

  return (
    <>
      <div className={selected ? 'hidden lg:block' : ''}>
      <PageHeader title="Email" subtitle="Property mail and followed senders" switcher={false}
        actions={<div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setGuideOpen((o) => !o)} className="text-sm text-teal underline">
            {guideOpen ? 'Hide n8n guide' : 'Sync guide'}
          </button>
          <a href="#/settings/email" className="text-sm text-teal underline">Email rules</a>
          <Button disabled={starting||running} variant="primary" onClick={start}>{starting||running?'Syncing…':'Check with Hermes (AI)'}</Button>
        </div>} />
      <ErrorNotice error={problem||sync.error} onRetry={sync.reload}/>
      {guideOpen && (
        <Card className="mb-3" title="Instant inbox" subtitle="Keep Gmail unchanged. Copy matching messages without spending AI credits.">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink/90">
            <li><a className="font-semibold text-teal underline" download="nectaros-inbox.json" href={inboxWorkflow}>Download the workflow</a> and import into your private n8n. Disable the old polling workflow.</li>
            <li>Connect the IMAP listener to Gmail at imap.gmail.com on port 993 with TLS and an app password if your account permits it. Leave messages unread.</li>
            <li>Set <code>account</code> in Screen text only to the Gmail address for this connection. Repeat for each mailbox. To include sent mail, enable it in Settings, duplicate the workflow for the Sent folder and set <code>sentCopy</code> to true there.</li>
            <li>Set your NectarOS server URL and Bearer header <code className="rounded bg-paper px-1 text-xs">Authorization: Bearer &lt;API_TOKEN&gt;</code> plus <code className="rounded bg-paper px-1 text-xs">X-Actor: n8n</code> on both HTTP Request nodes targeting <code className="rounded bg-paper px-1 text-xs">POST /api/email/n8n-ingest</code>.</li>
            <li>Activate the workflow. Follow senders in Contacts and manage domains, phrases or a dedicated alias in <a href="#/settings/email" className="underline">Email settings</a>. Only matches enter the inbox. The listener reads incoming messages and sends their text to your NectarOS server for screening.</li>
          </ol>
          <p className="mt-2 text-xs text-muted">Full payload specification and examples are in <code className="rounded bg-paper px-1">docs/AUTOMATIONS.md</code>.</p>
        </Card>
      )}
      {run && <div className="mb-3 text-sm" role="status">
        {running ? <p className="text-muted">{run.agent} is checking followed domains. You can leave this page.</p> :
        <span className={run.error?'text-rose-700':'text-muted'}>{run.error||'Last sync'} · {when(run.finished_at)} · {run.added} new during sync</span>}
      </div>}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'open', label: 'To do' },
            { value: 'drafts', label: draftsCount > 0 ? `Drafts (${draftsCount})` : 'Drafts' },
            { value: 'done', label: 'Done' },
            { value: 'all', label: 'All' },
          ]}
        />
        <button
          type="button"
          aria-pressed={attentionOnly}
          onClick={() => setAttentionOnly((v) => !v)}
          className={cx(
            'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition',
            attentionOnly
              ? 'border-amber-600 bg-amber-500 text-white'
              : 'border-line bg-white text-ink hover:bg-paper',
          )}
        >
          <span>Needs attention</span>
          {attentionCount > 0 && (
            <span className={cx('rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums', attentionOnly ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800')}>
              {attentionCount}
            </span>
          )}
        </button>
        <select aria-label="Sender type" value={type} onChange={(e) => setType(e.target.value)} className="h-8 rounded-md border border-line bg-white px-3 text-sm">
          <option value="">Every sender</option>
          {(types.data?.email_domain_types || []).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select aria-label="Filter by tag" value={tag} onChange={e => setTag(e.target.value)}
          className="h-8 max-w-full rounded-md border border-line bg-white px-3 text-sm">
          <option value="">All tags</option>
          {filterTags.map(t => <option key={t} value={t}>#{t}</option>)}
        </select>
        <div className="relative flex min-w-0 basis-full items-center gap-1.5 lg:min-w-[260px] lg:flex-1">
          <input type="search" aria-label="Search email" placeholder="Search email" value={q} onChange={(e) => setQ(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border border-line bg-white px-2.5 text-sm placeholder:text-muted/70" />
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
                options={[{ value: '', label: 'Any status' }, { value: 'new', label: 'New' }, { value: 'read', label: 'Read' }, { value: 'done', label: 'Done' }, { value: 'ignored', label: 'Ignored' }]} />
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
        <Card padded={false} className={cx(selected && 'hidden lg:block')}>
          {list.loading ? <div className="p-3 sm:p-4"><Loading /></div> : rows.length === 0 ? (
            <p className="p-3 sm:p-4 text-sm text-muted">
              {filtered
                ? 'No emails match these filters.'
                : status === 'drafts'
                  ? 'No saved or suggested drafts.'
                  : status === 'open'
                    ? 'No emails to do. Select All to see other messages.'
                    : status === 'done'
                      ? 'No completed emails.'
                      : 'No emails yet. Manage domains and sync to bring in mail.'}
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
                      'transition',
                      urgent
                        ? 'border-l-4 border-l-rose-500 bg-rose-50/40'
                        : attentionActive
                          ? 'border-l-4 border-l-amber-400 bg-amber-50/30'
                          : '',
                      selected === e.id && 'bg-paper',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/email/${e.id}`)}
                      className="block w-full px-3.5 py-2.5 text-left hover:bg-paper/70"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={cx('truncate text-sm', e.status === 'new' ? 'font-semibold' : 'font-medium')}>
                          {e.direction === 'out' ? 'To ' + e.to_addresses.join(', ') : e.from_name || e.from_address}
                        </span>
                        <span className="shrink-0 text-xs text-muted">{when(e.received_at)}</span>
                      </div>
                      <div className="truncate text-sm">{e.subject || '(no subject)'}</div>
                      {e.received_by && <div className="truncate text-xs text-muted">{e.direction === 'out' ? 'From' : 'To'} {e.received_by}</div>}
                      {status === 'drafts' && e.draft_snippet && (
                        <div className="mt-0.5 truncate text-xs text-muted">Draft: {e.draft_snippet}</div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {attentionActive && (
                          <Tag tone={urgent ? 'danger' : 'warning'} title={e.attention_reason || (urgent ? 'Urgent' : 'Needs attention')}>
                            {urgent ? 'Urgent' : 'Needs attention'}
                          </Tag>
                        )}
                        <ConversationTag email={e}/>
                        {e.domain_type && <Tag>{e.domain_type}</Tag>}
                        {e.draft_status && DRAFT_TAG[e.draft_status] && <Tag tone={DRAFT_TAG[e.draft_status][0]}>{DRAFT_TAG[e.draft_status][1]}</Tag>}
                        {e.maintenance && <Tag tone="warning">Maintenance</Tag>}
                        {(e.tags || []).map((t) => <Tag key={t} tone={tagTone(t)}>#{t}</Tag>)}
                        {e.files > 0 && <span className="text-xs text-muted">{e.files} file{e.files === 1 ? '' : 's'}</span>}
                        {e.property_name && <span className="truncate text-xs text-muted">{e.property_name}</span>}
                      </div>
                    </button>
                    {attentionActive && (
                      <div className="flex items-center justify-between gap-2 px-3.5 pb-2 text-[11px]">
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
        {selected ? <EmailDetail id={selected} onChanged={reloadAll} /> : (
          <Card className="hidden lg:block"><p className="text-sm text-muted">Pick an email.</p></Card>
        )}
      </div>
    </>
  );
}

function EmailDetail({ id, onChanged }) {
  const detail = useLoad(() => api.get(`/api/email/${id}`), `email/${id}`);
  const props = useLoad(() => api.get('/api/properties', { sort: 'name' }), 'props');
  const tagChoices = useLoad(() => api.get('/api/email/tags').catch(() => []), 'email-tags');
  const [error, setError] = useState(null);
  const [chat, setChat] = useState(false);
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
    setProposedInvoice(null);
    setInvoiceSaved(null);
    setStatementResult(null);
    setError(null);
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
  if (detail.loading) return <Card><Loading /></Card>;
  if (detail.error) return <Card><ErrorNotice error={detail.error} onRetry={detail.reload} /></Card>;
  const e = d.email;
  const emailTags = e.tags || [];
  const patch = async (body) => {
    setError(null);
    try { await api.patch(`/api/email/${id}`, body); detail.reload(); onChanged(); } catch (x) { setError(x); }
  };

  const extractInvoice = async () => {
    setError(null);
    setExtractingInvoice(true);
    try {
      const res = await api.post(`/api/email/${id}/extract-invoice`, {});
      setProposedInvoice({
        supplier: res.proposed?.supplier || '',
        amount: res.proposed?.amount != null ? String(res.proposed.amount) : '',
        date: res.proposed?.date || '',
        reference: res.proposed?.reference || '',
        description: res.proposed?.description || '',
        property_id: res.proposed?.property_id || '',
        notes: res.proposed?.notes || '',
        attachment_id: res.proposed?.attachment_id || null,
        attachments: res.proposed?.attachments || [],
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
  const done = d.drafts.filter((x) => ['queued', 'sent'].includes(x.status));
  return (
    <div className="min-w-0 space-y-3 sm:space-y-4">
      <Card>
        <button type="button" className="mb-3 text-sm text-muted hover:text-ink lg:hidden" onClick={() => navigate('/email')}>← Email</button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-bold tracking-tight">{e.subject || '(no subject)'}</h2>
            <p className="mt-1 text-sm text-muted">
              {e.direction === 'out' && 'To '}
              {e.contact_id && (e.direction !== 'out' || e.to_addresses.includes(e.contact_email)) ?
                <a className="text-teal underline" href={`#/contact/${e.contact_id}`}>{e.contact_name || e.from_name || e.from_address}</a>
                : (e.direction === 'out' ? e.to_addresses.join(', ') : e.from_name || e.from_address)}
              {' · '}{new Date(e.received_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
              {e.domain_type && <> · {e.domain_type}</>}
            </p>
            {e.received_by && <p className="text-sm text-muted">{e.direction === 'out' ? 'From' : 'To'} <span className="font-medium text-ink">{e.received_by}</span></p>}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <RecordRecipe type="email" record={e} allowRecipe={e.direction!=='out'}>
            <Button size="sm" onClick={() => setChat((c) => !c)}>{chat ? 'Hide chat' : 'Ask AI'}</Button>
            {e.status !== 'done' ? <Button size="sm" onClick={() => patch({ status: 'done' })}>Done</Button> : <Button size="sm" onClick={() => patch({ status: 'read' })}>Reopen</Button>}
            {e.status !== 'ignored' && <Button size="sm" variant="ghost" onClick={() => patch({ status: 'ignored' })}>Ignore</Button>}
            </RecordRecipe>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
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
        </div>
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

        {/* Condensed tags editor & Extraction triggers */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-paper/60 px-2.5 py-2">
          <span className="mr-0.5 text-xs font-medium text-muted">Tags:</span>
          {emailTags.map((t) => (
            <Tag key={t} tone={tagTone(t)}>
              <span>#{t}</span>
              <button type="button" onClick={() => removeTag(t)} aria-label={`Remove tag ${t}`} className="ml-0.5 opacity-70 hover:opacity-100">×</button>
            </Tag>
          ))}
          {addingNewTag ? (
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
                className="h-7 w-28 rounded-md border border-line bg-white px-2 text-xs focus:border-teal focus:outline-none"
              />
              <Button size="sm" type="submit" disabled={!newTag.trim()}>Add</Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => { setAddingNewTag(false); setNewTag(''); }}>Cancel</Button>
            </form>
          ) : (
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
              className="h-7 rounded-md border border-line bg-white px-2 text-xs text-ink focus:border-teal focus:outline-none"
            >
              <option value="">+ Add tag…</option>
              {[...new Set([...(Array.isArray(tagChoices.data) ? tagChoices.data : []), ...QUICK_TAGS])]
                .filter((t) => !emailTags.includes(t))
                .map((t) => (
                  <option key={t} value={t}>#{t}</option>
                ))}
              <option value="__add_new__">+ Add new…</option>
            </select>
          )}
          <div className="ml-auto flex flex-wrap gap-1.5">
            {emailTags.includes('invoice') && (
              <Button size="sm" variant="accent" disabled={extractingInvoice} onClick={extractInvoice}>
                {extractingInvoice ? 'Reading invoice…' : 'Extract invoice'}
              </Button>
            )}
            {emailTags.includes('statement') && (
              <Button size="sm" variant="accent" disabled={extractingStatement} onClick={extractStatement}>
                {extractingStatement ? 'Queueing statement…' : 'Extract statement'}
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 max-w-xs">
          <Select label="Property" value={e.property_id || ''} onChange={(v) => patch({ property_id: v || null })}
            options={[{ value: '', label: 'Not linked' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
        </div>
        {e.property_id && <a className="mt-2 inline-block text-sm font-medium text-teal underline" href={'#/property/' + e.property_id + '/activity'}>Open property activity →</a>}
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
        <div className="mt-4 whitespace-pre-wrap break-words rounded-lg bg-paper p-4 text-sm leading-relaxed">{e.body_text || '(no text)'}</div>
        {d.attachments.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {d.attachments.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => openAttachment(a).catch(setError)} className="rounded-md border border-line bg-white px-2 py-1 text-xs font-medium hover:border-ink/30">
                  {a.filename}{a.record_type === 'property' ? ' · filed' : ''}
                </button>
                {['ok','ocr'].includes(a.text_status) && <Insights attachment={a.id}/>}
              </li>
            ))}
          </ul>
        )}
      </Card>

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
            <TextInput label="Supplier" value={proposedInvoice.supplier} onChange={(v) => setProposedInvoice({ ...proposedInvoice, supplier: v })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Amount (£)" type="number" step="0.01" value={proposedInvoice.amount} onChange={(v) => setProposedInvoice({ ...proposedInvoice, amount: v })} />
              <TextInput label="Invoice date" type="date" value={proposedInvoice.date} onChange={(v) => setProposedInvoice({ ...proposedInvoice, date: v })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Reference" value={proposedInvoice.reference} onChange={(v) => setProposedInvoice({ ...proposedInvoice, reference: v })} />
              <Select label="Property" value={proposedInvoice.property_id} onChange={(v) => setProposedInvoice({ ...proposedInvoice, property_id: v })}
                options={[{ value: '', label: 'Select property…' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
            </div>
            <TextInput label="Description" value={proposedInvoice.description} onChange={(v) => setProposedInvoice({ ...proposedInvoice, description: v })} />
            <TextArea label="Notes" rows={2} value={proposedInvoice.notes} onChange={(v) => setProposedInvoice({ ...proposedInvoice, notes: v })} />
            {proposedInvoice.attachments?.length > 0 && (
              <p className="text-xs text-muted">
                Confirming will also attach {proposedInvoice.attachments.map((a) => a.filename).join(', ')} to the selected property.
              </p>
            )}
          </div>
        )}
      </Modal>

      {chat && (
        <Card title="Ask AI about this email">
          <Conversation compact conversationId={convo} context={context} placeholder="Ask about this email, or ask for a reply."
            onConversation={(cid) => { sessionStorage.setItem(`email-chat:${id}`, cid); setConvo(cid); }} />
        </Card>
      )}
      <DraftCard key={active?.id || 'none'} email={e} draft={active} onChanged={() => { detail.reload(); onChanged(); }} />
      {done.length > 0 && (
        <Card title="Replies">
          <ul className="space-y-3">
            {done.map((x) => (
              <li key={x.id} className="text-sm">
                <Tag tone={DRAFT_TAG[x.status][0]}>{DRAFT_TAG[x.status][1]}</Tag>
                <p className="mt-1 whitespace-pre-wrap text-muted">{x.body}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {d.thread.length > 0 && (
        <Card title="Same conversation">
          <ul className="divide-y divide-line">
            {d.thread.map((t) => (
              <li key={t.id}><a href={`#/email/${t.id}`} className="flex justify-between gap-3 py-2 text-sm hover:underline"><span className="truncate">{t.subject || '(no subject)'}</span><span className="shrink-0 text-xs text-muted">{when(t.received_at)}</span></a></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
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
        {projects.map((p) => <a key={p.id} className="text-teal underline" href={`#/project/${p.id}`}>{p.name}</a>)}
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
    <div className="mt-3 rounded-lg bg-lime-soft px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Looks like maintenance <span className="text-muted">({maintenance.words.slice(0, 3).join(', ')})</span></span>
        <Button size="sm" variant="primary" disabled={busy || !email.property_id} onClick={create}>{busy ? 'Creating…' : 'Create maintenance task'}</Button>
      </div>
      {!email.property_id && <p className="mt-1 text-xs text-muted">Pick the property first.</p>}
      <ErrorNotice error={error} />
    </div>
  );
}

function DraftCard({ email, draft, onChanged }) {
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
  const body = { to: form.to.split(/[,;\s]+/).filter(Boolean), subject: form.subject, body: form.body };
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
          <TextInput label="To" value={form.to} onChange={(v) => { setForm({ ...form, to: v }); setSaved(false); }} />
          <TextInput label="Subject" value={form.subject} onChange={(v) => { setForm({ ...form, subject: v }); setSaved(false); }} />
        </div>
        <TextArea label="Message" rows={10} value={form.body} onChange={(v) => { setForm({ ...form, body: v }); setSaved(false); }} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!!busy || !form.body.trim() || !form.to.trim()} onClick={() => run('send', () => api.post(`/api/email/drafts/${draft.id}/send`, body))}>{busy === 'send' ? 'Sending…' : 'Send'}</Button>
          <Button disabled={!!busy} onClick={() => run('save', async () => { await api.patch(`/api/email/drafts/${draft.id}`, body); setSaved(true); })}>{saved ? 'Saved' : 'Save draft'}</Button>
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

/** Settings > Email: domains to follow, their types, drafting and how Hermes runs it. */
export function EmailSettings() {
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const senders = useLoad(() => api.get('/api/email/senders'), 'senders');
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [copied, setCopied] = useState(false);
  const [schedule, setSchedule] = useState('daily at 7am');
  const [addressText, setAddressText] = useState(null);
  const [contactText, setContactText] = useState(null);
  useEffect(() => { if (settings.data && !form) setForm({ domains: [], contacts: [], ...(settings.data.email || {}) }); }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (settings.loading || !form) return <Loading />;
  const types = lists.data?.email_domain_types || ['Letting agent', 'Tenant', 'Other'];
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setMsg(null); };
  const setRow = (i, patch) => set({ domains: form.domains.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const save = async () => {
    setError(null);
    try {
      if (!Number.isSafeInteger(form.followUpDays ?? 0) || form.followUpDays < 0)
        throw new Error('Use a whole number of days from zero upwards.');
      const addresses = addressText ?? (form.ownAddresses || []).join(', ');
      const ownAddresses = [...new Set(addresses.split(/[,;\s]+/).filter(Boolean).map((a) => a.toLowerCase()))];
      if (form.includeSent && !ownAddresses.length) throw new Error('Add your sending addresses first.');
      if (form.includeSent && ownAddresses.some((a) => !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(a)))
        throw new Error('Enter each sending address in full, separated by a comma.');
      const domains = form.domains.map((r) => ({ ...r, domain: String(r.domain || '').trim().toLowerCase().replace(/^.*@/, '') })).filter((r) => r.domain);
      const rawContacts = contactText !== null
        ? contactText.split(/[,;\s]+/).filter(Boolean).map((a) => a.toLowerCase())
        : (form.contacts || []).map((c) => String(typeof c === 'string' ? c : c?.email || '').trim().toLowerCase()).filter(Boolean);
      const contacts = [...new Set(rawContacts)];
      await api.put('/api/config/settings/email', { value: { ...form, domains, contacts, ownAddresses } });
      setForm({ ...form, domains, contacts, ownAddresses });
      setAddressText(null);
      setContactText(null);
      setMsg('Saved');
      settings.reload();
    } catch (e) {
      setError(e);
    }
  };
  const prompt = `Every run: first call nectaros email_settings and use the domains (with their types) and lookbackDays it returns. Never use a fixed list, it changes. In each of my mailboxes, find emails from the last lookbackDays days sent from any of those domains or their subdomains. For each one, call nectaros submit_email once with the message id, sender, recipients, mailbox (the address of the mailbox it is in), stable thread_ref, subject, date, plain text and any attachments (base64). Only if includeSent is true, check the sent folder of each address in ownAddresses for that date range. Skip a sent message unless the sender is listed in ownAddresses, at least one To address is on a followed domain and every To and Cc address is on a followed domain or in ownAddresses. Set sent_copy to true, include mailbox and thread_ref and omit attachments, money_lines and drafts for sent messages. For incoming messages only, if an attachment is an invoice, bill or statement, read it and add money_lines (money out negative). If you are sure which property it is about, add property_id from list_properties. Then call emails_to_send and send each approved reply from the right mailbox exactly as written, as a reply to inReplyTo, and call report_sent. Never send anything that is not in emails_to_send.`;
  const command = `hermes cron create "${schedule}" "${prompt.replace(/"/g, '\\"')}" --name "NectarOS email"`;
  const byDomain = (d) => (senders.data || []).filter((s) => s.domain === d || s.domain?.endsWith(`.${d}`));
  const contactsDisplay = contactText ?? (form.contacts || []).map((c) => (typeof c === 'string' ? c : c?.email || '')).filter(Boolean).join(', ');
  return (
    <div className="space-y-3 sm:space-y-4">
      <Card title="Domains" subtitle="Mail from these (or wildcards like *.example.co.uk) is pulled in and its senders added to Contacts"
        actions={<Button variant="primary" onClick={save}>Save</Button>}>
        <ErrorNotice error={error || settings.error} />
        {msg && <Notice tone="success">{msg}</Notice>}
        <div className="space-y-3">
          {form.domains.map((r, i) => (
            <div key={i} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-end gap-2">
                <TextInput className="min-w-0 w-full sm:min-w-[200px] sm:flex-1" label="Domain" placeholder="lettingagent.co.uk" value={r.domain || ''} onChange={(v) => setRow(i, { domain: v })} />
                <Select label="Type" value={r.type || types[0]} onChange={(v) => setRow(i, { type: v })} options={types.map((t) => ({ value: t, label: t }))} />
                <Button size="sm" variant="ghost" onClick={() => set({ domains: form.domains.filter((_, j) => j !== i) })}>Remove</Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                <Toggle label="Draft replies" checked={r.autoDraft !== false} onChange={(v) => setRow(i, { autoDraft: v })} />
                <Toggle label="Add senders to Contacts" checked={r.addContacts !== false} onChange={(v) => setRow(i, { addContacts: v })} />
                <Toggle label="Offer to file attachments" checked={r.attachPdfs !== false} onChange={(v) => setRow(i, { attachPdfs: v })} />
                {/letting/i.test(r.type || '') && <Toggle label="Read statements" checked={r.readStatements !== false} onChange={(v) => setRow(i, { readStatements: v })} />}
              </div>
              {byDomain(r.domain).length > 0 && (
                <p className="mt-2 text-xs text-muted">
                  People: {byDomain(r.domain).map((s) => (s.contact_id ? <a key={s.from_address} href={`#/contact/${s.contact_id}`} className="mr-2 text-teal underline">{s.name || s.from_address}</a> : <span key={s.from_address} className="mr-2">{s.from_address}</span>))}
                </p>
              )}
            </div>
          ))}
          <Button onClick={() => set({ domains: [...form.domains, { domain: '', type: types[0] }] })}>Add domain</Button>
          <div className="border-t border-line pt-3">
            <TextInput
              label="Followed contact addresses"
              hint="Comma separated individual emails (e.g. from the Gmail Chrome extension)"
              value={contactsDisplay}
              onChange={(v) => { setContactText(v); setMsg(null); }}
            />
          </div>
        </div>
      </Card>
      <Card title="Replies" actions={<Button variant="primary" onClick={save}>Save</Button>}>
        <div className="space-y-3">
          <Toggle label="Draft a reply to each new email" checked={form.autoDraft !== false} onChange={(v) => set({ autoDraft: v })} />
          <TextArea label="How replies should sound" rows={3} value={form.replyInstructions || ''} onChange={(v) => set({ replyInstructions: v })} />
          <TextArea label="Signature" rows={2} value={form.signature || ''} onChange={(v) => set({ signature: v })} />
          <TextInput label="My addresses" hint="Comma separated. Shows which one each email came to" value={addressText ?? (form.ownAddresses || []).join(', ')}
            onChange={(v) => { setAddressText(v); setMsg(null); }} />
          <div className="space-y-3 rounded-lg border border-line p-3">
            <h3 className="text-sm font-semibold">Waiting on others</h3>
            <TextInput label="Follow up after (days)" type="number" min={0} step={1}
              value={String(form.followUpDays ?? 0)} onChange={(v) => set({ followUpDays: Number(v) })}
              hint="Today shows outgoing conversations after this delay. Zero shows them immediately." />
            <Toggle label="Include sent messages to followed domains in the Hermes job" checked={form.includeSent === true} onChange={(includeSent) => set({includeSent})} />
            <p className="text-xs text-muted">Optional. The updated Hermes job shares sent message text and recipients with NectarOS. It needs your sending addresses, a mailbox and a stable thread ID. No follow-up is sent automatically.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Sent by" value={form.sendVia || 'hermes'} onChange={(v) => set({ sendVia: v })} options={[{ value: 'hermes', label: 'Hermes' }, { value: 'n8n', label: 'n8n' }]} />
            <TextInput label="Learn from last" type="number" value={String(form.examples ?? 6)} onChange={(v) => set({ examples: Number(v) || 0 })} hint="replies you sent" />
            <TextInput label="Look back (days)" type="number" value={String(form.lookbackDays ?? 2)} onChange={(v) => set({ lookbackDays: Number(v) || 1 })} />
          </div>
        </div>
      </Card>
      <Card title="Hermes job" subtitle="Run once on the Hermes machine">
        <div className="mb-3 max-w-xs">
          <Select label="How often" value={schedule} onChange={(v) => { setSchedule(v); setCopied(false); }}
            options={[{ value: 'daily at 7am', label: 'Daily at 7am' }, { value: 'every 2h', label: 'Every 2 hours' }, { value: 'weekdays at 8am', label: 'Weekdays at 8am' }]} />
        </div>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-paper p-3 text-xs">{command}</pre>
        <div className="mt-2 flex items-center gap-2">
          <Button size="sm" onClick={async () => { await navigator.clipboard?.writeText(command); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
          <span className="text-xs text-muted">Needs the NectarOS tools in Hermes and its gateway running.</span>
        </div>
      </Card>
    </div>
  );
}
