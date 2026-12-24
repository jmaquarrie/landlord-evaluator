// Settings > Google Drive: connect Drive to attach files from it (Google's picker) and,
// optionally, to keep a copy of every uploaded file there.
import { useState } from 'react';
import { Button, Card, Notice, Toggle, TextInput } from '../../components/ui.jsx';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useAppUrls } from '../appUrls.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';

export function StorageSettings() {
  const session = useSession();
  const appUrls = useAppUrls();
  const status = useLoad(() => api.get('/api/storage/status'), 'storage-status');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [appId, setAppId] = useState('');
  const [apiKey, setApiKey] = useState('');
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
  const connect = (previews) => run('c', async () => { window.location.href = (await api.post('/api/storage/gdrive/connect', { previews })).url; });
  const save = (patch) => run('save', () => api.put('/api/config/settings/storage', { value: { mode: s.mode, keepLocalCopy: s.keepLocalCopy, folderName: 'NectarOS', ...patch } }));
  return (
    <Card title="Google Drive" info="Attach files from Drive, and keep copies of uploads there">
      {q.drive === 'connected' && <Notice tone="success">Google Drive is connected.</Notice>}
      {q.drive_error && <Notice tone="danger">Google sign-in did not finish: {q.drive_error}</Notice>}
      {msg && <Notice tone="success">{msg}</Notice>}
      <ErrorNotice error={error} />
      <p className="text-sm text-muted">{s.files} file{s.files === 1 ? '' : 's'} · {s.in_drive} in Drive{s.drive_only ? ` · ${s.drive_only} only in Drive` : ''}</p>
      {!s.configured ? (
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
          <li>In Google Cloud Console (free), create a project, turn on the Google Drive API and make an OAuth client of type "Web application".</li>
          <li>Add the redirect address: <code>{appUrls.app}/api/storage/gdrive/callback</code>.</li>
          <li>Put <code>GDRIVE_CLIENT_ID</code>, <code>GDRIVE_CLIENT_SECRET</code> and <code>GDRIVE_REDIRECT_URI</code> in the server's <code>.env</code> and restart. The app only asks to see files it creates or you pick.</li>
          <li>To attach files already in Drive: turn on the Google Picker API, create an API key restricted to it, and set <code>GDRIVE_API_KEY</code> and <code>GDRIVE_APP_ID</code> (the project number). All free.</li>
        </ol>
      ) : !s.connected ? (
        <Button className="mt-3" variant="primary" disabled={!!busy} onClick={() => connect(false)}>Connect Google Drive</Button>
      ) : (
        <div className="mt-3 space-y-3">
          <Notice tone="success">Drive is signed in. Use “Files shared with NectarOS” for files already available to this app.</Notice>
          {s.pickerIssue && <Notice>{s.pickerIssue}</Notice>}
          <details className="rounded-md border border-line p-3 text-sm">
            <summary>Google Picker · {s.pickerOverride ? 'Saved key' : 'Server settings'}</summary>
            <div className="mt-3 space-y-3">
              <p>If Google says the developer key is invalid, check the Picker API is enabled in the same Google Cloud project as the Drive sign-in. Use its numeric project number and restrict the browser key to Google Picker and this website.</p>
              <p className="break-all font-mono text-xs">{[...new Set([appUrls.app, window.location.origin])].map((a) => <span key={a} className="block">{a}/*</span>)}</p>
              {!s.projectKnown && <TextInput label="Google Cloud project number" inputMode="numeric" value={appId} onChange={setAppId}/>}
              <TextInput type="password" autoComplete="off" label="New Picker browser API key" value={apiKey} onChange={setApiKey}
                info="Use a browser key, never the OAuth client secret." />
              <div className="flex flex-wrap gap-2">
                <Button disabled={!!busy || !apiKey || !(appId || s.projectKnown)} onClick={() => run('key',async () => {
                  await api.put('/api/storage/gdrive/picker',{apiKey,appId});
                  setApiKey(''); setAppId(''); setMsg('Picker settings saved. Try choosing a file on a record.');
                })}>Save picker settings</Button>
                {s.pickerOverride && <Button disabled={!!busy} onClick={() => run('reset',()=>api.put('/api/storage/gdrive/picker',{useServer:true}))}>Use server settings</Button>}
              </div>
            </div>
          </details>
          <Toggle checked={s.previews} onChange={connect} label="Let NectarOS read my whole Drive"
            info="Shows previews when choosing from Drive, and lists every file on an iPhone or iPad. Google only shows pictures to an app that is allowed to read your Drive, so this signs in again and asks for that. Off: names only, and NectarOS sees just the files you pick on a computer." />
          <Toggle checked={s.mode === 'gdrive'} onChange={(v) => save({ mode: v ? 'gdrive' : 'local' })} label="Copy new files to Google Drive" />
          <Toggle checked={s.keepLocalCopy} onChange={(v) => save({ keepLocalCopy: v })} label="Keep a copy on this server too"
            info="Off saves disk; files come back from Drive" />
          <div className="flex flex-wrap gap-2">
            {s.mode === 'gdrive' && s.files > s.in_drive && (
              <Button disabled={!!busy} onClick={() => run('p', async () => { const r = await api.post('/api/storage/gdrive/push'); setMsg(`Copied ${r.copied} file${r.copied === 1 ? '' : 's'} to Drive${r.failed ? `, ${r.failed} failed` : ''}${r.tidied ? `; removed ${r.tidied} local copies` : ''}.`); })}>
                {busy === 'p' ? 'Copying…' : `Copy ${s.files - s.in_drive} older file${s.files - s.in_drive === 1 ? '' : 's'} to Drive`}
              </Button>
            )}
            <Button variant="ghost" disabled={!!busy} onClick={async () => {
              if (!(await confirmDialog({
                title: 'Disconnect Google Drive',
                message: 'Disconnect Google Drive? Files already there stay there.',
                confirmLabel: 'Disconnect',
                cancelLabel: 'Cancel',
                danger: true,
              }))) return;
              run('d', () => api.del('/api/storage/gdrive'));
            }}>Disconnect</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
