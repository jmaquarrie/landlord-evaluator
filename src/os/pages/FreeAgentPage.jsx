// FreeAgent: connect each entity (Settings > FreeAgent) and check the letting agent's payments
// arrived in the bank (Finance > Bank). Server: server/src/routes/freeagent.js.
import { useState } from 'react';
import { Button, Card, Notice, Tag, Picker, RefreshButton, Toggle } from '../../components/ui.jsx';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useAppUrls } from '../appUrls.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { EntityChip, EntityDot, ErrorNotice, Loading, Table, TableHeader, ActionsMenu } from '../components.jsx';
import { dayMonth } from '../format.js';
import { PropertyLinks } from './Books.jsx';

const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const when = (ts) => (ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

/** The callback address the server sends to FreeAgent. FreeAgent refuses the sign-in unless the
 *  same address (scheme, host, port and path) is listed on the app at dev.freeagent.com. */
function RedirectCheck({ uri, environment }) {
  const [copied, setCopied] = useState(false);
  let host = null;
  try { host = new URL(uri).origin; } catch { /* shown as is */ }
  const { set } = useAppUrls();
  const mismatch = host && !set && host !== window.location.origin;
  return (
    <Card title="Redirect address" info="Must match the app at dev.freeagent.com exactly">
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-paper px-3 py-2 text-xs">{uri}</code>
        <Button onClick={async () => { await navigator.clipboard?.writeText(uri); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      {mismatch && (
        <div className="mt-3">
          <Notice tone="warning">
            You opened the app at <code>{window.location.origin}</code> but the server sends <code>{host}</code>. Set the address you use in <a className="underline" href="#/settings/domain">Settings › Domain</a>, then add the redirect address shown here to the FreeAgent app.
          </Notice>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">{environment === 'sandbox' ? 'Sandbox: use an app made for the sandbox.' : 'Live FreeAgent accounts.'} {set && <>Taken from <a className="underline" href="#/settings/domain">Settings › Domain</a>. </>}Local addresses with a port, like http://192.168.1.20:8787, are fine.</p>
    </Card>
  );
}

/** Settings > FreeAgent */
export function FreeAgentSettings() {
  const session = useSession();
  const appUrls = useAppUrls();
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
  const sync = (id, fromDate) => run(`s${id}`, async () => {
    const r = await api.post(`/api/freeagent/${id}/sync`, fromDate ? { from_date: fromDate } : {});
    const p = r.proposed?.proposed ? ` ${r.proposed.proposed} sent for your approval to explain in FreeAgent.` : '';
    setResult(`Read ${r.fetched} bank line${r.fetched === 1 ? '' : 's'} since ${r.from} from ${r.accounts} account${r.accounts === 1 ? '' : 's'} (${r.added} new). Books: ${r.lines_added} added, ${r.lines_updated} updated, ${r.lines_removed} removed. ${r.matched} matched to statements.${p}`);
  });
  const syncFrom = async (id) => {
    const d = await promptDialog({ title: 'Read older transactions', label: 'Read everything from', type: 'date', value: `${new Date().getFullYear() - 2}-04-06`, confirmLabel: 'Read' });
    if (d) sync(id, d);
  };
  const disconnect = async (id) => {
    if (!(await confirmDialog({
      title: 'Disconnect FreeAgent?',
      message: 'Transactions already here stay. To finish, remove the app in FreeAgent too, under Settings > Connected apps.',
      confirmLabel: 'Disconnect',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    run(`d${id}`, () => api.del(`/api/freeagent/${id}`));
  };

  return (
    <>
      {q.connected && <Notice tone="success">FreeAgent is connected. Press Refresh to bring in bank transactions.</Notice>}
      {q.error && <Notice tone="danger">FreeAgent sign-in did not finish: {q.error}</Notice>}
      <ErrorNotice error={error} />
      {result && <Notice tone="success">{result}</Notice>}
      {!s.configured ? (
        <Card fold={false} title="Set up FreeAgent" info="Free. Takes about five minutes, once.">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>Sign in at <a className="text-ink underline decoration-edge underline-offset-2" href="https://dev.freeagent.com" target="_blank" rel="noreferrer">dev.freeagent.com</a> and create an app.</li>
            <li>Add this redirect address to the app: <code className="break-all">{appUrls.app}/api/freeagent/callback</code></li>
            <li>On the server, put the app's ID and secret in <code>.env</code> as <code>FREEAGENT_CLIENT_ID</code>, <code>FREEAGENT_CLIENT_SECRET</code> and <code>FREEAGENT_REDIRECT_URI</code> (the same address), and set <code>APP_SECRET</code> to a long random value so tokens are stored encrypted. Restart.</li>
            <li>Come back here and connect each company or landlord account.</li>
          </ol>
          <p className="mt-3 text-xs text-muted">Keep the secret on the server only. Don't paste it into chats or the app.</p>
        </Card>
      ) : (
        <Card padded={false}>
          <TableHeader title="FreeAgent accounts" subtitle={`One account per entity${s.environment === 'sandbox' ? ' (sandbox)' : ''}`} />
          <Table rows={session.entities}
            columns={[
              { key: 'name', label: 'Entity', render: (e) => <span className="flex items-center gap-2"><EntityDot entity={e} />{e.name}</span> },
              { key: 'fa', label: 'FreeAgent', render: (e) => {
                const c = conn(e.id);
                if (!c) return <span className="text-muted">Not connected</span>;
                return (
                  <div>
                    <div className="font-medium">{c.company_name || 'Connected'}</div>
                    <div className="text-xs text-muted">Last read {when(c.last_sync_at)}{c.unmatched_in ? ` · ${c.unmatched_in} payments in to check` : ''}</div>
                    {c.last_error && <div className="text-xs text-rose-700">{c.last_error}</div>}
                  </div>
                );
              } },
              { key: 'act', label: '', align: 'right', render: (e) => {
                const c = conn(e.id);
                if (!session.isAdmin) return null;
                return c ? (
                  <span className="flex flex-nowrap justify-end gap-1.5">
                    <RefreshButton busy={busy === `s${e.id}`} disabled={!!busy} onClick={() => sync(e.id)} />
                    <ActionsMenu icon="more" label={`Actions for ${e.name}`} disabled={!!busy} items={[
                      { label: 'Read older transactions', icon: 'download', onClick: () => syncFrom(e.id) },
                      'divider',
                      { label: 'Disconnect', icon: 'ban', danger: true, onClick: () => disconnect(e.id) },
                    ]} />
                  </span>
                ) : <Button variant="primary" disabled={!!busy} onClick={() => connect(e.id)}>Connect</Button>;
              } },
            ]} />
        </Card>
      )}
      {s.configured && <RedirectCheck uri={s.redirectUri} environment={s.environment} />}
      {s.connections.map((c) => <PropertyLinks key={c.entity_id} entityId={c.entity_id} name={session.entityById[c.entity_id]?.name || c.company_name} />)}
      {s.configured && s.connections.length > 0 && <CategoryMapping />}
      <Card fold title="Schedule" subtitle="Built-in refresh, or n8n">
        <p className="text-sm text-muted">Turn on the built-in schedule in <a className="font-medium text-ink underline decoration-edge underline-offset-2" href="#/settings/autopilot">Settings › Autopilot &amp; rules</a> (no n8n needed). If you prefer n8n, add a morning Schedule and an HTTP step that posts to <code>/api/freeagent/sync-all</code> with your automation token.</p>
      </Card>
    </>
  );
}

/** Settings > FreeAgent: which FreeAgent category each of this app's money categories goes to, per entity. */
function CategoryMapping() {
  const session = useSession();
  const data = useLoad(() => api.get('/api/freeagent/categories'), 'fa-cats');
  const cfg = useLoad(() => api.get('/api/config/settings').then((all) => all.freeagent_categories || {}), 'fa-cats-cfg');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  if (data.loading || cfg.loading) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    try { await fn(); data.reload(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const map = (entityId, appCategory, code) => api.put('/api/freeagent/categories/map', { entity_id: entityId, appCategory, nominal_code: code || null });
  const toggleAuto = async (v) => {
    await api.put('/api/config/settings/freeagent_categories', { value: { ...cfg.data, explainAfterPosting: v } });
    cfg.reload();
  };
  return (
    <>
      <ErrorNotice error={error} />
      <Card title="Explaining bank lines" info="Split agent payments by category, with approval">
        <Toggle
          checked={cfg.data?.explainAfterPosting !== false}
          disabled={!session.isAdmin}
          onChange={toggleAuto}
          label="After each refresh, put matched agent payments in the approval queue to explain"
        />
      </Card>
      {data.data.map((e) => {
        const unset = e.rows.filter((r) => !r.chosen && r.suggestion);
        return (
          <Card key={e.id} padded={false}>
            <TableHeader title={`Categories: ${e.name}`} subtitle={e.categories.length ? `${e.categories.length} categories read from this entity's FreeAgent account.` : 'Read the categories from FreeAgent first.'}
              actions={session.isAdmin && (
                <span className="flex gap-2">
                  {unset.length > 0 && <Button disabled={!!busy} onClick={() => run(`u${e.id}`, async () => { for (const r of unset) await map(e.id, r.appCategory, r.suggestion.nominal_code); })}>Use {unset.length} suggestion{unset.length === 1 ? '' : 's'}</Button>}
                  <Button disabled={!!busy} onClick={() => run(`r${e.id}`, () => api.post(`/api/freeagent/${e.id}/categories`))}>{busy === `r${e.id}` ? 'Reading…' : e.categories.length ? 'Read again' : 'Read categories'}</Button>
                </span>
              )} />
            {e.categories.length > 0 && (
              <Table rows={e.rows} rowKey={(r) => r.appCategory}
                columns={[
                  { key: 'appCategory', label: 'In this app' },
                  { key: 'fa', label: 'In FreeAgent', render: (r) => (
                    <Picker aria-label={`FreeAgent category for ${r.appCategory}`} className="w-full max-w-[320px]" disabled={!session.isAdmin}
                      value={r.chosen?.nominal_code || ''} onChange={(ev) => run(`m${e.id}`, () => map(e.id, r.appCategory, ev.target.value))}>
                      <option value="">Not mapped</option>
                      {e.categories.map((c) => <option key={c.url} value={c.nominal_code || c.url}>{c.nominal_code ? `${c.nominal_code} · ` : ''}{c.description} ({c.kind})</option>)}
                    </Picker>
                  ) },
                  { key: 'hint', label: '', render: (r) => (r.chosen ? <Tag tone="success">Mapped</Tag> : r.suggestion ? <span className="text-xs text-muted">Suggest {r.suggestion.nominal_code} {r.suggestion.description}</span> : null) },
                ]} />
            )}
          </Card>
        );
      })}
    </>
  );
}

const EXPLAINED = { none: null, proposed: ['neutral', 'Waiting for approval'], explained: ['success', 'Explained'], failed: ['danger', 'Explain failed'] };

const STATUS = { paid: ['success', 'In the bank'], waiting: ['neutral', 'Waiting'], missing: ['danger', 'Not found'] };

/** Finance > Bank: did each statement's money arrive? Plus incoming payments not yet explained. */
export function BankReconciliation() {
  const session = useSession();
  const rec = useLoad(() => api.get('/api/freeagent/reconciliation'), 'fa-rec');
  const tx = useLoad(() => api.get('/api/freeagent/transactions', { status: 'unmatched', direction: 'in' }), 'fa-tx');
  const out = useLoad(() => api.get('/api/freeagent/transactions', { direction: 'out', explanation: 'none' }), 'fa-out');
  const cats = useLoad(() => api.get('/api/config/lists').then((l) => (Array.isArray(l) ? l.find((x) => x.key === 'cost_categories')?.items : l.cost_categories) || []), 'fa-catlist');
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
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
  const explain = async (t, category = null) => {
    setError(null);
    setNote(null);
    try {
      await api.post(`/api/freeagent/transactions/${t.id}/explain`, category ? { category } : {});
      setNote('Sent for your approval on the Today page. Nothing is written to FreeAgent until you approve it.');
      rec.reload();
      out.reload();
    } catch (e) {
      setError(e);
    }
  };
  const label = (r) => `${r.period_start ? `${dayMonth(r.period_start)} to ${dayMonth(r.period_end)}` : dayMonth(r.received_on)} · ${r.entity_name} · ${gbp(r.amount)}`;
  return (
    <div className="space-y-3 sm:space-y-4">
      <ErrorNotice error={error} />
      {note && <Notice tone="success">{note}</Notice>}
      {!rows.some((r) => r.connected) && <Notice>Connect FreeAgent in <a className="underline" href="#/settings/freeagent">Settings › Finance</a> to check agent payments against the bank.</Notice>}
      <Card padded={false}>
        <TableHeader title="Agent payments" info="Did each owner get paid?" />
        <Table rows={rows} rowKey={(r) => `${r.statement_id}-${r.entity_id}`}
          empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No posted statements yet.</p>}
          columns={[
            { key: 'period', label: 'Statement', render: (r) => <a className="font-medium hover:underline" href={`#/statement/${r.statement_id}`}>{r.period_start ? `${dayMonth(r.period_start)} to ${dayMonth(r.period_end)}` : dayMonth(r.received_on)}</a> },
            { key: 'entity', label: 'Owner', render: (r) => <EntityChip id={r.entity_id} /> },
            { key: 'amount', label: 'Expected', align: 'right', render: (r) => gbp(r.amount) },
            { key: 'bank', label: 'Bank', render: (r) => (r.transaction ? `${dayMonth(r.transaction.dated_on)} · ${r.transaction.description || ''}` : r.connected ? '—' : 'FreeAgent not connected') },
            { key: 'status', label: '', render: (r) => <Tag tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Tag> },
            { key: 'explain', label: 'In FreeAgent', align: 'right', render: (r) => {
              const t = r.transaction;
              if (!t) return null;
              const st = EXPLAINED[t.explanation_status || 'none'];
              return st ? <Tag tone={st[0]}>{st[1]}</Tag> : <Button onClick={() => explain(t)}>Explain…</Button>;
            } },
          ]} />
      </Card>
      <Card padded={false}>
        <TableHeader title="Money in to check" info="Not yet tied to a statement" />
        <Table rows={tx.data || []} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing to check.</p>}
          columns={[
            { key: 'dated_on', label: 'Date', render: (t) => dayMonth(t.dated_on) },
            { key: 'entity', label: 'Owner', render: (t) => <EntityChip id={t.entity_id} /> },
            { wrap: true, className: 'min-w-[200px]', key: 'description', label: 'Description', render: (t) => <div><div>{t.description || '—'}</div><div className="text-xs text-muted">{t.account_name}</div></div> },
            { key: 'amount', label: 'Amount', align: 'right', render: (t) => <span className="text-brand">{gbp(t.amount)}</span> },
            { key: 'act', label: '', align: 'right', render: (t) => {
              const options = waiting.filter((r) => r.entity_id === t.entity_id);
              return (
                <span className="flex justify-end gap-2">
                  {options.length > 0 && (
                    <Picker aria-label="Match to statement"  defaultValue=""
                      onChange={(e) => e.target.value && patch(t, { statement_id: e.target.value })}>
                      <option value="">Match to…</option>
                      {options.map((r) => <option key={r.statement_id} value={r.statement_id}>{label(r)}</option>)}
                    </Picker>
                  )}
                  <Button onClick={() => patch(t, { match_status: 'ignored' })}>Ignore</Button>
                </span>
              );
            } },
          ]} />
      </Card>
      <Card padded={false}>
        <TableHeader title="Money out to explain" info="Pick a category to explain" />
        <Table rows={(out.data || []).slice(0, 50)} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing to explain.</p>}
          columns={[
            { key: 'dated_on', label: 'Date', render: (t) => dayMonth(t.dated_on) },
            { key: 'entity', label: 'Owner', render: (t) => <EntityChip id={t.entity_id} /> },
            { wrap: true, className: 'min-w-[200px]', key: 'description', label: 'Description', render: (t) => t.description || '—' },
            { key: 'amount', label: 'Amount', align: 'right', render: (t) => gbp(t.amount) },
            { key: 'act', label: '', align: 'right', render: (t) => (
              <Picker aria-label="Explain as"  defaultValue="" onChange={(e) => e.target.value && explain(t, e.target.value)}>
                <option value="">Explain as…</option>
                {(cats.data || []).map((c) => <option key={c} value={c}>{c}</option>)}
              </Picker>
            ) },
          ]} />
      </Card>
    </div>
  );
}
