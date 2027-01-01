// Finance › Invoices: what you sent, whoever it was from, beside FreeAgent's own list. And FreeAgent's profit and loss.
// Server: server/src/domain/salesInvoices.js and invoices.js.
import { useState } from 'react';
import { safeUrl } from '../../lib/safeUrl.js';
import { Button, Card, FigureRow, Modal, Notice, RefreshButton, Stat, Tag, TextButton } from '../../components/ui.jsx';
import { invoiceOwed, invoiceState, pounds, taxYearStart } from '../../lib/invoiceDoc.js';
import { showToast } from '../toast.js';
import { navigate } from '../../router.js';
import { api, openAttachment, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader, Table, TableHeader } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { money } from '../fields.js';
import { dayMonth, todayIso } from '../format.js';

const sum = (rows, key) => rows.reduce((t, r) => t + (r[key] || 0), 0);
const count = (rows) => `${rows.length} invoice${rows.length === 1 ? '' : 's'}`;
const STATUS_TONE = { Draft: 'neutral', Open: 'accent', 'Scheduled To Email': 'accent', Overdue: 'danger', Paid: 'success', 'Zero Value': 'neutral', 'Written-off': 'warning' };

/** FreeAgent connection rows (owner only); null while loading. */
export function useFreeagentStatus() {
  const session = useSession();
  return useLoad(() => (session.isOwner ? api.get('/api/freeagent/status') : Promise.resolve(null)), 'fa-status');
}

// FreeAgent's own words, except where they leave out that some is paid, or that the invoice has gone.
const stateThere = (r) => {
  if (r.removed_at) return { word: 'Deleted', tone: 'neutral' };
  if (r.status === 'Open' && Number(r.paid_value) > 0) return { word: 'Part paid', tone: 'accent' };
  return { word: String(r.status || '—').replace('ritten-off', 'ritten off'), tone: STATUS_TONE[r.status] || 'neutral' };
};
const partLeft = (r) => r.owed > 0 && r.owed < r.amount && `${pounds(r.owed)} left`;
const listed = (r) => (r.sender_id
  ? { ...r, ours: true, to: r.to_name, amount: Number(r.total) || 0, owed: invoiceOwed(r), ...invoiceState(r, todayIso()) }
  : { ...r, to: r.contact_name, number: r.reference, amount: Number(r.total_value) || 0, owed: r.removed_at || ['Draft', 'Paid', 'Overpaid', 'Refunded', 'Received', 'Written-off', 'Part written-off', 'Zero Value'].includes(r.status) ? 0 : Number(r.due_value) || 0, ...stateThere(r) });
/** One of ours: how its copy in FreeAgent stands. */
const inFreeagent = (r) => {
  if (r.status === 'void') return r.freeagent_undo ? <Tag tone="warning">Still there</Tag> : '—';
  if (r.freeagent_removed) return <Tag tone="warning">Deleted there</Tag>;
  if (!r.freeagent_status) return r.freeagent_error ? <Tag tone="danger">Not added</Tag> : '—';
  if (r.freeagent_differs.length) return <Tag tone="warning">Different</Tag>;
  return <Tag tone={r.freeagent_status === 'Draft' ? 'neutral' : 'success'}>{r.freeagent_status === 'Draft' ? 'Draft' : 'Yes'}</Tag>;
};
const STATES = ['Draft', 'Owed', 'Part paid', 'Overdue', 'Paid', 'Written off', 'Void'];

