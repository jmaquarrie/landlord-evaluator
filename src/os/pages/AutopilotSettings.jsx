import { useState } from 'react';
import { Button, Card, DataTable, Notice, NumberInput, Tag, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';
import { useUnsavedGuard } from '../../lib/useUnsavedGuard.js';

const JOBS = [
  ['freeagent_sync', 'FreeAgent refresh', 'Keeps bank lines, bills, and P&L up to date without n8n.'],
  ['chasers', 'Certificate & repair chasers', 'Drafts emails to letting agents for missing certificates or over-limit repairs.'],
  ['google_sync', 'Google Gmail & Calendar refresh', 'Imports new email and calendar events via direct Google OAuth.'],
  ['undo_approvals', 'Messages on a timer', 'Sends each one when the time to stop it has passed.'],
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

export default function AutopilotSettings({ jobsOnly = false }) {
  const auto = useLoad(() => api.get('/api/autopilot'), 'autopilot');

  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  useUnsavedGuard(Boolean(draft));

  if (auto.loading) return <Loading />;
  if (!auto.data) return <ErrorNotice error={auto.error} onRetry={auto.reload} />;

  const cfg = draft || auto.data.settings;
  const runs = auto.data.runs || {};
  const set = (patch) => { setDraft({ ...cfg, ...patch }); setMessage(''); };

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

  return (
    <>
      <ErrorNotice error={error} />
      {message && <Notice tone="success">{message}</Notice>}

      {!jobsOnly && <Card title="Autopilot schedules and rules" info="Runs inside NectarOS without needing n8n cron workflows.">
        <div className="space-y-3 sm:space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Toggle
              checked={cfg.freeagentSyncEnabled}
              onChange={(freeagentSyncEnabled) => set({ freeagentSyncEnabled })}
              label="Built-in FreeAgent refresh"
              hint="Refreshes connected entities automatically on a schedule."
            />
            <div className={!cfg.freeagentSyncEnabled ? 'opacity-50 pointer-events-none' : undefined}>
              <NumberInput
                label="FreeAgent refresh interval (hours)"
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
              label="Direct Google Gmail & Calendar refresh"
              hint={<>Set up in <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/email?card=Direct%20Google%20Gmail%20and%20Calendar">Settings › Email</a>.</>}
            />
            <div className={!cfg.googleSyncEnabled ? 'opacity-50 pointer-events-none' : undefined}>
              <NumberInput
                label="Google refresh interval (minutes)"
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
              label="Accept repair quotes up to (£)"
              min={0} max={5000}
              value={cfg.maintenanceAutoApproveUnderGbp}
              onChange={(maintenanceAutoApproveUnderGbp) => set({ maintenanceAutoApproveUnderGbp })}
              hint={<>0 asks you about every quote. For manual approvals see <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/work">Work › Approval limits</a>.</>}
            />
            <NumberInput
              label="Minutes to stop a message"
              min={5} max={120}
              value={cfg.undoWindowMinutes}
              onChange={(undoWindowMinutes) => set({ undoWindowMinutes })}
              hint={`${auto.data.pendingUndoCount || 0} waiting to go now.`}
            />
          </div>

          <p className="border-t border-line pt-3 text-sm text-muted">What goes without asking you is in <a className="font-medium text-ink underline decoration-edge underline-offset-2" href="#/settings/sending">Message approval</a>.</p>

          <div className="flex items-center justify-end gap-2">
            {draft && <Button onClick={() => setDraft(null)}>Cancel</Button>}
            <Button variant="primary" disabled={!draft || busy === 'save'} onClick={save}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </Card>}

      {jobsOnly && <Card padded={false} title="Background jobs" subtitle="When each one last ran" info="Run one now if you don't want to wait for its next turn.">
        <DataTable>
          <thead>
            <tr>
              <th>Job</th>
              <th>Last run</th>
              <th>Result</th>
              <th><span className="sr-only">Actions</span></th>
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
                    <Button disabled={Boolean(busy)} onClick={() => runJob(key)}>
                      {busy === `run:${key}` ? 'Running…' : 'Run now'}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </Card>}
    </>
  );
}
