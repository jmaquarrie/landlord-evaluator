// Settings > Workflows: the n8n API key the Sync button in Email uses (F-492).
import { useState } from 'react';
import { Button, Card, Notice, Tag, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { DEFAULT_WORKFLOW_URL } from '../../lib/workflowUrl.js';

export default function N8nKeySettings() {
  const status = useLoad(() => api.get('/api/hermes/n8n'), 'n8n-connection');
  const editor = useLoad(async () => (await api.get('/api/config/settings')).workflows?.url || DEFAULT_WORKFLOW_URL, 'n8n-editor-url');
  const [url, setUrl] = useState(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  if (status.loading || editor.loading) return <Loading />;
  if (!status.data) return <ErrorNotice error={status.error} onRetry={status.reload} />;
  const { configured, unreadable } = status.data;
  const address = url ?? status.data.url ?? editor.data ?? DEFAULT_WORKFLOW_URL;

  const run = async (name, fn) => {
    setBusy(name);
    setError(null);
    setResult(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const check = async () => setResult(await api.post('/api/hermes/n8n/check'));
  const save = (value) => run(value ? 'save' : 'remove', async () => {
    status.setData(await api.put('/api/hermes/n8n', { url: address, key: value }));
    setKey('');
    if (value) await check();
  });

  return (
    <Card title="Email sync" info="Lets the Refresh button in Email make n8n check your inboxes straight away. It switches each mail workflow that is on off and on again, which makes n8n look at the mailbox">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <Tag tone={configured ? 'success' : 'warning'}>{configured ? 'Key set' : 'Not set up'}</Tag>
          {unreadable && <span>The saved key can no longer be read, because APP_SECRET on the server has changed. Paste it again.</span>}
        </div>
        <ErrorNotice error={error} />
        {result && <Notice tone={result.ok ? 'success' : 'warning'}>{result.message}</Notice>}
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(key.trim()); }}>
          <TextInput label="n8n address" value={address} onChange={setUrl} hint="As this server reaches it. Changing it needs the key again." />
          <TextInput type="password" autoComplete="off" label="n8n API key" value={key} onChange={setKey}
            placeholder={configured ? 'Saved. Paste a new key to replace it' : 'Paste your key'}
            hint="In n8n, open Settings, then n8n API, and create a key. Kept on your server and never shown again." />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={!!busy || !key.trim()}>{busy === 'save' ? 'Saving…' : 'Save key'}</Button>
            {configured && <Button disabled={!!busy} onClick={() => run('check', check)}>{busy === 'check' ? 'Checking…' : 'Check key'}</Button>}
            {(configured || unreadable) && <Button variant="danger" disabled={!!busy} onClick={() => save('')}>Remove key</Button>}
          </div>
        </form>
      </div>
    </Card>
  );
}