/** Invoices you sent and FreeAgent's own, under whoever they are from. For one owner's books, or about one property. */
export function InvoicesPanel({ entityId, propertyId = null, propertyName = null, kind = null }) {
  const session = useSession();
  const status = useFreeagentStatus();
  const connections = (status.data?.connections || []).filter((c) => !entityId || c.entity_id === entityId);
  const about = propertyId ? { property_id: propertyId } : { entity_id: entityId || undefined };
  const list = useLoad(async () => {
    if (!session.isOwner) return [];
    const [sales, mirrored] = await Promise.all([api.get('/api/invoicing/invoices', about), api.get('/api/freeagent/invoices', { ...about, limit: 1000 })]);
    return [...sales, ...mirrored.filter((r) => !r.sales_invoice_id)].map(listed).sort((a, b) => String(b.dated_on).localeCompare(String(a.dated_on)));
  }, `invoices:${entityId}:${propertyId}:${session.isOwner}`);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [q, setQ] = useState('');
  const [voids, setVoids] = useState('hide');
  const [state, setState] = useState('');
  if (!session.isOwner) return <Notice>Only owners can see invoices.</Notice>;
  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try { await fn(); list.reload(); return true; } catch (e) { setError(e); return false; } finally { setBusy(null); }
  };
  const sync = () => run('sync', async () => {
    let added = 0;
    for (const c of connections) added += (await api.post(`/api/freeagent/${c.entity_id}/invoices/sync`, {})).added;
    showToast(added ? `${added} new from FreeAgent` : 'Up to date with FreeAgent');
  });
  const rows = (list.data || []).filter(r => !kind || (kind === 'bills') === (r.status === 'Received'));
  const term = q.trim().toLowerCase();
  const filtered = rows.filter((r) => (voids === 'show' || state === 'Void' || r.word !== 'Void') && (!state || r.word === state || (state === 'Owed' && r.owed > 0)) && (!term || [r.number, r.to, r.property_name, r.word, r.sender_name].some((v) => String(v || '').toLowerCase().includes(term))));
  const entityName = (id) => session.entities.find((e) => e.id === id)?.name;
  const senderOf = new Map(rows.filter((r) => r.ours && r.sender_entity_id).map((r) => [r.sender_entity_id, r.sender_id]));
  const groups = new Map();
  for (const r of filtered) {
    const bill = !r.ours && r.status === 'Received';
    const id = r.sender_id || (bill ? 'bills' : senderOf.get(r.entity_id) || r.entity_id);
    if (!groups.has(id)) groups.set(id, { id, name: r.sender_name || (bill ? 'Bills you received' : entityName(r.entity_id) || 'FreeAgent'), last: bill, rows: [] });
    if (r.sender_name) groups.get(id).name = r.sender_name;
    groups.get(id).rows.push(r);
  }
  const parts = [...groups.values()].sort((a, b) => a.last - b.last || a.name.localeCompare(b.name)).map((g) => ({ ...g, head: (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3"><span className="truncate text-sm font-semibold text-ink">{g.name}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted">{g.last ? `${g.rows.length}` : `${pounds(sum(g.rows, 'owed'))} owed`}</span></span>
  ) }));
  const sent = rows.filter((r) => r.status !== 'Received');
  const overdue = sent.filter((r) => r.word === 'Overdue');
  const taxYear = taxYearStart(todayIso());
  const paid = sent.filter((r) => r.word === 'Paid' && (r.paid_on || r.dated_on) >= taxYear);
  const drafts = sent.filter((r) => r.word === 'Draft');
  const create = `#/invoice/new${propertyId ? `?property=${encodeURIComponent(propertyId)}` : entityId ? `?entity=${encodeURIComponent(entityId)}` : ''}`;
  const open = (r) => (r.ours ? navigate(`/invoice/${encodeURIComponent(r.id)}`) : setSelected(r));
  return (
    <ListFrame>
      {!propertyId && <PageHeader title="Invoices" main={{ label: 'New invoice', href: create }} menu={[{ label: 'Invoice settings', icon: 'settings', onClick: () => navigate('/settings/finance') }, connections.length > 0 && { label: busy === 'sync' ? 'Refreshing…' : 'Refresh from FreeAgent', icon: 'refresh', disabled: !!busy, onClick: sync }]} />}
      {!propertyId && sent.length > 0 && (
        <FigureRow strip label="Invoice figures">
          <Stat label="Owed" value={pounds(sum(sent, 'owed'))} hint={count(sent.filter((r) => r.owed > 0))} onClick={() => setState(state === 'Owed' ? '' : 'Owed')} />
          <Stat label="Overdue" value={pounds(sum(overdue, 'owed'))} hint={count(overdue)} tone={overdue.length ? 'danger' : 'neutral'} onClick={() => setState(state === 'Overdue' ? '' : 'Overdue')} />
          <Stat label="Paid this tax year" value={pounds(sum(paid, 'amount'))} hint={count(paid)} onClick={() => setState(state === 'Paid' ? '' : 'Paid')} />
          <Stat label="Drafts" value={drafts.length} hint={drafts.length ? pounds(sum(drafts, 'amount')) : 'None'} onClick={() => setState(state === 'Draft' ? '' : 'Draft')} />
        </FigureRow>
      )}
      <ListBar first={Boolean(propertyId || sent.length === 0)} search={{ label: 'Search invoices', value: q, onChange: setQ }} onClear={() => { setQ(''); setState(''); setVoids('hide'); }}
        filters={[{ key: 'voids', label: 'Voids', value: voids, onChange: setVoids, options: [{ value: 'hide', label: 'Hide voids' }, { value: 'show', label: 'Include voids' }] }, { key: 'state', label: 'Status', value: state, onChange: setState, options: [{ value: '', label: 'Any status' }, ...STATES.map((s) => ({ value: s, label: s }))] }]}>
        {propertyId && kind !== 'bills' && <Button href={create}>New invoice</Button>}
      </ListBar>
      <div className="px-3 empty:hidden sm:px-5"><ErrorNotice error={error || list.error} onRetry={list.error ? list.reload : undefined} /></div>
      {list.loading && !list.data ? <div className="p-3 sm:p-5"><Loading /></div> : (
        <ListTable name="invoices" label="Invoices" groups={parts} onRowClick={open}
          phone={(r) => ({ title: r.to || r.number || 'New invoice', sub: [r.number, dayMonth(r.dated_on), r.property_name].filter(Boolean).join(' · '), right: <span className="flex flex-col items-end gap-0.5">{partLeft(r) || pounds(r.amount)}<Tag tone={r.tone}>{r.word}</Tag></span> })}
          empty={<p className="px-3 py-6 text-center text-sm text-muted sm:px-5">{term || state ? 'No invoices match.' : `No ${kind || 'invoices'}${propertyName ? ' for this property' : ''} yet.`}</p>}
          columns={[
            { key: 'number', label: 'Number', render: (r) => <span className="font-medium">{r.number || '—'}</span> },
            { key: 'to', label: 'To', value: (r) => r.to, render: (r) => r.to || '—' },
            { key:'purpose', label:'Purpose', render:r=><span className="block max-w-40 truncate" title={r.purpose}>{r.purpose || '—'}</span> },
            ...(propertyId ? [] : [{ key: 'property_name', label: 'Property', render: (r) => r.property_name || '—' }]),
            { key: 'dated_on', label: 'Date', render: (r) => dayMonth(r.dated_on) },
            { key: 'due_on', label: 'Due', render: (r) => (r.due_on && r.word !== 'Paid' ? <span className={r.word === 'Overdue' ? 'text-rose-700' : undefined}>{dayMonth(r.due_on)}</span> : '—') },
            { key: 'word', label: 'Status', render: (r) => <Tag tone={r.tone}>{r.word}</Tag> },
            { key: 'freeagent', label: 'FreeAgent', value: (r) => (r.freeagent_url || r.freeagent_status ? 'Yes' : ''), render: (r) => (r.ours ? inFreeagent(r) : r.freeagent_url || r.freeagent_status ? <Tag tone={r.freeagent_status === 'Draft' ? 'neutral' : 'success'}>{r.freeagent_status === 'Draft' || r.status === 'Draft' ? 'Draft' : 'Yes'}</Tag> : '—') },
            { key: 'amount', label: 'Total', align: 'right', format: 'money', value: (r) => r.amount, render: (r) => <>{partLeft(r) && <span className="mr-2 text-xs text-muted">{partLeft(r)}</span>}{pounds(r.amount)}</> },
          ]} />
      )}
      {selected && <Modal open title={selected.reference || 'Invoice details'} onClose={() => setSelected(null)}>
        <p className="text-sm">{selected.contact_name} · {dayMonth(selected.dated_on)} · {selected.status}</p>
        <ul className="my-3 divide-y divide-line text-sm">
          {selected.items?.map((item, i) => <li key={i} className="py-2">
            <strong>{item.description}</strong>
            {selected.source_email_id ? <div>{pounds(item.price)}</div> : item.item_type !== 'Comment' && <div>{item.quantity} × {pounds(item.price)}{Number(item.sales_tax_rate) > 0 && ` · VAT ${item.sales_tax_rate}%`}</div>}
          </li>)}
        </ul>
        {!selected.items?.length && <p>No itemised lines supplied.</p>}
        <p className="mb-3 font-semibold">Total {pounds(selected.total_value)}</p>
        <ErrorNotice error={error} />
        <div className="flex flex-wrap gap-2 text-sm text-brand">
          {selected.freeagent_url && selected.status === 'Draft' && <TextButton tone="inherit" disabled={!!busy} onClick={async () => { if (await run('sent', () => api.post(`/api/freeagent/invoices/${selected.id}/mark-sent`, {}))) setSelected(null); }}>{busy === 'sent' ? 'Marking…' : 'Mark as sent'}</TextButton>}
          {selected.files?.map((file) => <TextButton tone="inherit" key={file.id} onClick={() => openAttachment(file).catch(setError)}>Open {file.filename}</TextButton>)}
          {selected.source_email_id && <a className="underline" href={`#/email/${selected.source_email_id}`}>Source email</a>}
          {selected.source_email_id && !selected.freeagent_url && selected.status === 'Received' && <TextButton tone="inherit" disabled={!!busy} onClick={() => run('statement', async () => {
            const out = await api.post(`/api/email/${selected.source_email_id}/extract-statement`, { attachment_id: selected.source_attachment_id || undefined, replace_invoice: true });
            navigate(out.url.slice(1));
          })}>{busy === 'statement' ? 'Reading…' : 'This is a rent statement'}</TextButton>}
          {safeUrl(selected.web_url) && <a className="underline" href={safeUrl(selected.web_url)} target="_blank" rel="noreferrer">Open original in FreeAgent</a>}
        </div>
      </Modal>}
    </ListFrame>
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
      // Scheduled sync only revisits the last 60 days. Include the selected period.
      const failed = [];
      for (const account of accounts) {
        try {
          const result = await api.post('/api/freeagent/' + account.entity_id + '/sync', { from_date: from });
          if (result.books_note) failed.push(result.books_note);
        } catch (err) { failed.push(err.message); }
      }
      if (failed.length) setError(new Error(failed.join(' · ')));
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
      <TableHeader title="FreeAgent check" info="FreeAgent reports its own totals. NectarOS sums synced entries for these dates, including finance costs."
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
          {r.note || `Last refreshed ${r.synced ? new Date(r.synced).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never'}. Refresh rechecks this period. If the difference remains, compare the transactions, accruals and finance costs with FreeAgent.`}
        </Notice></div>
      ))}
    </Card>
  );
}

