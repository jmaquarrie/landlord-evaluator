// Settings > Domain: the address this app is known by. Links in emails, alerts and calendars, sign-in
// links, and the addresses given to Vapi, Twilio, FreeAgent, Google, Hermes and n8n all come from here.
import { useState } from 'react';
import { Button, Card, DataTable, Notice, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, TableHeader } from '../components.jsx';

const FOUND = {
  ok: ['success', (r) => `${r.address} opens NectarOS with nothing in the way.`],
  'sign-in': ['warning', (r) => `${r.address} answers with a sign-in page before NectarOS. That is fine for you in a browser, but outside services can't sign in. See “If the domain has its own sign-in page” below.`],
  redirect: ['warning', (r) => (r.to ? `${r.address} sends visitors on to ${r.to}. Save that address instead.` : `${r.address} sends visitors to another page before NectarOS.`)],
  other: ['warning', (r) => `Something answers at ${r.address}, but it isn't NectarOS. Check where the domain points.`],
  unreachable: ['warning', (r) => `Nothing answered at ${r.address} from the NectarOS server. Check the spelling, and that the domain is live.`],
};

export default function DomainSettings() {
  const saved = useLoad(() => api.get('/api/domain'), 'domain-settings');
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const [found, setFound] = useState(null);
  if (saved.loading) return <Loading />;
  if (!saved.data) return <ErrorNotice error={saved.error} onRetry={saved.reload} />;
  const now = saved.data;
  const f = form || { address: now.address, localAddress: now.localAddress };
  const set = (patch) => { setForm({ ...f, ...patch }); setMessage(''); setFound(null); };
  const here = window.location.origin;
  const app = now.using || here;
  const machine = now.machine || here;

  const run = async (name, fn) => {
    setBusy(name);
    setError(null);
    setMessage('');
    setFound(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const check = async (address) => setFound(await api.post('/api/domain/check', { address }));
  const save = () => run('save', async () => {
    const { value } = await api.put('/api/config/settings/domain', { value: f });
    setForm(null);
    saved.setData(await api.get('/api/domain'));
    setMessage(value.address ? `Saved. NectarOS now uses ${value.address}.` : 'Saved. No domain is set.');
    if (value.address) await check(value.address);
  });

  const uses = [
    ['Links in emails, alerts, calendars and sign-in links', app],
    ['Vapi call results', `${app}/webhooks/calls/vapi`],
    ['Twilio texts', `${app}/webhooks/sms/twilio`],
    ['Incoming email', `${app}/webhooks/email`],
    ['Telegram approvals', `${app}/api/recipes/webhooks/telegram`],
    ['FreeAgent sign-in', `${app}/api/freeagent/callback`],
    ['Google Drive sign-in', `${app}/api/storage/gdrive/callback`],
    ['Hermes (APP_URL) and n8n (NECTAROS_URL)', machine],
  ];

  return (
    <>
      <Card title="Domain" info="The address you open NectarOS at. Every link and callback the app gives out uses it.">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <ErrorNotice error={error} />
          {message && <Notice tone="success">{message}</Notice>}
          {found && <Notice tone={FOUND[found.state][0]}>{FOUND[found.state][1](found)}</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput label="Domain" value={f.address} onChange={(address) => set({ address })} placeholder="https://app.example.com" autoComplete="off" spellCheck={false}
              hint={now.fromServer ? `Using ${now.using} from the server's .env until you save one here.` : 'Only the address, with nothing after it.'} />
            <TextInput label="Home network address (optional)" value={f.localAddress} onChange={(localAddress) => set({ localAddress })} placeholder="http://192.168.1.20:8787" autoComplete="off" spellCheck={false}
              hint="For Hermes and n8n only, if they run at home and the domain has its own sign-in page. Leave blank to use the domain." />
          </div>
          {now.address.startsWith('http:') && <Notice tone="warning">Vapi, Google sign-in and phone alerts only work with an address that starts with https.</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={!!busy || !form}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
            <Button disabled={!!busy || !f.address} onClick={() => run('check', () => check(f.address))}>{busy === 'check' ? 'Checking…' : 'Check domain'}</Button>
          </div>
        </form>
      </Card>
      <Card padded={false}>
        <TableHeader title="Addresses in use" info="FreeAgent, Google, Twilio and Telegram keep their own copy, so change it there too when the domain changes." />
        <DataTable>
          <tbody>
            {uses.map(([label, value]) => <tr key={label}><td>{label}</td><td className="break-all font-mono text-xs">{value}</td></tr>)}
          </tbody>
        </DataTable>
      </Card>
      <Card title="If the domain has its own sign-in page">
        <div className="space-y-2 text-sm">
          <p>Cloudflare Access, for example, asks people to sign in before they reach NectarOS. Services such as Vapi and Twilio can't do that, so let these paths through without a sign-in. In Cloudflare, add an Access application for each path with a Bypass policy for everyone:</p>
          <ul className="list-disc space-y-1 pl-5 font-mono text-xs"><li>/webhooks/*</li><li>/api/recipes/webhooks/*</li><li>/api/calendar/feed/*</li></ul>
          <p>NectarOS still checks the secret or signature on each of them. Keep everything else behind the sign-in.</p>
          <p>Hermes, n8n and the Chrome extension also can't get past it. Fill in the home network address above for Hermes and n8n, and keep that address in the extension's own settings.</p>
        </div>
      </Card>
    </>
  );
}
