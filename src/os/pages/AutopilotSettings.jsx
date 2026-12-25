import { useState } from 'react';
import { Button, Card, DataTable, Notice, NumberInput, Select, Tag, Toggle } from '../../components/ui.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, TableHeader } from '../components.jsx';
import { dayMonth } from '../format.js';
import { useUnsavedGuard } from '../../lib/useUnsavedGuard.js';

const TIER_LABELS = {
  ask: 'Always ask first',
  undo: 'Undo window (auto-send unless cancelled)',
  auto: 'Auto-run & log',
};

const JOBS = [
  ['freeagent_sync', 'FreeAgent sync', 'Keeps bank lines, bills, and P&L up to date without n8n.'],
  ['chasers', 'Certificate & repair chasers', 'Drafts emails to letting agents for missing certificates or over-limit repairs.'],
  ['google_sync', 'Google Gmail & Calendar sync', 'Imports new email and calendar events via direct Google OAuth.'],
  ['undo_approvals', 'Undo-window queue', 'Approves queued items once their cancel window has passed.'],
  ['daily_events', 'Daily recipe events', 'Checks overdue rent and expiring certificates to fire event recipes.'],
  ['maintenance', 'Repairs tracker', 'Advances open repair jobs from replies, quotes, photos, and books lines.'],
  ['agent_watch', 'Letting agent watchdog', 'Spots unanswered questions, fee mismatches, and rent discrepancies.'],
  ['rental_rules', 'Rental rules refresh', 'Refreshes regional rental law references.'],
];

