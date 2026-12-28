// Invoices in FreeAgent (one account per entity) and the FreeAgent profit and loss for an entity.
// Server: server/src/domain/invoices.js, routes under /api/freeagent/.
import { useMemo, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextInput, TextArea, TextButton, IconButton, Picker, RefreshButton } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { navigate } from '../../router.js';
import { api, openAttachment, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { money } from '../fields.js';
import { dayMonth, todayIso } from '../format.js';
import FormModal, { More } from '../components/FormModal.jsx';

const STATUS_TONE = { Draft: 'neutral', Open: 'accent', 'Scheduled To Email': 'accent', Overdue: 'danger', Paid: 'success', 'Zero Value': 'neutral', 'Written-off': 'warning' };

/** FreeAgent connection rows (owner only); null while loading. */
export function useFreeagentStatus() {
  const session = useSession();
  return useLoad(() => (session.isOwner ? api.get('/api/freeagent/status') : Promise.resolve(null)), 'fa-status');
}

/** Pick one connected entity when the switcher is on "all": the selected one wins. */
export function useConnectedEntity(entityId) {
  const status = useFreeagentStatus();
  const { entities } = useSession();
  const connected = (status.data?.connections || []).map((c) => ({ ...c, name: entities.find((e) => e.id === c.entity_id)?.name || c.company_name }));
  const [picked, setPicked] = useState('');
  const id = entityId || picked || connected[0]?.entity_id || '';
  return { status, connected, id, picked, setPicked, isConnected: connected.some((c) => c.entity_id === id) };
}

function NotConnected({ status }) {
  if (status.loading) return <Loading />;
  if (status.error) return <ErrorNotice error={status.error} onRetry={status.reload} />;
  if (!status.data) return <Notice>Only owners can see invoices.</Notice>;
  return <Notice>Connect this entity's FreeAgent account first. <a className="underline" href="#/settings/freeagent">Settings › Finance</a></Notice>;
}

/** Invoices for an entity, or for one property (sent from the owner's FreeAgent account). */
export function InvoicesPanel({ entityId, propertyId = null, propertyName = null }) {
  const fa = useConnectedEntity(entityId);
  const id = entityId || fa.picked || '';
  const list = useLoad(() => (fa.status.data ? api.get('/api/freeagent/invoices', propertyId ? { property_id: propertyId } : { entity_id: id || undefined }) : Promise.resolve([])), `inv:${id}:${propertyId}:${!!fa.status.data}`);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [selected,setSelected] = useState(null);
  const [q, setQ] = useState('');
  if (!fa.status.data) return <NotConnected status={fa.status}/>;
  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    setMsg(null);
    try { await fn(); list.reload(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const sync = () => run('sync', async () => {
    let added = 0;
    for (const account of fa.connected.filter(c=>!id || c.entity_id===id)) {
      const r = await api.post(`/api/freeagent/${account.entity_id}/invoices/sync`, {});
      added += r.added;
    }
    setMsg(`Refreshed · ${added} new`);
  });
  const rows = list.data || [];
  const term = q.trim().toLowerCase();
  const filtered = term
    ? rows.filter((r) => [r.reference, r.contact_name, r.property_name, r.status].some((v) => String(v || '').toLowerCase().includes(term)))
    : rows;
  const owed = rows.filter((r) => !['Draft', 'Paid','Received'].includes(r.status)).reduce((s, r) => s + (Number(r.due_value) || 0), 0);
  return (
    <ListFrame>
      <ListBar first={false}
        search={{ label: 'Search invoices', value: q, onChange: setQ }}
        onClear={() => setQ('')}
        facts={owed ? `${money(owed)} owed` : `${filtered.length} invoices`}
      >
        <div className="flex shrink-0 items-center gap-1.5">
          {!entityId && fa.connected.length > 0 && (
            <Picker aria-label="FreeAgent account" value={id} onChange={(e) => fa.setPicked(e.target.value)} >
              <option value="">All entities</option>
              {fa.connected.map((c) => <option key={c.entity_id} value={c.entity_id}>{c.name}</option>)}
            </Picker>
          )}
          {fa.isConnected && !propertyId && <RefreshButton busy={busy === 'sync'} disabled={!!busy} onClick={sync} />}
          {fa.isConnected && <Button onClick={() => setAdding(true)}>New invoice</Button>}
        </div>
      </ListBar>
      <div className="px-3 empty:hidden sm:px-5">
        <ErrorNotice error={error || list.error} />
        {msg && <Notice tone="success">{msg}</Notice>}
      </div>
      {list.loading ? <div className="p-3 sm:p-5"><Loading /></div> : (
        <ListTable name="invoices" label="Invoices" rows={filtered} onRowClick={setSelected}
          phone={(r) => ({ title: r.contact_name || r.reference || 'Invoice', sub: [dayMonth(r.dated_on), r.status].filter(Boolean).join(' · '), right: money(r.total_value) })}
          empty={<p className="px-3 py-6 text-center text-sm text-muted sm:px-5">{term ? 'No invoices match.' : `No invoices${propertyName ? ' for this property' : ''} yet.`}</p>}
          columns={[
            { key: 'dated_on', label: 'Date', render: (r) => dayMonth(r.dated_on) },
            { key: 'reference', label: 'Ref', render: (r) => r.reference || '—' },
            { key: 'contact_name', label: 'To', render: (r) => <div><div className="font-medium">{r.contact_name || '—'}</div>{!propertyId && r.property_name && <div className="text-xs text-muted">{r.property_name}</div>}</div> },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={STATUS_TONE[r.status] || 'neutral'}>{r.status || '—'}</Tag> },
            { key: 'total_value', label: 'Total', align: 'right', format: 'money', total: 'sum', value: (r) => Number(r.total_value) || 0, render: (r) => money(r.total_value) },
            { key: 'due_value', label: 'Due', align: 'right', format: 'money', value: (r) => (r.status === 'Paid' ? null : Number(r.due_value) || 0), render: (r) => (r.status === 'Paid' ? '—' : money(r.due_value)) },
            { key: 'act', label: '', align: 'right', render: (r) => (
              <span onClick={e=>e.stopPropagation()} className="flex justify-end gap-1 whitespace-nowrap">
                {r.status === 'Draft' && <Button disabled={!!busy} onClick={() => run(r.id, () => api.post(`/api/freeagent/invoices/${r.id}/mark-sent`, {}))}>{busy === r.id ? '…' : 'Mark sent'}</Button>}
                {r.web_url && <a className="px-2 text-sm text-ink underline decoration-edge underline-offset-2" href={r.web_url} target="_blank" rel="noreferrer">Open</a>}
              </span>
            ) },
          ]} />
      )}
      {selected && <Modal open title={selected.reference || 'Invoice details'} onClose={()=>setSelected(null)}>
        <p className="text-sm">{selected.contact_name} · {selected.dated_on} · {selected.status}</p>
        <ul className="my-3 divide-y divide-line text-sm">
          {selected.items?.map((item,i)=><li key={i} className="py-2">
            <strong>{item.description}</strong>
            {selected.source_email_id ? <div>{money(item.price)}</div> : item.item_type!=='Comment' && <div>{item.quantity} × {money(item.price)} · VAT {item.sales_tax_rate || 0}%</div>}
          </li>)}
        </ul>
        {!selected.items?.length && <p>No itemised lines supplied.</p>}
        <p className="mb-3 font-semibold">Total {money(selected.total_value)}</p>
        <ErrorNotice error={error}/>
        <div className="flex flex-wrap gap-2 text-sm text-brand">
          {selected.files?.map(file=><TextButton tone="inherit" key={file.id} onClick={()=>openAttachment(file).catch(setError)}>Open {file.filename}</TextButton>)}
          {selected.source_email_id && <a className="underline" href={'#/email/'+selected.source_email_id}>Source email</a>}
          {selected.source_email_id && !selected.freeagent_url && selected.status === 'Received' && <TextButton tone="inherit" disabled={!!busy} onClick={() => run('statement', async () => {
            const out = await api.post(`/api/email/${selected.source_email_id}/extract-statement`, { attachment_id: selected.source_attachment_id || undefined, replace_invoice: true });
            navigate(out.url.slice(1));
          })}>{busy === 'statement' ? 'Reading…' : 'This is a rent statement'}</TextButton>}
          {selected.web_url && <a className="underline" href={selected.web_url} target="_blank" rel="noreferrer">Open original in FreeAgent</a>}
        </div>
      </Modal>}
      {adding && <InvoiceModal entityId={fa.id} propertyId={propertyId} propertyName={propertyName} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); list.reload(); }} />}
    </ListFrame>
  );
}

