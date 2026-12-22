// Invoices in FreeAgent (one account per entity) and the FreeAgent profit and loss for an entity.
// Server: server/src/domain/invoices.js, routes under /api/freeagent/.
import { useMemo, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextInput, TextArea, TextButton, IconButton } from '../../components/ui.jsx';
import { api, openAttachment, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { money } from '../fields.js';
import { dayMonth, todayIso } from '../format.js';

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
  return <Notice>Connect this entity's FreeAgent account first. <a className="underline" href="#/settings/freeagent">Settings › FreeAgent</a></Notice>;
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
  const owed = rows.filter((r) => !['Draft', 'Paid','Received'].includes(r.status)).reduce((s, r) => s + (Number(r.due_value) || 0), 0);
  return (
    <Card padded={false}>
      <TableHeader title="Invoices" subtitle={owed ? `${money(owed)} owed` : 'FreeAgent and received invoices'}
        actions={<div className="flex flex-wrap gap-2">
          {!entityId && fa.connected.length > 0 && (
            <select aria-label="FreeAgent account" value={id} onChange={(e) => fa.setPicked(e.target.value)} className="h-8 rounded-md border border-line bg-white px-3 text-sm">
              <option value="">All entities</option>
              {fa.connected.map((c) => <option key={c.entity_id} value={c.entity_id}>{c.name}</option>)}
            </select>
          )}
          {fa.isConnected && !propertyId && <Button size="sm" disabled={!!busy} onClick={sync}>{busy === 'sync' ? 'Refreshing…' : 'Refresh'}</Button>}
          {fa.isConnected && <Button size="sm" variant="primary" onClick={() => setAdding(true)}>New invoice</Button>}
        </div>} />
      <div className="px-3 sm:px-4">
        <ErrorNotice error={error || list.error} />
        {msg && <Notice tone="success">{msg}</Notice>}
      </div>
      {list.loading ? <div className="p-3 sm:p-4"><Loading /></div> : (
        <Table rows={rows} onRowClick={setSelected} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No invoices{propertyName ? ' for this property' : ''} yet.</p>}
          columns={[
            { key: 'dated_on', label: 'Date', render: (r) => dayMonth(r.dated_on) },
            { key: 'reference', label: 'Ref', render: (r) => r.reference || '—' },
            { key: 'contact_name', label: 'To', render: (r) => <div><div className="font-medium">{r.contact_name || '—'}</div>{!propertyId && r.property_name && <div className="text-xs text-muted">{r.property_name}</div>}</div> },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={STATUS_TONE[r.status] || 'neutral'}>{r.status || '—'}</Tag> },
            { key: 'total_value', label: 'Total', align: 'right', render: (r) => money(r.total_value) },
            { key: 'due_value', label: 'Due', align: 'right', render: (r) => (r.status === 'Paid' ? '—' : money(r.due_value)) },
            { key: 'act', label: '', align: 'right', render: (r) => (
              <span onClick={e=>e.stopPropagation()} className="flex justify-end gap-1 whitespace-nowrap">
                {r.status === 'Draft' && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(r.id, () => api.post(`/api/freeagent/invoices/${r.id}/mark-sent`, {}))}>{busy === r.id ? '…' : 'Mark sent'}</Button>}
                {r.web_url && <a className="px-2 text-sm text-brand underline" href={r.web_url} target="_blank" rel="noreferrer">Open</a>}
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
          {selected.web_url && <a className="underline" href={selected.web_url} target="_blank" rel="noreferrer">Open original in FreeAgent</a>}
        </div>
      </Modal>}
      {adding && <InvoiceModal entityId={fa.id} propertyId={propertyId} propertyName={propertyName} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); list.reload(); }} />}
    </Card>
  );
}

const blankLine = () => ({ description: '', quantity: '1', price: '', sales_tax_rate: '' });
const n = (v) => (v === '' || v == null ? 0 : Number(v));

