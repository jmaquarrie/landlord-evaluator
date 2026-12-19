// Deals > Rents: asking rents from to-let alert emails (or typed in), and the estimate the
// digest uses for each postcode sector and bed count. Server: server/src/domain/listings.js.
import { useState } from 'react';
import { Button, Card, Notice, Tag } from '../../components/ui.jsx';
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
  const [q, setQ] = useState({ postcode: '', beds: '', propertyType: '' });
  const [est, setEst] = useState(null);
  const [pub, setPub] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const look = async () => {
    if (!q.postcode) return;
    try {
      setEst(await api.get('/api/rent-estimate', { postcode: q.postcode, beds: q.beds }));
    } catch (e) {
      setEst({ error: e.message });
    }
  };

  const lookupPublic = async () => {
    if (!q.postcode) return;
    setBusy(true);
    setPub(null);
    try {
      const res = await api.post('/api/area/rent-lookup', {
        postcode: q.postcode,
        beds: q.beds === '' ? null : Number(q.beds),
        propertyType: q.propertyType || null,
      });
      setPub(res);
      setRefreshKey((k) => k + 1);
      await look();
    } catch (e) {
      setPub({ error: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <Card
        title="Rent estimate & public ONS/VOA lookup"
        subtitle="Check comparables on file or look up free public UK rental benchmarks (postcodes.io + ONS/VOA) and save them to comparables."
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">
            Postcode
            <input
              className="mt-1 block h-9 w-36 rounded-lg border border-line bg-white px-2 text-sm text-ink uppercase"
              placeholder="FY6 9AT"
              value={q.postcode}
              onChange={(e) => setQ({ ...q, postcode: e.target.value })}
            />
          </label>
          <label className="text-xs text-muted">
            Bedrooms
            <input
              inputMode="numeric"
              placeholder="Any"
              className="mt-1 block h-9 w-24 rounded-lg border border-line bg-white px-2 text-sm text-ink"
              value={q.beds}
              onChange={(e) => setQ({ ...q, beds: e.target.value.replace(/[^0-9]/g, '') })}
            />
          </label>
          <label className="text-xs text-muted">
            Property type
            <select
              className="mt-1 block h-9 rounded-lg border border-line bg-white px-2 text-sm text-ink"
              value={q.propertyType}
              onChange={(e) => setQ({ ...q, propertyType: e.target.value })}
            >
              <option value="">Any</option>
              <option value="terraced">Terraced</option>
              <option value="semi-detached">Semi-detached</option>
              <option value="detached">Detached</option>
              <option value="flat">Flat</option>
              <option value="bungalow">Bungalow</option>
            </select>
          </label>
          <Button onClick={look} disabled={!q.postcode.trim()}>
            Check saved rents
          </Button>
          <Button variant="primary" onClick={lookupPublic} disabled={busy || !q.postcode.trim()}>
            {busy ? 'Looking up…' : 'Lookup public ONS/VOA rent'}
          </Button>
        </div>

        {est && !est.error && (
          <p className="mt-3 text-sm">
            {est.median ? (
              <>
                Saved comparables median: <strong className="text-lg">{money(est.median)}</strong> a month from{' '}
                {est.count} rents in {est.sector} ({money(est.low)} to {money(est.high)})
              </>
            ) : (
              `Only ${est.count || 0} rents on file for ${est.sector || 'that postcode'}; not enough for a comparable median yet.`
            )}
          </p>
        )}
        {est?.error && <p className="mt-2 text-sm text-rose-700">{est.error}</p>}

        {pub && !pub.error && (
          <div className="mt-3 rounded-lg border border-line bg-paper p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-lg text-ink tabular-nums">{money(pub.estimatedRent)}/mo</strong>
              <Tag tone="warning">Public ONS/VOA benchmark estimate</Tag>
              <Tag tone="success">Saved to comparables</Tag>
            </div>
            <p className="mt-1 text-xs text-muted">
              Area: {[pub.location?.district, pub.location?.region, pub.location?.country].filter(Boolean).join(', ')} ·{' '}
              {pub.benchmarkSource} ({pub.period}).{' '}
              <a className="text-teal underline" href={pub.referenceUrl} target="_blank" rel="noreferrer">
                ONS bulletin ↗
              </a>
            </p>
          </div>
        )}
        {pub?.error && <p className="mt-2 text-sm text-rose-700">{pub.error}</p>}
      </Card>
      <Notice>Filled from forwarded to-rent alerts, public ONS/VOA benchmark lookups, or add your own.</Notice>
      <RecordSection
        key={refreshKey}
        title="Rent comparables"
        path="rent-comparables"
        query={{ sort: 'seen_on', dir: 'desc', limit: 500 }}
        fields={FIELDS}
        defaults={{ source: 'manual' }}
        addLabel="Add a rent"
        columns={[
          {
            key: 'address',
            label: 'Address',
            render: (r) =>
              r.url ? (
                <a
                  className="text-teal underline"
                  href={r.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  onClick={(e) => e.stopPropagation()}
                >
                  {r.address || r.url}
                </a>
              ) : (
                r.address || '—'
              ),
          },
          { key: 'postcode', label: 'Postcode' },
          { key: 'beds', label: 'Beds', align: 'right' },
          { key: 'rent_monthly', label: 'Rent pcm', align: 'right', render: (r) => money(r.rent_monthly) },
          { key: 'seen_on', label: 'Seen', render: (r) => r.seen_on },
          { key: 'source', label: 'From', render: (r) => (r.let_agreed ? `${r.source}, let agreed` : r.source) },
        ]}
      />
    </div>
  );
}
