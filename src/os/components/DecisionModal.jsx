// The Action window for one waiting decision (F-376): what it is, what can be done with it, and the
// settings for each choice. The server decides what to show for each kind of item (decisionForms.js),
// so this only draws it. Nothing is sent, rung or saved until the main button is pressed.
import { useEffect, useRef, useState } from 'react';
import { Button, Input, Notice, Picker, Select, Spinner, TextArea, TextButton, TextInput, cx } from '../../components/ui.jsx';
import { matchPayments } from '../../lib/bankMatch.js';
import { emailText } from '../../lib/emailView.js';
import { api, openAttachment, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { thingIn } from '../../lib/formWords.js';
import FormModal, { More } from './FormModal.jsx';
import { DecisionRun, decisionDate } from './DecisionDetails.jsx';

const pence = (v) => (typeof v === 'number' ? v.toFixed(2) : v);
const startValues = (outcome) => Object.fromEntries(outcome.fields.map((f) => [f.key,
  f.type === 'money' ? pence(f.value) : f.type === 'lines' ? f.value.map((l) => ({ ...l, amount: pence(l.amount) })) : f.value]));

function ChooseOutcome({ form, value, onChange, disabled }) {
  if (form.outcomes.length < 2) return form.outcomes[0].hint ? <p className="text-sm text-muted">{form.outcomes[0].hint}</p> : null;
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 text-sm font-semibold text-ink">What should happen</legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {form.outcomes.map((o) => (
          <label key={o.value} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2', value === o.value ? 'border-brand bg-brand-soft/50' : 'border-line hover:bg-paper')}>
            <input type="radio" name="decision-outcome" className="mt-1 accent-brand" checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-ink">{o.label}</span>
              {o.hint && <span className="block text-xs text-muted">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The bank payment for an invoice, and its FreeAgent category. The match is a fixed rule (lib/bankMatch.js). */
function PaymentField({ field, values, onChange }) {
  const property = values.property;
  const entityId = property?.entity_id || values.entity_id || null;
  const books = field.categories[entityId];
  const found = matchPayments(field.payments, { amount: String(values.amount ?? '').replace(/[£,\s]/g, ''), date: values.date, entityId });
  const given = values.payment;
  // false: the owner said to leave it unmatched. null: not touched, so a single match is taken.
  const chosen = given ? found.find((p) => p.id === given.id) || null : given !== false && found.length === 1 ? found[0] : null;
  const category = given?.category_url ?? books?.suggested ?? '';
  const free = chosen && !chosen.done && !chosen.waiting;
  const answer = chosen ? { id: chosen.id, ...(free ? { category_url: category } : {}) } : given === false ? false : null;
  const key = JSON.stringify(answer);
  // The button sends what is on screen, including a payment that was matched without being touched.
  useEffect(() => { onChange(JSON.parse(key)); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!entityId) return <p className="text-sm text-muted">Choose a property or company to look for the payment.</p>;
  if (!found.length) {
    return <p className="text-sm text-muted">{books ? 'No payment for this exact amount found around that date. You can save the invoice now and match it later.' : 'This company is not connected to FreeAgent, so there is no payment to match.'}</p>;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select label="FreeAgent payment" value={chosen?.id || ''} onChange={(id) => onChange(id ? { id, category_url: category } : false)}
        options={[{ value: '', label: 'Leave unmatched' }, ...found.map((p) => ({ value: p.id, label: p.label }))]} />
      {free && books && <Select label="FreeAgent category" hint={category ? 'FreeAgent is updated when you save.' : 'The payment is matched here and FreeAgent is left alone.'} value={category}
        onChange={(url) => onChange({ id: chosen.id, category_url: url })} options={[{ value: '', label: 'Leave it for later' }, ...books.options]} />}
      {chosen?.done && <p className="self-end text-sm text-muted">In FreeAgent as: {chosen.done}</p>}
      {chosen?.waiting && <p className="self-end text-sm text-muted">Its FreeAgent category is already waiting for your decision.</p>}
    </div>
  );
}

function LinesField({ field, value, onChange }) {
  const set = (i, patch) => onChange(value.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  return (
    <ul className="space-y-2">
      {value.map((l, i) => (
        <li key={i} className={cx('grid grid-cols-2 gap-2 rounded-lg border border-line p-2.5 sm:grid-cols-[auto_9rem_7rem_minmax(0,1fr)_minmax(0,1fr)]', !l.include && 'opacity-60')}>
          <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-1">
            <input type="checkbox" className="accent-brand" checked={l.include} onChange={(e) => set(i, { include: e.target.checked })} aria-label={`Include line ${i + 1}`} />
            <span className="sm:sr-only">Include this line</span>
          </label>
          <Input type="date" aria-label={`Date of line ${i + 1}`} value={l.date} onChange={(e) => set(i, { date: e.target.value })} />
          <Input inputMode="decimal" aria-label={`Amount of line ${i + 1}`} value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} />
          <Picker aria-label={`Category of line ${i + 1}`} value={l.category} onChange={(e) => set(i, { category: e.target.value })}>
            <option value="">Choose a category</option>
            {field.categories.map((c) => <option key={c}>{c}</option>)}
          </Picker>
          <Picker aria-label={`Property of line ${i + 1}`} value={l.property_id} onChange={(e) => set(i, { property_id: e.target.value })}>
            <option value="">Choose a property</option>
            {field.properties.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Picker>
          <Input className="col-span-2 sm:col-span-5" aria-label={`Description of line ${i + 1}`} value={l.description} onChange={(e) => set(i, { description: e.target.value })} />
        </li>
      ))}
    </ul>
  );
}

/** Everyone an email goes to, each with their finished message to read. */
function PeopleField({ field, value, onChange }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold text-ink">{field.label}</legend>
      <ul className="space-y-1.5">
        {field.options.map((p) => (
          <li key={p.value} className="rounded-lg border border-line px-2.5 py-2 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 accent-brand" checked={value.includes(p.value)} disabled={field.options.length === 1}
                onChange={(e) => onChange(e.target.checked ? [...value, p.value] : value.filter((k) => k !== p.value))} />
              <span className="min-w-0"><span className="block font-medium text-ink">{p.label}</span>{p.to !== p.label && <span className="block break-all text-xs text-muted">{p.to || 'No email address'}</span>}</span>
            </label>
            <details className="mt-1 pl-6" open={field.options.length === 1}>
              <summary className="text-xs">Read the message</summary>
              <p className="mt-1 font-medium text-ink">{p.subject}</p>
              <p className="mt-1 whitespace-pre-wrap text-ink">{p.body}</p>
            </details>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function FormField({ field: f, value, onChange }) {
  const { label } = f;
  if (f.type === 'lines') return <div className="sm:col-span-2"><LinesField field={f} value={value} onChange={onChange} /></div>;
  if (f.type === 'people') return <div className="sm:col-span-2"><PeopleField field={f} value={value} onChange={onChange} /></div>;
  if (f.type === 'long') return <TextArea className="sm:col-span-2" label={label} hint={f.help} rows={f.key === 'body' ? 10 : 4} value={value} onChange={onChange} />;
  if (f.type === 'select') {
    const owner = f.options.find((o) => o.value === value)?.owner;
    const options = f.options.some((o) => o.value === '') || value ? f.options : [{ value: '', label: 'Choose one' }, ...f.options];
    return <Select label={label} hint={owner ? `Filed under ${owner}, which owns it.` : f.help} value={value} onChange={onChange} options={options} />;
  }
  return <TextInput label={f.type === 'money' ? `${label} (£)` : label} hint={f.help} type={f.type === 'date' ? 'date' : 'text'} inputMode={['money', 'number'].includes(f.type) ? 'decimal' : undefined} value={value} onChange={onChange} />;
}

export default function DecisionModal({ id, onClose, onDone }) {
  const load = useLoad(() => api.get(`/api/approvals/${encodeURIComponent(id)}/form`), id);
  const [picked, setPicked] = useState(null);
  const [answers, setAnswers] = useState({}); // what the owner changed, by outcome
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [aiError, setAiError] = useState(null);
  const asked = useRef(false);
  const form = load.data;

  const suggest = async () => {
    setBusy('suggest');
    setAiError(null);
    try {
      load.setData(await api.post(`/api/approvals/${encodeURIComponent(id)}/form/suggest`));
    } catch (e) {
      setAiError(e);
    } finally {
      setBusy(null);
    }
  };
  // A file that hasn't been read yet is read once, when the window opens.
  useEffect(() => {
    if (form?.suggest !== 'auto' || asked.current) return;
    asked.current = true;
    suggest();
  }, [form?.suggest]); // eslint-disable-line react-hooks/exhaustive-deps

  // A question has nothing chosen to begin with, so the first in the list isn't picked by accident.
  const undecided = Boolean(form?.unpicked) && picked === null;
  const outcome = form && (form.outcomes.find((o) => o.value === (picked ?? form.outcome)) || form.outcomes[0]);
  const values = outcome ? { ...startValues(outcome), ...answers[outcome.value] } : {};
  const set = (key, v) => setAnswers((all) => ({ ...all, [outcome.value]: { ...all[outcome.value], [key]: v } }));
  const property = outcome?.fields.find((f) => f.key === 'property_id')?.options?.find((o) => o.value && o.value === values.property_id);

  const missing = outcome ? outcome.fields.filter((f) => f.required && !(f.unless && values[f.unless]) && !values[f.key]?.length && !values[f.key]).map((f) => thingIn(f.label)) : [];

  const decide = async (decision) => {
    setBusy(decision);
    setError(null);
    try {
      const res = await api.post(`/api/approvals/${encodeURIComponent(id)}/decide`, {
        decision, ...(note.trim() ? { note: note.trim() } : {}),
        ...(decision === 'approve' ? { form: { outcome: outcome.value, values: Object.fromEntries(outcome.fields.filter((f) => !(f.unless && values[f.unless])).map((f) => [f.key, values[f.key]])) } } : {}),
      });
      onDone(res);
      onClose();
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  return (
    <FormModal title={form?.title || 'Decision'} onClose={onClose} canWrite={!!form} enter={false} wide={!!outcome?.fields.some((f) => ['lines', 'long', 'people'].includes(f.type))}
      busy={!!busy && busy !== 'suggest'} disabled={busy === 'suggest' || !!form?.blocked} busyLabel={busy === 'approve' ? 'Working…' : outcome?.button} saveLabel={outcome?.button} save={() => decide('approve')}
      needs={form && !form.blocked && !busy ? (undecided ? ['a choice'] : missing) : []} error={error}
      left={form && <Button disabled={!!busy && busy !== 'suggest'} onClick={() => decide('reject')}>{busy === 'reject' ? 'Rejecting…' : form.unpicked ? 'None of these' : 'Reject'}</Button>}>
      {load.loading ? <Loading /> : !form ? <ErrorNotice error={load.error} onRetry={load.reload} /> : (
        <div className="space-y-4 break-words">
          <div className="space-y-1.5 text-sm">
            {form.question && <p className="font-medium text-ink">{form.question}</p>}
            <p className="text-ink">{form.reason}</p>
            {form.source?.email && <p className="text-muted">From {form.source.email.from} on {decisionDate(form.source.email.at)}</p>}
            {(form.source?.file || form.source?.email || form.source?.link || (form.href && form.href !== form.run?.href)) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {form.source?.file && <TextButton onClick={() => openAttachment(form.source.file).catch(setError)}>Open {form.source.file.name}</TextButton>}
                {form.source?.link ? <a className="text-xs font-medium text-ink hover:underline" href={form.source.link.href} onClick={onClose}>{form.source.link.label}</a>
                  : form.href && form.href !== form.run?.href && <a className="text-xs font-medium text-ink hover:underline" href={form.href} onClick={onClose}>{form.source?.email ? 'Open email' : 'Open record'}</a>}
              </div>
            )}
            <DecisionRun run={form.run} onOpen={onClose} />
            {form.expires_at && <p className="font-medium text-amber-900">Expires {decisionDate(form.expires_at)} UK time</p>}
          </div>
          {busy === 'suggest' && <Spinner label={form.source?.file ? 'Reading the file' : 'Asking AI'} />}
          {aiError && <Notice tone="warning">AI could not help with this: {aiError.message} You can fill it in yourself. <TextButton onClick={suggest}>Try again</TextButton></Notice>}
          {form.blocked && <Notice tone="danger">{form.blocked}</Notice>}
          {form.notices.map((n, i) => <Notice key={i} tone={n.tone}>{n.text}</Notice>)}
          {!!form.facts.length && (
            <dl className="grid gap-x-3 gap-y-1 rounded-lg bg-paper p-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
              {form.facts.map((f, i) => <div key={i} className="sm:contents"><dt className="text-muted">{f.label}</dt><dd className="whitespace-pre-wrap text-ink">{f.value}</dd></div>)}
            </dl>
          )}
          {!form.facts.length && form.summary && !outcome.fields.some((f) => ['long', 'people'].includes(f.type) && !form.choice) && form.summary !== form.reason && <p className="whitespace-pre-wrap text-sm text-ink">{form.action === 'send_email' ? emailText(form.summary) : form.summary}</p>}
          <ChooseOutcome form={form} value={undecided ? null : outcome.value} onChange={setPicked} disabled={!!busy && busy !== 'suggest'} />
          {!!outcome.fields.length && !undecided && (
            <div className="grid gap-3 sm:grid-cols-2" key={outcome.value}>
              {outcome.fields.filter((f) => !(f.unless && values[f.unless])).map((f) => (f.type === 'bank'
                ? <div key={f.key} className="sm:col-span-2"><PaymentField field={f} values={{ ...values, property }} onChange={(v) => set(f.key, v)} /></div>
                : <FormField key={f.key} field={f} value={values[f.key]} onChange={(v) => set(f.key, v)} />))}
            </div>
          )}
          {form.suggest === 'offer' && <Button disabled={!!busy} onClick={suggest}>Suggest with AI</Button>}
          <More name="decision" label="Add a note" hint="Kept with the decision" values={[note]}>
            <Input aria-label="Note" className="w-full" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </More>
        </div>
      )}
    </FormModal>
  );
}

/** What to say after a decision, for the strip and the bell. Null when there is nothing to add. */
export function decisionOutcome(res) {
  if (!res) return null;
  if (res.status === 'failed') return <Notice tone="danger">{res.result?.error || 'It was approved but could not be carried out. Check approval history.'}</Notice>;
  if (['place_call', 'direct_call'].includes(res.payload?.action) && res.status === 'done') {
    return res.result?.simulated
      ? <Notice tone="warning">Nobody was rung. Calls are set to simulated in <a className="underline" href="#/settings/recipes">Settings › Recipes</a>.</Notice>
      : <Notice tone="success">Calling {res.payload.name} now. The summary appears in <a className="underline" href={`#/calls/${res.result?.callId || ''}`}>Calls</a> when it ends.</Notice>;
  }
  if (res.result?.warning) return <Notice tone="warning">{res.result.warning}</Notice>;
  if (res.status === 'done' && res.payload?.action === 'file_document' && res.result?.href) {
    const [text, link] = { invoice: ['Invoice saved.', 'Open invoices'], statement: ['Read into Statements.', 'Check the lines'], record: ['The file is being read.', 'Check the details'] }[res.payload.outcome] || ['Done.', 'Open'];
    return <Notice tone="success">{text}{res.result.freeagent ? ' FreeAgent is updated.' : ''} <a className="underline" href={res.result.href}>{link}</a></Notice>;
  }
  // The app can't do these itself, so never leave a silent approval that looks finished.
  if (res.status === 'approved' && ['hermes', 'n8n'].includes(res.executor) && res.payload?.action !== 'send_email') {
    return <Notice>Approved and left for {res.executor === 'n8n' ? 'n8n' : 'Hermes'} to carry out. It stays under Approved in <a className="underline" href="#/settings/ai">approval history</a> until it reports back.</Notice>;
  }
  return null;
}
