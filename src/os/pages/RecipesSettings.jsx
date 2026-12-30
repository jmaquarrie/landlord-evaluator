import { useEffect, useState } from 'react';
import { Button, Card, FoldingCards, Notice, Select, Tag, TextArea, TextInput, Toggle, cx, Chip, IconButton, Heading, Input } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useAppUrls } from '../appUrls.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import IncomingCallsCard from '../components/IncomingCallsCard.jsx';
import { CALL_ROUTINE } from '../../lib/callRoutine.js';
import { LOCKED_SAFETY_RULES } from '../../lib/recipeLockedRules.js';
import { londonTime } from '../../lib/runWords.js';

const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const TRIAGE_ACTIONS = [
  { id: 'push', label: 'Push alert' },
  { id: 'forward', label: 'Show on Today' },
  { id: 'logProperty', label: 'Log to property' },
  { id: 'archiveSilent', label: 'Archive silently' },
  { id: 'inbox', label: 'Calls inbox' },
  { id: 'digest', label: 'Digest' },
];

const HERMES_VAPI_MCP_YAML = `mcp_servers:
  vapi:
    url: https://mcp.vapi.ai/mcp
    auth: oauth`;

function isSecretConfigured(data, envKey, camelKey) {
  if (!data) return false;
  const upper = camelKey.charAt(0).toUpperCase() + camelKey.slice(1);
  return Boolean(
    data.secrets?.[envKey] ||
    data.configured?.[envKey] ||
    data[`${envKey}_CONFIGURED`] ||
    data[`${camelKey}Configured`] ||
    data[`${camelKey}Set`] ||
    data[`has${upper}`],
  );
}

