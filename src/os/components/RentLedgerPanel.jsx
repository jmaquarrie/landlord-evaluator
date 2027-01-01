// Reusable monthly rent ledger and reconciliation panel (Finance › Transactions and Property › Tenancy).
import { useSession } from '../session.jsx';
import { RentMonitor, usePosition } from './FinancePosition.jsx';
import { calendarDay } from '../../lib/calendar.js';
import { addMonthsYm } from '../../lib/ukDate.js';
import { useState } from 'react';
import { Button, Card, Chip, DataTable, FigureRow, Glyph, Select, Stat, Tag, TextArea, TextButton, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { showToast, toastSaved } from '../toast.js';
import { dayMonth } from '../format.js';
import FormModal from './FormModal.jsx';
import { saySent } from './AsksFirst.jsx';

const gbp = (n) => (n == null ? '—' : `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const STATUS_TONE = {
  paid: 'success',
  waived: 'neutral',
  upcoming: 'neutral',
  due: 'check',
  part_paid: 'check',
  arrears: 'danger',
};
const STATUS_LABEL = {
  paid: 'Paid',
  waived: 'Waived',
  upcoming: 'Upcoming',
  due: 'Due',
  part_paid: 'Part paid',
  arrears: 'Arrears',
};
const FLAG_LABEL = {
  short_paid: 'Short paid',
  overpaid: 'Overpaid',
  payout_mismatch: 'Payout differs from statement',
  missing_payout: 'Missing bank payout',
  unexplained_deduction: 'Deduction to check',
  unpaid: 'Unpaid',
};
const FILTERS = [
  { id: '', label: 'All' },
  { id: 'arrears_open', label: 'Due & arrears' },
  { id: 'discrepancies', label: 'Discrepancies' },
  { id: 'paid', label: 'Paid' },
  { id: 'upcoming', label: 'Upcoming' },
];

/** What came in for a month, and which transaction in the books it was. Picking one fills in its amount. */
function Received({ entry, onClose, onSaved }) {
  const lines = useLoad(() => api.get(`/api/rent-ledger/${entry.id}/lines`), `rent-lines-${entry.id}`);
  const [amount, setAmount] = useState(String(entry.received_amount || ''));
  const [line, setLine] = useState(entry.ledger_line_id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pick = (id) => {
    setLine(id);
    const found = lines.data?.find((l) => l.id === id);
    if (found) setAmount(String(found.amount));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/rent-ledger/${entry.id}`, { received_amount: Number(amount) || 0, ledger_line_id: line || null });
      toastSaved();
      onSaved();
      onClose();
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <FormModal title={`Rent received, ${entry.property_name} (${entry.period_month})`} onClose={onClose} save={save} busy={busy} error={error}>
      <Select label="Transaction" value={line} onChange={pick} disabled={!lines.data}
        info={entry.freeagent_connected
          ? 'Money in from FreeAgent around this month. Linking an unassigned transaction also tags it to this property. Unlinked amounts stay on the rent ledger until FreeAgent syncs.'
          : 'This entity isn’t connected to FreeAgent yet, so recording rent here automatically updates Finance reports. Connecting FreeAgent later switches to FreeAgent with no double-counting.'}
        hint={lines.error ? 'The transactions couldn’t be loaded. You can still change the amount' : lines.data && !lines.data.length ? 'No money in around this month' : undefined}
        options={[{ value: '', label: lines.data || lines.error ? 'Not tied to one' : 'Loading…' }, ...(lines.data || []).map((l) => ({ value: l.id, label: `${dayMonth(l.date)} · ${gbp(l.amount)} · ${l.description || l.category}` }))]} />
      <TextInput label="Amount received (£)" inputMode="decimal" value={amount} onChange={(v) => setAmount(v.replace(/[^0-9.]/g, ''))} hint={`${gbp(entry.expected_amount)} expected`} />
      {entry.freeagent_connected && !line && Number(amount) > 0 && (
        <p className="text-xs text-muted">Not linked to a FreeAgent transaction — Finance screens won’t include this until FreeAgent syncs and matches it.</p>
      )}
    </FormModal>
  );
}

const EVIDENCE = { manual: 'Manual amount retained', statement: 'Agent statement', books: 'Direct rent in books', mixed: 'Statement and direct rent', schedule: 'Tenancy schedule' };
const AMOUNTS = {
  expected_amount: 'Rent due', received_amount: 'Rent received', agent_fee_amount: 'Agent fee',
  deductions_amount: 'Other deductions', net_expected: 'Expected payout', net_received: 'Matched payout',
};

