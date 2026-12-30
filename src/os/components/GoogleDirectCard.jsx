import { useState } from 'react';
import { Button, Card, Notice, RefreshButton, Tag } from '../../components/ui.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

export default function GoogleDirectCard() {
  const google = useLoad(() => api.get('/api/google/status'), 'google-status');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [newSecret, setNewSecret] = useState('');

  const act = async (key, fn) => {
    setBusy(key);
    setError(null);
    setMessage('');
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(''); }
  };

  const connectGoogle = () => act('google-connect', async () => {
    const { url } = await api.post('/api/google/connect', { scopes: ['gmail', 'calendar'] });
    window.location.href = url;
  });

  const disconnectGoogle = async () => {
    if (!await confirmDialog({ title: 'Disconnect Google Gmail & Calendar?', message: 'Direct refreshing will stop until you reconnect.', confirmLabel: 'Disconnect', danger: true })) return;
    await act('google-disconnect', async () => {
      await api.del('/api/google/disconnect');
      google.reload();
      setMessage('Google Gmail & Calendar disconnected.');
    });
  };

  const g = google.data;

  return (
    <Card title="Direct Google Gmail and Calendar" info="Connect your Google account directly over HTTPS. Reuses GOOGLE_CLIENT_ID/SECRET or GDRIVE_CLIENT_ID/SECRET.">
      <ErrorNotice error={error} />
      {message && <div className="mb-3"><Notice tone="success">{message}</Notice></div>}
      {google.loading ? <Loading /> : g ? (
        <div className="space-y-3 text-sm">
          {!g.configured && (
            <Notice tone="warning">
              Set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> (or reuse your Drive credentials) plus your HTTPS Domain in Settings › Domain.
            </Notice>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Tag tone={g.connected ? 'success' : 'neutral'}>{g.connected ? 'Connected' : 'Not connected'}</Tag>
                {g.connected && g.email && <span className="font-semibold text-ink">{g.email}</span>}
              </div>
              <div className="text-2xs text-muted">
                Redirect URI: <span className="font-mono">{g.redirectUri || '(set Domain first)'}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {g.connected ? (
                <>
                  <RefreshButton disabled={Boolean(busy)} onClick={() => act('google-sync', async () => {
                    const res = await api.post('/api/google/sync', {});
                    setMessage(`Refreshed Gmail (${res.mail?.imported || 0} new) and Calendar (${res.cal?.calendars || 0} calendars).`);
                  })} busy={busy === 'google-sync'} />
                  <Button variant="danger" disabled={Boolean(busy)} onClick={disconnectGoogle}>Disconnect</Button>
                </>
              ) : (
                <Button disabled={!g.configured || Boolean(busy)} onClick={connectGoogle}>
                  Connect Google
                </Button>
              )}
            </div>
          </div>
          <div className="panel-inset space-y-1.5 p-3 text-xs">
            <div><strong>Optional Gmail Pub/Sub push URL:</strong> <span className="font-mono break-all">{g.webhookUrl || '(set Domain first)'}</span></div>
            <div className="flex flex-wrap items-center gap-2">
              <span>Secret configured: <strong>{g.hasPubsubSecret ? 'Yes' : 'No'}</strong></span>
              <Button disabled={Boolean(busy)} onClick={() => act('pubsub-secret', async () => {
                const res = await api.post('/api/google/pubsub-secret', {});
                setNewSecret(res.secret);
                google.reload();
              })}>
                {g.hasPubsubSecret ? 'Rotate secret' : 'Create secret'}
              </Button>
            </div>
            {newSecret && (
              <div className="panel-inset break-all p-2 font-mono text-ink">
                {newSecret}
              </div>
            )}
          </div>
        </div>
      ) : <ErrorNotice error={google.error} onRetry={google.reload} />}
    </Card>
  );
}
