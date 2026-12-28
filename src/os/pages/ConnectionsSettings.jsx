// Settings › Connections: every outside service in one list, with whether it works. Each is set up on its own page,
// except one that only needs a key, which opens here.
// The list shows at once from what the app knows, then again once the ones that can answer have been asked.
import { useState } from 'react';
import { Button, Card, RefreshButton, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import CompaniesHouseKey from '../components/CompaniesHouseKey.jsx';

const STATES = {
  problem: { label: 'Not working', tone: 'danger' },
  working: { label: 'Working', tone: 'success' },
  ready: { label: 'Set up', tone: 'neutral' },
  off: { label: 'Not set up', tone: 'neutral' },
};
const POPUPS = { 'companies-house': CompaniesHouseKey };
const ORDER = Object.keys(STATES);

export default function ConnectionsSettings() {
  const known = useLoad(() => api.get('/api/connections'), 'connections');
  const asked = useLoad(() => api.get('/api/connections', { check: 1 }), 'connections-checked');
  const [open, setOpen] = useState(null);
  const rows = asked.data || known.data;
  if (!rows) return known.error ? <ErrorNotice error={known.error} onRetry={known.reload} /> : <Loading />;
  const Popup = POPUPS[open];
  const again = () => { known.reload(); asked.reload(); };
  const busy = asked.loading || asked.refreshing;
  const n = (state) => rows.filter((r) => r.state === state).length;
  const wrong = n('problem');
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return (
    <Card padded={false} className="[&>header]:px-3 [&>header]:pt-3 sm:[&>header]:px-4" title={wrong ? `${wrong} ${wrong === 1 ? 'connection needs' : 'connections need'} a look` : 'Nothing is reporting a problem'}
      subtitle={busy ? 'Asking each one if it works' : `${n('working')} working, ${n('off')} not set up`}
      info="Working means it answered just now, or its last job went through. Set up means the details are saved, but nothing here shows whether it works"
      actions={<RefreshButton onClick={again} busy={busy} />}>
      <ErrorNotice error={asked.error} onRetry={asked.reload} />
      <ul className="divide-y divide-line">
        {sorted.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">{c.name}<Tag tone={STATES[c.state].tone}>{STATES[c.state].label}</Tag></div>
              <div className="text-muted">{c.gives}</div>
              {c.detail && <div className="break-words text-ink">{c.detail}</div>}
            </div>
            <Button {...(POPUPS[c.id] ? { onClick: () => setOpen(c.id) } : { href: c.href })} aria-label={`${c.state === 'off' ? 'Set up' : 'Settings for'} ${c.name}`}>{c.state === 'off' ? 'Set up' : 'Settings'}</Button>
          </li>
        ))}
      </ul>
      {Popup && <Popup onClose={() => setOpen(null)} onSaved={again} />}
    </Card>
  );
}
