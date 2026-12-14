// FreeAgent: connect each entity (Settings > FreeAgent) and check the letting agent's payments
// arrived in the bank (Finance > Bank). Server: server/src/routes/freeagent.js.
import { useState } from 'react';
import { Button, Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { EntityChip, EntityDot, ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { dayMonth } from '../format.js';

const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const when = (ts) => (ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

/** Settings > FreeAgent */
export function FreeAgentSettings() {
  const session = useSession();
  const status = useLoad(() => api.get('/api/freeagent/status'), 'fa-status');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const q = hashQuery();
  if (status.loading) return <Loading />;
  if (status.error) return <ErrorNotice error={status.error} onRetry={status.reload} />;
  const s = status.data;
  const conn = (id) => s.connections.find((c) => c.entity_id === id);
  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    setResult(null);
    try {
      const r = await fn();
      status.reload();
      return r;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setBusy(null);
    }
  };
  const connect = (id) => run(`c${id}`, async () => {
    const { url } = await api.post('/api/freeagent/connect', { entity_id: id });
    window.location.href = url;
  });
  const sync = (id) => run(`s${id}`, async () => {
    const r = await api.post(`/api/freeagent/${id}/sync`, {});
    setResult(`Fetched ${r.accounts} bank account${r.accounts === 1 ? '' : 's'}, ${r.added} new transaction${r.added === 1 ? '' : 's'}, ${r.matched} matched to statements.`);
  });
  const disconnect = (id) => {
    if (!window.confirm('Disconnect FreeAgent for this entity? Imported transactions stay. Also remove the app in FreeAgent (Settings > Connected apps).')) return;
    run(`d${id}`, () => api.del(`/api/freeagent/${id}`));
  };

  return (
    <>
      {q.connected && <Notice tone="success">FreeAgent is connected. Press "Fetch now" to bring in bank transactions.</Notice>}
      {q.error && <Notice tone="danger">FreeAgent sign-in did not finish: {q.error}</Notice>}
      <ErrorNotice error={error} />
      {result && <Notice tone="success">{result}</Notice>}
      {!s.configured ? (
        <Card title="Set up FreeAgent" subtitle="Free. Takes about five minutes, once.">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>Sign in at <a className="text-teal underline" href="https://dev.freeagent.com" target="_blank" rel="noreferrer">dev.freeagent.com</a> and create an app.</li>
            <li>Set its redirect address to your server's address followed by <code>/api/freeagent/callback</code>, e.g. <code>https://property.example.com/api/freeagent/callback</code>.</li>
            <li>On the server, put the app's ID and secret in <code>.env</code> as <code>FREEAGENT_CLIENT_ID</code>, <code>FREEAGENT_CLIENT_SECRET</code> and <code>FREEAGENT_REDIRECT_URI</code>, and set <code>APP_SECRET</code> to a long random value so tokens are stored encrypted. Restart.</li>
            <li>Come back here and connect each company or landlord account.</li>
          </ol>
          <p className="mt-3 text-xs text-muted">Keep the secret on the server only. Don't paste it into chats or the app.</p>
        </Card>
      ) : (
        <Card padded={false}>
          <TableHeader title="FreeAgent accounts" subtitle={`Each owning entity connects to its own FreeAgent account${s.environment === 'sandbox' ? ' (sandbox)' : ''}. Read-only: nothing is written to your books.`} />
          <Table rows={session.entities}
            columns={[
              { key: 'name', label: 'Entity', render: (e) => <span className="flex items-center gap-2"><EntityDot entity={e} />{e.name}</span> },
              { key: 'fa', label: 'FreeAgent', render: (e) => {
                const c = conn(e.id);
                if (!c) return <span className="text-muted">Not connected</span>;
                return (
                  <div>
                    <div className="font-medium">{c.company_name || 'Connected'}</div>
                    <div className="text-xs text-muted">Last fetched {when(c.last_sync_at)}{c.unmatched_in ? ` · ${c.unmatched_in} payments in to check` : ''}</div>
                    {c.last_error && <div className="text-xs text-rose-700">{c.last_error}</div>}
                  </div>
                );
              } },
              { key: 'act', label: '', align: 'right', render: (e) => {
                const c = conn(e.id);
                if (!session.isOwner) return null;
                return c ? (
                  <span className="flex justify-end gap-2">
                    <Button size="sm" variant="primary" disabled={!!busy} onClick={() => sync(e.id)}>{busy === `s${e.id}` ? 'Fetching…' : 'Fetch now'}</Button>
                    <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => disconnect(e.id)}>Disconnect</Button>
                  </span>
                ) : <Button size="sm" variant="accent" disabled={!!busy} onClick={() => connect(e.id)}>Connect</Button>;
              } },
            ]} />
        </Card>
      )}
      <Card title="Schedule" subtitle="Fetch every morning with n8n">
        <p className="text-sm text-muted">Call <code>POST /api/freeagent/sync-all</code> with the automation token each morning. See docs/AUTOMATIONS.md.</p>
      </Card>
    </>
  );
}

const STATUS = { paid: ['success', 'In the bank'], waiting: ['neutral', 'Waiting'], missing: ['danger', 'Not found'] };

/** Finance > Bank: did each statement's money arrive? Plus incoming payments not yet explained. */
export function BankReconciliation() {
  const session = useSession();
  const rec = useLoad(() => api.get('/api/freeagent/reconciliation'), 'fa-rec');
  const tx = useLoad(() => api.get('/api/freeagent/transactions', { status: 'unmatched', direction: 'in' }), 'fa-tx');
  const [error, setError] = useState(null);
  if (!session.isOwner) return <Notice>Only an owner can see bank matching.</Notice>;
  if (rec.loading || tx.loading) return <Loading />;
  if (rec.error) return <ErrorNotice error={rec.error} onRetry={rec.reload} />;
  const rows = rec.data;
  const waiting = rows.filter((r) => r.status !== 'paid');
  const patch = async (t, body) => {
    setError(null);
    try {
      await api.patch(`/api/freeagent/transactions/${t.id}`, body);
      rec.reload();
      tx.reload();
    } catch (e) {
      setError(e);
    }
  };
  const label = (r) => `${r.period_start ? `${dayMonth(r.period_start)} to ${dayMonth(r.period_end)}` : dayMonth(r.received_on)} · ${r.entity_name} · ${gbp(r.amount)}`;
  return (
    <div className="space-y-5">
      <ErrorNotice error={error} />
      {!rows.some((r) => r.connected) && <Notice>Connect FreeAgent in <a className="underline" href="#/settings/freeagent">Settings › FreeAgent</a> to check agent payments against the bank.</Notice>}
      <Card padded={false}>
        <TableHeader title="Agent payments" subtitle="Each posted statement, split by owner: did the money reach that owner's bank account?" />
        <Table rows={rows} rowKey={(r) => `${r.statement_id}-${r.entity_id}`}
          empty={<p className="px-5 pb-5 text-sm text-muted">No posted statements yet.</p>}
          columns={[
            { key: 'period', label: 'Statement', render: (r) => <a className="font-medium hover:underline" href={`#/statement/${r.statement_id}`}>{r.period_start ? `${dayMonth(r.period_start)} to ${dayMonth(r.period_end)}` : dayMonth(r.received_on)}</a> },
            { key: 'entity', label: 'Owner', render: (r) => <EntityChip id={r.entity_id} /> },
            { key: 'amount', label: 'Expected', align: 'right', render: (r) => gbp(r.amount) },
            { key: 'bank', label: 'Bank', render: (r) => (r.transaction ? `${dayMonth(r.transaction.dated_on)} · ${r.transaction.description || ''}` : r.connected ? '—' : 'FreeAgent not connected') },
            { key: 'status', label: '', render: (r) => <Tag tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Tag> },
          ]} />
      </Card>
      <Card padded={false}>
        <TableHeader title="Money in to check" subtitle="Payments into your accounts not yet tied to a statement. Match the agent's, ignore the rest." />
        <Table rows={tx.data || []} empty={<p className="px-5 pb-5 text-sm text-muted">Nothing to check.</p>}
          columns={[
            { key: 'dated_on', label: 'Date', render: (t) => dayMonth(t.dated_on) },
            { key: 'entity', label: 'Owner', render: (t) => <EntityChip id={t.entity_id} /> },
            { key: 'description', label: 'Description', render: (t) => <div><div>{t.description || '—'}</div><div className="text-xs text-muted">{t.account_name}</div></div> },
            { key: 'amount', label: 'Amount', align: 'right', render: (t) => <span className="text-teal">{gbp(t.amount)}</span> },
            { key: 'act', label: '', align: 'right', render: (t) => {
              const options = waiting.filter((r) => r.entity_id === t.entity_id);
              return (
                <span className="flex justify-end gap-2">
                  {options.length > 0 && (
                    <select aria-label="Match to statement" className={cx('h-8 rounded-md border border-line bg-white px-2 text-xs')} defaultValue=""
                      onChange={(e) => e.target.value && patch(t, { statement_id: e.target.value })}>
                      <option value="">Match to…</option>
                      {options.map((r) => <option key={r.statement_id} value={r.statement_id}>{label(r)}</option>)}
                    </select>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => patch(t, { match_status: 'ignored' })}>Ignore</Button>
                </span>
              );
            } },
          ]} />
      </Card>
    </div>
  );
}