const blankLine = () => ({ description: '', quantity: '1', price: '', sales_tax_rate: '' });
const n = (v) => (v === '' || v == null ? 0 : Number(v));

export function InvoiceModal({ entityId, propertyId, propertyName, onClose, onSaved }) {
  const [to, setTo] = useState('freeagent');
  const faContacts = useLoad(() => api.get('/api/freeagent/contacts', { entity_id: entityId }), `fac:${entityId}`);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 1000, fields: 'summary' }), 'contacts-all');
  const [form, setForm] = useState({ freeagent_contact: '', contact_id: '', dated_on: todayIso(), payment_terms_in_days: '30', reference: '', comments: '' });
  const [lines, setLines] = useState([{ ...blankLine(), description: propertyName ? `${propertyName}: ` : '' }]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = useMemo(() => lines.reduce((s, l) => s + n(l.quantity) * n(l.price) * (1 + n(l.sales_tax_rate) / 100), 0), [lines]);
  const who = to === 'freeagent' ? form.freeagent_contact : form.contact_id;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const fac = faContacts.data?.find((c) => c.url === form.freeagent_contact);
      await api.post('/api/freeagent/invoices', {
        ...(propertyId ? { property_id: propertyId } : { entity_id: entityId }),
        ...(to === 'freeagent' ? { freeagent_contact: form.freeagent_contact, contact_name: fac?.name } : { contact_id: form.contact_id }),
        dated_on: form.dated_on, payment_terms_in_days: Number(form.payment_terms_in_days || 0),
        reference: form.reference || undefined, comments: form.comments || undefined,
        items: lines.filter((l) => l.description.trim()).map((l) => ({
          description: l.description.trim(), item_type: 'Services', quantity: n(l.quantity) || 1, price: n(l.price),
          ...(l.sales_tax_rate !== '' ? { sales_tax_rate: n(l.sales_tax_rate) } : {}),
        })),
      });
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal wide title={propertyName ? `New invoice · ${propertyName}` : 'New invoice'} onClose={onClose} save={save} busy={busy} busyLabel="Creating…" saveLabel="Create draft" enter={false} error={error || faContacts.error}
      needs={[!who && 'who it is to', !lines.some((l) => l.description.trim() && l.price !== '') && 'a line with a price']}>
      <div className="flex flex-wrap items-end gap-3">
        <Segmented value={to} onChange={setTo} label="Invoice to" options={[{ value: 'freeagent', label: 'FreeAgent contact' }, { value: 'app', label: 'My contacts' }]} />
        {to === 'freeagent' ? (
          <Select className="min-w-0 w-full sm:min-w-[220px] sm:flex-1" label="To" value={form.freeagent_contact} onChange={(v) => set({ freeagent_contact: v })}
            options={[{ value: '', label: faContacts.loading ? 'Loading…' : 'Choose…' }, ...(faContacts.data || []).map((c) => ({ value: c.url, label: c.email ? `${c.name} (${c.email})` : c.name }))]} />
        ) : (
          <Select className="min-w-0 w-full sm:min-w-[220px] sm:flex-1" label="To" info="Added to FreeAgent if new" value={form.contact_id} onChange={(v) => set({ contact_id: v })}
            options={[{ value: '', label: 'Choose…' }, ...(contacts.data || []).map((c) => ({ value: c.id, label: c.company ? `${c.name} · ${c.company}` : c.name }))]} />
        )}
      </div>
        <div className="space-y-2.5 sm:space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="panel-inset grid grid-cols-[1fr_1.3fr_1fr_auto] items-end gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_70px_100px_70px_auto] sm:border-0 sm:bg-transparent sm:p-0">
              <TextInput className="col-span-full sm:col-span-1" label="Description" aria-label="Description" value={l.description} onChange={(v) => setLine(i, { description: v })} />
              <TextInput label="Qty" aria-label="Quantity" inputMode="decimal" value={l.quantity} onChange={(v) => setLine(i, { quantity: v.replace(/[^0-9.]/g, '') })} />
              <TextInput label="Price (£)" aria-label="Price" inputMode="decimal" value={l.price} onChange={(v) => setLine(i, { price: v.replace(/[^0-9.-]/g, '') })} />
              <TextInput label="VAT %" aria-label="VAT rate" inputMode="decimal" value={l.sales_tax_rate} onChange={(v) => setLine(i, { sales_tax_rate: v.replace(/[^0-9.]/g, '') })} />
              <IconButton icon="close" label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} tone="danger" />
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button onClick={() => setLines((ls) => [...ls, blankLine()])}>Add line</Button>
            <span className="text-sm font-semibold">Total {money(Math.round(total * 100) / 100)}</span>
          </div>
        </div>
      <More name="invoice" hint={`${form.dated_on === todayIso() ? 'Dated today' : 'Date'}, due in ${form.payment_terms_in_days || 0} days`} values={[form.reference, form.comments]}>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Date" type="date" value={form.dated_on} onChange={(v) => set({ dated_on: v })} />
          <TextInput label="Due in (days)" inputMode="numeric" value={form.payment_terms_in_days} onChange={(v) => set({ payment_terms_in_days: v.replace(/[^0-9]/g, '') })} />
          <TextInput label="Reference" info="Blank: FreeAgent numbers it" value={form.reference} onChange={(v) => set({ reference: v })} />
        </div>
        <TextArea label="Notes on the invoice" rows={2} value={form.comments} onChange={(v) => set({ comments: v })} />
      </More>
      <p className="text-xs text-muted">Saved as a draft in FreeAgent. Send it from there, then mark it sent.</p>
    </FormModal>
  );
}

