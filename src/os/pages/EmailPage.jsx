// Email: mail from the domains in Settings > Email, with AI drafts, chat about an email, and
// sending through the approval queue (Hermes or n8n sends). Server: server/src/routes/email.js.
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { api, openAttachment, useLoad } from '../api.js';
import { Insights, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { navigate } from '../../router.js';
import { Conversation } from './ChatPage.jsx';

const when = (ts) => {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('en-GB', today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' });
};
const DRAFT_TAG = { proposed: ['accent', 'Reply ready'], draft: ['neutral', 'Draft'], queued: ['warning', 'Sending'], sent: ['success', 'Replied'], failed: ['danger', 'Not sent'] };

export default function EmailPage({ id }) {
  return (
    <RequireServer title="Email">
      <Email id={id} />
    </RequireServer>
  );
}

function Email({ id }) {
  const [status, setStatus] = useState('open');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = useLoad(() => api.get('/api/email', { status: status === 'all' ? undefined : status, type: type || undefined, q: term || undefined }), `email:${status}:${type}:${term}`);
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
  useEffect(()=>{
    if(run?.finished_at) list.reload();
  },[run?.finished_at,list.reload]);
  const start=async()=>{
    setStarting(true);setProblem(null);
    try{sync.setData(await api.post('/api/email/sync',{}))}
    catch(e){setProblem(e);sync.reload()}
    finally{setStarting(false)}
  };
  const types = useLoad(() => api.get('/api/config/lists'), 'lists');
  const rows = list.data || [];
  const selected = id || null;
  return (
    <>
      <PageHeader title="Email" subtitle="From the domains you follow" switcher={false}
        actions={<div className="flex items-center gap-3"><a href="#/settings/email" className="text-sm text-teal underline">Domains</a>
          <Button disabled={starting||running} variant="primary" onClick={start}>{starting||running?'Syncing…':'Sync now'}</Button></div>} />
      <ErrorNotice error={problem||sync.error} onRetry={sync.reload}/>
      {run && <div className="mb-3 text-sm" role="status">
        {running ? <p className="text-muted">{run.agent} is checking followed domains. You can leave this page.</p> :
        <span className={run.error?'text-rose-700':'text-muted'}>{run.error||'Last sync'} · {when(run.finished_at)} · {run.added} new during sync</span>}
      </div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented value={status} onChange={setStatus} options={[{ value: 'open', label: 'To do' }, { value: 'done', label: 'Done' }, { value: 'all', label: 'All' }]} />
        <select aria-label="Sender type" value={type} onChange={(e) => setType(e.target.value)} className="h-8 rounded-md border border-line bg-white px-3 text-sm">
          <option value="">Every sender</option>
          {(types.data?.email_domain_types || []).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <input type="search" aria-label="Search email" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)}
          className="h-8 min-w-[160px] flex-1 rounded-md border border-line bg-white px-2.5 text-sm placeholder:text-muted/70" />
      </div>
      <ErrorNotice error={list.error} onRetry={list.reload} />
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <Card padded={false} className={cx(selected && 'hidden lg:block')}>
          {list.loading ? <div className="p-3 sm:p-4"><Loading /></div> : rows.length === 0 ? (
            <p className="p-3 sm:p-4 text-sm text-muted">No email here. Add domains in Settings › Email, then let Hermes pass mail in.</p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => navigate(`/email/${e.id}`)}
                    className={cx('block w-full px-4 py-3 text-left transition hover:bg-paper', selected === e.id && 'bg-paper')}>
                    <div className="flex items-center justify-between gap-2">
                      <span className={cx('truncate text-sm', e.status === 'new' ? 'font-semibold' : 'font-medium')}>{e.direction === 'out' ? 'To ' + e.to_addresses.join(', ') : e.from_name || e.from_address}</span>
                      <span className="shrink-0 text-xs text-muted">{when(e.received_at)}</span>
                    </div>
                    <div className="truncate text-sm">{e.subject || '(no subject)'}</div>
                    {e.received_by && <div className="truncate text-xs text-muted">{e.direction === 'out' ? 'From' : 'To'} {e.received_by}</div>}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {e.domain_type && <Tag>{e.domain_type}</Tag>}
                      {e.draft_status && DRAFT_TAG[e.draft_status] && <Tag tone={DRAFT_TAG[e.draft_status][0]}>{DRAFT_TAG[e.draft_status][1]}</Tag>}
                      {e.maintenance && <Tag tone="warning">Maintenance</Tag>}
                      {e.files > 0 && <span className="text-xs text-muted">{e.files} file{e.files === 1 ? '' : 's'}</span>}
                      {e.property_name && <span className="truncate text-xs text-muted">{e.property_name}</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {selected ? <EmailDetail id={selected} onChanged={list.reload} /> : (
          <Card className="hidden lg:block"><p className="text-sm text-muted">Pick an email.</p></Card>
        )}
      </div>
    </>
  );
}

function EmailDetail({ id, onChanged }) {
  const detail = useLoad(() => api.get(`/api/email/${id}`), `email/${id}`);
  const props = useLoad(() => api.get('/api/properties', { sort: 'name' }), 'props');
  const [error, setError] = useState(null);
  const [chat, setChat] = useState(false);
  const [convo, setConvo] = useState(() => sessionStorage.getItem(`email-chat:${id}`) || null);
  useEffect(() => { setConvo(sessionStorage.getItem(`email-chat:${id}`) || null); setChat(false); }, [id]);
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
  const patch = async (body) => {
    setError(null);
    try { await api.patch(`/api/email/${id}`, body); detail.reload(); onChanged(); } catch (x) { setError(x); }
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
            <Button size="sm" onClick={() => setChat((c) => !c)}>{chat ? 'Hide chat' : 'Ask AI'}</Button>
            {e.status !== 'done' ? <Button size="sm" onClick={() => patch({ status: 'done' })}>Done</Button> : <Button size="sm" onClick={() => patch({ status: 'read' })}>Reopen</Button>}
            {e.status !== 'ignored' && <Button size="sm" variant="ghost" onClick={() => patch({ status: 'ignored' })}>Ignore</Button>}
          </div>
        </div>
        <div className="mt-3 max-w-xs">
          <Select label="Property" value={e.property_id || ''} onChange={(v) => patch({ property_id: v || null })}
            options={[{ value: '', label: 'Not linked' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
        </div>
        {e.property_id && <a className="mt-2 inline-block text-sm font-medium text-teal underline" href={'#/property/' + e.property_id + '/activity'}>Open property activity →</a>}
        <ErrorNotice error={error} />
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
          <TextInput className="min-w-[220px] flex-1" label="Tell the AI what to say (optional)" placeholder={email.direction === 'out' ? 'Ask when the quote will be ready' : 'Ask for the invoice'} value={instruction} onChange={setInstruction} />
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
          <Button variant="ghost" disabled={!!busy} onClick={() => setRejecting((r) => !r)}>Reject</Button>
        </div>
        {rejecting && (
          <div className="flex flex-wrap items-end gap-2">
            <TextInput className="min-w-[220px] flex-1" label="What was wrong? (teaches later drafts)" placeholder="e.g. Too formal, don't agree to costs" value={feedback} onChange={setFeedback} />
            <Button disabled={!!busy} onClick={() => run('reject', () => api.post(`/api/email/drafts/${draft.id}/reject`, { feedback: feedback.trim() || undefined }))}>Reject draft</Button>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <TextInput className="min-w-[220px] flex-1" label="Redraft with a note" placeholder="e.g. Shorter, and ask for two quotes" value={instruction} onChange={setInstruction} />
          <Button disabled={!!busy} onClick={ask}>{busy === 'ai' ? 'Drafting…' : 'Redraft'}</Button>
        </div>
        <p className="text-xs text-muted">Send queues it for Hermes (or n8n) to send from your mailbox.</p>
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
  useEffect(() => { if (settings.data && !form) setForm({ domains: [], ...(settings.data.email || {}) }); }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps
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
      await api.put('/api/config/settings/email', { value: { ...form, domains, ownAddresses } });
      setForm({ ...form, domains, ownAddresses });
      setAddressText(null);
      setMsg('Saved');
      settings.reload();
    } catch (e) {
      setError(e);
    }
  };
  const prompt = `Every run: first call nectaros email_settings and use the domains (with their types) and lookbackDays it returns. Never use a fixed list, it changes. In each of my mailboxes, find emails from the last lookbackDays days sent from any of those domains or their subdomains. For each one, call nectaros submit_email once with the message id, sender, recipients, mailbox (the address of the mailbox it is in), stable thread_ref, subject, date, plain text and any attachments (base64). Only if includeSent is true, check the sent folder of each address in ownAddresses for that date range. Skip a sent message unless the sender is listed in ownAddresses, at least one To address is on a followed domain and every To and Cc address is on a followed domain or in ownAddresses. Set sent_copy to true, include mailbox and thread_ref and omit attachments, money_lines and drafts for sent messages. For incoming messages only, if an attachment is an invoice, bill or statement, read it and add money_lines (money out negative). If you are sure which property it is about, add property_id from list_properties. Then call emails_to_send and send each approved reply from the right mailbox exactly as written, as a reply to inReplyTo, and call report_sent. Never send anything that is not in emails_to_send.`;
  const command = `hermes cron create "${schedule}" "${prompt.replace(/"/g, '\\"')}" --name "NectarOS email"`;
  const byDomain = (d) => (senders.data || []).filter((s) => s.domain === d || s.domain?.endsWith(`.${d}`));
  return (
    <div className="space-y-3 sm:space-y-4">
      <Card title="Domains" subtitle="Mail from these is pulled in and its senders added to Contacts"
        actions={<Button variant="primary" onClick={save}>Save</Button>}>
        <ErrorNotice error={error || settings.error} />
        {msg && <Notice tone="success">{msg}</Notice>}
        <div className="space-y-3">
          {form.domains.map((r, i) => (
            <div key={i} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-end gap-2">
                <TextInput className="min-w-[200px] flex-1" label="Domain" placeholder="lettingagent.co.uk" value={r.domain || ''} onChange={(v) => setRow(i, { domain: v })} />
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
