// Settings > Notifications: the daily brief and urgent alerts on this phone or computer.
import { useEffect, useState } from 'react';
import { Button, Card, Heading, Notice, Tag, TextButton, TextInput, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { dayMonth } from '../format.js';
import { hiddenHelp, pushProblem, testHere, thisDevice, turnOff, turnOn } from '../push.js';
import { useSession } from '../session.jsx';

const PROBLEMS = {
  https: 'Alerts need a secure address. Open NectarOS at its https:// address and try again.',
  blocked: 'Alerts from NectarOS are blocked on this device. Allow them in your phone or browser settings, then come back.',
  'home-screen': 'On an iPhone or iPad, add NectarOS to your home screen first. In Safari, press Share, then Add to Home Screen. Open it from the new icon and come back to this page.',
  browser: 'This browser can’t show alerts. Try Chrome, Edge, Firefox or Safari.',
};
const CHOICES = [
  ['brief', 'Daily brief', 'Once a morning, when there is something to do'],
  ['urgent', 'Urgent things', 'Legal and money deadlines that are close or missed, missing payments, urgent emails and calls, and new SMS when enabled'],
  ['decisions', 'Decisions waiting', 'When something needs your approval', true],
  ['details', 'Show names and addresses', 'Off: the lock screen only says what kind of thing it is'],
];

function DeviceRow({ device, here, isOwner, busy, onChange, onTest, onRemove }) {
  return (
    <li className="space-y-3 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {device.label}
          {here && <Tag tone="accent">This device</Tag>}
          {device.stopped_at && <Tag tone="danger">Stopped</Tag>}
        </span>
        <span className="flex gap-1.5">
          <Button disabled={busy} onClick={onRemove}>{here ? 'Turn off' : 'Remove'}</Button>
          {!device.stopped_at && <Button disabled={busy} onClick={onTest}>Send a test</Button>}
        </span>
      </div>
      {device.stopped_at
        ? <p className="text-xs text-muted">It stopped accepting alerts on {dayMonth(device.stopped_at)}. Turn alerts on again from that device.</p>
        : (
          <div className="grid gap-3 sm:grid-cols-2">
            {CHOICES.filter(([, , , owner]) => !owner || isOwner).map(([key, label, hint]) => (
              <Toggle key={key} label={label} hint={hint} checked={device[key]} onChange={(v) => !busy && onChange({ [key]: v })} />
            ))}
          </div>
        )}
    </li>
  );
}

function Times({ value, onSaved }) {
  const [form, setForm] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dirty = ['briefAt', 'quietFrom', 'quietTo'].some((k) => form[k] !== value[k]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const settings = await api.get('/api/config/settings');
      await api.put('/api/config/settings/daily_brief', { value: { ...settings.daily_brief, ...form } });
      onSaved();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const field = (key, label) => (
    <div className="min-w-0">
      <TextInput type="time" required label={label} value={form[key]} onChange={(v) => setForm({ ...form, [key]: v })} className="w-full min-w-0" />
    </div>
  );
  return (
    <div className="space-y-3 border-t border-line pt-3">
      <Heading size="label">Times (UK)</Heading>
      <ErrorNotice error={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {field('briefAt', 'Daily brief at')}
        {field('quietFrom', 'No alerts from')}
        {field('quietTo', 'Until')}
      </div>
      {dirty && <Button variant="primary" disabled={busy || !form.briefAt || !form.quietFrom || !form.quietTo} onClick={save}>{busy ? 'Saving…' : 'Save times'}</Button>}
    </div>
  );
}

export default function PhoneAlerts() {
  const session = useSession();
  const push = useLoad(() => api.get('/api/push'), `push-${session.me?.user?.id || 'owner'}`);
  const lessons = useLoad(() => api.get('/api/brief/learned'), `brief-learned-${session.me?.user?.id || 'owner'}`);
  const [here, setHere] = useState(null);
  const [problem, setProblem] = useState(pushProblem);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  useEffect(() => { thisDevice().then(setHere); }, []);

  const run = async (fn, message) => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try { await fn(); setStatus(message); } catch (e) { setError(e); } finally {
      setBusy(false);
      setProblem(pushProblem());
      setHere(await thisDevice());
      push.reload();
    }
  };
  const secure = push.data?.secureUrl;
  const devices = push.data?.devices || [];
  const on = devices.some((d) => d.id === here && !d.stopped_at);
  const path = (d) => `/api/push/devices/${encodeURIComponent(d.id)}`;
  const remove = async (d) => {
    if (d.id === here) return run(turnOff, 'Alerts are off on this device.');
    if (!await confirmDialog({ title: 'Remove this device?', message: `Alerts will stop on ${d.label}. You can turn them on again from that device.`, confirmLabel: 'Remove' })) return null;
    return run(() => api.del(path(d)), `Removed ${d.label}.`);
  };
  const test = (d) => {
    const send = () => api.post(`${path(d)}/test`);
    if (d.id !== here) return run(send, 'Test sent. It should arrive in a few seconds.');
    return run(async () => {
      const r = await testHere(send);
      if (r === 'lost') throw new Error('The test was sent but this browser never received it. A VPN, firewall or ad blocker can stop alerts. Turn alerts off and on again here, then try once more.');
      if (r === 'blocked') throw new Error('The test arrived, but this browser refused to show it. Allow notifications for NectarOS in its site settings.');
    }, `The test was shown on this device. ${hiddenHelp()}`);
  };
  const forget = (l) => run(async () => { await api.del(`/api/brief/learned/${encodeURIComponent(l.kind)}`); lessons.reload(); }, `${l.label} will rank as normal again.`);

  return (
    <Card title="Phone and computer alerts" info="Alerts go only to devices you turn on here. They are never sent to anyone else.">
      <ErrorNotice error={error || push.error} onRetry={push.error ? push.reload : undefined} />
      {status && <div className="mb-3"><Notice tone="success">{status}</Notice></div>}
      {push.loading && !push.data ? <Loading /> : push.data && (
        <div className="space-y-4">
          {!on && (problem ? <Notice tone="warning">{PROBLEMS[problem]}{problem === 'https' && secure && <> <a className="underline" href={secure}>Open {new URL(secure).host}</a></>}</Notice> : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">Get your daily brief and anything urgent on this device.</p>
              <Button variant="primary" disabled={busy} onClick={() => run(() => turnOn(push.data.publicKey), 'Alerts are on. Send a test to check.')}>{busy ? 'Turning on…' : 'Turn on alerts here'}</Button>
            </div>
          ))}
          {devices.length > 0 && (
            <ul className="divide-y divide-line">
              {devices.map((d) => (
                <DeviceRow key={d.id} device={d} here={d.id === here} isOwner={session.isOwner} busy={busy} onRemove={() => remove(d)}
                  onChange={(patch) => run(() => api.patch(path(d), patch), 'Saved.')}
                  onTest={() => test(d)} />
              ))}
            </ul>
          )}
          {session.isAdmin && <Times key={[push.data.briefAt, push.data.quietFrom, push.data.quietTo].join()} value={{ briefAt: push.data.briefAt, quietFrom: push.data.quietFrom, quietTo: push.data.quietTo }} onSaved={push.reload} />}
          {lessons.data?.length > 0 && (
            <div className="space-y-1 border-t border-line pt-3">
              <Heading size="label">Ranked lower in your brief</Heading>
              <ul className="divide-y divide-line">
                {lessons.data.map((l) => (
                  <li key={l.kind} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                    <span>{l.label} <span className="text-xs text-muted">marked not useful {l.count === 1 ? 'once' : `${l.count} times`}</span></span>
                    <TextButton disabled={busy} onClick={() => forget(l)}>Reset</TextButton>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
