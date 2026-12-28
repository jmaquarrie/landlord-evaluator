// Deals > Rents: asking rents from to-let alert emails (or typed in), and the estimate the
// digest uses for each postcode sector and bed count. Server: server/src/domain/listings.js.
import { useState } from 'react';
import { Button, Card, Tag, Input, Picker } from '../../components/ui.jsx';
import { api } from '../api.js';
import { PageHeader, RequireServer } from '../components.jsx';
import { RecordSection } from '../records.jsx';
import { money } from '../fields.js';
import { dayMonth } from '../format.js';

const FIELDS = [
  { key: 'address', full: true, label: 'Address' },
  { key: 'postcode', label: 'Postcode' },
  { key: 'beds', label: 'Bedrooms', type: 'number' },
  { key: 'rent_monthly', full: true, required: true, need: 'the rent', label: 'Rent a month (£)', type: 'money' },
  { key: 'property_type', more: true, label: 'Type', type: 'select', options: [{ value: '', label: 'Not set' }, ...['terraced', 'semi-detached', 'detached', 'flat', 'bungalow'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))] },
  { key: 'seen_on', more: true, label: 'Seen on', type: 'date' },
  { key: 'url', more: true, label: 'Link' },
  { key: 'notes', more: true, label: 'Notes', type: 'textarea' },
];

export default function RentsPage() {
  return (
    <RequireServer title="Rents">
      <PageHeader title="Rents" info="Asking rents from to-let emails or added by hand, grouped by postcode sector." />
      <Rents />
    </RequireServer>
  );
}

function parsePostcodePrefix(input) {
  const raw = String(input || '').toUpperCase().trim().replace(/\s+/g, ' ');
  const compact = raw.replace(/[^A-Z0-9]/g, '');
  if (!compact) return null;
  const full = /^([A-Z]{1,2}\d[A-Z\d]?)(\d)([A-Z]{2})$/.exec(compact);
  if (full) return { kind: 'full', normalized: `${full[1]} ${full[2]}${full[3]}`, outcode: full[1], sectorDigit: full[2], area: /^[A-Z]{1,2}/.exec(full[1])[0] };
  const sec = /^([A-Z]{1,2}\d[A-Z\d]?)\s+(\d)$/.exec(raw) || /^([A-Z]{1,2}\d[A-Z\d]?)(\d)$/.exec(compact);
  if (sec) return { kind: 'sector', normalized: `${sec[1]} ${sec[2]}`, outcode: sec[1], sectorDigit: sec[2], area: /^[A-Z]{1,2}/.exec(sec[1])[0] };
  const dist = /^([A-Z]{1,2}\d[A-Z\d]?)$/.exec(compact);
  if (dist) return { kind: 'district', normalized: dist[1], outcode: dist[1], area: /^[A-Z]{1,2}/.exec(dist[1])[0] };
  const area = /^([A-Z]{1,2})$/.exec(compact);
  if (area) return { kind: 'area', normalized: area[1], outcode: null, area: area[1] };
  return null;
}

function matchesPrefix(postcode, parsed) {
  if (!parsed) return false;
  const compact = String(postcode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!compact) return false;
  if (parsed.kind === 'full') return compact === parsed.normalized.replace(/\s+/g, '');
  if (parsed.kind === 'sector') return new RegExp(`^${parsed.outcode}${parsed.sectorDigit}(?:[A-Z]{0,2})?$`).test(compact);
  if (parsed.kind === 'district') return new RegExp(`^${parsed.outcode}(?:\\d[A-Z]{0,2})?$`).test(compact);
  if (parsed.kind === 'area') return new RegExp(`^${parsed.area}(?:\\d|$)`).test(compact);
  return false;
}