export function InvoiceModal({ entityId, propertyId, propertyName, onClose, onSaved }) {
  const [to, setTo] = useState('freeagent');
  const faContacts = useLoad(() => api.get('/api/freeagent/contacts', { entity_id: entityId }), `fac:${entityId}`);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 1000 }), 'contacts-all');
  const [form, setForm] = useState({ freeagent_contact: '', contact_id: '', dated_on: todayIso(), payment_terms_in_days: '30', reference: '', comments: '' });
  const [lines, setLines] = useState([{ ...blankLine(), description: propertyName ? `${propertyName}: ` : '' }]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = useMemo(() => lines.reduce((s, l) => s + n(l.quantity) * n(l.price) * (1 + n(l.sales_tax_rate) / 100), 0), [lines]);
  const who = to === 'freeagent' ? form.freeagent_contact : form.contact_id;
  const ok = who && lines.some((l) => l.description.trim() && l.price !== '');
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
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open wide title={propertyName ? `New invoice · ${propertyName}` : 'New invoice'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok || busy} onClick={save}>{busy ? 'Creating…' : 'Create draft'}</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error || faContacts.error} />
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
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Date" type="date" value={form.dated_on} onChange={(v) => set({ dated_on: v })} />
          <TextInput label="Due in (days)" inputMode="numeric" value={form.payment_terms_in_days} onChange={(v) => set({ payment_terms_in_days: v.replace(/[^0-9]/g, '') })} />
          <TextInput label="Reference" info="Blank: FreeAgent numbers it" value={form.reference} onChange={(v) => set({ reference: v })} />
        </div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_70px_100px_70px_auto] items-end gap-2">
              <TextInput label={i === 0 ? 'Description' : undefined} aria-label="Description" value={l.description} onChange={(v) => setLine(i, { description: v })} />
              <TextInput label={i === 0 ? 'Qty' : undefined} aria-label="Quantity" inputMode="decimal" value={l.quantity} onChange={(v) => setLine(i, { quantity: v.replace(/[^0-9.]/g, '') })} />
              <TextInput label={i === 0 ? 'Price (£)' : undefined} aria-label="Price" inputMode="decimal" value={l.price} onChange={(v) => setLine(i, { price: v.replace(/[^0-9.-]/g, '') })} />
              <TextInput label={i === 0 ? 'VAT %' : undefined} aria-label="VAT rate" inputMode="decimal" value={l.sales_tax_rate} onChange={(v) => setLine(i, { sales_tax_rate: v.replace(/[^0-9.]/g, '') })} />
              <IconButton icon="close" label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} tone="danger" />
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button size="sm" variant="ghost" onClick={() => setLines((ls) => [...ls, blankLine()])}>Add line</Button>
            <span className="text-sm font-semibold">Total {money(Math.round(total * 100) / 100)}</span>
          </div>
        </div>
        <TextArea label="Notes on the invoice" rows={2} value={form.comments} onChange={(v) => set({ comments: v })} />
        <p className="text-xs text-muted">Saved as a draft in FreeAgent. Send it from there, then mark it sent.</p>
      </div>
    </Modal>
  );
}

/** Finance > Profit and loss: the same period straight from the entity's FreeAgent account. */
export function FreeAgentPnl({ entityId, from, to, report, appProfit = null }) {
  const fa = useConnectedEntity(entityId);
  const pnl = useLoad(() => (fa.isConnected ? api.get('/api/freeagent/pnl', { entity_id: fa.id, from, to }) : Promise.resolve(null)), `fapnl:${fa.id}:${from}:${to}:${fa.isConnected}`);
  if (!fa.status.data || (!fa.isConnected && !entityId && fa.connected.length === 0)) return null;
  if (!fa.isConnected) return <Notice>This entity isn't connected to FreeAgent. <a className="underline" href="#/settings/freeagent">Connect</a></Notice>;
  const p = pnl.data;
  const local = report?.entities.find(e=>e.entity_id===fa.id)?.totals;
  return (
    <Card title="FreeAgent" subtitle={p?.account || 'Profit and loss from your books'}
      actions={<div className="flex gap-2">
        {!entityId && fa.connected.length > 1 && (
          <select aria-label="FreeAgent account" value={fa.id} onChange={(e) => fa.setPicked(e.target.value)} className="h-8 rounded-md border border-line bg-white px-3 text-sm">
            {fa.connected.map((c) => <option key={c.entity_id} value={c.entity_id}>{c.name}</option>)}
          </select>
        )}
        <Button size="sm" onClick={pnl.reload} disabled={pnl.loading}>{pnl.loading ? 'Syncing…' : 'Sync'}</Button>
      </div>}>
      <ErrorNotice error={pnl.error} onRetry={pnl.reload} />
      {pnl.loading && !p ? <Loading /> : p && (
        <div className="grid gap-x-8 sm:grid-cols-2">
          <div>
            <Line label="Income" value={money(p.income)} />
            <Line label="Expenses" value={money(p.expenses)} />
            <Line label="Operating profit" value={money(p.operating_profit)} strong />
          </div>
          <div>
            {p.less.map((x) => <Line key={x.title} label={x.title} value={money(x.total)} />)}
            <Line label="Retained profit" value={money(p.retained_profit)} strong />
            {appProfit != null && p.operating_profit != null && Math.abs(appProfit - p.operating_profit) >= 1 && (
              <p className="mt-2 text-xs text-muted">NectarOS shows {money(appProfit)}; the gap is usually lines not yet in FreeAgent, or costs FreeAgent holds that aren't tied to a property.</p>
            )}
          </div>
        </div>
      )}
      {p && local && <div tabIndex={0} className="group mt-3 rounded-lg bg-paper p-2 text-xs">
        Same account in NectarOS · Income {money(local.income)} · Expenses {money(local.expenses+local.financeCosts)}
        <div className="mt-1 hidden group-hover:block group-focus:block">
          Expenses include {money(local.expenses)} running costs and {money(local.financeCosts)} finance costs.
          FreeAgent less synced entries · Income {money(p.income-local.income)} · Expenses {money(p.expenses-local.expenses-local.financeCosts)}.
          Check sync dates and unexplained bank transactions. FreeAgent can include accruals absent from bank explanations.
        </div>
      </div>}
      {p && <p className="mt-3 text-xs text-muted">{dayMonth(p.from)} to {dayMonth(p.to)} · synced {new Date(p.fetched_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</p>}
    </Card>
  );
}

function Line({ label, value, strong }) {
  return (
    <div className={`flex justify-between border-t border-line py-2 text-sm first:border-t-0 ${strong ? 'font-semibold' : ''}`}>
      <span className={strong ? 'text-ink' : 'text-muted'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