function RentChange({ row }) {
  const { before, after } = row;
  const kind = !after ? 'Remove' : !before ? 'Add' : 'Update';
  const flags = after?.discrepancy_flags || [];
  return <details className="py-2">
    <summary className="cursor-pointer text-sm">
      <span className="font-medium">{row.property_name} · {row.period_month}</span>
      <span className="ml-2"><Tag tone={!after ? 'danger' : flags.length ? 'check' : 'neutral'}>{kind}</Tag></span>
      <span className="mt-1 block text-xs text-muted">
        {after ? `${gbp(after.received_amount)} of ${gbp(after.expected_amount)} · ${STATUS_LABEL[after.status]} · ${EVIDENCE[row.evidence]}`
          : 'Outside the rent schedule · no payment or note recorded'}
      </span>
      {flags.length > 0 && <span className="block text-xs font-medium">{flags.map(f => FLAG_LABEL[f] || f).join(' · ')}</span>}
    </summary>
    <div className="mt-2 space-y-1 text-xs tabular-nums">
      {Object.entries(AMOUNTS).map(([key, label]) => (
        <div key={key} className="flex flex-wrap justify-between gap-1">
          <span className="text-muted">{label}</span>
          <span>{gbp(before?.[key])} → {gbp(after?.[key])}</span>
        </div>
      ))}
      <p>Due {before?.due_on || '—'} → {after?.due_on || '—'}</p>
      <p>Status {STATUS_LABEL[before?.status] || '—'} → {STATUS_LABEL[after?.status] || '—'}</p>
      {before && after && before.entity_id !== after.entity_id && <p>Owner changes to match the due date.</p>}
      {before && after && before.statement_id !== after.statement_id && <p>Statement link changes.</p>}
      {before && after && before.bank_transaction_id !== after.bank_transaction_id && <p>Bank transaction link changes.</p>}
      {row.statement_net != null && <p>Statement balance {gbp(row.statement_net)} · bank allocation {gbp(after.net_received)}</p>}
      {row.shared && <p>Shared payment. The allocation is an estimate.</p>}
    </div>
  </details>;
}

