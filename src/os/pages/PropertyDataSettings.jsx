// Settings > Property data: the key for the government's energy certificate register.
import { useState } from 'react';
import { Button, Card, Notice, Tag, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

const SOURCES = {
  settings: 'Using the key saved here.',
  server: 'Using EPC_API_KEY from the server. A key saved here is used instead.',
  legacy: 'Using the older email and key from the server. A key saved here is used instead.',
  unreadable: 'The saved key can no longer be read, because APP_SECRET on the server has changed. Paste it again.',
};

export default function PropertyDataSettings() {
  const session = useSession();
  const status = useLoad(() => api.get('/api/area/epc-key'), 'epc-key');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  if (!session.isOwner) return <Notice>Only the owner can change this.</Notice>;
  if (status.loading) return <Loading />;
  if (!status.data) return <ErrorNotice error={status.error} onRetry={status.reload} />;
  const { configured, source } = status.data;

  const run = async (name, fn) => {
    setBusy(name);
    setError(null);
    setResult(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const check = async () => setResult(await api.post('/api/area/epc-key/check'));
  // A new key is tried straight away, so a wrong one is found here and not on a property page.
  const save = (value) => run(value ? 'save' : 'remove', async () => {
    status.setData(await api.put('/api/area/epc-key', { key: value }));
    setKey('');
    if (value) await check();
  });

  return (
    <Card title="Energy certificates" info="Looks up EPC ratings on the government register for your properties and in Area finder">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <Tag tone={configured ? 'success' : 'warning'}>{configured ? 'Key set' : 'Not set up'}</Tag>
          {source && <span>{SOURCES[source]}</span>}
        </div>
        <ErrorNotice error={error} />
        {result && <Notice tone={result.ok ? 'success' : 'warning'}>{result.message}</Notice>}
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(key.trim()); }}>
          <TextInput type="password" autoComplete="off" label="EPC API key" value={key} onChange={setKey}
            placeholder={source === 'settings' ? 'Saved. Paste a new key to replace it' : 'Paste your key'}
            hint="Kept on your server and never shown again." />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={!!busy || !key.trim()}>{busy === 'save' ? 'Saving…' : 'Save key'}</Button>
            {configured && source !== 'legacy' && <Button disabled={!!busy} onClick={() => run('check', check)}>{busy === 'check' ? 'Checking…' : 'Check key'}</Button>}
            {['settings', 'unreadable'].includes(source) && <Button variant="danger" disabled={!!busy} onClick={() => save('')}>Remove key</Button>}
            <a className="text-sm font-medium text-brand hover:underline" href="https://get-energy-performance-data.communities.gov.uk" target="_blank" rel="noreferrer">Get a free key ↗</a>
          </div>
        </form>
      </div>
    </Card>
  );
}
