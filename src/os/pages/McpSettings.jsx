// Settings › Outside agents: keys for AI agents outside NectarOS (server/src/mcp, docs/MCP.md).
import { useState } from 'react';
import { Button, Card, Modal, Notice, Select, Tag, TextInput, Toggle } from '../../components/ui.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

const day = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const stateOf = (k) => (k.revoked_at ? ['Cancelled', 'neutral'] : new Date(k.expires_at) <= new Date() ? ['Expired', 'warning'] : ['Working', 'success']);

export default function McpSettings() {
  const session = useSession();
  const list = useLoad(() => api.get('/api/mcp'), 'mcp');
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(null);
  const run = async (fn) => {
    setError(null);
    try { await fn(); list.reload(); } catch (e) { setError(e); }
  };
  const cancel = async (k) => {
    if (await confirmDialog({ title: `Cancel ${k.name}?`, message: 'It stops working straight away and can’t be turned back on.', confirmLabel: 'Cancel key', cancelLabel: 'Keep it', danger: true })) run(() => api.del(`/api/mcp/keys/${k.id}`));
  };
  const data = list.data;
  return (
    <Card title="Outside agents" info="Lets AI agents outside NectarOS look things up. They see only what their key allows, and change only the kinds of record you choose. They can never send anything, approve, delete or start a recipe. Every request is listed in History › Logs."
      actions={data && <Button variant="primary" onClick={() => setAdding(true)}>New key</Button>}>
      <ErrorNotice error={error || list.error} />
      {!data ? !list.error && <Loading /> : (
        <div className="space-y-4">
          <Toggle label="Allow outside agents" hint="Off stops every key at once" checked={data.enabled} onChange={(enabled) => run(() => api.put('/api/mcp', { enabled }))} />
          {!data.running ? <Notice>Not reachable yet. The server needs <code>MCP_PORT</code> set and a restart. Steps are in <code>docs/MCP.md</code>.</Notice>
            : <p className="break-words text-xs text-muted">Address for agents: {data.url ? <code>{data.url}</code> : 'only this server for now'}</p>}
          {data.keys.length > 0 && (
            <ul className="divide-y divide-line border-t border-line">
              {data.keys.map((k) => {
                const [label, tone] = stateOf(k);
                return (
                  <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    <div className="min-w-0 flex-1 basis-60">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{k.name}<Tag tone={tone}>{label}</Tag></div>
                      <div className="text-xs text-muted">{k.areas.map((a) => data.areas.find((x) => x.id === a)?.label || a).join(', ')} · {k.entity_ids.map((id) => session.entityById[id]?.name || 'removed owner').join(', ')}</div>
                      <div className="text-xs text-muted">{allowed(k.edits, data.edits)}</div>
                      <div className="text-xs text-muted">Ends in {k.hint} · {label === 'Expired' ? 'Ran out' : 'Runs out'} {day(k.expires_at)} · {k.last_used_at ? `Last used ${day(k.last_used_at)}, ${k.uses} ${k.uses === 1 ? 'request' : 'requests'}` : 'Never used'}</div>
                    </div>
                    {label === 'Working' && <div className="flex gap-2"><Button size="sm" onClick={() => setChanging(k)}>Change access</Button><Button size="sm" onClick={() => cancel(k)}>Cancel key</Button></div>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {(adding || changing) && <KeyForm areas={data.areas} editable={data.edits} existing={changing} onClose={() => { setAdding(false); setChanging(null); list.reload(); }} />}
    </Card>
  );
}

const allowed = (ids, rights) => {
  const names = (does) => rights.filter((r) => ids.includes(r.id) && Boolean(r.does) === does).map((r) => r.label.toLowerCase()).join(', ');
  return [names(false) && `Can change ${names(false)}`, names(true) && `Can ${names(true)}`].filter(Boolean).join(' · ') || 'Read only';
};

/** Makes a key, or changes what `existing` can read and change. */
function KeyForm({ areas, editable, existing, onClose }) {
  const { entities } = useSession();
  const [form, setForm] = useState({ name: '', areas: existing?.areas || ['portfolio'], edits: existing?.edits || [], entity_ids: existing?.entity_ids || [], days: '90', password: '' });
  const [made, setMade] = useState(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const flip = (field, id, on) => set({ [field]: on ? [...form[field], id] : form[field].filter((x) => x !== id) });
  // Only what it can read can be changed, so turning an area off takes its records away here too.
  const allowable = editable.filter((e) => form.areas.includes(e.area));
  const offered = allowable.filter((e) => !e.does);
  const recipeRights = allowable.filter((e) => e.does);
  const edits = allowable.map((e) => e.id).filter((t) => form.edits.includes(t));
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      if (existing) {
        await api.put(`/api/mcp/keys/${existing.id}`, { areas: form.areas, edits, entity_ids: form.entity_ids, password: form.password });
        onClose();
      } else setMade(await api.post('/api/mcp/keys', { ...form, edits, days: Number(form.days) }));
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(made.key); setCopied(true); } catch { setError(new Error('Couldn’t copy. Select the key and copy it by hand.')); }
  };
  if (made) return (
    <Modal open title="Copy the key now" onClose={onClose} footer={<><Button onClick={copy}>{copied ? 'Copied' : 'Copy key'}</Button><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <p className="text-sm">It is shown only once. Treat it like a password: anyone who has it can read{edits.length ? ' and change' : ''} what you chose.</p>
        <code className="panel-inset block select-all break-all p-3 text-xs">{made.key}</code>
      </div>
    </Modal>
  );
  return (
    <Modal open wide title={existing ? `Change access for ${existing.name}` : 'New key'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || (!existing && !form.name.trim()) || !form.areas.length || !form.entity_ids.length || !form.password}>{busy ? 'Saving…' : existing ? 'Save' : 'Make key'}</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        {existing ? <p className="text-sm text-muted">The key stays the same and works with these choices straight away. If the agent doesn’t show the new tools, disconnect it and connect it again.</p> : <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Agent" hint="Use one key for each agent" maxLength={60} value={form.name} onChange={(name) => set({ name })} />
          <Select label="Runs out after" value={form.days} onChange={(days) => set({ days })} options={[7, 30, 90, 180, 365].map((n) => ({ value: String(n), label: `${n} days` }))} />
        </div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">What it can read</div>
            {areas.map((a) => <Toggle key={a.id} label={a.label} hint={a.hint} checked={form.areas.includes(a.id)} onChange={(on) => flip('areas', a.id, on)} />)}
          </div>
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">Whose records</div>
            {entities.map((e) => <Toggle key={e.id} label={e.name} checked={form.entity_ids.includes(e.id)} onChange={(on) => flip('entity_ids', e.id, on)} />)}
          </div>
        </div>
        {offered.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">What it can add and change</div>
            <p className="text-xs text-muted">All off means read only. It can’t delete, send or approve anything, move a record to another owner, or replace a phone number or email address that is already there. Each change is in History. More kinds appear as you turn on areas above.</p>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {offered.map((e) => <Toggle key={e.id} label={e.label} checked={edits.includes(e.id)} onChange={(on) => flip('edits', e.id, on)} />)}
            </div>
          </div>
        )}
        {recipeRights.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">What it can do with recipes</div>
            <p className="text-xs text-muted">It can never start a recipe or answer an approval.</p>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {recipeRights.map((e) => <Toggle key={e.id} label={e.label} hint={e.hint} checked={edits.includes(e.id)} onChange={(on) => flip('edits', e.id, on)} />)}
            </div>
          </div>
        )}
        {edits.length > 0 && <Notice tone="warning">An agent can be misled by text it reads, such as an email or listing. Allow only what you need, and check History now and then.</Notice>}
        <TextInput label="Your password" type="password" autoComplete="current-password" value={form.password} onChange={(password) => set({ password })} />
      </div>
    </Modal>
  );
}
