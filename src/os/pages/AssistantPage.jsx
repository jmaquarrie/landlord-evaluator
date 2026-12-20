// Phase 4 screens: approvals (Today card and history), Settings > Assistant (AI spend and cap,
// n8n webhook or Home Assistant), and Ask (search and questions over your documents).
// Server: server/src/routes/agent.js.
import { useEffect, useRef, useState } from 'react';
import { Library } from './DocumentLibrary.jsx';
import { useStore } from '../../state/store.jsx';
import { hashQuery } from '../../router.js';
import { Button, Card, Notice, Tag, TextInput, TextArea, cx } from '../../components/ui.jsx';
import { api, openFile, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';

const KIND_LABEL = { email: 'Email', message: 'Message', ledger: 'Books', freeagent: 'FreeAgent', task: 'Task', payment: 'Payment', other: 'Other' };
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const gbp2 = (n) => `£${Number(n || 0).toFixed(2)}`;

/** What an approved item will do, in plain words (emails show to, subject and body). */
function PayloadView({ payload }) {
  if (!payload || !Object.keys(payload).length) return null;
  if (payload.action==='record_change' && Array.isArray(payload.changes)) {
    const show = v => v==null ? '—' : typeof v==='string' ? v : JSON.stringify(v);
    return <div className="mt-2 space-y-2 rounded-lg bg-paper p-3 text-sm">
      {Object.entries(payload.references || {}).map(([key,ref])=>
        <p key={key}>{key.replace(/_id$/,'').replaceAll('_',' ')} · <strong>{ref.name}</strong></p>)}
      {payload.changes.map(({field,from,to})=><div key={field} className="whitespace-pre-wrap">
        <span className="block text-xs font-medium text-muted">{field.replaceAll('_',' ')}</span>
        {payload.operation==='update' && <><del className="text-muted">{show(from)}</del> → </>}
        <strong>{show(to)}</strong>
      </div>)}
      {payload.path && <a className="block text-teal underline" href={payload.path}>Open current record</a>}
    </div>;
  }
  if (payload.to || payload.subject || payload.body) {
    return (
      <div className="mt-2 rounded-lg border border-line bg-paper p-3 text-sm">
        {payload.to && <div><span className="text-muted">To:</span> {Array.isArray(payload.to) ? payload.to.join(', ') : payload.to}</div>}
        {payload.subject && <div><span className="text-muted">Subject:</span> {payload.subject}</div>}
        {payload.body && <p className="mt-2 whitespace-pre-wrap">{payload.body}</p>}
      </div>
    );
  }
  return <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-paper p-3 text-xs">{JSON.stringify(payload, null, 2)}</pre>;
}

/** Today: what the assistant wants to do, with approve and reject. */
export function ApprovalsCard({ onTaskCreated }) {
  const session = useSession();
  const selected = hashQuery().approval;
  const {syncNow} = useStore();
  const change = a => a.payload?.action==='record_change';
  const list = useLoad(() => api.get('/api/approvals', { status: 'pending', limit: 100 }), 'approvals');
  const [open, setOpen] = useState(selected);
  const [edits, setEdits] = useState({});
  const [created, setCreated] = useState(null);
  const target = useRef(null);
  const followUp = a => a.payload?.action === 'project_follow_up';
  const patch = (a, change) => setEdits(prev => ({...prev,[a.id]:{...(prev[a.id]||a.payload),...change}}));
  useEffect(() => {
    window.addEventListener('nectar:approvals', list.reload);
    return () => window.removeEventListener('nectar:approvals', list.reload);
  }, [list.reload]);
  useEffect(() => {
    if (selected && target.current) {
      setOpen(selected);
      const frame = requestAnimationFrame(() => target.current?.scrollIntoView({block:'center'}));
      return () => cancelAnimationFrame(frame);
    }
  }, [selected, list.data]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState({});
  const needsProperty = (a) => a.payload?.action === 'file_document' && !a.payload.property_id;
  const props = useLoad(() => ((list.data || []).some(needsProperty) ? api.get('/api/properties', { sort: 'name' }) : Promise.resolve([])), `approval-props:${(list.data || []).filter(needsProperty).length}`);
  const act = async (a, decision) => {
    setBusy(a.id);
    setError(null);
    try {
      const payload = followUp(a)||a.record_type==='engagement' ? edits[a.id] : needsProperty(a) && picked[a.id] ? { ...a.payload, property_id: picked[a.id] } : undefined;
      const result = await api.post(`/api/approvals/${a.id}/decide`, { decision, ...(decision === 'approve' && payload ? { payload } : {}) });
      list.reload();
      if (result.status === 'failed') setError(new Error(result.result?.error || 'The approved action failed. Check approval history.'));
      if (result.status==='done' && change(a)) {
        setCreated(result);
        onTaskCreated?.();
        if (result.result.type==='deals') await syncNow();
      }
      if (result.status === 'done' && followUp(a) && result.result?.task_id) {
        setCreated(result);
        onTaskCreated?.();
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const items = list.data || [];
  return (
    <Card title="Waiting for your approval" subtitle="Nothing happens until you approve"
      actions={<a href="#/settings/assistant" className="text-sm text-teal underline">History</a>}>
      <ErrorNotice error={error || list.error} onRetry={list.reload} />
      {created && change(created) && <p role="status" className="mb-3 rounded-lg bg-teal-soft p-3 text-sm">
        Saved. <a href={created.result.path} className="font-semibold text-teal underline">{created.title} →</a>
      </p>}
      {created && !change(created) && <p role="status" className="mb-3 rounded-lg bg-teal-soft p-3 text-sm">
        Task added. <a href={'#/project/'+created.record_id+'?task='+encodeURIComponent(created.result.task_id)} className="font-semibold text-teal underline">
          Open {created.payload.name} →
        </a>
      </p>}
      {list.loading ? <Loading /> : items.length === 0 ? <p className="text-sm text-muted">Nothing waiting.</p> : (
        <ul className="divide-y divide-line">
          {items.map((a) => (
            <li key={a.id} ref={a.id===selected?target:null} className="break-words py-3 first:pt-0">
              <button type="button" className="block w-full text-left" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id}>
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 text-sm font-medium">{edits[a.id]?.name ?? a.title}</span>
                  <Tag>{change(a) ? 'Record change' : KIND_LABEL[a.kind] || a.kind}</Tag>
                </div>
                <div className="text-xs text-muted">From {a.requested_by} · {when(a.created_at)}</div>
                {a.record_type==='engagement' && <div className="text-xs text-teal underline">{open===a.id?'Hide draft':'Review and edit email'}</div>}
                {change(a) && <div className="text-xs text-teal underline">{open===a.id?'Hide changes':'Review changes'}</div>}
                {followUp(a) && <div className="mt-1 text-xs text-muted">
                  {[session.entityById[a.entity_id]?.name,a.summary?.split(' · ')[0],(edits[a.id]||a.payload).due_on || 'No due date'].filter(Boolean).join(' · ')}
                  <span className="ml-1 text-teal underline">{open===a.id?'Hide details':'Review and edit'}</span>
                </div>}
              </button>
              {open === a.id && followUp(a) && (
                <div className="mt-2 space-y-2 rounded-lg bg-paper p-3 text-sm">
                  {a.payload.attachment_id ? <button className="text-left text-teal underline" type="button" onClick={()=>openFile('/api/attachments/file/'+encodeURIComponent(a.payload.attachment_id)).catch(setError)}>{a.payload.source}</button>
                    : a.payload.source && <p className="text-xs text-muted">{a.payload.source}</p>}
                  {a.payload.quote && <blockquote className="border-l-2 border-teal pl-2">“{a.payload.quote}”</blockquote>}
                  <TextInput label="Task name" maxLength={200} value={(edits[a.id]||a.payload).name} onChange={name=>patch(a,{name})}/>
                  <TextInput label="Due date (optional)" type="date" value={(edits[a.id]||a.payload).due_on||''} onChange={date=>patch(a,{due_on:date||null})}/>
                  <p className="text-xs text-muted">Anyone with access to the project can see the task and due date.</p>
                </div>
              )}
              {open===a.id && a.record_type==='engagement' && <div className="mt-2 space-y-2 rounded-lg bg-paper p-3 text-sm">
                <p className="break-words">To {a.payload.to.join(', ')} via {a.executor}</p>
                <TextInput label="Subject" maxLength={200} value={(edits[a.id]||a.payload).subject} onChange={subject=>patch(a,{subject})}/>
                <TextArea label="Message" rows={6} value={(edits[a.id]||a.payload).body} onChange={body=>patch(a,{body})}/>
                <a className="text-xs text-teal underline" href="#/recipes">Manage workflow</a>
              </div>}
              {open === a.id && a.record_type!=='engagement' && !followUp(a) && (
                <>
                  {!change(a) && a.summary && <p className="mt-2 whitespace-pre-wrap text-sm">{a.summary}</p>}
                  <PayloadView payload={a.payload} />
                </>
              )}
              {needsProperty(a) && (
                <select aria-label="Property" value={picked[a.id] || ''} onChange={(e) => setPicked({ ...picked, [a.id]: e.target.value })}
                  className="mt-2 h-8 w-full rounded-lg border border-line bg-white px-2 text-sm">
                  <option value="">Pick the property…</option>
                  {(props.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" disabled={!!busy || ((change(a)||a.record_type==='engagement')&&open!==a.id) || (followUp(a) && !(edits[a.id]||a.payload).name?.trim()) || (needsProperty(a) && !picked[a.id])} onClick={() => act(a, 'approve')}>{a.payload?.action === 'send_email' ? 'Send' : 'Approve'}</Button>
                <Button size="sm" disabled={!!busy} onClick={() => act(a, 'reject')}>Reject</Button>
                {a.record_type === 'project' && <a className="text-xs text-teal underline" href={'#/project/'+a.record_id}>Open project</a>}
                {a.record_type === 'email' && a.record_id && <a href={`#/email/${a.record_id}`} className="text-xs text-teal underline">{a.payload?.action === 'send_email' ? 'Edit in Email' : 'Open email'}</a>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Settings > Assistant: spend against the monthly cap, prices, set-up status and history. */
export function AssistantSettings() {
  const budget = useLoad(() => api.get('/api/ai/budget'), 'budget');
  const cfg = useLoad(() => api.get('/api/agent/config'), 'agentcfg');
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const history = useLoad(() => api.get('/api/approvals', { limit: 50 }), 'approval-history');
  const [reindex, setReindex] = useState(null);
  if (budget.loading || settings.loading) return <Loading />;
  const b = budget.data;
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
      <ErrorNotice error={budget.error} onRetry={budget.reload} />
      {b && (
        <Card title={`AI spend, ${new Date(`${b.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`}
          subtitle="Every AI call, from the app, Hermes and n8n">
          <div className="flex flex-wrap items-end gap-6">
            <div><div className="text-xs text-muted">Spent</div><div className="font-display text-3xl font-bold tabular-nums">{gbp2(b.spent)}</div></div>
            <div><div className="text-xs text-muted">Monthly cap</div><div className="font-display text-3xl font-bold tabular-nums">{b.cap ? gbp2(b.cap) : 'None'}</div></div>
            <div><div className="text-xs text-muted">Tokens</div><div className="font-display text-3xl font-bold tabular-nums">{b.tokens.toLocaleString('en-GB')}</div></div>
          </div>
          {b.cap > 0 && (
            <div className="mt-4">
              <div className="h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-valuenow={b.usedPercent} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the monthly cap used">
                <div className={cx('h-full rounded-full', b.over ? 'bg-rose-600' : b.warn ? 'bg-amber-500' : 'bg-teal')} style={{ width: `${Math.min(100, b.usedPercent)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted">{b.usedPercent}% used{b.over ? ': paid models are paused until next month or a higher cap' : b.warn ? ': nearly at the cap' : ''}. Change the cap in Rules and thresholds.</p>
            </div>
          )}
          {b.byJob.length > 0 && (
            <table className="mt-4 w-full text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Job</th><th className="font-medium">Model</th><th className="text-right font-medium">Calls</th><th className="text-right font-medium">Tokens</th><th className="text-right font-medium">Cost</th></tr></thead>
              <tbody>{b.byJob.map((r) => (
                <tr key={`${r.job}${r.model}`} className="border-t border-line"><td className="py-1.5">{r.job}</td><td>{r.model || '—'}</td><td className="text-right tabular-nums">{r.calls}</td><td className="text-right tabular-nums">{(r.prompt_tokens + r.completion_tokens).toLocaleString('en-GB')}</td><td className="text-right tabular-nums">{gbp2(r.cost)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      )}
      <ChaserSettings />
      <Prices value={settings.data?.ai_budget || {}} onSaved={() => { settings.reload(); budget.reload(); }} />
      <Card title="Connections" subtitle="Set on the server in .env; see docs/AUTOMATIONS.md">
        <ul className="space-y-2 text-sm">
          <li className="flex justify-between gap-3"><span>Approvals sent to n8n for phone buttons (APPROVAL_WEBHOOK_URL)</span><Tag tone={cfg.data?.approvalWebhook ? 'success' : 'neutral'}>{cfg.data?.approvalWebhook ? 'On' : 'Off'}</Tag></li>
          <li className="flex justify-between gap-3"><span>Home Assistant notifications, if you use it (HA_URL, HA_TOKEN, HA_NOTIFY_SERVICE)</span><Tag tone={cfg.data?.homeAssistant ? 'success' : 'neutral'}>{cfg.data?.homeAssistant ? 'On' : 'Off'}</Tag></li>
          <li className="flex justify-between gap-3"><span>Approve from the phone (APPROVAL_TOKEN)</span><Tag tone={cfg.data?.approvalToken ? 'success' : 'neutral'}>{cfg.data?.approvalToken ? 'On' : 'Off'}</Tag></li>
          <li className="flex justify-between gap-3"><span>Reading photos and scanned PDFs (Tesseract OCR on the server)</span><Tag tone={cfg.data?.ocr ? 'success' : 'neutral'}>{cfg.data?.ocr ? 'On' : 'Not installed'}</Tag></li>
          <li className="flex justify-between gap-3"><span>AI answers for Ask Docs (ASK_AI_* or STATEMENT_AI_*)</span><Tag tone={cfg.data?.askAiModel ? 'success' : 'neutral'}>{cfg.data?.askAiModel || 'Off: search only'}</Tag></li>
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
            { key: 'created_at', label: 'Asked', render: (a) => when(a.created_at) },
            { key: 'status', label: 'Status', render: (a) => <Tag tone={{ pending: 'warning', approved: 'accent', done: 'success', rejected: 'neutral', failed: 'danger', expired: 'neutral', withdrawn: 'neutral' }[a.status]}>{a.status}</Tag> },
            { key: 'decided_by', label: 'Decided', render: (a) => (a.decided_by ? `${a.decided_by}, ${when(a.decided_at)}` : '—') },
          ]} />
      </Card>
    </div>
  );
}

/** Price per million tokens for each model, in £. Models not listed use "default". */
function Prices({ value, onSaved }) {
  const [rows, setRows] = useState(() => Object.entries(value.pricesPerMillionTokensGbp || { default: { in: 0, out: 0 } }).map(([model, p]) => ({ model, in: p.in ?? 0, out: p.out ?? 0 })));
  const [error, setError] = useState(null);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = async () => {
    setError(null);
    try {
      const prices = Object.fromEntries(rows.filter((r) => r.model.trim()).map((r) => [r.model.trim(), { in: Number(r.in) || 0, out: Number(r.out) || 0 }]));
      await api.put('/api/config/settings/ai_budget', { value: { ...value, pricesPerMillionTokensGbp: prices } });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const input = 'h-8 w-full rounded-md border border-line bg-white px-2 text-sm';
  return (
    <Card title="Model prices" subtitle="£ per million tokens; free models at 0"
      actions={<Button variant="primary" size="sm" onClick={save}>Save prices</Button>}>
      <ErrorNotice error={error} />
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Model</th><th className="font-medium">In (£/M)</th><th className="font-medium">Out (£/M)</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line">
              <td className="py-1.5 pr-2"><input aria-label="Model" className={input} value={r.model} disabled={r.model === 'default'} onChange={(e) => set(i, { model: e.target.value })} /></td>
              <td className="pr-2"><input aria-label="Price in" inputMode="decimal" className={input} value={r.in} onChange={(e) => set(i, { in: e.target.value })} /></td>
              <td className="pr-2"><input aria-label="Price out" inputMode="decimal" className={input} value={r.out} onChange={(e) => set(i, { out: e.target.value })} /></td>
              <td>{r.model !== 'default' && <button type="button" className="text-xs text-muted underline" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="mt-2 text-sm font-medium text-teal underline" onClick={() => setRows((r) => [...r, { model: '', in: 0, out: 0 }])}>Add a model</button>
    </Card>
  );
}

/** Ask: search your documents, or ask a question and get an answer with its sources. */
export default function AskPage() {
  return (
    <RequireServer title="Ask Docs">
      <Ask />
    </RequireServer>
  );
}

const RECORD_HREF = {
  property: (id) => `#/property/${id}/documents`, contact: (id) => `#/contact/${id}`, project: (id) => `#/project/${id}`,
  entity: (id) => `#/entity/${id}`, deal: (id) => `#/deal/${id}`,
};

function Ask() {
  const session = useSession();
  const cfg = useLoad(() => api.get('/api/documents/config'), 'askcfg');
  const [q, setQ] = useState('');
  const [state, setState] = useState(null);
  const run = async (useAi) => {
    if (!q.trim()) return;
    setState({ loading: true });
    try {
      const r = await api.post('/api/documents/ask', { question: q.trim(), useAi });
      setState({ r });
    } catch (e) {
      setState({ error: e });
    }
  };
  const ai = cfg.data?.aiAvailable;
  return (
    <>
      <PageHeader title="Ask Docs" subtitle="Searches your uploaded documents" switcher={false} />
      <Card>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(true); }}>
          <input aria-label="Question" className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-white px-4 text-base" placeholder="When does the gas certificate at 12 Sample Street run out?" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="primary" type="submit" disabled={!q.trim() || state?.loading}>{ai ? 'Ask' : 'Search'}</Button>
          {ai && <Button type="button" onClick={() => run(false)} disabled={!q.trim() || state?.loading}>Search only</Button>}
        </form>
        <p className="mt-2 text-xs text-muted">
          {ai ? `Answered by ${cfg.data.aiModel}. Counts towards the AI cap.` : 'No AI model set, so this shows matching passages.'}
          {session.isOwner && <> <a className="underline" href="#/settings/assistant">Settings › Assistant</a></>}
        </p>
      </Card>
      <div className="mt-5 space-y-4">
        {state?.loading && <Loading />}
        {state?.error && <ErrorNotice error={state.error} />}
        {state?.r && (
          <>
            {state.r.answer && (
              <div className="rounded-xl border border-line bg-white p-3 sm:p-4 text-ink shadow-card">
                <div className="text-xs font-semibold uppercase tracking-wide text-teal">Answer</div>
                <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed text-ink">{state.r.answer}</p>
              </div>
            )}
            {state.r.note && <Notice>{state.r.note}</Notice>}
            {state.r.sources.map((s) => (
              <Card key={s.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <button type="button" className="font-medium text-teal underline" onClick={() => openFile(`/api/attachments/file/${s.id}`)}>{s.filename}</button>
                  <span className="flex items-center gap-2 text-xs text-muted">
                    {s.used && <Tag tone="success">Used in the answer</Tag>}
                    {RECORD_HREF[s.record_type] ? <a className="underline" href={RECORD_HREF[s.record_type](s.record_id)}>Open the {s.record_type}</a> : s.record_type}
                  </span>
                </div>
                {s.passages.map((p, i) => <p key={i} className="mt-2 text-sm text-ink/80">{p}</p>)}
              </Card>
            ))}
          </>
        )}
      </div>
      <Library />
    </>
  );
}

const TEMPLATE_FIELDS = [
  ['complianceSubject', 'Certificates email: subject', 1],
  ['complianceBody', 'Certificates email: body. {{agent}} first name, {{items}} the list, {{properties}}, {{signoff}}', 8],
  ['repairSubject', 'Repair query: subject', 1],
  ['repairBody', 'Repair query: body. {{agent}}, {{property}}, {{description}}, {{amount}}, {{limit}}, {{period}}, {{signoff}}', 8],
  ['signoff', 'Sign-off (your name)', 1],
];

/** Settings > Assistant: run the chasers now, and edit their wording. */
export function ChaserSettings() {
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings-chasers');
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  if (settings.loading) return <Loading />;
  const value = settings.data?.chaser_templates || {};
  const f = form || value;
  const run = async (dryRun) => {
    setError(null);
    try {
      const r = await api.post('/api/chasers/run', { dryRun });
      const skipped = r.skipped.filter((s) => s.reason !== 'already chased');
      setMsg(`${dryRun ? 'Would draft' : 'Drafted'} ${r.count}: ${r.drafted.map((d) => d.title).join('; ') || 'nothing due'}.${skipped.length ? ` Skipped ${skipped.length}: ${skipped.map((s) => `${s.title} (${s.reason})`).join('; ')}.` : ''}${dryRun ? '' : ' They are waiting on Today.'}`);
    } catch (e) {
      setError(e);
    }
  };
  const save = async () => {
    setError(null);
    try {
      await api.put('/api/config/settings/chaser_templates', { value: f });
      setForm(null);
      settings.reload();
      setMsg('Wording saved.');
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title="Chasers to the letting agent" subtitle="Drafts to the letting agent, sent after approval"
      actions={<><Button size="sm" onClick={() => run(true)}>Preview</Button><Button size="sm" variant="primary" onClick={() => run(false)}>Draft now</Button></>}>
      <ErrorNotice error={error} />
      {msg && <Notice>{msg}</Notice>}
      <div className="mt-3 space-y-3">
        {TEMPLATE_FIELDS.map(([k, label, rows]) => (
          <label key={k} className="block text-xs font-medium text-muted">{label}
            {rows > 1
              ? <textarea rows={rows} className="mt-1 block w-full rounded-lg border border-line bg-white p-2 font-mono text-xs text-ink" value={f[k] || ''} onChange={(e) => setForm({ ...f, [k]: e.target.value })} />
              : <input className="mt-1 block h-9 w-full rounded-lg border border-line bg-white px-2 text-sm text-ink" value={f[k] || ''} onChange={(e) => setForm({ ...f, [k]: e.target.value })} />}
          </label>
        ))}
      </div>
      {form && <div className="mt-3"><Button variant="primary" onClick={save}>Save wording</Button></div>}
    </Card>
  );
}

/** Finance > Letting agents: the scorecard. */
export function AgentScorecard() {
  const r = useLoad(() => api.get('/api/reports/agent-scorecard', { months: 12 }), 'scorecard');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const { agents } = r.data;
  if (!agents.length) return <Notice>No letting agents yet. Set the letting agent on each property (Portfolio) and post their statements to see a scorecard.</Notice>;
  const pct = (n) => (n == null ? '—' : `${n}%`);
  const gbp0 = (n) => `£${Math.round(n || 0).toLocaleString('en-GB')}`;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Last 12 months of posted statements, tenancies and certificates. Lowest score first.</p>
      {agents.map((a) => (
        <Card key={a.contact_id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <a href={`#/contact/${a.contact_id}`} className="text-lg font-semibold hover:underline">{a.name}</a>
              <div className="text-xs text-muted">{[a.company, `${a.properties.length} propert${a.properties.length === 1 ? 'y' : 'ies'}`, `${a.statements} statement${a.statements === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
            </div>
            <span className={cx('flex h-12 w-12 items-center justify-center rounded-full font-display text-lg font-bold', a.score >= 80 ? 'bg-lime text-ink' : a.score >= 50 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800')} title="Score out of 100">{a.score}</span>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-muted">Rent collected</dt><dd className="tabular-nums">{gbp0(a.rentCollected)} of {gbp0(a.rentExpected)} ({pct(a.collectionPercent)})</dd></div>
            <div><dt className="text-xs text-muted">Fees</dt><dd className="tabular-nums">{gbp0(a.fees)} · {pct(a.feePercent)} of rent{a.agreedFeePercent ? ` (agreed ${a.agreedFeePercent}%)` : ''}</dd></div>
            <div><dt className="text-xs text-muted">Repairs</dt><dd className="tabular-nums">{gbp0(a.repairs)} · {a.repairCount} jobs{a.overLimitRepairs ? `, ${a.overLimitRepairs} over limit` : ''}</dd></div>
            <div><dt className="text-xs text-muted">Certificates</dt><dd>{a.certificatesOverdue} overdue · {a.certificatesMissing} missing</dd></div>
            <div><dt className="text-xs text-muted">Statement arrives</dt><dd>{a.avgDaysToStatement == null ? '—' : `${a.avgDaysToStatement} days after the period`}</dd></div>
            <div><dt className="text-xs text-muted">Months with no rent</dt><dd>{a.missingMonths}</dd></div>
            <div><dt className="text-xs text-muted">Chasers sent</dt><dd>{a.chasersSent}</dd></div>
            <div><dt className="text-xs text-muted">Last statement</dt><dd>{a.lastStatement || '—'}</dd></div>
          </dl>
          {a.reasons.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-muted">{a.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
        </Card>
      ))}
    </div>
  );
}
