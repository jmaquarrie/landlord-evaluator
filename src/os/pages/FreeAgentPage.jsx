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
                    <div className="text-xs text-muted">Last read {when(c.last_sync_at)}{c.unmatched_in ? ` · ${c.unmatched_in} incoming lines to explain` : ''}</div>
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
  const rules=useLoad(()=>api.get('/api/freeagent/expense-rules'),'freeagent-rules');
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
      {rules.data?.length>0 && <Card title="Automatic expenses">
        {rules.data.map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <EntityChip id={r.entity_id}/><span>{r.account} · {r.description} · {gbp(r.amount)} · {r.category || 'Category unavailable'}</span>
          <Button onClick={()=>run(r.id,async()=>{await api.del('/api/freeagent/expense-rules/'+r.id);rules.reload();})}>Stop rule</Button>
        </div>)}
      </Card>}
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
                      value={r.chosen?.nominal_code || r.chosen?.url || ''} onChange={(ev) => run(`m${e.id}`, () => map(e.id, r.appCategory, ev.target.value))}>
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