function fmtTime(iso) {
  if (!iso) return 'Never run';
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${dayMonth(iso)}, ${time}`;
}

export default function AutopilotSettings() {
  const auto = useLoad(() => api.get('/api/autopilot'), 'autopilot');
  const google = useLoad(() => api.get('/api/google/status'), 'google-status');
  const portals = useLoad(() => api.get('/api/portals'), 'portal-links');

  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [newSecret, setNewSecret] = useState('');
  useUnsavedGuard(Boolean(draft));

  if (auto.loading) return <Loading />;
  if (!auto.data) return <ErrorNotice error={auto.error} onRetry={auto.reload} />;

  const cfg = draft || auto.data.settings;
  const runs = auto.data.runs || {};
  const set = (patch) => { setDraft({ ...cfg, ...patch }); setMessage(''); };
  const setTier = (k, v) => set({ tiers: { ...cfg.tiers, [k]: v } });

  const act = async (key, fn) => {
    setBusy(key);
    setError(null);
    setMessage('');
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(''); }
  };

  const save = () => act('save', async () => {
    const res = await api.put('/api/autopilot', cfg);
    setDraft(null);
    auto.setData({ ...auto.data, settings: res.settings });
    setMessage('Autopilot settings saved.');
  });

  const runJob = (jobKey) => act(`run:${jobKey}`, async () => {
    const res = await api.post(`/api/autopilot/run/${jobKey}`, {});
    auto.setData({ ...auto.data, runs: res.runs });
    setMessage(`Ran ${jobKey.replace(/_/g, ' ')}.`);
  });

  const connectGoogle = () => act('google-connect', async () => {
    const { url } = await api.post('/api/google/connect', { scopes: ['gmail', 'calendar'] });
    window.location.href = url;
  });

  const disconnectGoogle = async () => {
    if (!await confirmDialog({ title: 'Disconnect Google Gmail & Calendar?', body: 'Direct syncing will stop until you reconnect.', confirmLabel: 'Disconnect', danger: true })) return;
    await act('google-disconnect', async () => {
      await api.del('/api/google/disconnect');
      google.reload();
      setMessage('Google Gmail & Calendar disconnected.');
    });
  };

  const revokePortal = async (id) => {
    if (!await confirmDialog({ title: 'Revoke upload link?', body: 'Anyone using this link will immediately lose access.', confirmLabel: 'Revoke', danger: true })) return;
    await act(`revoke:${id}`, async () => {
      await api.del(`/api/portals/${id}`);
      portals.reload();
      setMessage('Upload link revoked.');
    });
  };

  const g = google.data;

  return (
    <>
      <ErrorNotice error={error} />
      {message && <Notice tone="success">{message}</Notice>}

      <Card title="Autopilot schedules and rules" info="Runs inside NectarOS without needing n8n cron workflows. Offers and legal notices always ask first.">
        <div className="space-y-3 sm:space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Toggle
              checked={cfg.freeagentSyncEnabled}
              onChange={(freeagentSyncEnabled) => set({ freeagentSyncEnabled })}
              label="Built-in FreeAgent sync"
              hint="Syncs connected entities automatically on a schedule."
            />
            <div className={!cfg.freeagentSyncEnabled ? 'opacity-50 pointer-events-none' : undefined}>
              <NumberInput
                label="FreeAgent sync interval (hours)"
                min={1} max={168}
                value={cfg.freeagentSyncHours}
                onChange={(freeagentSyncHours) => set({ freeagentSyncHours })}
              />
            </div>
            <Toggle
              checked={cfg.chasersEnabled}
              onChange={(chasersEnabled) => set({ chasersEnabled })}
              label="Daily certificate & repair chasers"
              hint="Runs once a day in UK time."
            />
            <div className={!cfg.chasersEnabled ? 'opacity-50 pointer-events-none' : undefined}>
              <NumberInput
                label="Chaser hour (UK, 0–23)"
                min={0} max={23}
                value={cfg.chasersHourUk}
                onChange={(chasersHourUk) => set({ chasersHourUk })}
              />
            </div>
            <Toggle
              checked={cfg.googleSyncEnabled}
              onChange={(googleSyncEnabled) => set({ googleSyncEnabled })}
              label="Direct Google Gmail & Calendar sync"
              hint="Syncs when connected below."
            />
            <div className={!cfg.googleSyncEnabled ? 'opacity-50 pointer-events-none' : undefined}>
              <NumberInput
                label="Google sync interval (minutes)"
                min={2} max={1440}
                value={cfg.googleSyncMinutes}
                onChange={(googleSyncMinutes) => set({ googleSyncMinutes })}
              />
            </div>
            <Toggle
              checked={cfg.autoFileCertificates}
              onChange={(autoFileCertificates) => set({ autoFileCertificates })}
              label="Auto-file clear emailed certificates"
              hint="Only files when property, certificate type, and a future expiry date match cleanly."
            />
            <Toggle
              checked={cfg.autoPostCleanStatements}
              onChange={(autoPostCleanStatements) => set({ autoPostCleanStatements })}
              label="Auto-post clean agent statements"
              hint="Only posts statements with zero errors, zero warnings, and every line matched."
            />
            <Toggle
              checked={cfg.maintenanceAiFallback}
              onChange={(maintenanceAiFallback) => set({ maintenanceAiFallback })}
              label="AI fallback for unclear repair emails"
              hint="Only used when word lists find ambiguous quotes (confidence ≥ 80%)."
            />
            <NumberInput
              label="Small repair undo-window cap (£)"
              min={0} max={5000}
              value={cfg.maintenanceAutoApproveUnderGbp}
              onChange={(maintenanceAutoApproveUnderGbp) => set({ maintenanceAutoApproveUnderGbp })}
              hint="0 keeps all quote approvals manual."
            />
            <NumberInput
              label="Undo window (minutes)"
              min={5} max={120}
              value={cfg.undoWindowMinutes}
              onChange={(undoWindowMinutes) => set({ undoWindowMinutes })}
              hint={`${auto.data.pendingUndoCount || 0} item(s) currently waiting in undo window.`}
            />
          </div>

          <div className="border-t border-line pt-4">
            <div className="mb-2 text-xs font-semibold text-ink">Autonomy tiers</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Routine certificate/repair chasers"
                value={cfg.tiers.routineChasers}
                onChange={(v) => setTier('routineChasers', v)}
                options={['ask', 'undo', 'auto'].map((v) => ({ value: v, label: TIER_LABELS[v] }))}
              />
              <Select
                label="Repair follow-up emails"
                value={cfg.tiers.repairFollowUps}
                onChange={(v) => setTier('repairFollowUps', v)}
                options={['ask', 'undo'].map((v) => ({ value: v, label: TIER_LABELS[v] }))}
              />
              <Select
                label="Small repair quotes (under cap)"
                value={cfg.tiers.repairSmallQuotes}
                onChange={(v) => setTier('repairSmallQuotes', v)}
                options={['ask', 'undo'].map((v) => ({ value: v, label: TIER_LABELS[v] }))}
              />
              <Select
                label="Recipe communications"
                value={cfg.tiers.recipeComms}
                onChange={(v) => setTier('recipeComms', v)}
                options={['ask', 'undo'].map((v) => ({ value: v, label: TIER_LABELS[v] }))}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            {draft && <Button onClick={() => setDraft(null)}>Cancel</Button>}
            <Button variant="primary" disabled={!draft || busy === 'save'} onClick={save}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </Card>

      <Card padded={false}>
        <TableHeader title="Background jobs" info="One place to check when each automated loop last ran or trigger it right now." />
        <DataTable>
          <thead>
            <tr>
              <th>Job</th>
              <th>Last run</th>
              <th>Result</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {JOBS.map(([key, label, desc]) => {
              const r = runs[key];
              return (
                <tr key={key}>
                  <td>
                    <div className="font-semibold text-ink">{label}</div>
                    <div className="text-2xs text-muted">{desc}</div>
                  </td>
                  <td className="whitespace-nowrap text-xs text-muted">{fmtTime(r?.last_run_at)}</td>
                  <td className="text-xs">
                    {r ? (
                      <div className="flex items-center gap-2">
                        <Tag tone={r.last_ok ? 'success' : 'danger'}>{r.last_ok ? 'OK' : 'Error'}</Tag>
                        <span className="text-muted">{r.last_error || r.last_summary || ''}</span>
                      </div>
                    ) : <span className="text-muted">—</span>}
                  </td>
                  <td className="text-right">
                    <Button size="sm" disabled={Boolean(busy)} onClick={() => runJob(key)}>
                      {busy === `run:${key}` ? 'Running…' : 'Run now'}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </Card>

      <Card title="Direct Google Gmail and Calendar" info="Connect your Google account directly over HTTPS. Reuses GOOGLE_CLIENT_ID/SECRET or GDRIVE_CLIENT_ID/SECRET.">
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
                    <Button size="sm" disabled={Boolean(busy)} onClick={() => act('google-sync', async () => {
                      const res = await api.post('/api/google/sync', {});
                      setMessage(`Synced Gmail (${res.mail?.imported || 0} new) and Calendar (${res.cal?.calendars || 0} calendars).`);
                    })}>
                      {busy === 'google-sync' ? 'Syncing…' : 'Sync now'}
                    </Button>
                    <Button size="sm" variant="danger" disabled={Boolean(busy)} onClick={disconnectGoogle}>Disconnect</Button>
                  </>
                ) : (
                  <Button size="sm" variant="primary" disabled={!g.configured || Boolean(busy)} onClick={connectGoogle}>
                    Connect Google
                  </Button>
                )}
              </div>
            </div>
            <div className="panel-inset p-3 text-xs space-y-1.5">
              <div><strong>Optional Gmail Pub/Sub push URL:</strong> <span className="font-mono break-all">{g.webhookUrl || '(set Domain first)'}</span></div>
              <div className="flex flex-wrap items-center gap-2">
                <span>Secret configured: <strong>{g.hasPubsubSecret ? 'Yes' : 'No'}</strong></span>
                <Button size="sm" disabled={Boolean(busy)} onClick={() => act('pubsub-secret', async () => {
                  const res = await api.post('/api/google/pubsub-secret', {});
                  setNewSecret(res.secret);
                  google.reload();
                })}>
                  {g.hasPubsubSecret ? 'Rotate secret' : 'Create secret'}
                </Button>
              </div>
              {newSecret && (
                <div className="panel-inset p-2 font-mono break-all text-ink">
                  {newSecret}
                </div>
              )}
            </div>
          </div>
        ) : <ErrorNotice error={google.error} onRetry={google.reload} />}
      </Card>

      <Card padded={false}>
        <TableHeader title="Active upload links" info="External magic-link portals shared with contractors, tenants, or letting agents." />
        {portals.loading ? <div className="p-4"><Loading /></div> : (
          <DataTable>
            <thead>
              <tr>
                <th>Portal</th>
                <th>Property / Job</th>
                <th>Uses</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(portals.data || []).length === 0 ? (
                <tr><td colSpan={5} className="text-center text-xs text-muted">No upload links created yet.</td></tr>
              ) : (portals.data || []).map((p) => (
                <tr key={p.id}>
                  <td>
                    <div className="font-semibold text-ink">{p.title || p.kind}</div>
                    <div className="text-2xs text-muted">{p.kind.replace(/_/g, ' ')}{p.recipient_name ? ` · ${p.recipient_name}` : ''}</div>
                  </td>
                  <td className="text-xs text-muted">{p.property_name || p.project_name || '—'}</td>
                  <td className="text-xs tabular-nums">{p.submissions_count} / {p.max_submissions}</td>
                  <td className="text-xs text-muted">
                    {p.revoked_at ? <Tag tone="neutral">Revoked</Tag> : dayMonth(p.expires_at)}
                  </td>
                  <td className="text-right">
                    {!p.revoked_at && (
                      <Button size="sm" variant="danger" disabled={Boolean(busy)} onClick={() => revokePortal(p.id)}>
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </Card>
    </>
  );
}