function RentReview({ scope, onClose, onApplied }) {
  const [to, setTo] = useState(() => calendarDay(Date.now()).slice(0, 7));
  const [from, setFrom] = useState(() => addMonthsYm(to, -5));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [count, setCount] = useState(20);
  const valid = from && to && from <= to && to < addMonthsYm(from, 120);
  const query = { ...scope, from, to };
  const review = useLoad(() => valid ? api.get('/api/rent-ledger/preview', query) : null, JSON.stringify(query), { live: false });
  const rows = review.data?.changes || [];
  const added = rows.filter(r => !r.before).length;
  const removed = rows.filter(r => !r.after).length;
  const apply = async () => {
    if (busy || !rows.length || !review.data?.revision) return;
    setBusy(true);
    try {
      const result = await api.post('/api/rent-ledger/apply', { ...query, revision: review.data.revision });
      onApplied(result);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const reset = () => { setError(null); setCount(20); };
  return <FormModal title="Review rent reconciliation" onClose={onClose} save={apply} enter={false} dirty={false}
    saveLabel="Apply changes" busyLabel="Applying…" busy={busy} canWrite={!!rows.length}
    disabled={!!error || review.refreshing || !valid}>
    <div className="grid grid-cols-2 gap-2">
      <TextInput label="From" type="month" disabled={busy} value={from} onChange={v => { reset(); setFrom(v); }} />
      <TextInput label="To" type="month" disabled={busy} value={to} onChange={v => { reset(); setTo(v); }} />
    </div>
    <p className="text-xs text-muted">All rent statuses in this period are included. Applying changes updates NectarOS only. No messages are sent and FreeAgent stays unchanged.</p>
    {!valid ? <p>Choose a start and end month within ten years.</p>
      : error || review.error ? <ErrorNotice error={error || review.error} onRetry={() => { reset(); review.reload(); }} />
      : review.loading || review.refreshing ? <Loading />
      : !rows.length ? <p>{review.data?.issues ? `No changes to apply. ${review.data.issues} rent periods still need checking under Discrepancies.` : review.data?.checked ? 'No changes to apply.' : 'No eligible rent periods in this selection.'}</p>
      : <>
        <p className="text-sm font-medium">{added} to add · {rows.length - added - removed} to update · {removed} to remove</p>
        <div className="divide-y divide-line">{rows.slice(0, count).map(r => <RentChange key={r.tenancy_id + r.period_month} row={r} />)}</div>
        {count < rows.length && <TextButton onClick={() => setCount(n => n + 20)}>Show more ({rows.length - count} remaining)</TextButton>}
      </>}
  </FormModal>;
}

export default function RentLedgerPanel(props) {
  const session=useSession();
  const [month,setMonth]=useState(()=>calendarDay(new Date()).slice(0,7));
  const position=usePosition(props.entityId,props.propertyId,month);
  if (!session.can('properties') || !session.can('finance')) return null;
  if(position.error) return <ErrorNotice error={position.error} onRetry={position.reload}/>;
  if(!position.data) return <Loading/>;
  const {accounts}=position.data;
  if(!accounts.length) return <ManualRent {...props}/>;
  const other=props.propertyId || props.entityId ? [] : session.entities.filter(e=>!accounts.some(a=>a.id===e.id));
  return <>
    <RentMonitor data={position.data} reload={position.reload} month={month} setMonth={setMonth}/>
    {other.map(e=><details key={e.id}><summary className="cursor-pointer text-sm">{e.name} · Local records</summary>
      <ManualRent entityId={e.id} canWrite={session.canWrite(e.id)}/></details>)}
  </>;
}

function ManualRent({ entityId = null, propertyId = null, canWrite = true }) {
  const [status, setStatus] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [noteEntry, setNoteEntry] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [received, setReceived] = useState(null);

  const params = {
    ...(entityId ? { entity_id: entityId } : {}),
    ...(propertyId ? { property_id: propertyId } : {}),
    ...(status ? { status } : {}),
  };
  const data = useLoad(() => api.get('/api/rent-ledger', params), `rent-ledger:${entityId || ''}:${propertyId || ''}:${status}`);

  const update = async (entry, patch, msg) => {
    try {
      await api.patch(`/api/rent-ledger/${entry.id}`, patch);
      showToast(msg, { tone: 'ok' });
      data.reload();
    } catch (err) {
      showToast(err?.message || 'Could not update rent entry.', { tone: 'danger' });
    }
  };

  const chase = async (entry) => {
    try {
      saySent(await api.post(`/api/rent-ledger/${entry.id}/chase`, {}), 'Email about the late rent is on its way.');
    } catch (err) {
      showToast(err?.message || 'Could not send the email.', { tone: 'danger' });
    }
  };

  const summary = data.data?.summary || { expected: 0, received: 0, arrears: 0, unpaidCount: 0, discrepancyCount: 0 };
  const entries = data.data?.entries || [];

  return (
    <div className="space-y-3 sm:space-y-4">
      {reviewing && canWrite && <RentReview key={JSON.stringify([entityId, propertyId])}
        scope={{ entity_id: entityId, property_id: propertyId }} onClose={() => setReviewing(false)}
        onApplied={({ changed, removed }) => {
          setReviewing(false);
          showToast(`Rent reconciled. ${changed} saved, ${removed} removed.`, { tone: 'ok' });
          data.reload();
        }} />}
      <FigureRow label="Rent ledger totals">
        <Stat label="Expected" value={gbp(summary.expected)} hint="Across loaded periods" />
        <Stat label="Received" value={gbp(summary.received)} hint="From statements and ledger" />
        <Stat label="Arrears" value={gbp(summary.arrears)} tone={summary.arrears > 0 ? 'danger' : 'neutral'} hint={`${summary.unpaidCount} open`} />
        <Stat label="Discrepancies" value={String(summary.discrepancyCount)} tone={summary.discrepancyCount > 0 ? 'check' : 'neutral'} hint="Rent, payouts and deductions to check" />
      </FigureRow>

      <Card
        title="Rent ledger & reconciliation"
        subtitle="Expected monthly tenancy rent compared with letting agent statements, bank payouts, and direct rent lines."
        actions={canWrite ? <Button onClick={() => setReviewing(true)}>Review & reconcile</Button> : null}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <Chip key={f.id || 'all'} active={status === f.id} onClick={() => setStatus(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <ErrorNotice error={data.error} onRetry={data.reload} />
          {data.loading ? <Loading /> : entries.length === 0 ? (
            <p className="py-4 text-sm text-muted">
              No rent ledger entries yet.{canWrite ? ' Select Review & reconcile to build the monthly schedule from your tenancies.' : ''}
            </p>
          ) : (
            <DataTable label="Rent ledger">
              <thead>
                <tr className="border-b border-line text-left text-xs font-semibold text-muted">
                  <th className="py-2 pr-3">Month</th>
                  {!propertyId && <th className="py-2 pr-3">Property</th>}
                  <th className="py-2 pr-3 text-right">Expected</th>
                  <th className="py-2 pr-3 text-right">Received</th>
                  <th className="py-2 pr-3 text-right">Deductions</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Checks</th>
                  {canWrite && <th className="py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-medium text-ink">
                      {e.period_month}
                      <div className="text-xs font-normal text-muted">Due {e.due_on}</div>
                    </td>
                    {!propertyId && (
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-ink">{e.property_name}</div>
                        <div className="text-xs text-muted">{e.entity_name}</div>
                      </td>
                    )}
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-ink">{gbp(e.expected_amount)}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-ink">
                      {canWrite ? <TextButton aria-label={`Change what was received for ${e.property_name}, ${e.period_month}`} onClick={() => setReceived(e)}>{gbp(e.received_amount)}<Glyph name="edit" className="!h-3 !w-3 text-muted" /></TextButton> : gbp(e.received_amount)}
                      {e.line_date && <div className="text-xs text-muted" title={e.line_description || undefined}>Paid {dayMonth(e.line_date)}</div>}
                      {e.freeagent_connected && e.set_by_hand && e.received_amount > 0 && !e.ledger_line_id && !e.statement_id && !e.bank_transaction_id && (
                        <div className="text-xs text-muted" title="Recorded on the rent ledger only — link to a FreeAgent transaction to show in Finance">Not in FreeAgent</div>
                      )}
                      {!e.freeagent_connected && e.mirrored_to_books && (
                        <div className="text-xs text-muted" title="Included in Finance reports until FreeAgent is connected">In Finance</div>
                      )}
                      {Math.abs(e.variance) > data.data.tolerance && e.status !== 'waived' && <div className="text-xs text-muted">{gbp(Math.abs(e.variance))} {e.variance > 0 ? 'over' : 'short'}</div>}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-muted">
                      <details>
                        <summary className="cursor-pointer">{gbp(e.agent_fee_amount + e.deductions_amount)}</summary>
                        <div className="mt-1 text-xs">
                          <p>Agent fee {gbp(e.agent_fee_amount)}</p>
                          <p>Other deductions {gbp(e.deductions_amount)}</p>
                          <p>Expected net {gbp(e.net_expected)}</p>
                          <p>Recorded net {gbp(e.net_received)}</p>
                          {e.set_by_hand && <p>Manual entry</p>}
                        </div>
                      </details>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3">
                      <Tag tone={STATUS_TONE[e.status] || 'neutral'}>{STATUS_LABEL[e.status] || e.status}</Tag>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap gap-1">
                        {e.discrepancy_flags.map((flag) => (
                          <Tag key={flag} tone={flag === 'unpaid' ? 'danger' : 'check'}>{FLAG_LABEL[flag] || flag}</Tag>
                        ))}
                        {e.notes && <span className="text-xs text-muted">{e.notes}</span>}
                        {!e.discrepancy_flags.length && !e.notes && <span className="text-xs text-muted">—</span>}
                      </div>
                    </td>
                    {canWrite && (
                      <td className="whitespace-nowrap py-2.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {e.status !== 'paid' && e.status !== 'waived' && (
                            <Button onClick={() => update(e, { status: 'paid', received_amount: e.expected_amount }, 'Marked as paid.')}>
                              Paid
                            </Button>
                          )}
                          {e.overdue && ['arrears', 'part_paid'].includes(e.status) && (
                            <Button onClick={() => chase(e)}>Chase</Button>
                          )}
                          {e.status !== 'waived' && e.status !== 'paid' && (
                            <Button onClick={() => update(e, { status: 'waived' }, 'Rent period waived.')}>
                              Waive
                            </Button>
                          )}
                          {e.set_by_hand && (
                            <Button onClick={() => update(e, { status: 'due' }, 'Undone. Sync works it out again.')}>
                              Undo
                            </Button>
                          )}
                          <Button onClick={() => { setNoteEntry(e); setNoteText(e.notes || ''); }}>
                            Note
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </div>
      </Card>

      {received && <Received entry={received} onClose={() => setReceived(null)} onSaved={data.reload} />}
      {noteEntry && (
        <FormModal title={`Note for ${noteEntry.property_name} (${noteEntry.period_month})`} onClose={() => setNoteEntry(null)} saveLabel="Save note"
          save={async () => { await update(noteEntry, { notes: noteText.trim() || null }, 'Note saved.'); setNoteEntry(null); }}>
          <TextArea label="Reconciliation note" value={noteText} onChange={setNoteText} rows={3} placeholder="Explain a short payment, deduction, or payout timing…" />
        </FormModal>
      )}
    </div>
  );
}