/**
 * Finance > Profit and loss: FreeAgent's own totals beside ours, one row for each account, so any
 * difference is in plain sight. Both should agree once synced.
 */
export function FreeAgentPnl({ entityId, from, to, report, onSynced }) {
  const status = useFreeagentStatus();
  const { entities } = useSession();
  const accounts = (status.data?.connections || []).filter((c) => !entityId || c.entity_id === entityId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const key = `${accounts.map((c) => c.entity_id)}:${from}:${to}`;
  const totals = useLoad(() => Promise.all(accounts.map((c) => api.get('/api/freeagent/pnl', { entity_id: c.entity_id, from, to }).catch((e) => ({ entity_id: c.entity_id, error: e.message })))), `fapnl:${key}`);
  if (!status.data || (!accounts.length && !entityId)) return null;
  if (!accounts.length) return <Notice>This entity isn't connected to FreeAgent. <a className="underline" href="#/settings/freeagent">Connect</a></Notice>;
  const sync = async () => {
    setBusy(true);
    setError(null);
    try {
      const done = await api.post('/api/freeagent/sync-all', {});
      const failed = done.filter((x) => !x.ok);
      if (failed.length) setError(new Error(failed.map((x) => x.error).join('; ')));
      await Promise.all([status.reload(), totals.reload()]);
      onSynced?.();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const rows = accounts.map((c) => {
    const fa = (totals.data || []).find((x) => x.entity_id === c.entity_id);
    const ours = report?.entities.find((e) => e.entity_id === c.entity_id)?.totals;
    const app = ours && { income: ours.income, costs: ours.expenses + ours.financeCosts, profit: ours.profit };
    const known = fa && !fa.error && fa.income != null;
    const gap = known && app ? { income: app.income - fa.income, costs: app.costs - fa.expenses } : null;
    return { id: c.entity_id, name: entities.find((e) => e.id === c.entity_id)?.name || c.company_name, fa, app, known, gap, matches: gap && Math.abs(gap.income) < 1 && Math.abs(gap.costs) < 1, synced: c.last_sync_at, note: c.books_note };
  });
  const pair = (theirs, ours) => <div><div className="font-medium">{theirs == null ? '—' : money(theirs)}</div><div className="text-xs text-muted">{ours == null ? '—' : money(ours)}</div></div>;
  const off = rows.filter((r) => r.gap && !r.matches);
  return (
    <Card padded={false}>
      <TableHeader title="FreeAgent check" subtitle="FreeAgent's total, with NectarOS underneath" info="Both use FreeAgent's own profit and loss for these dates. NectarOS updates its copy when you sync."
        actions={<RefreshButton busy={busy} onClick={sync} />} />
      <div className="px-3 sm:px-4"><ErrorNotice error={error || totals.error} /></div>
      {totals.loading && !totals.data ? <Loading /> : (
        <Table rows={rows} columns={[
          { key: 'name', label: 'Account', render: (r) => <div><div className="font-medium">{r.name}</div>{r.fa?.error && <div className="text-xs text-rose-700">{r.fa.error}</div>}</div> },
          { key: 'income', label: 'Income', align: 'right', render: (r) => pair(r.fa?.income, r.app?.income) },
          { key: 'costs', label: 'Costs', align: 'right', render: (r) => pair(r.fa?.expenses, r.app?.costs) },
          { key: 'profit', label: 'Profit', align: 'right', render: (r) => pair(r.fa?.operating_profit, r.app?.profit) },
          { key: 'match', label: '', render: (r) => (r.gap ? <Tag tone={r.matches ? 'success' : 'warning'}>{r.matches ? 'Matches' : 'Different'}</Tag> : null) },
        ]} />
      )}
      {off.map((r) => (
        <div key={r.id} className="px-3 pb-3 sm:px-4"><Notice tone="warning">
          {r.name}: NectarOS has {money(Math.abs(r.gap.income))} {r.gap.income < 0 ? 'less' : 'more'} income and {money(Math.abs(r.gap.costs))} {r.gap.costs < 0 ? 'less' : 'more'} costs.{' '}
          {r.note || `Last refreshed ${r.synced ? new Date(r.synced).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never'}. Press Refresh to bring them together.`}
        </Notice></div>
      ))}
    </Card>
  );
}

