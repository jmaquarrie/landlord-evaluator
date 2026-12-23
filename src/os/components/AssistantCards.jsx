// What the Ask assistant did, as cards in the chat: open it, undo it, or check an email and send it.
// Only the buttons here send anything; the assistant itself can't (server/src/domain/assistant.js).
import { useEffect, useState } from 'react';
import { Button, Glyph, Input, Modal, Notice, Select, TextBox, TextButton, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';

const ICON = { email: 'mail', call: 'phone', recipe: 'refresh', report: 'note', note: 'note', file: 'clip', statement: 'clip' };
const STATE = { queued: 'Approved, waiting to be sent', sent: 'Sent', failed: 'Not delivered', discarded: 'Discarded', expired: 'Expired', gone: 'No longer available' };
const CALL_STATE = { placing: 'Placing the call', placed: 'Call placed', failed: 'Call not confirmed', discarded: 'Call cancelled', expired: 'Expired, so nobody was rung', gone: 'No longer available' };
const show = (v) => (v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? x?.text || x?.name || '' : x)).join(', ') : v === true ? 'Yes' : v === false ? 'No' : typeof v === 'object' ? JSON.stringify(v)
  : /^\d{4}-\d\d-\d\d(T|$)/.test(v) ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : String(v));

/** Lets the page behind the chat catch up, unless something there is being filled in. */
export function refreshPage() {
  if (document.querySelector('[role="dialog"]:not([data-assistant])') || document.activeElement?.closest('main')) return;
  window.dispatchEvent(new Event('nectar:refresh'));
}

export function AssistantCards({ cards, onChange }) {
  return cards?.length ? <div className="mt-2 space-y-2">{cards.map((c) => <Card key={c.id} card={c} onChange={onChange} />)}</div> : null;
}

function Card({ card, onChange }) {
  const [now, setNow] = useState(card);
  useEffect(() => setNow(card), [card]); // read again from the server
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try {
      const next = { ...now, ...(await work()) };
      setNow(next);
      onChange?.(next);
      window.dispatchEvent(new Event('nectar:approvals'));
      refreshPage();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const d = now.detail || {};
  const off = now.undone || ['discarded', 'expired', 'gone'].includes(now.state);
  return (
    <section aria-label={now.title} className="rounded-lg bg-surface p-3 text-sm text-ink ring-1 ring-line">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-brand" aria-hidden="true"><Glyph name={ICON[now.kind] || 'check'} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">{now.undone ? `${now.title}, then undone` : now.kind === 'email' && now.state !== 'draft' ? STATE[now.state] : now.kind === 'call' && now.state !== 'waiting' ? (now.call?.simulated ? 'Practice call only' : CALL_STATE[now.state]) : now.title}</p>
          {d.name && (now.path && !now.undone ? <a href={now.path} className="break-words font-semibold text-brand underline">{d.name}</a> : <p className={cx('break-words font-semibold', off && 'line-through')}>{d.name}</p>)}
        </div>
      </div>
      {now.kind === 'email' && now.email && <EmailPreview email={now.email} />}
      {now.kind === 'call' && now.call && <CallRequest card={now} busy={busy} run={run} />}
      {now.kind === 'recipe' && !now.undone && <RecipeSteps detail={d} />}
      {now.kind !== 'recipe' && d.body && <p className="mt-2 whitespace-pre-wrap break-words">{d.body}</p>}
      {d.rows?.length > 0 && !now.undone && (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {d.rows.filter((r) => r.label !== 'Name' || 'from' in r).map((r) => (
            <div className="contents" key={r.label}>
              <dt className="text-muted">{r.label}</dt>
              <dd className="break-words">{'from' in r && <span className="text-muted">{show(r.from)} to </span>}{show(r.to)}</dd>
            </div>
          ))}
        </dl>
      )}
      {now.kind === 'email' && now.state === 'queued' && (now.late
        ? <Notice tone="danger">{now.why} <a className="font-medium underline" href="#/settings/email">Fix sending</a></Notice>
        : <p className="mt-2 text-xs text-muted">{now.sender || 'n8n or Hermes'} sends it from your mailbox. This changes to Sent when that is confirmed.</p>)}
      {now.kind === 'email' && now.state === 'failed' && <Notice tone="danger">{now.error || 'The sender reported a problem.'}</Notice>}
      <ErrorNotice error={error} />
      {now.kind === 'email' && now.state === 'draft' && now.email && (
        <>
          {!now.email.from && <p className="mt-2 text-xs text-amber-800">Add a sending inbox in <a className="underline" href="#/settings/email">Settings › Email</a> before sending.</p>}
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" disabled={busy} onClick={() => run(async () => { await api.post(`/api/approvals/${now.approval_id}/decide`, { decision: 'reject', note: 'Discarded in chat' }); return { state: 'discarded' }; })}>Discard</Button>
            <Button size="sm" disabled={busy} onClick={() => setEditing(true)}>Edit</Button>
            <Button size="sm" variant="primary" disabled={busy || !now.email.from || !now.email.to.length} onClick={() => run(async () => { await api.post(`/api/approvals/${now.approval_id}/decide`, { decision: 'approve' }); return { state: 'queued' }; })}>{busy ? 'Working…' : 'Send'}</Button>
          </div>
        </>
      )}
      {!['email', 'call'].includes(now.kind) && !now.undone && (now.path || now.canUndo) && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {now.path && <a href={now.path} className="text-xs font-medium text-brand underline">Open {now.kind === 'note' ? 'property' : ['record', 'file'].includes(now.kind) ? d.type : now.kind}</a>}
          {now.canUndo && <TextButton tone="muted" disabled={busy} onClick={() => run(() => api.post(`/api/hermes/actions/${now.id}/undo`))}>{busy ? 'Undoing…' : 'Undo'}</TextButton>}
        </div>
      )}
      {editing && <EditEmail id={now.approval_id} email={now.email} close={() => setEditing(false)}
        done={(email, state) => { setEditing(false); const next = { ...now, email, state }; setNow(next); onChange?.(next); window.dispatchEvent(new Event('nectar:approvals')); }} />}
    </section>
  );
}

