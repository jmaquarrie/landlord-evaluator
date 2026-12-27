// Finance > Letting agents: questions the watchdog found, one email to ask them, and the agreed fee.
// Server: server/src/domain/agentWatch.js.
import { useState } from 'react';
import { Button, Card, Modal, Notice, Tag, TextInput } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { api, useLoad } from '../api.js';
import { ActionsMenu, ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';

const pounds = (n) => `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export default function AgentWatch() {
  const load = useLoad(() => api.get('/api/agent-watch'), 'agent-watch');
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);
  const [fee, setFee] = useState(null);
  const d = load.data;
  const act = async (fn, message = null) => { setError(null); setSent(null); try { await fn(); setSent(message); load.reload(); } catch (e) { setError(e); } };
  if (load.loading && !d) return <Loading />;
  if (!d) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  return (
    <div className="mb-4 space-y-3">
      <ErrorNotice error={error || load.error} />
      {sent && <Notice tone="success">{sent} <a className="underline" href="#/">Open Today</a></Notice>}
      {d.agents.map((a) => (
        <AgentQuestions key={a.id} a={a} defaultFee={d.default_fee} act={act} onFee={() => setFee(a)} />
      ))}
      {d.no_beds > 0 && <p className="text-xs text-muted">{d.no_beds} let {d.no_beds === 1 ? 'property has' : 'properties have'} no bedroom count, so {d.no_beds === 1 ? 'its rent isn’t' : 'their rents aren’t'} compared with homes nearby. Add it with Edit on the property.</p>}
      {fee && <FeeModal a={fee} defaultFee={d.default_fee} onClose={() => setFee(null)} onSaved={() => { setFee(null); load.reload(); }} />}
    </div>
  );
}

function AgentQuestions({ a, defaultFee, act, onFee }) {
  const open = a.items.filter((i) => i.status === 'open');
  const closed = a.items.filter((i) => i.status !== 'open');
  const askable = open.filter((i) => i.state !== 'drafted' && (i.state !== 'asked' || i.overdue));
  const [off, setOff] = useState([]); // ticked unless you untick it
  const [busy, setBusy] = useState(false);
  const chosen = askable.filter((i) => !off.includes(i.id));
  const set = (id, status) => act(() => api.patch(`/api/agent-watch/${id}`, { status }));
  const draft = async () => {
    setBusy(true);
    await act(() => api.post('/api/agent-watch/draft', { ids: chosen.map((i) => i.id) }), 'The email is waiting for your approval. Nothing is sent until then.');
    setBusy(false);
  };
  const rate = a.fee_percent ?? defaultFee;
  return (
    <Card title={`Questions for ${a.company || a.name}`} info="Found by comparing posted statements, tenancies, repairs and local rents. Check each one before you ask: a wrong tenancy rent or fee here will give a wrong answer."
      actions={<Button size="sm" onClick={onFee}>Agreed fee</Button>}>
      {!open.length ? <p className="text-sm text-muted">Nothing to ask. Fees are checked against {rate == null ? 'no agreed rate yet' : `${rate}% of rent`}.</p> : (
        <>
          <ul className="-mt-1 divide-y divide-line">
            {open.map((i) => (
              <li key={i.id} className="flex items-start gap-2.5 py-2.5">
                <span className="w-4 shrink-0 pt-0.5">{askable.includes(i) && <input type="checkbox" className="h-4 w-4 accent-brand" aria-label={`Ask about: ${i.title}`} checked={!off.includes(i.id)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== i.id) : [...off, i.id])} />}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <a href={i.href || '#/finance/agents'} className="text-sm font-semibold text-ink hover:underline">{i.title}</a>
                    {i.amount != null && <span className="text-sm tabular-nums text-ink">{pounds(i.amount)}{i.kind === 'low_rent' ? ' a year' : ''}</span>}
                    {i.state === 'drafted' && <Tag tone="warning">Email to approve</Tag>}
                    {i.state === 'asked' && <Tag tone={i.overdue ? 'danger' : 'neutral'}>{i.overdue ? `No answer since ${dayMonth(i.asked_on)}` : `Asked ${dayMonth(i.asked_on)}`}</Tag>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted">{i.detail}</p>
                </div>
                <ActionsMenu items={[
                  { label: 'Mark as sorted', onClick: () => set(i.id, 'sorted') },
                  { label: 'Not a problem', onClick: () => set(i.id, 'dismissed') },
                ]} />
              </li>
            ))}
          </ul>
          {askable.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
              {!a.email && <span className="text-xs text-muted">Add an email address for {a.name} to ask.</span>}
              <Button variant="primary" disabled={busy || !chosen.length || !a.email} onClick={draft}>{busy ? 'Drafting…' : `Draft email with ${chosen.length}`}</Button>
            </div>
          )}
        </>
      )}
      {closed.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-medium text-muted">Dealt with ({closed.length})</summary>
          <ul className="mt-1 divide-y divide-line">
            {closed.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                <span className="min-w-0"><span className="font-medium text-ink">{i.title}</span> <span className="text-muted">{i.status === 'sorted' ? 'Sorted' : 'Not a problem'}</span></span>
                <Button size="sm" onClick={() => set(i.id, 'open')}>Put back</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function FeeModal({ a, defaultFee, onClose, onSaved }) {
  const [fee, setFee] = useState(a.fee_percent ?? '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.put(`/api/agent-watch/terms/${a.id}`, { fee_percent: fee === '' ? null : fee }); toastSaved(); onSaved(); } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Modal open title={`Agreed fee · ${a.company || a.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <TextInput label="Management fee, including VAT (% of rent)" inputMode="decimal" value={fee} onChange={(v) => setFee(v.replace(/[^0-9.]/g, ''))}
        hint={`10% plus VAT is 12%. Leave blank to use ${defaultFee ?? 'no'}${defaultFee == null ? ' rate' : '%'} from Settings.`} />
      <ErrorNotice error={error} />
    </Modal>
  );
}