function SecretInput({ label, hint, configured, value, onChange, disabled }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        <Tag tone={configured ? 'success' : 'neutral'}>{configured ? 'Configured' : 'Not set'}</Tag>
      </div>
      <Input
        type="password"
        autoComplete="new-password"
        disabled={disabled}
        placeholder={configured ? 'Enter new value to replace (write-only)' : 'Enter value (write-only)'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full"
      />
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Card 1: Global Kill Switch

function KillSwitchCard({ canEdit }) {
  const load = useLoad(() => api.get('/api/settings/kill-switch'), 'recipes-kill-switch');
  const [form, setForm] = useState({ enabled: false, reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (load.data) {
      setForm({
        enabled: Boolean(load.data.enabled),
        reason: load.data.reason || '',
      });
    }
  }, [load.data]);

  const save = async (nextState) => {
    setBusy(true);
    setError(null);
    setSavedMsg('');
    try {
      const payload = nextState || form;
      const saved = await api.put('/api/settings/kill-switch', payload);
      load.setData(saved);
      setForm({ enabled: Boolean(saved.enabled), reason: saved.reason || '' });
      setSavedMsg(saved.enabled ? 'Kill switch enabled — all outbound steps paused.' : 'Kill switch turned off.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (load.loading && !load.data) return <Card title="Global kill switch"><Loading /></Card>;

  const enabled = Boolean(form.enabled);

  return (
    <Card
      title="Global kill switch"
      info="Immediately pauses all outbound calls, SMS, emails, and commits across every recipe"
      actions={<Tag tone={enabled ? 'danger' : 'success'}>{enabled ? 'PAUSED' : 'Active'}</Tag>}
    >
      <div className="space-y-3">
        <ErrorNotice error={error || load.error} onRetry={load.reload} />
        {savedMsg && <Notice tone={enabled ? 'warning' : 'success'}>{savedMsg}</Notice>}

        <div className={cx('rounded-lg border p-3', enabled ? 'border-rose-200 bg-rose-50/70' : 'border-line bg-paper/40')}>
          <Toggle
            label="Pause all outbound recipe steps immediately"
            info="Active waiting runs stay paused safely until you switch this back off."
            checked={enabled}
            onChange={(v) => {
              if (!canEdit) return;
              const next = { ...form, enabled: v };
              setForm(next);
              save(next);
            }}
          />
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <TextInput
            className="min-w-0 w-full sm:min-w-[220px] sm:flex-1"
            label="Reason note (optional)"
            placeholder="e.g. Pausing outbound calls while updating assistant prompt"
            disabled={!canEdit}
            value={form.reason}
            onChange={(reason) => { setForm({ ...form, reason }); setSavedMsg(''); }}
          />
          {canEdit && (
            <Button disabled={busy} onClick={() => save()}>
              {busy ? 'Saving…' : 'Save note'}
            </Button>
          )}
        </div>

        {(load.data?.updatedAt || load.data?.updatedBy) && (
          <p className="text-xs text-muted">
            Last updated {load.data.updatedAt ? londonTime(load.data.updatedAt, { year: true }) : ''}
            {load.data.updatedBy ? ` by ${load.data.updatedBy}` : ''}
          </p>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Card 2: Global Safety Limits

function SafetyLimitsCard({ canEdit }) {
  const load = useLoad(() => api.get('/api/settings/limits'), 'recipes-limits');
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (load.data) {
      setForm({
        ownerName: '',
        forwardEmail: '',
        maxCallsPerDay: 10,
        maxAttemptsPerContactPerDay: 2,
        callRetryHours: 4,
        defaultMaxCallsPerRun: 5,
        defaultMaxCallMinutes: 8,
        defaultExpiresAfterDays: 14,
        recordingRetentionDays: 90,
        cottageNumber: '',
        ...load.data,
        callHours: {
          start: '09:00',
          end: '18:00',
          days: [1, 2, 3, 4, 5, 6],
          ...(load.data.callHours || {}),
        },
      });
    }
  }, [load.data]);

  const save = async (e) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    setSavedMsg('');
    try {
      const saved = await api.put('/api/settings/limits', form);
      load.setData(saved);
      setSavedMsg('Saved. Calls being held are checked against these hours now.');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (load.loading && !form) return <Card title="Global safety limits"><Loading /></Card>;
  if (!form) return <Card title="Global safety limits"><ErrorNotice error={load.error} onRetry={load.reload} /></Card>;

  const setNum = (key, v) => {
    setForm((f) => ({ ...f, [key]: v === '' ? '' : Number(v) }));
    setSavedMsg('');
  };

  return (
    <Card title="Global safety limits" info="Hard ceilings that apply to every recipe and run">
      <form onSubmit={save} className="space-y-4">
        <ErrorNotice error={error || load.error} />
        {savedMsg && <Notice tone="success">{savedMsg}</Notice>}

        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput
            label="Owner name (used in mandatory AI call disclosure)"
            placeholder="the property owner"
            hint={`Opening line: "Hi, I'm an AI assistant calling on behalf of ${form.ownerName || 'the property owner'}."`}
            disabled={!canEdit}
            value={form.ownerName}
            onChange={(ownerName) => { setForm({ ...form, ownerName }); setSavedMsg(''); }}
          />
          <TextInput
            label="Forwarding email"
            type="email"
            placeholder="owner@example.com"
            info="Used only when you press Forward on a call. Summaries of AI calls show on Today and are never emailed unless a recipe says so."
            disabled={!canEdit}
            value={form.forwardEmail}
            onChange={(forwardEmail) => { setForm({ ...form, forwardEmail }); setSavedMsg(''); }}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Max calls per day" type="number" min="0" disabled={!canEdit} value={form.maxCallsPerDay} onChange={(v) => setNum('maxCallsPerDay', v)} />
          <TextInput label="Max attempts / contact / day" hint="Automated recipes only. One-shots and single calls aren’t held to it." type="number" min="1" disabled={!canEdit} value={form.maxAttemptsPerContactPerDay} onChange={(v) => setNum('maxAttemptsPerContactPerDay', v)} />
          <TextInput label="Hours between tries" hint="When nobody answers and the call step allows another try." type="number" min="1" max="168" disabled={!canEdit} value={form.callRetryHours} onChange={(v) => setNum('callRetryHours', v)} />
          <TextInput label="Default max calls / run" type="number" min="0" disabled={!canEdit} value={form.defaultMaxCallsPerRun} onChange={(v) => setNum('defaultMaxCallsPerRun', v)} />
          <TextInput label="Default max call minutes" type="number" min="1" disabled={!canEdit} value={form.defaultMaxCallMinutes} onChange={(v) => setNum('defaultMaxCallMinutes', v)} />
          <TextInput label="Default run expiry (days)" type="number" min="1" disabled={!canEdit} value={form.defaultExpiresAfterDays} onChange={(v) => setNum('defaultExpiresAfterDays', v)} />
          <TextInput label="Recording retention (days)" type="number" min="1" disabled={!canEdit} value={form.recordingRetentionDays} onChange={(v) => setNum('recordingRetentionDays', v)} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-line bg-paper/40 p-3 space-y-2">
            <div className="text-xs font-semibold text-ink">Call hours (UK time)</div>
            <Toggle
              label="Allow calls at any time"
              info="Turns the call hours off. Do-not-call, the daily limits and your approvals still apply. A recipe with hours of its own keeps them."
              checked={Boolean(form.callAnyTime)}
              onChange={(callAnyTime) => { if (canEdit) { setForm({ ...form, callAnyTime }); setSavedMsg(''); } }}
            />
            {form.callAnyTime ? <p className="text-xs text-muted">AI calls may go out day or night.</p> : <><div className="grid grid-cols-2 gap-2">
              <TextInput
                label="Start"
                type="time"
                disabled={!canEdit}
                value={form.callHours.start}
                onChange={(start) => { setForm({ ...form, callHours: { ...form.callHours, start } }); setSavedMsg(''); }}
              />
              <TextInput
                label="End"
                type="time"
                disabled={!canEdit}
                value={form.callHours.end}
                onChange={(end) => { setForm({ ...form, callHours: { ...form.callHours, end } }); setSavedMsg(''); }}
              />
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {WEEKDAYS.map((d) => {
                const days = form.callHours.days || [];
                const on = days.includes(d.value);
                return (
                  <Chip active={on}
                    key={d.value}
                    disabled={!canEdit}
                    onClick={() => {
                      const nextDays = on ? days.filter((x) => x !== d.value) : [...days, d.value];
                      setForm({ ...form, callHours: { ...form.callHours, days: nextDays } });
                      setSavedMsg('');
                    }}
                  >
                    {d.label}
                  </Chip>
                );
              })}
            </div></>}
          </div>

          <div className="rounded-lg border border-line bg-paper/40 p-3">
            <TextInput
              label="Cottage / holiday let phone number"
              placeholder="+447..."
              info="Used to match inbound guest enquiry calls to the cottage recipe trigger."
              disabled={!canEdit}
              value={form.cottageNumber}
              onChange={(cottageNumber) => { setForm({ ...form, cottageNumber }); setSavedMsg(''); }}
            />
          </div>
        </div>

        {canEdit && (
          <div>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save safety limits'}
            </Button>
          </div>
        )}

        <details className="rounded-lg border border-line bg-paper/40 p-3 text-xs">
          <summary>
            11 locked safety rules (read-only platform guarantees)
          </summary>
          <ol className="mt-2 space-y-1.5 pl-4 list-decimal text-muted">
            {LOCKED_SAFETY_RULES.map((r) => (
              <li key={r.id}>
                <strong className="text-ink">{r.title}:</strong> {r.detail}
              </li>
            ))}
          </ol>
        </details>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------- Card 3: Call Triage Rules

function describeMatch(match) {
  if (!match || match.always) return 'Always matches (fallback)';
  const parts = [];
  if (match.urgency) parts.push(`urgency = ${match.urgency}`);
  if (match.inPropertyFile) parts.push('caller in property file');
  if (Array.isArray(match.categories) && match.categories.length) parts.push(`category in [${match.categories.join(', ')}]`);
  if (match.number) parts.push(`number = ${match.number}`);
  return parts.join(' · ') || JSON.stringify(match);
}

function TriageRulesCard({ canEdit }) {
  const load = useLoad(() => api.get('/api/settings/triage'), 'recipes-triage');
  const [rules, setRules] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (load.data) {
      setRules(JSON.parse(JSON.stringify(load.data.rules || [])));
    }
  }, [load.data]);

  const move = (idx, dir) => {
    const j = idx + dir;
    if (j < 0 || j >= rules.length) return;
    const next = [...rules];
    [next[idx], next[j]] = [next[j], next[idx]];
    setRules(next);
    setSavedMsg('');
  };

  const updateRule = (idx, patch) => {
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    setSavedMsg('');
  };

  const toggleAction = (idx, actionId) => {
    const cur = rules[idx]?.actions || [];
    const next = cur.includes(actionId) ? cur.filter((a) => a !== actionId) : [...cur, actionId];
    updateRule(idx, { actions: next });
  };

  const addRule = () => {
    const id = `rule_${Date.now().toString(36)}`;
    const insertIdx = Math.max(0, rules.length - 1);
    const next = [...rules];
    next.splice(insertIdx, 0, {
      id,
      label: 'New triage rule',
      enabled: true,
      match: { categories: ['maintenance'] },
      actions: ['inbox', 'push'],
    });
    setRules(next);
    setSavedMsg('');
  };

  const removeRule = async (idx) => {
    const r = rules[idx];
    if (!(await confirmDialog({
      title: `Remove “${r.label}”?`,
      message: 'Incoming calls stop being sorted by this rule.',
      confirmLabel: 'Remove',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setRules((prev) => prev.filter((_, i) => i !== idx));
    setSavedMsg('');
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setSavedMsg('');
    try {
      const saved = await api.put('/api/settings/triage', { rules });
      load.setData(saved);
      setRules(JSON.parse(JSON.stringify(saved.rules || rules)));
      setSavedMsg('Call triage rules saved.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (load.loading && !load.data) return <Card title="Call triage rules"><Loading /></Card>;

  return (
    <Card
      title="Call triage rules"
      info="Ordered list evaluated top-to-bottom — first match wins"
      actions={
        canEdit && (
          <div className="flex gap-2">
            <Button onClick={addRule}>Add rule</Button>
            <Button variant="primary" disabled={busy} onClick={save}>
              {busy ? 'Saving…' : 'Save triage rules'}
            </Button>
          </div>
        )
      }
    >
      <div className="space-y-3">
        <ErrorNotice error={error || load.error} onRetry={load.reload} />
        {savedMsg && <Notice tone="success">{savedMsg}</Notice>}

        {rules.length === 0 ? (
          <p className="text-sm text-muted">No triage rules configured.</p>
        ) : (
          <div className="space-y-2.5">
            {rules.map((r, idx) => (
              <div key={r.id || idx} className="rounded-lg border border-line bg-paper/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                    <span className="text-xs font-semibold text-muted">{idx + 1}.</span>
                    <Input
                      aria-label="Rule label"
                      disabled={!canEdit}
                      value={r.label || ''}
                      onChange={(e) => updateRule(idx, { label: e.target.value })}
                      className="flex-1 min-w-[160px]"
                    />
                    <Tag>{describeMatch(r.match)}</Tag>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Toggle
                      label="Enabled"
                      checked={r.enabled !== false}
                      onChange={(v) => canEdit && updateRule(idx, { enabled: v })}
                    />
                    {canEdit && (
                      <>
                        <IconButton icon="up" label="Move up" disabled={idx === 0} onClick={() => move(idx, -1)} />
                        <IconButton icon="down" label="Move down" disabled={idx === rules.length - 1} onClick={() => move(idx, 1)} />
                        {!r.match?.always && (
                          <IconButton icon="close" label={`Remove ${r.label}`} onClick={() => removeRule(idx)} tone="danger" />
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <span className="text-xs font-medium text-muted">Actions:</span>
                  {TRIAGE_ACTIONS.map((a) => {
                    const checked = (r.actions || []).includes(a.id);
                    return (
                      <label key={a.id} className="flex cursor-pointer items-center gap-1.5 text-xs text-ink">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={checked}
                          onChange={() => toggleAction(idx, a.id)}
                          className="accent-brand"
                        />
                        {a.label}
                      </label>
                    );
                  })}
                  <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
                    Retain (days):
                    <Input
                      type="number"
                      min="1"
                      placeholder="Default"
                      disabled={!canEdit}
                      value={r.retainDays ?? ''}
                      onChange={(e) => updateRule(idx, { retainDays: e.target.value === '' ? undefined : Number(e.target.value) })}
                      className="w-20"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Calls you make in the browser (F-565)

function DirectCallsCard({ canEdit }) {
  const load = useLoad(() => api.get('/api/settings/direct-calls'), 'direct-calls-settings');
  const [form, setForm] = useState(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (load.data) setForm({ connectionId: load.data.connectionId, fromNumber: load.data.fromNumber }); }, [load.data]);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      load.setData(await api.put('/api/settings/direct-calls', { ...form, apiKey }));
      setApiKey('');
      setSaved(true);
    } catch (x) { setError(x); } finally { setBusy(false); }
  };
  const change = (key) => (v) => { setForm({ ...form, [key]: v }); setSaved(false); };
  return (
    <Card title="Calls you make in the browser" info="Rings people from NectarOS over your own Telnyx number, with no AI on the line. Telnyx charges for the minutes only. Recordings are made in your browser and kept on this server for the recording retention days.">
      {!form ? <Loading /> : (
        <form onSubmit={save} className="space-y-3">
          <ErrorNotice error={error || load.error} />
          {saved && <Notice tone="success">{load.data?.ready ? 'Saved. Calls in the browser are ready.' : `Saved. Still needed: ${load.data?.missing.join(', ')}.`}</Notice>}
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
            <li>In Telnyx, open Call Connections and create a SIP Credential Connection.</li>
            <li>Give that connection an outbound voice profile that allows the United Kingdom, and give it your number.</li>
            <li>Copy the connection ID, your number and an API key here.</li>
          </ol>
          <div className="grid gap-3 sm:grid-cols-3">
            <SecretInput label="Telnyx API key" disabled={!canEdit} configured={load.data?.hasKey} value={apiKey} onChange={(v) => { setApiKey(v); setSaved(false); }} />
            <TextInput label="Connection ID" inputMode="numeric" disabled={!canEdit} value={form.connectionId} onChange={change('connectionId')} />
            <TextInput label="Your Telnyx number" type="tel" placeholder="+44" disabled={!canEdit} value={form.fromNumber} onChange={change('fromNumber')} />
          </div>
          <div className="flex justify-end"><Button type="submit" variant="primary" disabled={!canEdit || busy}>{busy ? 'Saving' : 'Save'}</Button></div>
        </form>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Card 4: Providers & Vapi + Twilio Setup

function ProvidersCard({ canEdit }) {
  const load = useLoad(() => api.get('/api/settings/providers'), 'recipes-providers');
  const [form, setForm] = useState(null);
  const [secrets, setSecrets] = useState({
    VAPI_API_KEY: '',
    VAPI_WEBHOOK_SECRET: '',
    TWILIO_ACCOUNT_SID: '',
    TWILIO_AUTH_TOKEN: '',
    NTFY_TOKEN: '',
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_WEBHOOK_SECRET: '',
  });
  const [vapiStatus, setVapiStatus] = useState(null);
  const [fetchingVapi, setFetchingVapi] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [previewingTelegram, setPreviewingTelegram] = useState(false);
  const [telegramMsg, setTelegramMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  useEffect(() => {
    if (load.data) {
      setForm({
        calls: 'mock',
        sms: 'mock',
        email: 'mock',
        notify: 'mock',
        vapiPhoneNumberId: '',
        vapiAssistantId: '',
        vapiInboundAssistantId: '',
        vapiModel: '',
        twilioFromNumber: '',
        ntfyUrl: '',
        ntfyTopic: '',
        telegramEnabled: false,
        telegramChatId: '',
        ...load.data,
      });
    }
  }, [load.data]);

  const fetchVapi = async () => {
    setFetchingVapi(true);
    setError(null);
    try {
      const res = await api.get('/api/recipes/vapi/status');
      setVapiStatus(res);
    } catch (e) {
      setError(e);
    } finally {
      setFetchingVapi(false);
    }
  };

  const testTelegram = async () => {
    setTestingTelegram(true);
    setError(null);
    setTelegramMsg('');
    try {
      const res = await api.post('/api/recipes/settings/telegram/test', {
        telegramBotToken: secrets.TELEGRAM_BOT_TOKEN?.trim() || undefined,
        telegramChatId: form?.telegramChatId?.trim() || undefined,
      });
      setTelegramMsg(res?.message || 'Test message sent to Telegram.');
    } catch (e) {
      setError(e);
    } finally {
      setTestingTelegram(false);
    }
  };

  const previewTelegram = async () => {
    setPreviewingTelegram(true);
    setError(null);
    setTelegramMsg('');
    try {
      const res = await api.post('/api/recipes/settings/telegram/dry-run-preview', {
        telegramBotToken: secrets.TELEGRAM_BOT_TOKEN?.trim() || undefined,
        telegramChatId: form?.telegramChatId?.trim() || undefined,
      });
      window.dispatchEvent(new Event('nectar:approvals'));
      setTelegramMsg(res?.message || 'Test approval sent to Telegram and mirrored on Today.');
    } catch (e) {
      setError(e);
    } finally {
      setPreviewingTelegram(false);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    setSavedMsg('');
    setTelegramMsg('');
    try {
      const payload = {
        calls: form.calls,
        sms: form.sms,
        email: form.email,
        notify: form.notify,
        vapiPhoneNumberId: form.vapiPhoneNumberId || '',
        vapiAssistantId: form.vapiAssistantId || '',
        vapiInboundAssistantId: form.vapiInboundAssistantId || '',
        vapiModel: form.vapiModel || '',
        twilioFromNumber: form.twilioFromNumber || '',
        ntfyUrl: form.ntfyUrl || '',
        ntfyTopic: form.ntfyTopic || '',
        telegramEnabled: Boolean(form.telegramEnabled),
        telegramChatId: form.telegramChatId || '',
      };
      for (const [k, v] of Object.entries(secrets)) {
        if (v && v.trim()) payload[k] = v.trim();
      }
      const saved = await api.put('/api/settings/providers', payload);
      load.setData(saved);
      setSecrets({
        VAPI_API_KEY: '',
        VAPI_WEBHOOK_SECRET: '',
        TWILIO_ACCOUNT_SID: '',
        TWILIO_AUTH_TOKEN: '',
        NTFY_TOKEN: '',
        TELEGRAM_BOT_TOKEN: '',
        TELEGRAM_WEBHOOK_SECRET: '',
      });
      setVapiStatus(null);
      setSavedMsg('Provider configuration saved.');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const { app: origin } = useAppUrls();
  const copyText = async (key, text) => {
    await navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((k) => (k === key ? '' : k)), 1800);
  };

  if (load.loading && !form) return <Card title="Providers & Vapi + Twilio setup"><Loading /></Card>;
  if (!form) return <Card title="Providers & Vapi + Twilio setup"><ErrorNotice error={load.error} onRetry={load.reload} /></Card>;

  const allMock = form.calls === 'mock' && form.sms === 'mock' && form.email === 'mock' && form.notify === 'mock';
  const assistants = vapiStatus?.assistants || [];
  const phoneNumbers = vapiStatus?.phoneNumbers || [];

  const webhooks = [
    { id: 'vapi', label: 'Vapi calls webhook', path: '/webhooks/calls/vapi' },
    { id: 'twilio', label: 'Twilio SMS webhook', path: '/webhooks/sms/twilio' },
    { id: 'email', label: 'Inbound email webhook', path: '/webhooks/email' },
    { id: 'telegram', label: 'Telegram approvals webhook', path: '/api/recipes/webhooks/telegram' },
  ];

  return (
    <Card
      title="Providers & Vapi + Twilio setup"
      subtitle={allMock ? 'Everything simulated' : 'Live providers in use'}
    >
      <form onSubmit={save} className="space-y-3 sm:space-y-4">
        <ErrorNotice error={error || load.error} />
        {savedMsg && <Notice tone="success">{savedMsg}</Notice>}
        {allMock && (
          <Notice tone="neutral">
            Pretend calls, texts and alerts are used until you add an account. Real emails still wait for approval in Hermes. A test never sends anything.
          </Notice>
        )}

        {/* Channel Selectors */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            label="Calls provider"
            disabled={!canEdit}
            value={form.calls}
            onChange={(calls) => { setForm({ ...form, calls }); setSavedMsg(''); }}
            options={[{ value: 'mock', label: 'Mock (simulated)' }, { value: 'vapi', label: 'Vapi (live voice)' }]}
          />
          <Select
            label="SMS provider"
            disabled={!canEdit}
            value={form.sms}
            onChange={(sms) => { setForm({ ...form, sms }); setSavedMsg(''); }}
            options={[{ value: 'mock', label: 'Mock (simulated)' }, { value: 'twilio', label: 'Twilio (live SMS)' }]}
          />
          <Select
            label="Email provider"
            disabled={!canEdit}
            value={form.email}
            onChange={(email) => { setForm({ ...form, email }); setSavedMsg(''); }}
            options={[{ value: 'mock', label: 'Hermes approval queue' }, { value: 'hermes', label: 'Hermes mail (connected)' }]}
          />
          <Select
            label="Notifications provider"
            disabled={!canEdit}
            value={form.notify}
            onChange={(notify) => { setForm({ ...form, notify }); setSavedMsg(''); }}
            options={[
              { value: 'mock', label: 'Mock (simulated)' },
              { value: 'telegram', label: 'Telegram' },
              { value: 'ntfy', label: 'ntfy push' },
              { value: 'both', label: 'Telegram + ntfy' },
            ]}
          />
        </div>

        {/* Vapi Voice (REST API) */}
        <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Heading>Vapi voice (REST API)</Heading>
              <p className="text-xs text-muted">Used by NectarOS backend to place and transcribe calls.</p>
            </div>
            <Button onClick={fetchVapi} disabled={fetchingVapi}>
              {fetchingVapi ? 'Checking…' : 'Check saved integrations'}
            </Button>
          </div>

          {vapiStatus?.checks && <div className="panel-inset p-3 text-sm">
            <Heading as="h4">Integration health</Heading>
            <p className="mb-2 text-xs text-muted">Saved settings and recent reports. This check places no calls and sends no messages.</p>
            <dl className="grid gap-x-5 sm:grid-cols-2">
              {[...vapiStatus.checks, ['Last verified Vapi report', vapiStatus.last.report ? new Date(vapiStatus.last.report).toLocaleString('en-GB') : 'None received'],
                ['Call results, last 7 days', `${vapiStatus.last.delivered || 0} received${vapiStatus.signed ? `, ${vapiStatus.last.undelivered || 0} missed` : ''}`],
                ['Awaiting call results', String(vapiStatus.last.pending || 0)],
                ['Last transcript',vapiStatus.last.transcript ? new Date(vapiStatus.last.transcript).toLocaleString('en-GB') : 'None received']].map(([key,value]) =>
                <div key={key} className="flex justify-between gap-3 border-t border-line py-2">
                  <dt>{key}</dt><dd className="text-right font-medium">{value}</dd>
                </div>)}
            </dl>
            {vapiStatus.signed && vapiStatus.last.undelivered > 0 && <Notice tone="warning">
              Vapi finished {vapiStatus.last.undelivered} call{vapiStatus.last.undelivered === 1 ? '' : 's'} this week without its report reaching NectarOS, so any recipe that starts from an inbound call did not run. Check that the Server URL and secret in Vapi match the address below.
            </Notice>}
            <p className="break-all text-xs text-muted">{vapiStatus.callback || 'No public address needed: NectarOS asks Vapi for the result after each call it makes. Recipes that start from an incoming call do need one.'}</p>
          </div>}
          {vapiStatus?.last.expired > 0 && <Notice tone="warning">
            {vapiStatus.last.expired} calls are past the 24-hour recovery window. Check their results in Vapi before calling again.
          </Notice>}
          {vapiStatus?.issues?.map(issue => <Notice key={issue} tone="warning">{issue}</Notice>)}
          {vapiStatus && !vapiStatus.issues?.length && (
            <Notice tone={vapiStatus.checked && vapiStatus.live ? 'success' : 'neutral'}>
              {vapiStatus.checked
                ? `Vapi returned ${assistants.length} assistants and ${phoneNumbers.length} phone numbers. ${vapiStatus.live ? 'Saved resources verified.' : 'Calls are simulated.'}`
                : 'No Vapi key configured.'}
            </Notice>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <SecretInput
              label="VAPI_API_KEY"
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'VAPI_API_KEY', 'vapiApiKey') || Boolean(vapiStatus?.configured)}
              value={secrets.VAPI_API_KEY}
              onChange={(v) => setSecrets({ ...secrets, VAPI_API_KEY: v })}
            />
            <SecretInput
              label="VAPI_WEBHOOK_SECRET"
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'VAPI_WEBHOOK_SECRET', 'vapiWebhookSecret')}
              value={secrets.VAPI_WEBHOOK_SECRET}
              onChange={(v) => setSecrets({ ...secrets, VAPI_WEBHOOK_SECRET: v })}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {phoneNumbers.length > 0 ? (
              <Select
                label="Vapi Phone Number ID (Twilio import)"
                disabled={!canEdit}
                value={form.vapiPhoneNumberId}
                onChange={(vapiPhoneNumberId) => setForm({ ...form, vapiPhoneNumberId })}
                options={[
                  { value: '', label: 'Select phone number…' },
                  ...phoneNumbers.map((n) => ({ value: n.id, label: `${n.number || n.name || n.id} (${n.id})` })),
                ]}
              />
            ) : (
              <TextInput
                label="Vapi Phone Number ID"
                placeholder="Twilio number imported into Vapi"
                disabled={!canEdit}
                value={form.vapiPhoneNumberId}
                onChange={(vapiPhoneNumberId) => setForm({ ...form, vapiPhoneNumberId })}
              />
            )}

            {assistants.length > 0 ? (
              <Select
                label="Outbound Assistant ID"
                disabled={!canEdit}
                value={form.vapiAssistantId}
                onChange={(vapiAssistantId) => setForm({ ...form, vapiAssistantId })}
                options={[
                  { value: '', label: 'Select assistant…' },
                  ...assistants.map((a) => ({ value: a.id, label: `${a.name || a.id}` })),
                ]}
              />
            ) : (
              <TextInput
                label="Outbound Assistant ID"
                placeholder="asst_..."
                disabled={!canEdit}
                value={form.vapiAssistantId}
                onChange={(vapiAssistantId) => setForm({ ...form, vapiAssistantId })}
              />
            )}

            {assistants.length > 0 ? (
              <Select
                label="Inbound Assistant ID"
                disabled={!canEdit}
                value={form.vapiInboundAssistantId}
                onChange={(vapiInboundAssistantId) => setForm({ ...form, vapiInboundAssistantId })}
                options={[
                  { value: '', label: 'Select inbound assistant…' },
                  ...assistants.map((a) => ({ value: a.id, label: `${a.name || a.id}` })),
                ]}
              />
            ) : (
              <TextInput
                label="Inbound Assistant ID"
                placeholder="asst_..."
                disabled={!canEdit}
                value={form.vapiInboundAssistantId}
                onChange={(vapiInboundAssistantId) => setForm({ ...form, vapiInboundAssistantId })}
              />
            )}
            <TextInput
              label="Built-in assistant model"
              info="Used for calls when no assistant is chosen here. Write it as provider/model, as named in Vapi."
              placeholder="vapi/sapien"
              disabled={!canEdit}
              value={form.vapiModel}
              onChange={(vapiModel) => setForm({ ...form, vapiModel })}
            />
          </div>
        </div>

        {/* Twilio SMS */}
        <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3 sm:p-4">
          <div>
            <Heading>Twilio SMS</Heading>
            <p className="text-xs text-muted">Used for outbound SMS steps and inbound reply matching.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <SecretInput
              label="TWILIO_ACCOUNT_SID"
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'TWILIO_ACCOUNT_SID', 'twilioAccountSid')}
              value={secrets.TWILIO_ACCOUNT_SID}
              onChange={(v) => setSecrets({ ...secrets, TWILIO_ACCOUNT_SID: v })}
            />
            <SecretInput
              label="TWILIO_AUTH_TOKEN"
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'TWILIO_AUTH_TOKEN', 'twilioAuthToken')}
              value={secrets.TWILIO_AUTH_TOKEN}
              onChange={(v) => setSecrets({ ...secrets, TWILIO_AUTH_TOKEN: v })}
            />
            <TextInput
              label="Twilio From number"
              placeholder="+447..."
              disabled={!canEdit}
              value={form.twilioFromNumber}
              onChange={(twilioFromNumber) => setForm({ ...form, twilioFromNumber })}
            />
          </div>
        </div>

        {/* Telegram owner approvals */}
        <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Heading>Telegram owner approvals</Heading>
              <p className="text-xs text-muted">
                Tap Approve / Reject straight from Telegram — mirrored in Today&apos;s top approval banner. Choose what asks you in <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/sending">Message approval</a> and phone alerts in <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/notifications">Notifications</a>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button onClick={previewTelegram} disabled={previewingTelegram || !canEdit}>
                {previewingTelegram ? 'Sending…' : 'Send test approval preview'}
              </Button>
              <Button onClick={testTelegram} disabled={testingTelegram || !canEdit}>
                {testingTelegram ? 'Sending…' : 'Send test message'}
              </Button>
            </div>
          </div>
          {telegramMsg && <Notice tone="success">{telegramMsg}</Notice>}
          <Toggle
            checked={Boolean(form.telegramEnabled)}
            disabled={!canEdit}
            onChange={(telegramEnabled) => setForm({ ...form, telegramEnabled })}
            label="Enable Telegram approvals"
            info="Sends inline Approve / Reject buttons for recipe approvals and AI-flagged stage reviews."
          />
          <div className="grid gap-3 sm:grid-cols-3">
            <SecretInput
              label="Bot token"
              placeholder="From @BotFather"
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'TELEGRAM_BOT_TOKEN', 'telegramBotToken')}
              value={secrets.TELEGRAM_BOT_TOKEN}
              onChange={(v) => setSecrets({ ...secrets, TELEGRAM_BOT_TOKEN: v })}
            />
            <TextInput
              label="Owner chat ID"
              placeholder="e.g. 123456789"
              info="Numeric Telegram chat ID allowed to approve"
              disabled={!canEdit}
              value={form.telegramChatId}
              onChange={(telegramChatId) => setForm({ ...form, telegramChatId })}
            />
            <SecretInput
              label="Webhook secret"
              hint="Needed for the buttons in Telegram to work. Give Telegram the same secret when you set the webhook."
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'TELEGRAM_WEBHOOK_SECRET', 'telegramWebhookSecret')}
              value={secrets.TELEGRAM_WEBHOOK_SECRET}
              onChange={(v) => setSecrets({ ...secrets, TELEGRAM_WEBHOOK_SECRET: v })}
            />
          </div>
          <div className="panel-inset flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
            <span className="truncate font-mono text-muted">{`${origin}/api/recipes/webhooks/telegram`}</span>
            <Button onClick={() => copyText('tg-webhook', `${origin}/api/recipes/webhooks/telegram`)}>
              {copiedKey === 'tg-webhook' ? 'Copied' : 'Copy URL'}
            </Button>
          </div>
        </div>

        {/* ntfy notifications */}
        <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3 sm:p-4">
          <div>
            <Heading>ntfy notifications</Heading>
            <p className="text-xs text-muted">Instant push alerts for urgent calls, failures, and pending approvals.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <TextInput
              label="ntfy URL"
              placeholder="https://ntfy.sh"
              disabled={!canEdit}
              value={form.ntfyUrl}
              onChange={(ntfyUrl) => setForm({ ...form, ntfyUrl })}
            />
            <TextInput
              label="ntfy topic"
              placeholder="nectaros-alerts"
              disabled={!canEdit}
              value={form.ntfyTopic}
              onChange={(ntfyTopic) => setForm({ ...form, ntfyTopic })}
            />
            <SecretInput
              label="ntfy token (optional)"
              disabled={!canEdit}
              configured={isSecretConfigured(load.data, 'NTFY_TOKEN', 'ntfyToken')}
              value={secrets.NTFY_TOKEN}
              onChange={(v) => setSecrets({ ...secrets, NTFY_TOKEN: v })}
            />
          </div>
        </div>

        {canEdit && (
          <div>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save provider settings'}
            </Button>
          </div>
        )}

        {/* Public Webhook URLs reference */}
        <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-3 sm:p-4 text-xs">
          <div className="font-semibold text-ink">Public Webhook URLs</div>
          <p className="text-muted">
            Configure Nginx Proxy Manager to expose <strong>ONLY</strong> <code className="rounded-md bg-surface px-1 py-0.5 text-ink">/webhooks/*</code> over HTTPS to the public internet. Keep <code className="rounded-md bg-surface px-1 py-0.5 text-ink">/api/*</code> private on your LAN or VPN.
          </p>
          <ul className="space-y-1.5 pt-1">
            {webhooks.map((w) => {
              const full = (w.id === 'vapi' && vapiStatus?.callback) || origin + w.path;
              return (
                <li key={w.id} className="panel-inset flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-medium text-ink">{w.label}: </span>
                    <code className="break-all font-mono text-brand">{w.path}</code>
                  </div>
                  <Button onClick={() => copyText(w.id, full)}>
                    {copiedKey === w.id ? 'Copied' : 'Copy URL'}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Hermes Vapi MCP snippet */}
        <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-3 sm:p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-ink">Hermes Vapi MCP snippet</span>
            <Button onClick={() => copyText('hermes-vapi-mcp', HERMES_VAPI_MCP_YAML)}>
              {copiedKey === 'hermes-vapi-mcp' ? 'Copied' : 'Copy YAML'}
            </Button>
          </div>
          <p className="text-muted">
            The NectarOS backend uses the Vapi REST API above, while Hermes uses Vapi&apos;s OAuth MCP endpoint for interactive assistant and schema management (no API key header needed).
          </p>
          <pre tabIndex={0} className="panel-inset overflow-x-auto p-3 font-mono text-xs text-ink">
            {HERMES_VAPI_MCP_YAML}
          </pre>
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------- Call routine (F-437)

/** One part of the saved call routine being edited. Saving sends the whole routine, so the other card's boxes are kept. */
function useRoutineForm(load) {
  const [changed, setChanged] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      load.setData(await api.put('/api/settings/call-routine', { ...load.data, ...changed }));
      setChanged(null);
      setSaved(true);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return {
    value: { ...load.data, ...changed },
    set: (key, text) => { setSaved(false); setChanged({ ...changed, [key]: text }); },
    notices: <><ErrorNotice error={error || load.error} />{saved && !changed && <Notice tone="success">Saved. The next call uses it.</Notice>}</>,
    button: <Button variant="primary" disabled={busy || !changed || !load.data} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>,
  };
}

/** The owner's own words to every AI caller: tone, opening, how to act (F-525). Always open, at the top. */
function CallGuidanceCard({ load, canEdit }) {
  const form = useRoutineForm(load);
  const part = CALL_ROUTINE.find((p) => p.key === 'guidance');
  return (
    <Card title="Guidance for AI calls" info="Passed to the agent on every AI call, with the script written for that call">
      {load.loading && !load.data ? <Loading /> : (
        <div className="space-y-3">
          {form.notices}
          <TextArea label="How should the agent sound and act?" rows={5} maxLength={part.max} disabled={!canEdit} placeholder={`For example: ${part.placeholder}`}
            hint="Tone, how to open, how to act. Not the message itself. The agent still says it is an AI first."
            value={form.value.guidance || ''} onChange={(text) => form.set('guidance', text)} />
          {canEdit && form.button}
        </div>
      )}
    </Card>
  );
}

/** What an AI does at each stage of a call, alongside the script written for that one call. */
function CallRoutineCard({ load, canEdit }) {
  const form = useRoutineForm(load);
  return (
    <Card title="How agents handle calls" info="Used on every AI call, with the script written for that call">
      {load.loading && !load.data ? <Loading /> : (
        <div className="space-y-3">
          {form.notices}
          <p className="text-sm text-muted">Leave a box empty to let the agent decide. The AI always says it is an AI first, and your safety limits come before anything written here.</p>
          {CALL_ROUTINE.filter((part) => part.key !== 'guidance').map((part) => (
            <TextArea key={part.key} label={part.label} rows={2} maxLength={1500} disabled={!canEdit} placeholder={`For example: ${part.placeholder}`}
              value={form.value[part.key] || ''} onChange={(text) => form.set(part.key, text)} />
          ))}
          {canEdit && form.button}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Page Wrapper

export default function RecipesSettings() {
  const session = useSession();
  const canEdit = session.isOwner;
  const routine = useLoad(() => api.get('/api/settings/call-routine'), 'call-routine');
  return (
    <div className="space-y-3 sm:space-y-4">
      <KillSwitchCard canEdit={canEdit} />
      <CallGuidanceCard load={routine} canEdit={canEdit} />
      <FoldingCards>
        <SafetyLimitsCard canEdit={canEdit} />
        <CallRoutineCard load={routine} canEdit={canEdit} />
        <TriageRulesCard canEdit={canEdit} />
        <ProvidersCard canEdit={canEdit} />
        <DirectCallsCard canEdit={canEdit} />
        <IncomingCallsCard canEdit={canEdit} />
      </FoldingCards>
    </div>
  );
}