/** Who will be rung, on what number and what for. Call now is the only thing that rings them. */
function CallRequest({ card, busy, run }) {
  const { call, state } = card;
  const [brief, setBrief] = useState(null);
  const decide = (decision, more) => run(async () => {
    const a = await api.post(`/api/approvals/${card.approval_id}/decide`, { decision, ...more });
    if (decision === 'reject') return { state: 'discarded' };
    return { state: a.status === 'done' ? 'placed' : a.status === 'failed' ? 'failed' : 'placing',
      call: { ...call, brief: a.payload.brief, id: a.result?.callId || null, simulated: Boolean(a.result?.simulated), error: a.result?.error || null } };
  });
  return (
    <>
      <div className="mt-2 rounded-lg bg-paper p-3">
        <p className="text-xs"><span className="text-muted">Number</span> {call.to}</p>
        {brief === null ? <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words border-t border-line pt-2">{call.brief}</p>
          : <TextBox aria-label="What the call is for" className="mt-2 w-full" rows={6} value={brief} onChange={(e) => setBrief(e.target.value)} />}
      </div>
      {state === 'placed' && <p className="mt-2 text-xs">{call.simulated
        ? <>Nobody was rung. Calls are set to simulated in <a className="font-medium text-brand underline" href="#/settings/recipes">Settings › Recipes</a>.</>
        : <>The summary appears in <a className="font-medium text-brand underline" href={call.id ? `#/calls/${call.id}` : '#/calls'}>Calls</a> when it ends.</>}</p>}
      {state === 'failed' && <Notice tone="danger">{call.error || 'The call was not confirmed.'}</Notice>}
      {state === 'waiting' && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" disabled={busy} onClick={() => decide('reject', { note: 'Cancelled in chat' })}>Cancel call</Button>
          {brief === null && <Button size="sm" disabled={busy} onClick={() => setBrief(call.brief)}>Edit</Button>}
          <Button size="sm" variant="primary" disabled={busy || (brief !== null && !brief.trim())} onClick={() => decide('approve', brief !== null ? { payload: { brief } } : {})}>{busy ? 'Calling…' : 'Call now'}</Button>
        </div>
      )}
    </>
  );
}

function EmailPreview({ email }) {
  return (
    <div className="mt-2 rounded-lg bg-paper p-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-muted">From</dt><dd className="break-all">{email.from || 'No inbox chosen'}</dd>
        <dt className="text-muted">To</dt><dd className="break-all">{email.to.join(', ') || 'Nobody yet'}</dd>
        <dt className="text-muted">Subject</dt><dd className="break-words font-semibold">{email.subject}</dd>
      </dl>
      <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words border-t border-line pt-2">{email.body}</p>
    </div>
  );
}

function RecipeSteps({ detail }) {
  return (
    <div className="mt-2">
      <p className="text-xs"><strong>Switched off.</strong> {detail.wasOn ? 'It was on before this change. ' : ''}Turn it on from its page when you are happy. Starts: {detail.starts?.toLowerCase()}.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs">{(detail.steps || []).map((s, i) => <li key={i} className="break-words">{s}</li>)}</ol>
    </div>
  );
}

/** The drafted email in full, to change, keep for later or send. */
function EditEmail({ id, email, close, done }) {
  const inboxes = useLoad(() => api.get('/api/email/settings').then((s) => (s.accounts || []).map((a) => a.address.trim().toLowerCase())), 'sender-addresses');
  const [form, setForm] = useState({ from: email.from || '', to: email.to.join(', '), subject: email.subject, body: email.body });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v?.target ? v.target.value : v }));
  const from = form.from || inboxes.data?.[0] || '';
  const save = async (send) => {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.put(`/api/hermes/emails/${id}`, { to: form.to, subject: form.subject, body: form.body, ...(from ? { mailbox: from } : {}) });
      if (send) await api.post(`/api/approvals/${id}/decide`, { decision: 'approve' });
      done({ from: saved.payload.mailbox, to: saved.payload.to, subject: saved.payload.subject, body: saved.payload.body }, send ? 'queued' : 'draft');
    } catch (e) { setError(e); setBusy(false); }
  };
  const ready = form.to.trim() && form.subject.trim() && form.body.trim();
  return (
    <Modal above open title="Edit email" onClose={() => !busy && close()} footer={<>
      <Button disabled={busy || !ready} onClick={() => save(false)}>Save draft</Button>
      <Button variant="primary" disabled={busy || !ready || !from} onClick={() => save(true)}>{busy ? 'Working…' : 'Send'}</Button>
    </>}>
      <div className="space-y-3">
        <ErrorNotice error={error || inboxes.error} />
        <Select label="From" value={from} onChange={set('from')} options={[...new Set([...(from ? [from] : []), ...(inboxes.data || [])])].map((a) => ({ value: a, label: a }))} />
        {inboxes.data && !inboxes.data.length && <Notice>Add a sending inbox in Settings › Email first.</Notice>}
        <label className="block text-sm font-medium">To<Input className="mt-1 w-full" value={form.to} onChange={set('to')} /></label>
        <label className="block text-sm font-medium">Subject<Input className="mt-1 w-full" value={form.subject} onChange={set('subject')} /></label>
        <label className="block text-sm font-medium">Message<TextBox className="mt-1 w-full" rows={10} value={form.body} onChange={set('body')} /></label>
      </div>
    </Modal>
  );
}