function medianOf(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

function Rents() {
  const [q, setQ] = useState({ postcode: '', beds: '', propertyType: '' });
  const [est, setEst] = useState(null);
  const [pub, setPub] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const look = async () => {
    if (!q.postcode.trim()) return;
    const parsed = parsePostcodePrefix(q.postcode);
    if (!parsed) {
      setEst({ error: 'Enter a UK postcode, sector (FY3 7), district (FY3), or area (FY).' });
      return;
    }
    try {
      const [comps, props, tenancies] = await Promise.all([
        api.get('/api/rent-comparables', { limit: 5000 }).catch(() => []),
        api.get('/api/properties', { limit: 1000 }).catch(() => []),
        api.get('/api/tenancies', { status: 'current', limit: 1000 }).catch(() => []),
      ]);
      const bedsFilter = q.beds === '' ? null : Number(q.beds);
      const ptFilter = q.propertyType || '';
      const matchedComps = (comps || []).filter(
        (c) =>
          matchesPrefix(c.postcode, parsed) &&
          (bedsFilter === null || Number(c.beds) === bedsFilter) &&
          (!ptFilter || String(c.property_type || '').toLowerCase() === ptFilter),
      );
      const matchedProps = (props || []).filter((p) => matchesPrefix(p.postcode, parsed));
      const matchedPropIds = new Set(matchedProps.map((p) => p.id));
      const propRents = (tenancies || [])
        .filter((t) => matchedPropIds.has(t.property_id) && Number(t.rent) > 0)
        .map((t) => {
          const amt = Number(t.rent);
          if (t.rent_frequency === 'weekly') return Math.round((amt * 52) / 12);
          if (t.rent_frequency === 'fortnightly') return Math.round((amt * 26) / 12);
          if (t.rent_frequency === 'annual' || t.rent_frequency === 'yearly') return Math.round(amt / 12);
          return Math.round(amt);
        });
      const rents = matchedComps.map((c) => Number(c.rent_monthly)).filter((n) => n > 0).sort((a, b) => a - b);
      const sectors = [...new Set(matchedComps.map((c) => c.sector).filter(Boolean))].sort();
      if (parsed.kind === 'full' && !q.propertyType) {
        const serverEst = await api.get('/api/rent-estimate', { postcode: parsed.normalized, beds: q.beds }).catch(() => null);
        if (serverEst && (serverEst.median || !rents.length)) {
          setEst({ ...serverEst, sectors, matchingProperties: matchedProps.length, portfolioMedian: medianOf(propRents) });
          return;
        }
      }
      setEst({
        sector: parsed.normalized,
        count: rents.length,
        median: medianOf(rents),
        low: rents[0] ?? null,
        high: rents[rents.length - 1] ?? null,
        sectors,
        matchingProperties: matchedProps.length,
        portfolioMedian: medianOf(propRents),
      });
    } catch (e) {
      setEst({ error: e.message });
    }
  };

  const lookupPublic = async () => {
    if (!q.postcode.trim()) return;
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
        title="Rent estimate"
        info="Use a whole postcode or its first part. Public rents come from the ONS and VOA, and are saved to your comparables."
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">
            Postcode or prefix
            <Input
              className="mt-1 block w-48 uppercase"
              placeholder="FY3, FY3 7, or FY3 7AA"
              value={q.postcode}
              onChange={(e) => setQ({ ...q, postcode: e.target.value })}
            />
          </label>
          <label className="text-xs text-muted">
            Bedrooms
            <Input
              inputMode="numeric"
              placeholder="Any"
              className="mt-1 block w-24"
              value={q.beds}
              onChange={(e) => setQ({ ...q, beds: e.target.value.replace(/[^0-9]/g, '') })}
            />
          </label>
          <label className="text-xs text-muted">
            Property type
            <Picker
              className="mt-1 block"
              value={q.propertyType}
              onChange={(e) => setQ({ ...q, propertyType: e.target.value })}
            >
              <option value="">Any</option>
              <option value="terraced">Terraced</option>
              <option value="semi-detached">Semi-detached</option>
              <option value="detached">Detached</option>
              <option value="flat">Flat</option>
              <option value="bungalow">Bungalow</option>
            </Picker>
          </label>
          <Button onClick={look} disabled={!q.postcode.trim()}>
            Check saved rents
          </Button>
          <Button variant="primary" onClick={lookupPublic} disabled={busy || !q.postcode.trim()}>
            {busy ? 'Looking up…' : 'Look up public rent'}
          </Button>
        </div>

        {est && !est.error && (
          <div className="mt-3 space-y-1 text-sm">
            {est.median ? (
              <p>
                Saved comparables median: <strong className="text-xl">{money(est.median)}</strong> a month from{' '}
                {est.count} rent{est.count === 1 ? '' : 's'} matching {est.sector} ({money(est.low)} to {money(est.high)})
              </p>
            ) : (
              <p className="text-muted">
                {est.count || 0} saved comparable{est.count === 1 ? '' : 's'} matching {est.sector || 'that prefix'}.
              </p>
            )}
            {(est.sectors?.length > 1 || est.matchingProperties > 0) && (
              <p className="text-xs text-muted">
                {est.sectors?.length > 1 && `Sectors included: ${est.sectors.join(', ')}`}
                {est.sectors?.length > 1 && est.matchingProperties > 0 && ' · '}
                {est.matchingProperties > 0 &&
                  `${est.matchingProperties} portfolio ${est.matchingProperties === 1 ? 'property' : 'properties'}${est.portfolioMedian ? ` (current rent median ${money(est.portfolioMedian)}/mo)` : ''}`}
              </p>
            )}
          </div>
        )}
        {est?.error && <p className="mt-2 text-sm text-rose-700">{est.error}</p>}

        {pub && !pub.error && (
          <div className="mt-3 rounded-lg border border-line bg-paper p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-xl text-ink tabular-nums">{money(pub.estimatedRent)}/mo</strong>
              <Tag tone="warning">Public ONS/VOA benchmark estimate</Tag>
              <Tag tone="success">Saved to comparables</Tag>
              {pub.queryKind && pub.queryKind !== 'full' && (
                <Tag tone="info">Aggregated {pub.queryKind}: {pub.postcode}</Tag>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              Area: {[pub.location?.district, pub.location?.region, pub.location?.country].filter(Boolean).join(', ') || pub.postcode} ·{' '}
              {pub.benchmarkSource} ({pub.period}).{' '}
              <a className="text-ink underline decoration-edge underline-offset-2" href={pub.referenceUrl} target="_blank" rel="noreferrer">
                ONS bulletin ↗
              </a>
            </p>
            {pub.comparablesSummary?.count > 0 && (
              <p className="mt-1 text-xs text-ink/80">
                Local comparables in {pub.postcode}: {pub.comparablesSummary.count} matching · median {money(pub.comparablesSummary.median)}/mo
                ({money(pub.comparablesSummary.low)}–{money(pub.comparablesSummary.high)}).
              </p>
            )}
          </div>
        )}
        {pub?.error && <p className="mt-2 text-sm text-rose-700">{pub.error}</p>}
      </Card>
      <RecordSection
        key={refreshKey}
        newKind="rent"
        title="Rent comparables"
        info="Filled from forwarded to-rent alerts and public ONS/VOA lookups. You can add your own."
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
                  className="text-ink underline decoration-edge underline-offset-2"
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
          { key: 'seen_on', label: 'Seen', render: (r) => dayMonth(r.seen_on) },
          { key: 'source', label: 'From', render: (r) => (r.let_agreed ? `${r.source}, let agreed` : r.source) },
        ]}
      />
    </div>
  );
}
