// Deals > Rents: asking rents from to-let alert emails (or typed in), and the estimate the
// digest uses for each postcode sector and bed count. Server: server/src/domain/listings.js.
import { useState } from 'react';
import { Card, Notice } from '../../components/ui.jsx';
import { api } from '../api.js';
import { RequireServer } from '../components.jsx';
import { RecordSection } from '../records.jsx';
import { money } from '../fields.js';

const FIELDS = [
  { key: 'address', label: 'Address' },
  { key: 'postcode', label: 'Postcode' },
  { key: 'beds', label: 'Bedrooms', type: 'number' },
  { key: 'property_type', label: 'Type', type: 'select', options: [{ value: '', label: '—' }, ...['terraced', 'semi-detached', 'detached', 'flat', 'bungalow'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))] },
  { key: 'rent_monthly', label: 'Rent a month (£)', type: 'money' },
  { key: 'seen_on', label: 'Seen on', type: 'date' },
  { key: 'url', label: 'Link' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

export default function RentsPage() {
  return (
    <RequireServer title="Rents">
      <Rents />
    </RequireServer>
  );
}

function Rents() {
  const [q, setQ] = useState({ postcode: '', beds: '' });
  const [est, setEst] = useState(null);
  const look = async () => {
    if (!q.postcode) return;
    try {
      setEst(await api.get('/api/rent-estimate', q));
    } catch (e) {
      setEst({ error: e.message });
    }
  };
  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-bold">Rents</h1>
      <Card title="Rent estimate" subtitle="Median asking rent for the postcode sector and bedrooms. The morning digest uses it to work out yields for new listings.">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">Postcode<input className="mt-1 block h-9 w-36 rounded-lg border border-line bg-white px-2 text-sm text-ink" value={q.postcode} onChange={(e) => setQ({ ...q, postcode: e.target.value })} /></label>
          <label className="text-xs text-muted">Bedrooms<input inputMode="numeric" className="mt-1 block h-9 w-24 rounded-lg border border-line bg-white px-2 text-sm text-ink" value={q.beds} onChange={(e) => setQ({ ...q, beds: e.target.value.replace(/[^0-9]/g, '') })} /></label>
          <button type="button" onClick={look} className="h-9 rounded-full bg-ink px-4 text-sm font-medium text-white">Estimate</button>
          {est && !est.error && (
            <p className="ml-2 text-sm">{est.median ? <><strong className="text-lg">{money(est.median)}</strong> a month from {est.count} rents in {est.sector} ({money(est.low)} to {money(est.high)})</> : `Only ${est.count || 0} rents on file for ${est.sector || 'that postcode'}; not enough for an estimate.`}</p>
          )}
          {est?.error && <p className="text-sm text-rose-700">{est.error}</p>}
        </div>
      </Card>
      <Notice>Rents arrive by themselves when n8n forwards your Rightmove or Zoopla to-rent alert emails (docs/AUTOMATIONS.md). You can also add rents you hear about from agents here.</Notice>
      <RecordSection title="Rent comparables" path="rent-comparables" query={{ sort: 'seen_on', dir: 'desc', limit: 500 }} fields={FIELDS} defaults={{ source: 'manual' }} addLabel="Add a rent"
        columns={[
          { key: 'address', label: 'Address', render: (r) => (r.url ? <a className="text-teal underline" href={r.url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{r.address || r.url}</a> : r.address || '—') },
          { key: 'postcode', label: 'Postcode' },
          { key: 'beds', label: 'Beds', align: 'right' },
          { key: 'rent_monthly', label: 'Rent pcm', align: 'right', render: (r) => money(r.rent_monthly) },
          { key: 'seen_on', label: 'Seen', render: (r) => r.seen_on },
          { key: 'source', label: 'From', render: (r) => (r.let_agreed ? `${r.source}, let agreed` : r.source) },
        ]} />
    </div>
  );
}
