import { useState } from 'react';
import { Button, Card, Notice, Tag, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { dayMonth } from '../format.js';

const pounds = (n) => Number(n).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });

/** A repair from report to paid invoice: where it is, what the app has read and what it needs. */
export default function MaintenanceJob({ projectId, isOwner, onChange, revision }) {
  const job = useLoad(() => api.get(`/api/maintenance/${projectId}`), `maintenance-${projectId}-${revision}`);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const j = job.data;
  if (!j) return <ErrorNotice error={job.error} />;
  const send = async (method, body) => {
    setBusy(true);
    setError(null);
    try {
      job.setData(await api[method](`/api/maintenance/${projectId}`, body));
      setForm({});
      onChange?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (!j.following) {
    return isOwner ? (
      <Card className="mb-2.5" title="Follow this repair" info="Reads the agent's emails, drafts the quote request, go-ahead and chasers for you to approve, then matches the invoice and payment."
        actions={<Button disabled={busy} onClick={() => send('post', {})}>Follow repair</Button>}>
        <ErrorNotice error={error} />
      </Card>
    ) : null;
  }
  const facts = [
    j.quote && ['Quote', pounds(j.quote.amount) + (j.quote.plusVat ? ' plus VAT' : ''), j.accepted ? 'Accepted' : 'Not accepted yet', j.quote.emailId],
    j.completion && ['Finished', dayMonth(j.completion.at), `${j.completion.photos} photo${j.completion.photos === 1 ? '' : 's'}`, j.completion.emailId],
    j.invoice && ['Invoice', j.invoice.amount != null ? pounds(j.invoice.amount) : 'Check the total', j.invoice.filename, j.invoice.emailId],
    j.payment && ['Paid', pounds(j.payment.amount), dayMonth(j.payment.on), null],
  ].filter(Boolean);
  const askQuote = isOwner && !j.closed_at && !j.accepted && !j.quote;
  const askInvoice = isOwner && !j.closed_at && j.invoice?.unclear;
  const differs = isOwner && !j.closed_at && /^Invoice is/.test(j.needs || '');
  const status = j.closed_at ? `Closed ${dayMonth(j.closed_at)}` : j.paused ? 'Paused' : j.waiting ? `Waiting for ${j.waiting}` : null;
  return (
    <Card className="mb-2.5" title="Repair progress" subtitle={status}
      info="Every email to the agent waits for your approval on Today. Days before chasing and photos needed are in Settings.">
      <ErrorNotice error={error || job.error} />
      <ol className="no-scrollbar flex gap-1.5 overflow-x-auto">
        {j.steps.map((s) => (
          <li key={s.key} className="min-w-[72px] flex-1">
            <div className={cx('h-1.5 rounded-full', s.done_at ? 'bg-emerald-600' : s.key === j.steps.find((x) => !x.done_at)?.key ? 'bg-brand' : 'bg-line')} />
            <div className="mt-1 text-[11px] font-semibold text-ink">{s.label}</div>
            <div className="text-[11px] text-muted">{s.done_at ? dayMonth(s.done_at) : 'To do'}</div>
          </li>
        ))}
      </ol>
      {j.needs && <div className="mt-2.5"><Notice tone="warning">{j.needs}</Notice></div>}
      {j.pending.map((p) => (
        <div key={p.id} className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="min-w-0 flex-1 basis-48 break-words"><Tag tone="accent">To approve</Tag> {p.title}</span>
          <Button size="sm" href="#/today">Review</Button>
        </div>
      ))}
      {facts.length > 0 && (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          {facts.map(([label, value, hint, emailId]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[11px] font-medium text-muted">{label}</dt>
              <dd className="text-[13px] font-semibold tabular-nums">{value}</dd>
              <dd className="truncate text-[11px] text-muted" title={hint || undefined}>{emailId ? <a className="text-brand hover:underline" href={`#/email/${emailId}`}>{hint || 'Open email'}</a> : hint}</dd>
            </div>
          ))}
        </dl>
      )}
      {(askQuote || askInvoice) && (
        <form className="mt-2.5 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); send('patch', askQuote ? { quote: form.amount, plusVat: !!form.plusVat } : { invoice: form.amount }); }}>
          <TextInput label={askQuote ? 'Quote (£)' : 'Invoice total (£)'} type="number" min="0.01" step="0.01" className="w-32" value={form.amount || ''} onChange={(amount) => setForm({ ...form, amount })} />
          {askQuote && <Toggle label="Plus VAT" checked={!!form.plusVat} onChange={(plusVat) => setForm({ ...form, plusVat })} />}
          <Button type="submit" disabled={busy || !(form.amount > 0)}>Save</Button>
        </form>
      )}
      {isOwner && !j.closed_at && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {differs && <Button size="sm" disabled={busy} onClick={() => send('patch', { acceptInvoice: true })}>Accept invoice amount</Button>}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => send('patch', { paused: !j.paused })}>{j.paused ? 'Resume' : 'Pause'}</Button>
        </div>
      )}
    </Card>
  );
}
