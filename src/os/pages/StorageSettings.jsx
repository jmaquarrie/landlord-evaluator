// Settings > Server and data > File storage: local disk, optionally copied to Google Drive.
import { useState } from 'react';
import { Button, Card, Notice, Toggle } from '../../components/ui.jsx';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';

export function StorageSettings() {
  const session = useSession();
  const status = useLoad(() => api.get('/api/storage/status'), 'storage-status');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const q = hashQuery();
  if (!session.isOwner) return null;
  if (status.loading) return <Loading />;
  if (status.error) return <ErrorNotice error={status.error} onRetry={status.reload} />;
  const s = status.data;
  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    setMsg(null);
    try { await fn(); status.reload(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const save = (patch) => run('save', () => api.put('/api/config/settings/storage', { value: { mode: s.mode, keepLocalCopy: s.keepLocalCopy, folderName: 'Property OS', ...patch } }));
  return (
    <Card title="File storage" subtitle="Documents and photos are kept on this server. Google Drive can hold a copy too, in a 'Property OS' folder the app creates.">
      {q.drive === 'connected' && <Notice tone="success">Google Drive is connected.</Notice>}
      {q.drive_error && <Notice tone="danger">Google sign-in did not finish: {q.drive_error}</Notice>}
      {msg && <Notice tone="success">{msg}</Notice>}
      <ErrorNotice error={error} />
      <p className="text-sm text-muted">{s.files} file{s.files === 1 ? '' : 's'} · {s.in_drive} in Drive{s.drive_only ? ` · ${s.drive_only} only in Drive` : ''}</p>
      {!s.configured ? (
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
          <li>In Google Cloud Console (free), create a project, turn on the Google Drive API and make an OAuth client of type "Web application".</li>
          <li>Add the redirect address: your server's address followed by <code>/api/storage/gdrive/callback</code>.</li>
          <li>Put <code>GDRIVE_CLIENT_ID</code>, <code>GDRIVE_CLIENT_SECRET</code> and <code>GDRIVE_REDIRECT_URI</code> in the server's <code>.env</code> and restart. The app only asks to see files it creates.</li>
        </ol>
      ) : !s.connected ? (
        <Button className="mt-3" variant="primary" disabled={!!busy} onClick={() => run('c', async () => { window.location.href = (await api.post('/api/storage/gdrive/connect')).url; })}>Connect Google Drive</Button>
      ) : (
        <div className="mt-3 space-y-3">
          <Toggle checked={s.mode === 'gdrive'} onChange={(v) => save({ mode: v ? 'gdrive' : 'local' })} label="Copy new files to Google Drive" />
          <Toggle checked={s.keepLocalCopy} onChange={(v) => save({ keepLocalCopy: v })} label="Keep a copy on this server too"
            hint="Off saves disk space: files are fetched back from Drive when opened. Backups then need Drive as well." />
          <div className="flex flex-wrap gap-2">
            {s.mode === 'gdrive' && s.files > s.in_drive && (
              <Button disabled={!!busy} onClick={() => run('p', async () => { const r = await api.post('/api/storage/gdrive/push'); setMsg(`Copied ${r.copied} file${r.copied === 1 ? '' : 's'} to Drive${r.failed ? `, ${r.failed} failed` : ''}${r.tidied ? `; removed ${r.tidied} local copies` : ''}.`); })}>
                {busy === 'p' ? 'Copying…' : `Copy ${s.files - s.in_drive} older file${s.files - s.in_drive === 1 ? '' : 's'} to Drive`}
              </Button>
            )}
            <Button variant="ghost" disabled={!!busy} onClick={() => { if (window.confirm('Disconnect Google Drive? Files already there stay there.')) run('d', () => api.del('/api/storage/gdrive')); }}>Disconnect</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
