import { useState } from 'react';
import { Button, Card, Modal, RefreshButton, Tag, TextButton } from '../../components/ui.jsx';
import { api } from '../api.js';
import { useSettingsRead } from '../settingsData.js';
import { ErrorNotice, Loading } from '../components.jsx';
import CompaniesHouseKey from '../components/CompaniesHouseKey.jsx';

const states = {
  problem: { label: 'Needs attention', tone: 'danger' },
  working: { label: 'Working', tone: 'success' },
  ready: { label: 'Set up', tone: 'neutral' },
  off: { label: 'Not set up', tone: 'neutral' },
};
const order = Object.keys(states);
const probes = new Set(['hermes', 'n8n', 'companies-house', 'ai-calls']);
const tag = (c) => <Tag tone={states[c.state].tone}>{states[c.state].label}</Tag>;

export default function ConnectionsSettings() {
  const known = useSettingsRead('services', () => api.get('/api/connections'));
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [checked, setChecked] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!known.data) return known.error ? <ErrorNotice error={known.error} onRetry={known.reload} /> : <Loading />;
  const rows = known.data
    .map((c) => (checked[c.id]?.source === known.data ? checked[c.id].result : c))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const off = rows.filter((c) => c.state === 'off');
  const visible = rows.filter((c) => c.state !== 'off');
  const current = rows.find((c) => c.id === open);
  async function check(id) {
    setBusy(true);
    setError(null);
    try {
      const results = await api.get('/api/connections', { check: 1, service: id });
      const time = new Date().toLocaleTimeString('en-GB');
      setChecked((old) => ({
        ...old,
        ...Object.fromEntries(results.map((result) => [result.id, { result, time, source: known.data }])),
      }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const setup = (c) => {
    const label = (c.state === 'off' ? 'Set up ' : 'Settings for ') + c.name;
    const text = c.state === 'off' ? 'Set up' : 'Manage';
    return c.id === 'companies-house' ? (
      <Button aria-label={label} onClick={() => setOpen('key')}>
        {text}
      </Button>
    ) : (
      <Button href={c.href} aria-label={label}>
        {text}
      </Button>
    );
  };
  const list = (services) => (
    <ul className="divide-y divide-line">
      {services.map((c) => (
        <li key={c.id} className="flex items-center gap-2 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{c.name}</strong>
              {tag(c)}
            </div>
            <p className="break-words text-muted">{c.gives}</p>
            {c.state === 'problem' && <p className="break-words text-rose-700">{c.detail}</p>}
          </div>
          {c.state === 'off' ? (
            setup(c)
          ) : (
            <TextButton
              onClick={() => {
                setError(null);
                setOpen(c.id);
              }}
              aria-label={'Review ' + c.name}
            >
              Review
            </TextButton>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <Card
        title="Service status"
        subtitle={
          visible.length + ' configured · ' + rows.filter((c) => c.state === 'problem').length + ' need attention'
        }
        info="Working means a successful check or recent activity. Set up means credentials or configuration exist without proof of a successful run."
        actions={<RefreshButton label="Check services" busy={busy} onClick={() => check()} />}
      >
        <ErrorNotice error={known.error || (!current && error)} onRetry={known.reload} />
        {visible.length ? list(visible) : <p className="text-sm text-muted">Add a service to get started.</p>}
        {!!off.length && (
          <Button className="mt-3" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? 'Hide available services' : 'Add integration'}
          </Button>
        )}
        {adding && list(off)}
      </Card>
      {current && (
        <Modal
          open
          title={current.name}
          onClose={() => setOpen(null)}
          footer={
            <>
              <Button disabled={busy} onClick={() => check(current.id)}>
                {busy ? 'Checking…' : probes.has(current.id) ? 'Test connection' : 'Refresh status'}
              </Button>
              {setup(current)}
            </>
          }
        >
          <div className="space-y-3 break-words text-sm">
            {tag(current)}
            <p>{current.gives}</p>
            <p>{current.detail || 'No activity recorded.'}</p>
            {checked[current.id]?.source === known.data && (
              <p className="text-muted">Status refreshed at {checked[current.id].time}</p>
            )}
            {current.id==='telnyx-sms' && <p>Telnyx delivers signed messages to the SMS webhook. Send a test text to the saved number and refresh here. A 403 may mean your proxy rejected it before it reached NectarOS.</p>}
            {current.state === 'ready' && (
              <p>Settings are saved. Refreshing status does not test live delivery.</p>
            )}
            <ErrorNotice error={error} />
          </div>
        </Modal>
      )}
      {open === 'key' && (
        <CompaniesHouseKey
          onClose={() => setOpen(null)}
          onSaved={() => {
            setChecked({});
            known.reload();
          }}
        />
      )}
    </>
  );
}
