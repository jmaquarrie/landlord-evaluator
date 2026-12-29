// Reusable monthly rent ledger and reconciliation panel (Finance › Transactions and Property › Tenancy).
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

export default function RentLedgerPanel({ entityId = null, propertyId = null, canWrite = true }) {
  const [status, setStatus] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [noteEntry, setNoteEntry] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [received, setReceived] = useState(null);

  const params = {
    ...(entityId ? { entity_id: entityId } : {}),
    ...(propertyId ? { property_id: propertyId } : {}),
    ...(status ? { status } : {}),
  };
  const data = useLoad(() => api.get('/api/rent-ledger', params), `rent-ledger:${entityId || ''}:${propertyId || ''}:${status}`);

  const sync = async () => {
    setSyncing(true);
    try {
      const res = await api.post('/api/rent-ledger/sync', {
        ...(entityId ? { entity_id: entityId } : {}),
        ...(propertyId ? { property_id: propertyId } : {}),
      });
      showToast(`Reconciled ${res.synced} rent period${res.synced === 1 ? '' : 's'}.`, { tone: 'ok' });
      data.reload();
    } catch (err) {
      showToast(err?.message || 'Could not reconcile rent ledger.', { tone: 'danger' });
    } finally {
      setSyncing(false);
    }
  };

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
      <FigureRow label="Rent ledger totals">
        <Stat label="Expected" value={gbp(summary.expected)} hint="Across loaded periods" />
        <Stat label="Received" value={gbp(summary.received)} hint="From statements and ledger" />
        <Stat label="Arrears" value={gbp(summary.arrears)} tone={summary.arrears > 0 ? 'danger' : 'neutral'} hint={`${summary.unpaidCount} open`} />
        <Stat label="Discrepancies" value={String(summary.discrepancyCount)} tone={summary.discrepancyCount > 0 ? 'check' : 'neutral'} hint="Short pays, missing payouts, deductions" />
      </FigureRow>

      <Card
        title="Rent ledger & reconciliation"
        subtitle="Expected monthly tenancy rent compared with letting agent statements, bank payouts, and direct rent lines."
        actions={canWrite ? <Button disabled={syncing} onClick={sync}>{syncing ? 'Reconciling…' : 'Sync & reconcile'}</Button> : null}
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
              No rent ledger entries yet.{canWrite ? ' Select Sync & reconcile to build the monthly schedule from your tenancies.' : ''}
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
                      {e.variance < -1 && <div className="text-xs text-muted">{gbp(e.variance)}</div>}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-muted">
                      {gbp(e.agent_fee_amount + e.deductions_amount)}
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
