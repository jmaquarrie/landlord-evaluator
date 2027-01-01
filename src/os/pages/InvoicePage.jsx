// One invoice you send. A draft opens in the editor, with what it will look like beside it, and saves as you type. An issued
// one is shown as it went out, with what to do next: email it, save it, mark it paid, or make it void and copy it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, Chip, FigureRow, IconButton, Notice, Segmented, Select, Stat, TextArea, TextButton, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { addDays, blankLine, invoiceNeeds, invoiceOwed, invoiceState, invoiceTotals, lineNet, longDate, pounds, undoStep } from '../../lib/invoiceDoc.js';
import { usePhone } from '../../lib/phone.js';
import { useKept } from '../../lib/remembered.js';
import { hashQuery, navigate } from '../../router.js';
import { api, fileAt, saveFrom, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import ComposeEmail from '../components/ComposeEmail.jsx';
import FormModal, { More } from '../components/FormModal.jsx';
import InvoicePaper from '../components/InvoicePaper.jsx';
import { SenderModal, nextNumber, useSenders } from '../components/InvoiceSender.jsx';
import { dayMonth, todayIso } from '../format.js';
import { printPdf } from '../printPdf.js';
import { useSession } from '../session.jsx';
import { showToast, toastSaved } from '../toast.js';

const at = (id, more = '') => `/api/invoicing/invoices/${encodeURIComponent(id)}${more}`;

export default function InvoicePage({ id }) {
  return <RequireServer title="Invoice"><Invoice id={id} /></RequireServer>;
}

function Invoice({ id }) {
  const session = useSession();
  const fresh = !id || id === 'new';
  const row = useLoad(() => (fresh || !session.isOwner ? Promise.resolve(null) : api.get(at(id))), `invoice:${id}:${session.isOwner}`);
  const senders = useSenders();
  // Set by the window that issued it, so the next step follows by itself.
  const [then, setThen] = useState(null);
  if (!session.isOwner) return <Notice>Only owners can see invoices.</Notice>;
  if (row.error || senders.error) return <ErrorNotice error={row.error || senders.error} onRetry={() => { row.reload(); senders.reload(); }} />;
  if (!senders.data || (!fresh && !row.data && row.loading)) return <Loading />;
  if (row.data && row.data.status !== 'draft') return <Issued invoice={row.data} setInvoice={row.setData} then={then} />;
  return <Editor start={row.data} senders={senders} onIssued={(invoice, next) => { setThen(next); row.setData(invoice); }} />;
}

// ---------------------------------------------------------------- Editor

const blank = () => {
  const q = hashQuery();
  return { sender_id: '', number: '', to_name: '', to_address: '', to_email: '', contact_id: null, company_id: null, to_entity_id: null, property_id: q.property || null, dated_on: todayIso(), supplied_on: null, terms_days: '', lines: [blankLine()], message: '' };
};
const keyOf = (s) => s.id || `${s.kind}:${s.entity_id || s.person_id}`;

function Editor({ start, senders, onIssued }) {
  const phone = usePhone();
  const [form, setForm] = useState(() => (start ? { ...start, number: start.number || '', message: start.message || '', to_email: start.to_email || '', terms_days: String(start.terms_days), lines: start.lines.length ? start.lines : [blankLine()] } : blank()));
  const people = useLoad(() => api.get('/api/invoicing/recipients'), 'invoice-recipients');
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const properties = useLoad(() => api.get('/api/properties', { sort: 'name' }), 'all-properties');
  const [setup, setSetup] = useState(null);
  const [issuing, setIssuing] = useState(false);
  const [show, setShow] = useState('edit');
  const id = useRef(start?.id || null);
  const [state, setState] = useState(start ? 'Saved' : '');
  const [error, setError] = useState(null);

  const sender = senders.data.find((s) => s.id && s.id === form.sender_id) || null;
  const { lines: usual = [], vatRates = [20, 5, 0] } = settings.data?.invoices || {};
  const vat = Boolean(sender?.vat_registered);
  const rate = String(vatRates[0] ?? 20);

  // ----- Saving. One at a time, always with the latest, and never before something has been typed.
  const latest = useRef(form);
  latest.current = form;
  const changed = useRef(false);
  const saving = useRef(null);
  const flush = useCallback(async () => {
    while (saving.current) await saving.current.catch(() => {});
    if (!changed.current || !latest.current.sender_id) return id.current;
    changed.current = false;
    setState('Saving…');
    const f = latest.current;
    const body = { ...f, terms_days: Number(f.terms_days || 0) };
    saving.current = id.current ? api.put(at(id.current), body) : api.post('/api/invoicing/invoices', body);
    try {
      const saved = await saving.current;
      if (!id.current) {
        id.current = saved.id;
        // The address of the draft, without loading the page again under your fingers.
        if (/^#\/invoice\/new/.test(window.location.hash)) window.history.replaceState(null, '', `#/invoice/${encodeURIComponent(saved.id)}`);
      }
      setError(null);
      setState(changed.current ? 'Saving…' : 'Saved');
    } catch (e) {
      changed.current = true;
      setState('Not saved');
      setError(e);
      throw e;
    } finally { saving.current = null; }
    return id.current;
  }, []);
  const timer = useRef(null);
  const set = (patch) => {
    changed.current = true;
    setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush().catch(() => {}), 900);
  };
  // Leaving the page saves what the timer hadn't got to.
  useEffect(() => () => { clearTimeout(timer.current); flush().catch(() => {}); }, [flush]);

  const use = (s) => set((f) => ({ sender_id: s.id, terms_days: f.terms_days === '' || f.terms_days === String(sender?.terms_days) ? String(s.terms_days) : f.terms_days, number: '' }));
  const pickSender = (key) => {
    const s = senders.data.find((x) => keyOf(x) === key);
    if (!s) return;
    if (s.id) use(s); else setSetup(s);
  };
  // Opened from an owner, or with only one sender set up: it is from them.
  useEffect(() => {
    if (start || form.sender_id) return;
    const { entity } = hashQuery();
    const ready = senders.data.filter((s) => s.id);
    const only = entity ? senders.data.find((s) => s.entity_id === entity) : ready.length === 1 ? ready[0] : null;
    if (only?.id) setForm((f) => ({ ...f, sender_id: only.id, terms_days: String(only.terms_days) }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const typeName = (name) => {
    const known = (people.data || []).find((p) => p.label === name);
    if (!known) { set({ to_name: name }); return; }
    set((f) => ({ to_name: known.name, to_address: known.address || f.to_address, to_email: known.email || f.to_email, contact_id: known.contact_id || null, company_id: known.company_id || null, to_entity_id: known.to_entity_id || null }));
  };
  const setLine = (i, patch) => set((f) => ({ lines: f.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }));
  const addLine = (description = '') => set((f) => {
    const empty = f.lines.findIndex((l) => !l.description && !l.price);
    const line = { ...blankLine(), description };
    return { lines: description && empty >= 0 ? f.lines.map((l, i) => (i === empty ? { ...l, description } : l)) : [...f.lines, line] };
  });
  const invoice = { ...form, lines: vat ? form.lines.map((l) => ({ ...l, vat_rate: l.vat_rate ?? rate })) : form.lines, due_on: form.dated_on ? addDays(form.dated_on, form.terms_days || 0) : null };
  // The rate shown on a new line is the rate saved.
  useEffect(() => { if (vat && settings.data && form.lines.some((l) => l.vat_rate === undefined)) set((f) => ({ lines: f.lines.map((l) => ({ ...l, vat_rate: l.vat_rate ?? rate })) })); }); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = invoiceTotals(invoice.lines, vat);
  const number = form.number || nextNumber(sender);
  const issue = async () => { try { await flush(); setIssuing(true); } catch { /* shown on the page */ } };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete this draft?', message: 'It has no number yet, so nothing else changes.', confirmLabel: 'Delete', danger: true }))) return;
    clearTimeout(timer.current);
    changed.current = false;
    await saving.current?.catch(() => {});
    try { if (id.current) await api.delete(at(id.current)); navigate('/finance/invoices'); } catch (e) { setError(e); }
  };

  const fields = (
    <div className="min-w-0 space-y-3">
      <Card>
        <div className="space-y-3">
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <Select label="From" value={sender ? sender.id : ''} onChange={pickSender}
              options={[{ value: '', label: 'Choose…' }, ...senders.data.map((s) => ({ value: keyOf(s), group: s.kind === 'person' ? 'People' : 'Owners', label: s.id ? s.name : `${s.name} (set up)` }))]} />
            <TextInput label="Number" info="The next one is used unless you type your own" placeholder={nextNumber(sender) || 'Automatic'} value={form.number} onChange={(v) => set({ number: v })} />
          </div>
          {sender && <TextButton onClick={() => setSetup(sender)}>Edit {sender.name}’s details</TextButton>}
        </div>
      </Card>
      <Card>
        <div className="space-y-3">
          <TextInput label="To" list="invoice-to" autoComplete="off" placeholder="Type or choose a name" value={form.to_name} onChange={typeName} />
          <datalist id="invoice-to">{(people.data || []).map((p) => <option key={p.key} value={p.label}>{p.group}</option>)}</datalist>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextArea label="Their address" rows={3} value={form.to_address} onChange={(v) => set({ to_address: v })} />
            <TextInput label="Their email" type="email" value={form.to_email} onChange={(v) => set({ to_email: v })} />
          </div>
        </div>
      </Card>
      <Card>
        <div className="space-y-3">
          {form.lines.map((l, i) => (
            <div key={i} className={cx('grid grid-cols-[4rem_minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 border-line max-sm:border-b max-sm:pb-3', vat ? 'sm:grid-cols-[minmax(0,1fr)_4rem_6rem_5rem_5.5rem_auto]' : 'sm:grid-cols-[minmax(0,1fr)_4rem_6rem_5.5rem_auto]')}>
              <TextInput className="max-sm:col-span-full" label="Description" value={l.description} onChange={(v) => setLine(i, { description: v })} />
              <TextInput label="Qty" inputMode="decimal" value={l.quantity} onChange={(v) => setLine(i, { quantity: v.replace(/[^\d.]/g, '') })} />
              <TextInput label="Price (£)" inputMode="decimal" value={l.price} onChange={(v) => setLine(i, { price: v.replace(/[^\d.-]/g, '') })} />
              {vat && <Select className="max-sm:order-last max-sm:col-span-2" label="VAT" value={l.vat_rate ?? rate} onChange={(v) => setLine(i, { vat_rate: v })}
                options={[...new Set([...vatRates.map(String), String(l.vat_rate ?? rate)])].map((v) => ({ value: v, label: `${v}%` }))} />}
              <div className="flex h-9 items-center justify-end truncate text-sm tabular-nums text-ink sm:h-7">{pounds(lineNet(l))}</div>
              <IconButton icon="bin" label={`Remove line ${i + 1}`} disabled={form.lines.length === 1} onClick={() => set((f) => ({ lines: f.lines.filter((_, n) => n !== i) }))} />
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => addLine()}>Add line</Button>
            {usual.map((u) => <Chip key={u.description} onClick={() => addLine(u.description)}>{u.description}</Chip>)}
            <span className="ml-auto text-sm font-semibold tabular-nums text-ink">{vat && <span className="mr-3 font-normal text-muted">VAT {pounds(totals.vat)}</span>}Total {pounds(totals.total)}</span>
          </div>
        </div>
      </Card>
      <Card>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <TextInput label="Invoice date" type="date" value={form.dated_on} onChange={(v) => set({ dated_on: v || todayIso() })} />
            <TextInput label="Days to pay" inputMode="numeric" value={form.terms_days} hint={invoice.due_on ? `Due ${dayMonth(invoice.due_on)}` : undefined} onChange={(v) => set({ terms_days: v.replace(/\D/g, '').slice(0, 3) })} />
            <TextInput className="max-sm:col-span-full" label="Date of work" info="Leave blank when it is the invoice date" type="date" value={form.supplied_on || ''} onChange={(v) => set({ supplied_on: v || null })} />
          </div>
          {!form.series_id && <Select label="Repeat after issue" value={String(form.repeat_months || 0)} onChange={v=>set({repeat_months:Number(v)})}
            options={['Never','Monthly','Quarterly','Annually'].map((label,i)=>({label,value:String([0,1,3,12][i])}))} />}
          {!!form.repeat_months && <p className="text-sm text-muted">Each repeat creates a draft for review in Priorities. Nothing is sent automatically.</p>}
          <TextArea label="Purpose for this invoice" rows={2} hint="Private note. Never printed." value={form.purpose || ''} onChange={purpose=>set({purpose})} />
          <TextArea label="How to pay" rows={3} hint="Leave blank to use the sender’s bank details. This replaces them on this invoice only." value={form.pay_note || ''} onChange={pay_note=>set({pay_note})} />
          <More name="invoice-more" label="Message and property" values={[form.message, form.property_id]} startOpen={Boolean(form.property_id)}>
            <TextArea label="Message on the invoice" rows={2} value={form.message} onChange={(v) => set({ message: v })} />
            <Select label="Property the work was at" info="For your records. It isn’t printed." value={form.property_id || ''} onChange={(v) => set({ property_id: v || null })}
              options={[{ value: '', label: 'None' }, ...(properties.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
          </More>
        </div>
      </Card>
    </div>
  );
  return (
    <>
      <PageHeader title={start || id.current ? `Draft${form.to_name ? ` to ${form.to_name}` : ' invoice'}` : 'New invoice'}
        actions={<span role="status" className="text-xs text-muted">{state}</span>} menu={[{ label: 'Delete draft', icon: 'bin', danger: true, onClick: remove }]} main={{ label: 'Issue', onClick: issue, disabled: !sender }} />
      <div className="space-y-3">
        <ErrorNotice error={error} />
        {phone && <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'edit', label: 'Edit' }, { value: 'preview', label: 'Preview' }]} />}
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className={cx('min-w-0', phone && show !== 'edit' && 'hidden')}>{fields}</div>
          <div className={cx('min-w-0 lg:sticky lg:top-16', phone && show !== 'preview' && 'hidden')}><InvoicePaper invoice={invoice} sender={sender} number={number} /></div>
        </div>
      </div>
      {setup && <SenderModal sender={setup} onClose={() => setSetup(null)} onSaved={(s) => { setSetup(null); senders.setData((list) => list.map((x) => (keyOf(x) === keyOf(setup) ? s : x))); if (s.id !== form.sender_id) use(s); }} />}
      {issuing && <IssueWindow id={id.current} invoice={invoice} sender={sender} number={number} total={totals.total} onClose={() => setIssuing(false)} onIssued={onIssued} />}
    </>
  );
}

function IssueWindow({ id, invoice, sender, number, total, onClose, onIssued }) {
  const [keep, setKeep] = useKept('invoice-issue', { pdf: true, email: true });
  const [freeagent, setFreeagent] = useState(Boolean(sender.freeagent_entity_id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const needs = invoiceNeeds(invoice, sender);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const issued = await api.post(at(id, '/issue'), { freeagent });
      showToast(`${issued.number} issued`);
      if (keep.pdf) await saveFrom(at(id, '/pdf')).catch((e) => showToast(e.message));
      onIssued(issued, keep.email ? 'email' : null);
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <FormModal title={`Issue ${number}`} onClose={onClose} save={go} saveLabel="Issue" busyLabel="Issuing…" busy={busy} enter={false} dirty={false} error={error} needs={needs}>
      <p className="text-sm text-ink">{pounds(total)} to {invoice.to_name || '…'}, from {sender.name}. Due {longDate(invoice.due_on)}.</p>
      <p className="text-xs text-muted">Once issued it can’t be changed. To correct it, make it void and copy it.</p>
      <div className="space-y-2.5">
        <Toggle label="Save the PDF to this device" hint="A copy is always kept here" checked={keep.pdf} onChange={(pdf) => setKeep({ ...keep, pdf })} />
        <Toggle label="Write an email with it attached" checked={keep.email} onChange={(email) => setKeep({ ...keep, email })} />
        {sender.freeagent_entity_id && <Toggle label="Add it to FreeAgent" hint="As a draft with the same number" checked={freeagent} onChange={setFreeagent} />}
      </div>
    </FormModal>
  );
}

// ---------------------------------------------------------------- After it is issued

// What FreeAgent allows depends on how far its copy has got (undoStep).
const UNDO = {
  delete: { label: 'Delete the draft in FreeAgent' },
  cancel: { label: 'Cancel it in FreeAgent' },
  draft: { label: 'Put it back to a draft in FreeAgent', hint: 'FreeAgent only cancels an invoice after its due date' },
};

function VoidWindow({ invoice: v, onClose, onDone }) {
  const step = v.freeagent_status && !v.freeagent_removed ? undoStep({ status: v.freeagent_status, due_on: v.due_on, paid_value: v.freeagent_paid }, todayIso()) : null;
  const [reason, setReason] = useState('');
  const [there, setThere] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try { onDone(await api.post(at(v.id, '/void'), { reason, freeagent: there ? step : null })); } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <FormModal title={`Make ${v.number} void?`} onClose={onClose} save={go} saveLabel="Make void" busyLabel="Making void…" busy={busy} dirty={false} error={error}>
      <p className="text-sm text-ink">Its number is not used again.</p>
      <TextInput label="Why" value={reason} onChange={setReason} />
      {step && <Toggle label={UNDO[step].label} hint={UNDO[step].hint} checked={there} onChange={setThere} />}
    </FormModal>
  );
}

function MarkPaidModal({ invoice: v, onClose, onSaved }) {
  const [paidOn, setPaidOn] = useState(todayIso());
  const [txId, setTxId] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const txs = useLoad(() => api.get('/api/freeagent/transactions', { direction: 'in' }), 'mark-paid-txs');
  const term = q.trim().toLowerCase();
  const filtered = (txs.data || []).filter((t) => {
    if (!term) return true;
    return [t.description, t.account_name, t.entity_name, t.dated_on, String(t.amount)].filter(Boolean).join(' ').toLowerCase().includes(term);
  }).slice(0, 60);
  const picked = (txs.data || []).find((t) => t.id === txId) || null;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.post(at(v.id, '/paid'), { paid_on: paidOn, bank_transaction_id: txId || null });
      onSaved(next);
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <FormModal title={`Mark ${v.number} paid`} onClose={onClose} save={save} saveLabel="Mark paid" busyLabel="Saving…" busy={busy} dirty={false} error={error || txs.error} needs={!paidOn && 'a date'}>
      <TextInput label="Date paid" type="date" value={paidOn} onChange={setPaidOn} />
      <div className="space-y-1.5">
        <TextInput label="Match bank transaction" type="search" placeholder="Search amount, description, account or entity…" value={q} onChange={setQ} />
        <div className="max-h-52 overflow-y-auto rounded-lg border border-line bg-surface divide-y divide-line">
          <button
            type="button"
            onClick={() => setTxId('')}
            className={cx('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-paper', !txId && 'bg-brand-soft/60 font-medium text-ink')}
          >
            <span>No transaction linked (date only)</span>
          </button>
          {txs.loading ? (
            <p className="px-3 py-2 text-xs text-muted">Loading FreeAgent transactions…</p>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted">No matching incoming bank transactions.</p>
          ) : filtered.map((t) => {
            const active = txId === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => { setTxId(t.id); if (t.dated_on) setPaidOn(String(t.dated_on).slice(0, 10)); }}
                className={cx('flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-paper', active && 'bg-brand-soft/60 text-ink')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{t.description || 'Bank transaction'}</span>
                  <span className="block truncate text-muted">{[t.account_name, t.entity_name, t.dated_on ? dayMonth(t.dated_on) : null].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-emerald-700">{pounds(t.amount)}</span>
              </button>
            );
          })}
        </div>
        {picked && <p className="text-xs text-muted">Linked: {picked.description || 'Transaction'} · {pounds(picked.amount)} ({picked.account_name})</p>}
      </div>
    </FormModal>
  );
}

function Issued({ invoice: v, setInvoice, then }) {
  const [emailing, setEmailing] = useState(then === 'email');
  const senders = useSenders();
  const accounts = (senders.data?.find(s=>s.id===v.sender_id)?.accounts || []).filter(a=>!v.target_account || v.target_account===a.id);
  const [account,setAccount] = useState(null);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const run = async (what, work) => {
    setBusy(what);
    setError(null);
    try { return await work(); } catch (e) { setError(e); return null; } finally { setBusy(null); }
  };
  const post = (what, body = {}) => run(what, async () => { const next = await api.post(at(v.id, `/${what}`), body); setInvoice(next); toastSaved(); return next; });
  const paid = () => setPaying(true);
  const [voiding, setVoiding] = useState(false);
  const undo = () => post('freeagent-undo', { expect: v.freeagent_undo });
  const copy = () => run('copy', async () => navigate(`/invoice/${(await api.post(at(v.id, '/copy'), {})).id}`));
  const revise = () => run('revise', async () => navigate(`/invoice/${(await api.post(at(v.id, '/revise'), {})).id}`));
  const markSent = () => run('sent', async () => { await api.post(`/api/freeagent/invoices/${v.freeagent_invoice_id}/mark-sent`, {}); setInvoice(await api.get(at(v.id))); toastSaved(); });
  const print = () => run('print', async () => { const { blob, name } = await fileAt(at(v.id, '/pdf')); await printPdf(blob, name); });
  const { word, tone } = invoiceState(v, todayIso());
  const live = ['issued', 'paid'].includes(v.status);
  const inBooks = Boolean(v.freeagent_invoice_id) && !v.freeagent_removed;
  const owed = invoiceOwed(v);
  const open = v.status === 'issued' && owed > 0; // written off in FreeAgent is not waiting for money
  const byHand = open && !inBooks;
  const first = String(v.to_name).split(' ')[0];
  return (
    <>
      <PageHeader title={v.number} main={byHand ? { label: 'Mark paid', onClick: paid, disabled: !!busy } : undefined}
        actions={<>
          {v.status === 'issued' && <Button disabled={!!busy} onClick={async () => {
            if (await confirmDialog({ title: 'Void this invoice and edit a copy?', message: 'Continuing will void invoice ' + v.number + '. You can edit the new draft and issue a replacement PDF.', confirmLabel: 'Void and edit', danger: true })) revise();
          }}>{busy === 'revise' ? 'Creating…' : 'Edit'}</Button>}
          <Button disabled={!!busy} onClick={() => run('pdf', () => saveFrom(at(v.id, '/pdf')))}>{busy === 'pdf' ? 'Saving…' : 'Save PDF'}</Button>
          {live && <Button disabled={!!busy} onClick={() => setEmailing(true)}>Email</Button>}
        </>}
        menu={[
          { label: 'Print', icon: 'print', onClick: print },
          v.status === 'paid' && { label: 'Edit (new version)', icon: 'edit', disabled: true, hint: 'Mark unpaid first to edit' },
          { label: 'Copy to a new invoice', icon: 'copy', onClick: copy },
          v.status === 'issued' && !inBooks && !v.freeagent_removed && {label:'Send to FreeAgent', disabled:!!busy || !accounts.length, hint:accounts.length ? undefined : 'Connect an account for this sender first', onClick:()=>setAccount(accounts[0].id)},
          v.next_repeat && live && {label:'Stop repeating',onClick:async()=>{if(await confirmDialog({title:'Stop future drafts?',message:'Existing invoices stay unchanged.',confirmLabel:'Stop repeating'})) post('stop-repeat');}},
          live && inBooks && v.freeagent_status === 'Draft' && { label: 'Mark as sent in FreeAgent', icon: 'check', disabled: !!busy, onClick: markSent },
          v.freeagent_link && { label: 'Open in FreeAgent', icon: 'external', onClick: () => window.open(v.freeagent_link, '_blank', 'noopener') },
          v.status === 'paid' && !inBooks && { label: 'Mark unpaid', icon: 'undo', onClick: () => post('unpaid') },
          v.status === 'issued' && { label: 'Make void', icon: 'ban', danger: true, onClick: () => setVoiding(true) },
        ]} />
      <div className="space-y-3">
        {account && <FormModal title="Send a draft to FreeAgent" onClose={()=>setAccount(null)} busy={!!busy} error={error} dirty={false} saveLabel="Send draft" save={async()=>{if(await post('freeagent',{accountId:account})) setAccount(null);}}>
          <Select label="Account" value={account} onChange={setAccount} options={accounts.map(a=>({value:a.id,label:a.name}))}/>
        </FormModal>}
        {v.next_repeat && live && <Notice>Next draft due {longDate(v.next_repeat)}</Notice>}
        <ErrorNotice error={error} />
        {v.freeagent_error && v.status === 'issued' && !inBooks && (
          <Notice tone="warning">It isn’t in FreeAgent. {v.freeagent_error}{' '}<TextButton disabled={!!busy} onClick={() => post('freeagent')}>{busy === 'freeagent' ? 'Trying…' : 'Try again'}</TextButton></Notice>
        )}
        {v.status === 'issued' && v.freeagent_removed && (
          <Notice tone="warning">This invoice has been deleted in FreeAgent. Add it again, mark it paid yourself, or make it void.{' '}{v.freeagent_entity_id && <TextButton disabled={!!busy} onClick={() => post('freeagent')}>{busy === 'freeagent' ? 'Adding…' : 'Add it again'}</TextButton>}</Notice>
        )}
        {live && v.freeagent_differs?.length > 0 && (
          <Notice tone="warning">
            <p>FreeAgent’s copy has been changed. The invoice you issued is still as it was.</p>
            <ul className="mt-1">{v.freeagent_differs.map((d) => <li key={d.what}>{d.what === 'lines' ? 'The lines are different' : `${d.what[0].toUpperCase()}${d.what.slice(1)}: ${d.there || 'none'} there, ${d.here} here`}</li>)}</ul>
          </Notice>
        )}
        {v.freeagent_undo && (
          <Notice tone="warning">{v.freeagent_error ? `${v.freeagent_error} ` : ''}It is still in FreeAgent.{' '}<TextButton disabled={!!busy} onClick={undo}>{busy === 'freeagent-undo' ? 'Asking FreeAgent…' : UNDO[v.freeagent_undo].label}</TextButton></Notice>
        )}
        <FigureRow label="Invoice">
          <Stat label="Status" value={word} tone={tone === 'accent' ? 'neutral' : tone} hint={v.status === 'paid' ? [`On ${dayMonth(v.paid_on)}`, v.bank_account_name || v.bank_transaction_description].filter(Boolean).join(' · ') : v.status === 'void' ? v.void_reason : owed ? `Due ${dayMonth(v.due_on)}` : v.written_off_on ? `On ${dayMonth(v.written_off_on)}` : undefined} />
          <Stat label="Total" value={pounds(v.total)} hint={open && owed < Number(v.total) ? `${pounds(Number(v.total) - owed)} paid, ${pounds(owed)} left` : Number(v.vat) ? `VAT ${pounds(v.vat)}` : undefined} />
          <Stat label="From" value={v.sender.name} hint={`To ${v.to_name}`} />
          <Stat label="FreeAgent" value={v.freeagent_removed ? 'Deleted' : v.freeagent_status || (v.freeagent_error ? 'Not added' : v.freeagent_entity_id ? 'Not sent' : 'Off')} hint={v.freeagent_status === 'Draft' ? 'Mark it as sent when it has gone' : v.property_name || undefined} />
        </FigureRow>
        <div className="mx-auto max-w-3xl"><InvoicePaper invoice={v} sender={v.sender} /></div>
      </div>
      {paying && <MarkPaidModal invoice={v} onClose={() => setPaying(false)} onSaved={(next) => { setPaying(false); setInvoice(next); toastSaved(); }} />}
      {voiding && <VoidWindow invoice={v} onClose={() => setVoiding(false)} onDone={(next) => { setVoiding(false); setInvoice(next); toastSaved(); }} />}
      {emailing && <ComposeEmail name={v.to_name} email={v.to_email || ''} contactId={null} invoice={v} close={() => setEmailing(false)}
        startSubject={`Invoice ${v.number} from ${v.sender.name}`}
        startBody={`Hi ${first},\n\nPlease find attached invoice ${v.number} for ${pounds(v.total)}, due by ${longDate(v.due_on)}.\n\nThank you`} />}
    </>
  );
}
